import { createHash, randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import type { Pool, PoolClient } from 'pg';
import type { InventoryCodeAlias, InventoryItem, StockBatch, StockMovement } from '@/lib/pos/types';
import { computeStockStatus, computeWeightedAverageUnitCost } from '@/lib/pos/stock';
import { getPosPool } from '@/lib/server/pos-db';
import { upsertTenantInventoryIndex } from '@/lib/server/tenant-indexes';
import {
  assertSameOrigin,
  assertTenantActive,
  assertTenantPlanPermission,
  assertAnyPermission,
  assertWritePermission,
  errorResponse,
  HttpError,
  requireAuth,
} from '@/lib/server/security';

function positive(value: unknown, label: string): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) throw new HttpError(400, `${label} must be greater than zero`, 'VALIDATION_ERROR');
  return parsed;
}

function nonNegative(value: unknown, label: string): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0) throw new HttpError(400, `${label} is invalid`, 'VALIDATION_ERROR');
  return parsed;
}

function date(value: unknown, label: string): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value))) {
    throw new HttpError(400, `${label} is invalid`, 'VALIDATION_ERROR');
  }
  return value;
}

function text(value: unknown): string { return typeof value === 'string' ? value.trim() : ''; }

function aliasList(value: unknown, kind: 'sku' | 'barcode'): InventoryCodeAlias[] {
  return Array.isArray(value)
    ? value.filter((item): item is InventoryCodeAlias => Boolean(item) && typeof item === 'object' && (item as InventoryCodeAlias).kind === kind && typeof (item as InventoryCodeAlias).code === 'string')
    : [];
}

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

async function authorize(request: NextRequest, write = false) {
  assertSameOrigin(request);
  const auth = await requireAuth(request);
  assertTenantActive(auth);
  if (write) {
    assertWritePermission(auth, 'adjust-stock');
    await assertTenantPlanPermission(auth.tenantId, 'adjust-stock');
  } else {
    assertAnyPermission(auth, ['stock-management', 'adjust-stock']);
    // Existing users may already have the original adjust-stock permission
    // without the newer page-level permission. Keep their read access valid;
    // only mutations require adjust-stock below.
    await assertTenantPlanPermission(
      auth.tenantId,
      auth.user.permissions.includes('stock-management') ? 'stock-management' : 'adjust-stock'
    );
  }
  return auth;
}

async function loadBatches(
  tenantId: string,
  productId: string,
  executor: Pool | PoolClient = getPosPool()
): Promise<StockBatch[]> {
  const result = await executor.query(
    `SELECT data FROM pos_tenant_records WHERE tenant_id = $1 AND store_name = 'stockBatches' AND data->>'productId' = $2 ORDER BY data->>'receivedAt' ASC`,
    [tenantId, productId]
  );
  return result.rows.map((row) => row.data as StockBatch);
}


