import { createHash, randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import type { InventoryItem, StockMovement } from '@/lib/pos/types';
import { computeStockStatus } from '@/lib/pos/stock';
import { getSubscriptionPlan } from '@/lib/pos/subscription';
import { getPosPool } from '@/lib/server/pos-db';
import {
  assertWritePermission,
  assertTenantPlanPermission,
  assertSameOrigin,
  errorResponse,
  HttpError,
  requireAuth,
} from '@/lib/server/security';
import { upsertTenantInventoryIndex } from '@/lib/server/tenant-indexes';

function deriveLedgerQuantity(rows: Array<{ data: Record<string, unknown> }>): number | null {
  if (rows.length === 0) return null;
  const firstBefore = Number(rows[0].data.quantityBefore);
  let quantity = Number.isFinite(firstBefore) && firstBefore >= 0 ? firstBefore : 0;
  let sawDelta = false;
  for (const row of rows) {
    const delta = Number(row.data.quantityDelta);
    if (!Number.isFinite(delta)) continue;
    quantity += delta;
    sawDelta = true;
  }
  return sawDelta && Number.isFinite(quantity) && quantity >= 0 ? quantity : null;
}

export async function POST(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const auth = await requireAuth(request);
    const branch = auth.user.branch?.trim() || 'Main Store';
    if (branch !== 'Main Store') {
      throw new HttpError(
        403,
        'Branch users must use the branch stock operation workflow; a branch cannot edit the main-store balance.',
        'BRANCH_SCOPE_REQUIRED'
      );
    }
    const body = (await request.json()) as Record<string, unknown>;
    const product = body.product as InventoryItem | undefined;
    if (!product?.id || !product.name?.trim() || !product.sku?.trim()) {
      throw new HttpError(
        400,
        'Product name and SKU are required before saving',
        'VALIDATION_ERROR'
      );
    }
    // This command is only for product corrections/initial quantities. It
    // always stores the submitted quantity as the final balance. Receiving
    // stock uses the separate stock-management command, which is additive.
    const requestedQuantity = Number(product.currentQty);
    if (!Number.isFinite(requestedQuantity) || requestedQuantity < 0) {
      throw new HttpError(400, 'Stock quantity is invalid', 'VALIDATION_ERROR');
    }
    const expectedUpdatedAt =
      typeof body.expectedUpdatedAt === 'string' ? body.expectedUpdatedAt : undefined;
    const operationId =
      typeof body.operationId === 'string' && /^[A-Za-z0-9:_-]{8,160}$/.test(body.operationId)
        ? body.operationId
        : randomUUID();
    const idempotencyKey =
      typeof body.idempotencyKey === 'string' && body.idempotencyKey.length <= 240
        ? body.idempotencyKey
        : `stock:${operationId}`;
    const requestHash = createHash('sha256').update(JSON.stringify(body)).digest('hex');
    const client = await getPosPool().connect();
    try {
      await client.query('BEGIN');
      // Serialize product-code checks per tenant so two simultaneous saves
      // cannot both pass the friendly preflight before the unique indexes run.
      await client.query(`SELECT pg_advisory_xact_lock(hashtextextended($1, 0))`, [
        `inventory-code:${auth.tenantId}`,
      ]);
      const claimed = await client.query(
        `INSERT INTO pos_idempotency_keys
          (tenant_id, idempotency_key, operation_type, request_hash)
         VALUES ($1, $2, 'stock-adjustment', $3)
         ON CONFLICT (tenant_id, idempotency_key) DO NOTHING RETURNING idempotency_key`,
        [auth.tenantId, idempotencyKey, requestHash]
      );
      if (claimed.rowCount === 0) {
        const previous = await client.query(
          `SELECT request_hash, response_status, response_body FROM pos_idempotency_keys
           WHERE tenant_id = $1 AND idempotency_key = $2 FOR UPDATE`,
          [auth.tenantId, idempotencyKey]
        );
        const row = previous.rows[0];
        if (!row || row.request_hash !== requestHash) {
          throw new HttpError(
            409,
            'Idempotency key was reused with different data',
            'IDEMPOTENCY_CONFLICT'
          );
        }
        if (!row.response_body) {
          throw new HttpError(
            409,
            'Stock operation is already processing',
            'OPERATION_IN_PROGRESS'
          );
        }
        await client.query('COMMIT');
        return NextResponse.json(row.response_body, { status: row.response_status ?? 200 });
      }

      const existingResult = await client.query(
        `SELECT * FROM pos_tenant_inventory
         WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
        [auth.tenantId, product.id]
      );
      const existing = existingResult.rows[0];
      if (!existing && expectedUpdatedAt) {
        throw new HttpError(
          409,
          'This product was deleted before the stock update was received. The stale update was not recreated.',
          'INVENTORY_NOT_FOUND'
        );
      }
      const productPermission = existing ? 'edit-product' : 'add-product';
      assertWritePermission(auth, productPermission);
      await assertTenantPlanPermission(auth.tenantId, productPermission);
      if (!existing && process.env.DEPLOYMENT_MODE !== 'onprem') {
        const settingsResult = await client.query(
          `SELECT data->>'subscriptionPlanId' AS plan_id
           FROM pos_tenant_records
           WHERE tenant_id = $1 AND store_name = 'settings' AND record_id = 'settings'
           LIMIT 1`,
          [auth.tenantId]
        );
        const plan = getSubscriptionPlan(settingsResult.rows[0]?.plan_id);
        if (plan.productLimit) {
          const countResult = await client.query(
            `SELECT count(*)::bigint AS product_count
             FROM pos_tenant_inventory
             WHERE tenant_id = $1`,
            [auth.tenantId]
          );
          if (Number(countResult.rows[0]?.product_count ?? 0) >= plan.productLimit) {
            throw new HttpError(
              409,
              `${plan.name} allows ${plan.productLimit.toLocaleString()} distinct product/batch records. Upgrade your plan to add more inventory.`,
              'PRODUCT_LIMIT_REACHED'
            );
          }
        }
      }
      const sku = product.sku.trim();
      const barcode = String(product.barcode ?? '').trim();
      const duplicateCode = await client.query(
        `SELECT name, sku, barcode
         FROM pos_tenant_inventory
         WHERE tenant_id = $1
           AND id <> $2
           AND (
             lower(sku) = lower($3)
             OR ($4 <> '' AND lower(coalesce(barcode, '')) = lower($4))
           )
         LIMIT 1`,
        [auth.tenantId, product.id, sku, barcode]
      );
      if (duplicateCode.rowCount) {
        throw new HttpError(
          409,
          `SKU or barcode already belongs to ${duplicateCode.rows[0].name}`,
          'DUPLICATE_CODE'
        );
      }
      const movementResult = existing
        ? await client.query(
            `SELECT data
             FROM pos_tenant_records
             WHERE tenant_id = $1
               AND store_name = 'stockMovements'
               AND data->>'inventoryItemId' = $2
               AND (NOT data ? 'branch' OR data->>'branch' = 'Main Store')
             ORDER BY data->>'createdAt' ASC, record_id ASC`,
            [auth.tenantId, product.id]
          )
        : { rows: [] };
      const ledgerQuantity = deriveLedgerQuantity(
        movementResult.rows as Array<{ data: Record<string, unknown> }>
      );
      const storedQuantity = existing ? Number(existing.current_qty) : 0;
      const before = ledgerQuantity ?? storedQuantity;
      // Editing product information must not restore an old quantity from a
      // stale form. A quantity change is explicit only when it differs from
      // the canonical product snapshot; use stock adjustment/restock for an
      // intentional quantity correction.
      const after =
        existing &&
        ledgerQuantity !== null &&
        requestedQuantity === Number((existing.data as InventoryItem).currentQty)
          ? ledgerQuantity
          : requestedQuantity;
      const effectiveDelta = after - before;
      if (existing && effectiveDelta !== 0) {
        assertWritePermission(auth, 'adjust-stock');
        await assertTenantPlanPermission(auth.tenantId, 'adjust-stock');
      }
      if (
        existing &&
        expectedUpdatedAt &&
        String(existing.data?.updatedAt ?? '') !== expectedUpdatedAt
      ) {
        throw new HttpError(
          409,
          'This product changed before the stock update was received. Reload it and try again.',
          'STALE_INVENTORY_UPDATE'
        );
      }
      if (after < 0) {
        throw new HttpError(
          409,
          'Stock adjustment would make quantity negative',
          'INSUFFICIENT_STOCK'
        );
      }
      const now = new Date().toISOString();
      const saved: InventoryItem = {
        ...(existing ? (existing.data as InventoryItem) : product),
        ...product,
        currentQty: after,
        stockStatus: computeStockStatus(after, product.reorderLevel, product.expiryDate),
        updatedAt: now,
      };
      const movement: StockMovement | null =
        effectiveDelta === 0
          ? null
          : {
              id: `move-${operationId}-${product.id}`,
              operationId,
              inventoryItemId: product.id,
              branch: 'Main Store',
              productName: saved.name,
              sku: saved.sku,
              barcode: saved.barcode,
              batchLot: saved.batchLot,
              type: existing ? 'adjustment' : 'restock',
              quantityDelta: effectiveDelta,
              quantityBefore: before,
              quantityAfter: after,
              unitCost: saved.unitCost,
              unitPrice: saved.sellingPrice,
              referenceId: saved.id,
              referenceLabel: existing ? 'Stock adjustment' : 'Initial product stock',
              reason:
                typeof body.reason === 'string' && body.reason.trim()
                  ? body.reason.trim()
                  : existing
                    ? 'Manual inventory quantity update'
                    : 'Initial stock entered with product',
              createdAt: now,
              createdBy: auth.user.name,
              syncStatus: 'synced',
            };
      await client.query(
        `INSERT INTO pos_tenant_records (tenant_id, store_name, record_id, data)
         VALUES ($1, 'inventory', $2, $3::jsonb)
         ON CONFLICT (tenant_id, store_name, record_id) DO UPDATE SET
           data = EXCLUDED.data, version = pos_tenant_records.version + 1, updated_at = now()`,
        [auth.tenantId, saved.id, JSON.stringify(saved)]
      );
      await upsertTenantInventoryIndex(client, auth.tenantId, { ...saved });
      if (movement) {
        await client.query(
          `INSERT INTO pos_tenant_records (tenant_id, store_name, record_id, data)
           VALUES ($1, 'stockMovements', $2, $3::jsonb)
           ON CONFLICT (tenant_id, store_name, record_id) DO NOTHING`,
          [auth.tenantId, movement.id, JSON.stringify(movement)]
        );
      }
      const responseBody = { inventory: saved, stockMovement: movement };
      await client.query(
        `UPDATE pos_idempotency_keys SET response_status = 200, response_body = $3::jsonb,
          completed_at = now() WHERE tenant_id = $1 AND idempotency_key = $2`,
        [auth.tenantId, idempotencyKey, JSON.stringify(responseBody)]
      );
      await client.query(
        `INSERT INTO pos_audit_log
          (tenant_id, user_id, action, entity_type, entity_id, operation_id, after_data, metadata)
         VALUES ($1, $2, 'stock.adjusted', 'inventory', $3, $4, $5::jsonb, $6::jsonb)`,
        [
          auth.tenantId,
          auth.user.id,
          saved.id,
          operationId,
          JSON.stringify(saved),
          JSON.stringify({
            quantityBefore: before,
            quantityDelta: effectiveDelta,
            quantityAfter: after,
          }),
        ]
      );
      await client.query('COMMIT');
      return NextResponse.json(responseBody);
    } catch (error) {
      await client.query('ROLLBACK');
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        (error as { code?: string }).code === '23505' &&
        'constraint' in error &&
        /inventory_(sku|barcode)_unique_idx/.test(
          String((error as { constraint?: string }).constraint)
        )
      ) {
        throw new HttpError(
          409,
          'SKU or barcode already belongs to another product in this business',
          'DUPLICATE_CODE'
        );
      }
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    return errorResponse(error);
  }
}