export async function GET(request: NextRequest) {
  try {
    const auth = await authorize(request);
    const productId = text(request.nextUrl.searchParams.get('productId'));
    if (!productId) throw new HttpError(400, 'Product is required', 'VALIDATION_ERROR');
    const batches = await loadBatches(auth.tenantId, productId);
    const movementResult = await getPosPool().query(
      `SELECT data FROM pos_tenant_records
       WHERE tenant_id = $1 AND store_name = 'stockMovements'
         AND data->>'inventoryItemId' = $2
       ORDER BY data->>'createdAt' DESC`,
      [auth.tenantId, productId]
    );
    const auditResult = await getPosPool().query(
      `SELECT id, action, entity_id AS \"entityId\", metadata,
              created_at AS \"createdAt\", user_id AS \"userId\"
       FROM pos_audit_log
       WHERE tenant_id = $1
         AND entity_type = 'inventory'
         AND entity_id = $2
       ORDER BY created_at DESC, id DESC`,
      [auth.tenantId, productId]
    );
    const salesResult = await getPosPool().query(
      `SELECT record_id AS id, data FROM pos_tenant_records
       WHERE tenant_id = $1 AND store_name = 'sales'
         AND data->>'status' = 'completed'
         AND data->'items' @> jsonb_build_array(jsonb_build_object('inventoryItemId', $2))
       ORDER BY data->>'timestamp' DESC, record_id DESC`,
      [auth.tenantId, productId]
    );
    const returnableSales = salesResult.rows.flatMap((row) => {
      const sale = row.data as Record<string, unknown>;
      const items = Array.isArray(sale.items) ? sale.items : [];
      const matchingItems = items.filter(
        (item) =>
          item &&
          typeof item === 'object' &&
          String((item as Record<string, unknown>).inventoryItemId) === productId &&
          Number((item as Record<string, unknown>).quantity ?? 0) > 0
      );
      return matchingItems.map((item) => {
        const line = item as Record<string, unknown>;
        const quantity = Number(line.quantity ?? 0);
        const returnedQuantity = Number(line.returnedQuantity ?? 0);
        return {
          saleId: String(row.id),
          transactionId: String(sale.transactionId ?? row.id),
          timestamp: String(sale.timestamp ?? ''),
          itemName: String(line.name ?? ''),
          quantity,
          // The sale line quantity is reduced after each partial return, so it
          // already represents the remaining returnable quantity.
          returnableQuantity: Math.max(0, quantity),
          unitPrice: Number(line.unitPrice ?? 0),
          returnedQuantity,
        };
      }).filter((item) => item.returnableQuantity > 0);
    });
    return NextResponse.json({
      batches,
      movements: movementResult.rows.map((row) => row.data),
      audits: auditResult.rows,
      returnableSales,
    });
  } catch (error) { return errorResponse(error); }
}

export async function POST(request: NextRequest) {
  try {
    const auth = await authorize(request, true);
    const body = (await request.json()) as Record<string, unknown>;
    const action = body.action === 'return' ? 'return' : body.action === 'receive' ? 'receive' : '';
    if (!action) throw new HttpError(400, 'Stock action is invalid', 'VALIDATION_ERROR');
    const productId = text(body.productId);
    if (!productId) throw new HttpError(400, 'Product is required', 'VALIDATION_ERROR');
    const operationId = /^[A-Za-z0-9:_-]{8,160}$/.test(String(body.operationId ?? ''))
      ? String(body.operationId)
      : randomUUID();
    const idempotencyKey = `stock-management:${operationId}`;
    const requestHash = createHash('sha256').update(JSON.stringify(body)).digest('hex');
    const client = await getPosPool().connect();
    try {
      await client.query('BEGIN');
      const claimed = await client.query(
        `INSERT INTO pos_idempotency_keys
          (tenant_id, idempotency_key, operation_type, request_hash)
         VALUES ($1, $2, 'stock-management', $3)
         ON CONFLICT (tenant_id, idempotency_key) DO NOTHING
         RETURNING idempotency_key`,
        [auth.tenantId, idempotencyKey, requestHash]
      );
      if (claimed.rowCount === 0) {
        const replay = await client.query(
          `SELECT request_hash, response_status, response_body
           FROM pos_idempotency_keys
           WHERE tenant_id = $1 AND idempotency_key = $2
           FOR UPDATE`,
          [auth.tenantId, idempotencyKey]
        );
        const previous = replay.rows[0];
        if (!previous || previous.request_hash !== requestHash) {
          throw new HttpError(409, 'Stock operation conflicts with an existing operation', 'IDEMPOTENCY_CONFLICT');
        }
        if (!previous.response_body) {
          throw new HttpError(409, 'Stock operation is already processing', 'OPERATION_IN_PROGRESS');
        }
        await client.query('COMMIT');
        return NextResponse.json(previous.response_body, { status: previous.response_status ?? 200 });
      }
      const result = await client.query(
        `SELECT * FROM pos_tenant_inventory WHERE tenant_id = $1 AND id = $2 FOR UPDATE`,
        [auth.tenantId, productId]
      );
      const row = result.rows[0];
      if (!row) throw new HttpError(404, 'Product was not found', 'NOT_FOUND');
      const branch = auth.user.branch?.trim() || 'Main Store';
      const branchRow = branch === 'Main Store'
        ? null
        : (await client.query(
            `SELECT * FROM pos_branch_inventory
             WHERE tenant_id = $1 AND branch = $2 AND inventory_item_id = $3
             FOR UPDATE`,
            [auth.tenantId, branch, productId]
          )).rows[0] ?? null;
      if (branch !== 'Main Store' && !branchRow) {
        throw new HttpError(409, 'This product has no stock balance for your branch', 'BRANCH_STOCK_NOT_FOUND');
      }
      const storedCurrent = {
        ...(row.data as InventoryItem),
        ...((branchRow?.data ?? {}) as InventoryItem),
      } as InventoryItem;
      const latestMovementResult = await client.query(
        `SELECT data
         FROM pos_tenant_records
         WHERE tenant_id = $1
           AND store_name = 'stockMovements'
           AND data->>'inventoryItemId' = $2
           AND (
             ($3 = 'Main Store' AND (NOT data ? 'branch' OR data->>'branch' = 'Main Store'))
             OR ($3 <> 'Main Store' AND data->>'branch' = $3)
           )
         ORDER BY data->>'createdAt' ASC, record_id ASC`,
        [auth.tenantId, productId, branch]
      );
      const ledgerQuantity = deriveLedgerQuantity(latestMovementResult.rows as Array<{ data: Record<string, unknown> }>);
      const storedQuantity = Number(branchRow?.current_qty ?? row.current_qty);
      const beforeQty = ledgerQuantity ?? storedQuantity;
      const current: InventoryItem = beforeQty === storedQuantity
        ? storedCurrent
        : {
            ...storedCurrent,
            currentQty: beforeQty,
            stockStatus: computeStockStatus(beforeQty, storedCurrent.reorderLevel, storedCurrent.expiryDate),
            updatedAt: new Date().toISOString(),
          };
      if (beforeQty !== storedQuantity) {
        if (branch === 'Main Store') {
          await client.query(
            `INSERT INTO pos_tenant_records (tenant_id, store_name, record_id, data)
             VALUES ($1, 'inventory', $2, $3::jsonb)
             ON CONFLICT (tenant_id, store_name, record_id) DO UPDATE SET
               data = EXCLUDED.data,
               version = pos_tenant_records.version + 1,
               updated_at = now()`,
            [auth.tenantId, productId, JSON.stringify(current)]
          );
          await upsertTenantInventoryIndex(client, auth.tenantId, current as unknown as Record<string, unknown> & { id: string });
        } else {
          await client.query(
            `UPDATE pos_branch_inventory
             SET current_qty = $1, data = $2::jsonb, version = version + 1, updated_at = now()
             WHERE tenant_id = $3 AND branch = $4 AND inventory_item_id = $5`,
            [beforeQty, JSON.stringify(current), auth.tenantId, branch, productId]
          );
        }
        await client.query(
          `INSERT INTO pos_audit_log
             (tenant_id, user_id, action, entity_type, entity_id, metadata)
           VALUES ($1, $2, 'inventory.quantity_reconciled', 'inventory', $3, $4::jsonb)`,
          [auth.tenantId, auth.user.id, productId, JSON.stringify({ from: storedQuantity, to: beforeQty, branch, source: 'ordered-movement-deltas-before-stock-operation' })]
        );
      }
      const beforeCost = Number(branchRow?.unit_cost ?? row.unit_cost);
      const beforeValue = beforeQty * beforeCost;
      const now = new Date().toISOString();
      const batches = await loadBatches(auth.tenantId, productId, client);
      let updated: InventoryItem;
      let batch: StockBatch;
      let quantityDelta: number;
      let reason: string;
      let costing: Record<string, number | string> | undefined;
      const notes = text(body.notes);

      if (action === 'receive') {
        const quantity = positive(body.quantity, 'Quantity received');
        const unitCost = positive(body.unitCost, 'Purchase/cost price');
        const sellingPrice =
          body.sellingPrice === undefined || body.sellingPrice === ''
            ? Number(branchRow?.selling_price ?? row.selling_price)
            : nonNegative(body.sellingPrice, 'Selling price');
        const expiryDate = date(body.expiryDate, 'Expiry date');
        const sku = text(body.sku) || current.sku;
        const barcode = text(body.barcode) || current.barcode || undefined;
        const activeCodes = new Set<string>();
        const allRows = await client.query(`SELECT id, sku, barcode, data FROM pos_tenant_inventory WHERE tenant_id = $1`, [auth.tenantId]);
        for (const candidate of allRows.rows) {
          if (candidate.id === productId) continue;
          activeCodes.add(String(candidate.sku || '').toLowerCase());
          if (candidate.barcode) activeCodes.add(String(candidate.barcode).toLowerCase());
          for (const alias of [...aliasList(candidate.data?.skuAliases, 'sku'), ...aliasList(candidate.data?.barcodeAliases, 'barcode')]) if (alias.active) activeCodes.add(alias.code.toLowerCase());
        }
        const currentSkuAliases = aliasList(current.skuAliases, 'sku');
        const currentBarcodeAliases = aliasList(current.barcodeAliases, 'barcode');
        for (const code of [sku, barcode].filter(Boolean) as string[]) {
          if (activeCodes.has(code.toLowerCase())) throw new HttpError(409, `SKU/barcode ${code} is already active on another product`, 'DUPLICATE_CODE');
        }
        const batchId = `batch-${randomUUID()}`;
        batch = { id: batchId, productId, productName: current.name, sku, barcode, quantityReceived: quantity, quantityRemaining: quantity, unitCost, sellingPrice, expiryDate, supplier: text(body.supplier) || current.supplier, supplierPhone: text(body.supplierPhone) || current.supplierPhone, invoiceNumber: text(body.invoiceNumber), receivedAt: now, status: 'active' };
        const weightedCost = computeWeightedAverageUnitCost(
          beforeQty,
          beforeCost,
          quantity,
          unitCost
        );
        if (weightedCost <= 0) {
          throw new HttpError(
            409,
            'Existing inventory cost data is invalid; the receipt was not posted',
            'INVALID_INVENTORY_COST'
          );
        }
        costing = {
          method: 'moving-weighted-average',
          previousQuantity: beforeQty,
          previousUnitCost: beforeCost,
          receivedQuantity: quantity,
          receivedUnitCost: unitCost,
          resultingQuantity: beforeQty + quantity,
          resultingUnitCost: weightedCost,
        };
        const skuAliases = [...currentSkuAliases.filter((alias) => alias.code.toLowerCase() !== sku.toLowerCase()), ...(sku === current.sku ? [] : [{ code: sku, kind: 'sku' as const, batchId, active: true, addedAt: now }])];
        const barcodeAliases = [...currentBarcodeAliases.filter((alias) => alias.code.toLowerCase() !== String(barcode || '').toLowerCase()), ...(barcode && barcode !== current.barcode ? [{ code: barcode, kind: 'barcode' as const, batchId, active: true, addedAt: now }] : [])];
        updated = { ...current, currentQty: beforeQty + quantity, unitCost: weightedCost, sellingPrice, expiryDate, skuAliases, barcodeAliases, lastRestocked: now.slice(0, 10), stockStatus: computeStockStatus(beforeQty + quantity, current.reorderLevel, expiryDate), updatedAt: now };
        quantityDelta = quantity; reason = 'Stock received';
      } else {
        const quantity = positive(body.quantity, 'Return quantity');
        const batchId = text(body.batchId);
        const selected = batches.find((candidate) => candidate.id === batchId && candidate.status === 'active');
        if (!selected) throw new HttpError(400, 'Select an active stock batch', 'BATCH_REQUIRED');
        if (quantity > selected.quantityRemaining) throw new HttpError(409, 'Return quantity exceeds remaining batch stock', 'INSUFFICIENT_STOCK');
        if (quantity > beforeQty) throw new HttpError(409, 'Return quantity exceeds available stock', 'INSUFFICIENT_STOCK');
        const afterQty = beforeQty - quantity;
        const afterValue = beforeValue - quantity * selected.unitCost;
        const weightedCost = afterQty > 0 ? Math.max(0, afterValue / afterQty) : 0;
        selected.quantityRemaining -= quantity;
        selected.status = selected.quantityRemaining === 0 ? 'returned' : 'active';
        batch = selected;
        const skuAliases = aliasList(current.skuAliases, 'sku').map((alias) => alias.batchId === batchId && selected.quantityRemaining === 0 ? { ...alias, active: false, inactivatedAt: now } : alias);
        const barcodeAliases = aliasList(current.barcodeAliases, 'barcode').map((alias) => alias.batchId === batchId && selected.quantityRemaining === 0 ? { ...alias, active: false, inactivatedAt: now } : alias);
        updated = { ...current, currentQty: afterQty, unitCost: weightedCost, skuAliases, barcodeAliases, stockStatus: computeStockStatus(afterQty, current.reorderLevel, current.expiryDate), updatedAt: now };
        quantityDelta = -quantity; reason = text(body.reason) || 'Stock returned';
      }
      await client.query(`INSERT INTO pos_tenant_records (tenant_id, store_name, record_id, data) VALUES ($1, 'stockBatches', $2, $3::jsonb) ON CONFLICT (tenant_id, store_name, record_id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`, [auth.tenantId, batch.id, JSON.stringify(batch)]);
      // Keep the canonical inventory record and its branch/index projection in
      // the same transaction. A branch operation must never overwrite the
      // main-store balance.
      if (branch === 'Main Store') {
        await client.query(
          `INSERT INTO pos_tenant_records (tenant_id, store_name, record_id, data)
           VALUES ($1, 'inventory', $2, $3::jsonb)
           ON CONFLICT (tenant_id, store_name, record_id) DO UPDATE SET
             data = EXCLUDED.data,
             version = pos_tenant_records.version + 1,
             updated_at = now()`,
          [auth.tenantId, productId, JSON.stringify(updated)]
        );
        await upsertTenantInventoryIndex(client, auth.tenantId, updated as unknown as Record<string, unknown> & { id: string });
      } else {
        await client.query(
          `UPDATE pos_branch_inventory
           SET current_qty = $1, unit_cost = $2, selling_price = $3, data = $4::jsonb,
               version = version + 1, updated_at = now()
           WHERE tenant_id = $5 AND branch = $6 AND inventory_item_id = $7`,
          [updated.currentQty, updated.unitCost, updated.sellingPrice, JSON.stringify(updated), auth.tenantId, branch, productId]
        );
      }
      const movement: StockMovement = { id: `move-${randomUUID()}`, operationId, inventoryItemId: productId, branch, productName: current.name, sku: batch.sku, barcode: batch.barcode, batchLot: current.batchLot, type: action === 'receive' ? 'receive' : 'return', quantityDelta, quantityBefore: beforeQty, quantityAfter: updated.currentQty, unitCost: batch.unitCost, unitPrice: batch.sellingPrice, referenceId: batch.id, referenceLabel: action === 'receive' ? 'Stock receipt' : 'Supplier return', reason: notes ? `${reason} — ${notes}` : reason, batchId: batch.id, supplier: batch.supplier, supplierPhone: batch.supplierPhone, invoiceNumber: batch.invoiceNumber, valueBefore: beforeValue, valueAfter: updated.currentQty * updated.unitCost, createdAt: now, createdBy: auth.user.name, syncStatus: 'synced' };
      await client.query(`INSERT INTO pos_tenant_records (tenant_id, store_name, record_id, data) VALUES ($1, 'stockMovements', $2, $3::jsonb) ON CONFLICT (tenant_id, store_name, record_id) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`, [auth.tenantId, movement.id, JSON.stringify(movement)]);
      await client.query(`INSERT INTO pos_audit_log (tenant_id, user_id, action, entity_type, entity_id, operation_id, metadata) VALUES ($1, $2, $3, 'inventory', $4, $5, $6::jsonb)`, [auth.tenantId, auth.user.id, action === 'receive' ? 'stock.received' : 'stock.returned', productId, operationId, JSON.stringify({ beforeQty, beforeCost, afterQty: updated.currentQty, afterCost: updated.unitCost, beforeValue, afterValue: updated.currentQty * updated.unitCost, costing, batch, movement, notes: text(body.notes), sku: batch.sku, barcode: batch.barcode })]);
      const responseBody = { inventory: updated, batch, movement };
      await client.query(
        `UPDATE pos_idempotency_keys
         SET response_status = 200, response_body = $3::jsonb, completed_at = now()
         WHERE tenant_id = $1 AND idempotency_key = $2`,
        [auth.tenantId, idempotencyKey, JSON.stringify(responseBody)]
      );
      await client.query('COMMIT');
      return NextResponse.json(responseBody);
    } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
  } catch (error) { return errorResponse(error); }
}
