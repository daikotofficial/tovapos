import { NextRequest, NextResponse } from 'next/server';
import { getPosPool } from '@/lib/server/pos-db';
import { normalizePhoneForLogin } from '@/lib/server/login-identifier';
import { getSubscriptionPlan } from '@/lib/pos/subscription';
import type { Permission } from '@/lib/pos/types';
import { hashPasswordServer, passwordStrengthError } from '@/lib/server/password';
import {
  assertPermission,
  assertWritePermission,
  isViewOnlyUser,
  assertAnyPermission,
  assertSameOrigin,
  assertTenantActive,
  assertTenantPlanPermission,
  errorResponse,
  HttpError,
  publicUser,
  requireAuth,
} from '@/lib/server/security';
import {
  upsertTenantExpenseIndex,
  upsertTenantInventoryIndex,
  upsertTenantSaleIndex,
} from '@/lib/server/tenant-indexes';
import type { AuthContext } from '@/lib/server/security';
import { ALL_PERMISSIONS } from '@/lib/server/roles';

export const dynamic = 'force-dynamic';

const STORE_NAMES = new Set([
  'inventory',
  'stockMovements',
  'sales',
  'users',
  'customers',
  'vendors',
  'expenses',
  'inputVat',
  'settings',
  'hospitalityServices',
  'hospitalityReservations',
  'hospitalityGuests',
]);

const STORE_ALIASES: Record<string, string> = {
  stockMovement: 'stockMovements',
  sale: 'sales',
  user: 'users',
  customer: 'customers',
  vendor: 'vendors',
  expense: 'expenses',
};

type PosRecord = Record<string, unknown> & { id?: unknown };
type InventoryCursor = { name: string; id: string };

// Sales are written to the indexed table for fast reporting, while older
// deployments and records created during sync can still exist only in the
// canonical tenant-records table. Reports must read both sources without
// double-counting records that have already been indexed.
const SALES_SOURCE_CTE = `
WITH sale_source_rows AS (
  SELECT tenant_id, id,
         coalesce(nullif(data->>'timestamp', '')::timestamptz, timestamp) AS timestamp,
         coalesce(nullif(data->>'cashier', ''), cashier) AS cashier,
         coalesce(nullif(lower(trim(data->>'status')), ''), nullif(lower(trim(status)), ''), 'completed') AS status,
         coalesce(nullif(data->>'grandTotal', '')::float8, grand_total) AS grand_total,
         coalesce(nullif(data->>'grossProfit', '')::float8, gross_profit) AS stored_gross_profit,
         coalesce(nullif(data->>'amountDue', '')::float8, amount_due) AS amount_due,
         coalesce(nullif(data->>'taxAmount', '')::float8, tax_amount) AS tax_amount,
         coalesce(nullif(data->>'paymentMethod', ''), payment_method) AS payment_method,
         data
  FROM pos_tenant_sales
  WHERE tenant_id = $1
  UNION ALL
  SELECT records.tenant_id, records.record_id AS id,
         (records.data->>'timestamp')::timestamptz AS timestamp,
         coalesce(records.data->>'cashier', '') AS cashier,
         coalesce(nullif(lower(trim(records.data->>'status')), ''), 'completed') AS status,
         coalesce(nullif(records.data->>'grandTotal', '')::float8, 0) AS grand_total,
         coalesce(nullif(records.data->>'grossProfit', '')::float8, 0) AS stored_gross_profit,
         coalesce(nullif(records.data->>'amountDue', '')::float8, 0) AS amount_due,
         coalesce(nullif(records.data->>'taxAmount', '')::float8, 0) AS tax_amount,
         coalesce(records.data->>'paymentMethod', '') AS payment_method,
         records.data
  FROM pos_tenant_records records
  WHERE records.tenant_id = $1
    AND records.store_name = 'sales'
    AND NOT EXISTS (
      SELECT 1
      FROM pos_tenant_sales indexed
      WHERE indexed.tenant_id = records.tenant_id
        AND indexed.id = records.record_id
    )
), sale_rows AS (
  SELECT source.*,
         coalesce((
           SELECT sum(
             coalesce(
               nullif(item->>'lineTotal', '')::numeric,
               coalesce(nullif(item->>'unitPrice', '')::numeric, 0)
                 * coalesce(nullif(item->>'quantity', '')::numeric, 0)
                 * (1 - coalesce(nullif(item->>'discount', '')::numeric, 0) / 100)
             )
             - CASE WHEN lower(coalesce(item->>'taxMode', '')) = 'inclusive'
                    THEN coalesce(nullif(item->>'taxAmount', '')::numeric, 0)
                    ELSE 0 END
             - coalesce(nullif(item->>'unitCost', '')::numeric, 0)
                 * coalesce(nullif(item->>'quantity', '')::numeric, 0)
           )
           FROM jsonb_array_elements(
             CASE WHEN jsonb_typeof(source.data->'items') = 'array'
                  THEN source.data->'items' ELSE '[]'::jsonb END
           ) AS item
         ), source.stored_gross_profit)::float8 AS gross_profit
  FROM sale_source_rows source
)`;

const SALE_ITEM_QTY_SQL = `coalesce(nullif(item->>'quantity', '')::numeric, 0)`;
const SALE_ITEM_UNITS_PER_SALE_SQL = `greatest(coalesce(nullif(item->>'unitsPerSale', '')::numeric, 1), 1)`;
const SALE_ITEM_NET_REVENUE_SQL = `(
  coalesce(
    nullif(item->>'lineTotal', '')::numeric,
    coalesce(nullif(item->>'unitPrice', '')::numeric, 0)
      * ${SALE_ITEM_QTY_SQL}
      * (1 - coalesce(nullif(item->>'discount', '')::numeric, 0) / 100)
  )
  - CASE WHEN lower(coalesce(item->>'taxMode', '')) = 'inclusive'
         THEN coalesce(nullif(item->>'taxAmount', '')::numeric, 0)
         ELSE 0 END
)`;
const SALE_ITEM_COST_SQL = `coalesce(nullif(item->>'unitCost', '')::numeric, 0) * ${SALE_ITEM_QTY_SQL}`;
const SALE_ITEM_PROFIT_SQL = `(${SALE_ITEM_NET_REVENUE_SQL} - ${SALE_ITEM_COST_SQL})`;

const READ_PERMISSIONS: Partial<Record<string, Permission[]>> = {
  inventory: [
    'view-only',
    'inventory',
    'add-product',
    'edit-product',
    'adjust-stock',
    'stock-management',
    'delete-product',
    'checkout',
    'reports',
  ],
  stockMovements: ['view-only', 'inventory', 'stock-management', 'reports'],
  users: ['users'],
  customers: ['view-only', 'customers', 'checkout', 'reports'],
  vendors: ['view-only', 'vendors', 'inventory', 'reports'],
  expenses: ['view-only', 'expenses', 'reports'],
  inputVat: ['view-only', 'manage-tax', 'reports'],
  hospitalityServices: ['view-only', 'checkout', 'customers'],
  hospitalityReservations: ['view-only', 'checkout', 'customers'],
  hospitalityGuests: ['view-only', 'checkout', 'customers'],
};

const WRITE_PERMISSIONS: Partial<Record<string, Permission>> = {
  inventory: 'adjust-stock',
  stockMovements: 'adjust-stock',
  sales: 'checkout',
  users: 'users',
  customers: 'customers',
  vendors: 'vendors',
  expenses: 'expenses',
  inputVat: 'manage-tax',
  settings: 'settings',
  hospitalityServices: 'checkout',
  hospitalityReservations: 'checkout',
  hospitalityGuests: 'checkout',
};

function getStoreName(request: NextRequest): string {
  const requestedName = request.nextUrl.searchParams.get('store') ?? '';
  const storeName = STORE_ALIASES[requestedName] ?? requestedName;
  if (!STORE_NAMES.has(storeName)) {
    throw new HttpError(
      400,
      `Unknown POS store: ${requestedName || 'missing store name'}`,
      'UNKNOWN_STORE'
    );
  }
  return storeName;
}

async function assertRetailOnlyFeature(auth: AuthContext, storeName: string): Promise<void> {
  if (storeName !== 'inputVat') return;
  const result = await getPosPool().query(
    `SELECT data->>'businessMode' AS business_mode
     FROM pos_tenant_records
     WHERE tenant_id = $1 AND store_name = 'settings' AND record_id = 'settings'`,
    [auth.tenantId]
  );
  if (result.rows[0]?.business_mode === 'hospitality') {
    throw new HttpError(
      403,
      'Input VAT Register is available only for Retail / Product businesses',
      'RETAIL_FEATURE_ONLY'
    );
  }
}

function prepareRecordForStorage(record: PosRecord): PosRecord {
  const { _expectedUpdatedAt, ...storedRecord } = record;
  return storedRecord;
}

function encodeCursor(cursor: InventoryCursor): string {
  return Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url');
}

function decodeCursor(value: string | null): InventoryCursor | null {
  if (!value) return null;

  try {
    const decoded = JSON.parse(Buffer.from(value, 'base64url').toString('utf8')) as unknown;
    if (
      decoded &&
      typeof decoded === 'object' &&
      typeof (decoded as InventoryCursor).name === 'string' &&
      typeof (decoded as InventoryCursor).id === 'string'
    ) {
      return decoded as InventoryCursor;
    }
  } catch {
    return null;
  }

  return null;
}

function clampLimit(value: string | null): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 100;
  return Math.max(1, Math.min(500, Math.floor(parsed)));
}

function clampOffset(value: string | null): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return 0;
  return Math.max(0, Math.floor(parsed));
}

function authAllows(auth: AuthContext, permission: Permission): boolean {
  return (
    auth.user.role === 'owner' ||
    auth.user.role === 'super-admin' ||
    auth.user.permissions.includes(permission)
  );
}

/**
 * Report permission is an accounting read boundary, not a partial-data flag.
 * A report reader must receive the same report figures as an owner or the
 * report becomes misleading (for example, zero cost would inflate profit).
 * Mutation endpoints continue to use assertWritePermission independently.
 */
function hasCompleteReportReadAccess(auth: AuthContext): boolean {
  // A view-only account is deliberately allowed into the Reports workspace by
  // the shared permission boundary. It must therefore receive the complete,
  // tenant-scoped report data and cashier directory; otherwise the UI can open
  // Reports but silently degrades to the signed-in cashier and false zeroes.
  return isViewOnlyUser(auth) || authAllows(auth, 'reports');
}

function authAllowsReportFinancials(auth: AuthContext, permission: Permission): boolean {
  return hasCompleteReportReadAccess(auth) || authAllows(auth, permission);
}

function reportSafeSettings(data: Record<string, unknown>): Record<string, unknown> {
  const reportFields = [
    'id',
    'businessName',
    'businessMode',
    'activeBusinessMode',
    'currency',
    'taxName',
    'taxNumber',
    'taxRate',
    'taxRates',
    'taxMode',
    'subscriptionPlanId',
    'subscriptionStatus',
    'subscriptionRenewsAt',
    'expiryAlertDays',
    'paymentMethods',
    'updatedAt',
  ];
  return Object.fromEntries(
    reportFields.flatMap((field) => (field in data ? [[field, data[field]]] : []))
  );
}

function protectSaleFinancials(data: Record<string, unknown>, auth: AuthContext) {
  if (authAllowsReportFinancials(auth, 'view-cost-price')) return data;
  const items = Array.isArray(data.items)
    ? data.items.map((item) => (item && typeof item === 'object' ? { ...item, unitCost: 0 } : item))
    : data.items;
  return { ...data, items };
}

function protectInventoryFinancials(data: Record<string, unknown>, auth: AuthContext) {
  const packPrice = Number(String(data.packPrice ?? '').replace(/,/g, ''));
  const packQuantity = Number(String(data.packQuantity ?? '').replace(/,/g, ''));
  const hasPackPricing = packPrice > 0 && Number.isInteger(packQuantity) && packQuantity >= 1;
  const normalized: Record<string, unknown> = {
    ...data,
    packPricingEnabled: hasPackPricing,
    packPrice: hasPackPricing ? packPrice : undefined,
    packQuantity: hasPackPricing ? packQuantity : undefined,
  };
  if (authAllowsReportFinancials(auth, 'view-cost-price')) return normalized;
  const { unitCost: _unitCost, profitMargin: _profitMargin, ...safe } = normalized;
  return { ...safe, unitCost: 0, profitMargin: 0 };
}

async function getInventoryMetrics(request: NextRequest, auth: AuthContext) {
  const params = request.nextUrl.searchParams;
  const expiryAlertDays = Math.max(
    0,
    Math.min(3650, Math.floor(Number(request.nextUrl.searchParams.get('expiryAlertDays')) || 30))
  );
  const values: unknown[] = [
    auth.tenantId,
    auth.user.branch?.trim() || 'Main Store',
    expiryAlertDays,
  ];
  const where: string[] = ['inventory.tenant_id = $1', "inventory.product_status = 'active'"];
  const q = params.get('q')?.trim();
  if (q) {
    values.push(q);
    const index = values.length;
    where.push(`(
      lower(inventory.name) LIKE '%' || lower($${index}) || '%'
      OR lower(inventory.generic_name) LIKE '%' || lower($${index}) || '%'
      OR lower(inventory.sku) LIKE lower($${index}) || '%'
      OR lower(coalesce(inventory.barcode, '')) LIKE lower($${index}) || '%'
      OR lower(inventory.batch_lot) LIKE '%' || lower($${index}) || '%'
    )`);
  }
  const category = params.get('category');
  if (category && category !== 'all') {
    values.push(category);
    where.push(`inventory.category = $${values.length}`);
  }
  const supplier = params.get('supplier');
  if (supplier && supplier !== 'all') {
    values.push(supplier);
    where.push(`inventory.supplier = $${values.length}`);
  }
  const status = params.get('status');
  if (status && status !== 'all') {
    if (status === 'low-stock') where.push("inventory.stock_status IN ('low', 'critical')");
    else if (status === 'alerts')
      where.push(
        "(inventory.stock_status IN ('low', 'critical', 'out', 'expired') OR (inventory.expiry_date >= current_date AND inventory.expiry_date <= current_date + ($3::int * interval '1 day')))"
      );
    else if (status === 'expiring-soon')
      where.push(
        "(inventory.expiry_date >= current_date AND inventory.expiry_date <= current_date + ($3::int * interval '1 day'))"
      );
    else {
      values.push(status);
      where.push(`inventory.stock_status = $${values.length}`);
    }
  }
  const result = await getPosPool().query(
    `
    WITH movement_ledger AS (
      SELECT
        data->>'inventoryItemId' AS inventory_item_id,
        (array_agg(NULLIF(data->>'quantityBefore', '')::float8
          ORDER BY data->>'createdAt' ASC, record_id ASC))[1]
          + coalesce(sum(NULLIF(data->>'quantityDelta', '')::float8), 0) AS ledger_qty
      FROM pos_tenant_records
      WHERE tenant_id = $1
        AND store_name = 'stockMovements'
        AND (
          ($2 = 'Main Store' AND (NOT data ? 'branch' OR data->>'branch' = 'Main Store'))
          OR ($2 <> 'Main Store' AND data->>'branch' = $2)
        )
      GROUP BY data->>'inventoryItemId'
    ), inventory_scope AS (
      SELECT
        inventory.*,
        coalesce(
          movement_ledger.ledger_qty,
          CASE
            WHEN $2 = 'Main Store' THEN coalesce(branch.current_qty, inventory.current_qty)
            ELSE coalesce(branch.current_qty, 0)
          END
        ) AS effective_qty,
        coalesce(branch.unit_cost, inventory.unit_cost) AS effective_unit_cost,
        coalesce(branch.selling_price, inventory.selling_price) AS effective_selling_price
      FROM pos_tenant_inventory inventory
      LEFT JOIN pos_branch_inventory branch
        ON branch.tenant_id = inventory.tenant_id
       AND branch.inventory_item_id = inventory.id
       AND branch.branch = $2
      LEFT JOIN movement_ledger
        ON movement_ledger.inventory_item_id = inventory.id
    )
    SELECT
      count(*)::bigint AS total_products,
      coalesce(sum(inventory.effective_qty), 0)::float8 AS total_units,
      count(*) FILTER (WHERE inventory.stock_status IN ('low', 'critical'))::bigint AS low_stock,
      count(*) FILTER (WHERE inventory.stock_status = 'critical')::bigint AS critical_stock,
      count(*) FILTER (WHERE inventory.stock_status = 'out')::bigint AS out_of_stock,
      count(*) FILTER (WHERE inventory.stock_status = 'expired' OR inventory.expiry_date < current_date)::bigint AS expired,
      count(*) FILTER (
        WHERE inventory.expiry_date >= current_date
          AND inventory.expiry_date <= current_date + ($3::int * interval '1 day')
      )::bigint AS expiring_soon,
      coalesce(sum(inventory.effective_qty * inventory.effective_unit_cost), 0)::float8 AS total_value,
      coalesce(sum(inventory.effective_qty * (inventory.effective_selling_price - inventory.effective_unit_cost)), 0)::float8 AS potential_profit
    FROM inventory_scope inventory
    WHERE ${where.join(' AND ')}
    `,
    values
  );
  const row = result.rows[0] ?? {};

  return NextResponse.json({
    totalProducts: Number(row.total_products ?? 0),
    totalUnits: Number(row.total_units ?? 0),
    lowStock: Number(row.low_stock ?? 0),
    criticalStock: Number(row.critical_stock ?? 0),
    outOfStock: Number(row.out_of_stock ?? 0),
    expired: Number(row.expired ?? 0),
    expiringSoon: Number(row.expiring_soon ?? 0),
    totalValue: authAllowsReportFinancials(auth, 'view-cost-price')
      ? Number(row.total_value ?? 0)
      : 0,
    potentialProfit: authAllowsReportFinancials(auth, 'view-profit')
      ? Number(row.potential_profit ?? 0)
      : 0,
  });
}

async function overlayBranchInventory(
  auth: AuthContext,
  rows: Record<string, unknown>[]
): Promise<Record<string, unknown>[]> {
  if (!rows.length) return rows;
  const branch = auth.user.branch?.trim() || 'Main Store';
  const branchScoped = branch !== 'Main Store';
  const ids = rows.map((row) => String(row.id ?? row.inventoryItemId ?? '')).filter(Boolean);
  const result = await getPosPool().query(
    `SELECT inventory_item_id, current_qty, unit_cost, selling_price, data
     FROM pos_branch_inventory
     WHERE tenant_id=$1 AND branch=$2 AND inventory_item_id = ANY($3::text[])`,
    [auth.tenantId, branch, ids]
  );
  const byId = new Map(result.rows.map((row) => [String(row.inventory_item_id), row]));
  return rows.map((data) => {
    const branchRow = byId.get(String(data.id ?? data.inventoryItemId ?? ''));
    if (!branchRow) {
      if (!branchScoped) return data;
      return {
        ...data,
        currentQty: 0,
      };
    }
    return {
      ...data,
      ...(branchRow.data as Record<string, unknown>),
      currentQty: Number(branchRow.current_qty),
      unitCost: Number(branchRow.unit_cost),
      sellingPrice: Number(branchRow.selling_price),
    };
  });
}

function movementLedgerQuantity(rows: Array<{ data: Record<string, unknown> }>): number | null {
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

async function overlayMovementLedger(
  auth: AuthContext,
  rows: Record<string, unknown>[]
): Promise<Record<string, unknown>[]> {
  if (!rows.length) return rows;
  const branch = auth.user.branch?.trim() || 'Main Store';
  const ids = rows.map((row) => String(row.id ?? '')).filter(Boolean);
  const result = await getPosPool().query(
    `SELECT data
     FROM pos_tenant_records
     WHERE tenant_id = $1
       AND store_name = 'stockMovements'
       AND data->>'inventoryItemId' = ANY($2::text[])
       AND (
         ($3 = 'Main Store' AND (NOT data ? 'branch' OR data->>'branch' = 'Main Store'))
         OR ($3 <> 'Main Store' AND data->>'branch' = $3)
       )
     ORDER BY data->>'createdAt' ASC, record_id ASC`,
    [auth.tenantId, ids, branch]
  );
  const byProduct = new Map<string, Array<{ data: Record<string, unknown> }>>();
  for (const row of result.rows) {
    const data = row.data as Record<string, unknown>;
    const productId = String(data.inventoryItemId ?? '');
    if (!productId) continue;
    const movements = byProduct.get(productId) ?? [];
    movements.push({ data });
    byProduct.set(productId, movements);
  }
  return rows.map((row) => {
    const quantity = movementLedgerQuantity(byProduct.get(String(row.id ?? '')) ?? []);
    return quantity === null ? row : { ...row, currentQty: quantity };
  });
}

async function overlayInventoryBalances(
  auth: AuthContext,
  rows: Record<string, unknown>[]
): Promise<Record<string, unknown>[]> {
  return overlayBranchInventory(auth, await overlayMovementLedger(auth, rows));
}

function appendDateRange(
  params: URLSearchParams,
  column: string,
  values: unknown[],
  where: string[],
  dateCast = false
): void {
  const from = params.get('from');
  const to = params.get('to');
  const localDateTimePattern = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}))?)?$/;
  const parseBoundary = (value: string | null) => {
    if (!value) return null;
    const match = value.match(localDateTimePattern);
    if (!match) return null;
    const [, yearText, monthText, dayText, hourText, minuteText, secondText] = match;
    const year = Number(yearText);
    const month = Number(monthText);
    const day = Number(dayText);
    const hour = Number(hourText ?? 0);
    const minute = Number(minuteText ?? 0);
    const second = Number(secondText ?? 0);
    const parsed = new Date(Date.UTC(year, month - 1, day));
    if (
      parsed.getUTCFullYear() === year &&
      parsed.getUTCMonth() === month - 1 &&
      parsed.getUTCDate() === day &&
      hour >= 0 &&
      hour <= 23 &&
      minute >= 0 &&
      minute <= 59 &&
      second >= 0 &&
      second <= 59
    ) {
      return {
        dateOnly: !hourText,
        normalized: `${yearText}-${monthText}-${dayText}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:${String(second).padStart(2, '0')}`,
      };
    }
    return null;
  };
  const fromBoundary = parseBoundary(from);
  const toBoundary = parseBoundary(to);
  const comparableBoundary = (boundary: NonNullable<typeof fromBoundary>, end: boolean) => {
    if (!boundary.dateOnly || !end) return boundary.normalized;
    const date = new Date(`${boundary.normalized.slice(0, 10)}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + 1);
    return `${date.toISOString().slice(0, 10)}T00:00:00`;
  };

  if (
    (from && !fromBoundary) ||
    (to && !toBoundary) ||
    (fromBoundary &&
      toBoundary &&
      comparableBoundary(fromBoundary, false) >= comparableBoundary(toBoundary, true))
  ) {
    throw new HttpError(400, 'Invalid report date range', 'VALIDATION_ERROR');
  }

  // Report days are business-calendar days, not UTC days. Convert the selected
  // boundaries to instants in the POS timezone while keeping the timestamp
  // column bare so PostgreSQL can still use its indexes.
  const reportTimezone = process.env.POS_TIMEZONE ?? 'Africa/Lagos';
  if (from) {
    values.push(from);
    const dateParam = `$${values.length}`;
    if (dateCast) {
      where.push(`${column} >= ${dateParam}::date`);
    } else if (fromBoundary?.dateOnly) {
      values.push(reportTimezone);
      where.push(`${column} >= (${dateParam}::date::timestamp AT TIME ZONE $${values.length})`);
    } else {
      values.push(reportTimezone);
      where.push(`${column} >= (${dateParam}::timestamp AT TIME ZONE $${values.length})`);
    }
  }
  if (to) {
    values.push(to);
    const dateParam = `$${values.length}`;
    if (dateCast) {
      where.push(`${column} <= ${dateParam}::date`);
    } else if (toBoundary?.dateOnly) {
      values.push(reportTimezone);
      where.push(
        `${column} < ((${dateParam}::date + 1)::timestamp AT TIME ZONE $${values.length})`
      );
    } else {
      values.push(reportTimezone);
      where.push(`${column} < (${dateParam}::timestamp AT TIME ZONE $${values.length})`);
    }
  }
}

async function getReportRows(request: NextRequest, auth: AuthContext) {
  assertPermission(auth, 'reports');
  const params = request.nextUrl.searchParams;
  const productId = params.get('productId')?.trim() ?? '';
  const report = params.get('report') ?? 'sales';
  const limit = clampLimit(params.get('limit'));
  const offset = clampOffset(params.get('offset'));
  const cashierId = params.get('cashierId')?.trim();
  const cashierName = params.get('cashierName')?.trim();
  if ((cashierId?.length ?? 0) > 200 || (cashierName?.length ?? 0) > 200) {
    throw new HttpError(400, 'Cashier filter is invalid', 'VALIDATION_ERROR');
  }
  const values: unknown[] = [auth.tenantId];
  const where: string[] = ['tenant_id = $1'];

  if (report === 'inventory') {
    values.push(limit, offset);
    const result = await getPosPool().query(
      `SELECT data
       FROM pos_tenant_inventory
       WHERE tenant_id = $1 AND product_status = 'active'
       ORDER BY lower(name) ASC, id ASC
       LIMIT $2 OFFSET $3`,
      values
    );
    const rows = await overlayInventoryBalances(
      auth,
      result.rows.map((row) => row.data as Record<string, unknown>)
    );
    return NextResponse.json({
      rows: rows.map((row) => protectInventoryFinancials(row, auth)),
      limit,
      offset,
    });
  }

  if (report === 'suppliers') {
    values.push(limit, offset);
    const result = await getPosPool().query(
      `SELECT data
       FROM pos_tenant_records
       WHERE tenant_id = $1 AND store_name = 'vendors'
       ORDER BY lower(data->>'name') ASC, record_id ASC
       LIMIT $2 OFFSET $3`,
      values
    );
    return NextResponse.json({
      rows: result.rows.map((row) => row.data),
      limit,
      offset,
    });
  }

  if (report === 'vat') {
    appendDateRange(params, 'timestamp', values, where);
    where.push("status = 'completed'");
    values.push(limit, offset);
    const result = await getPosPool().query(
      `WITH sale_rows AS (
         SELECT id, timestamp, status, data
         FROM pos_tenant_sales
         WHERE tenant_id = $1
         UNION ALL
         SELECT records.record_id AS id,
                (records.data->>'timestamp')::timestamptz AS timestamp,
                coalesce(records.data->>'status', 'completed') AS status,
                records.data
         FROM pos_tenant_records records
         WHERE records.tenant_id = $1
           AND records.store_name = 'sales'
           AND NOT EXISTS (
             SELECT 1
             FROM pos_tenant_sales indexed
             WHERE indexed.tenant_id = records.tenant_id
               AND indexed.id = records.record_id
           )
       )
       SELECT data
       FROM sale_rows
       WHERE ${where.slice(1).join(' AND ')}
       ORDER BY timestamp DESC, id DESC
       LIMIT $${values.length - 1} OFFSET $${values.length}`,
      values
    );
    return NextResponse.json({ rows: result.rows.map((row) => row.data), limit, offset });
  }

  if (report === 'sales-by-cashier') {
    appendDateRange(params, 'timestamp', values, where);
    where.push("status = 'completed'");
    if (cashierId) {
      values.push(cashierId);
      const cashierIdParam = `$${values.length}`;
      if (cashierName) {
        values.push(cashierName);
        const cashierNameParam = `$${values.length}`;
        where.push(`(
          data->>'cashierId' = ${cashierIdParam}
          OR (
            1 = (
              SELECT count(*)
              FROM pos_app_users report_user
              WHERE report_user.tenant_id = $1
                AND lower(regexp_replace(trim(report_user.name), '\\s+', ' ', 'g')) = lower(regexp_replace(trim(${cashierNameParam}), '\\s+', ' ', 'g'))
            )
            AND (
              lower(regexp_replace(trim(cashier), '\\s+', ' ', 'g')) = lower(regexp_replace(trim(${cashierNameParam}), '\\s+', ' ', 'g'))
              OR lower(regexp_replace(trim(data->>'cashier'), '\\s+', ' ', 'g')) = lower(regexp_replace(trim(${cashierNameParam}), '\\s+', ' ', 'g'))
            )
          )
        )`);
      } else {
        where.push(`data->>'cashierId' = ${cashierIdParam}`);
      }
    }
    values.push(limit, offset);
    const result = await getPosPool().query(
      `
      ${SALES_SOURCE_CTE}
      SELECT
        COALESCE(NULLIF(data->>'cashierId', ''), 'name:' || cashier) AS "cashierId",
        cashier,
        count(*)::bigint AS transactions,
        coalesce(sum(gross_profit), 0)::float8 AS profit,
        coalesce(sum(grand_total), 0)::float8 AS revenue,
        coalesce(sum(CASE
          WHEN payment_method = 'cash' THEN grand_total
          WHEN payment_method = 'split' THEN coalesce((data->'paymentBreakdown'->>'cash')::float8, 0)
          ELSE 0
        END), 0)::float8 AS cash,
        coalesce(sum(CASE
          WHEN payment_method = 'card' THEN grand_total
          WHEN payment_method = 'split' THEN coalesce((data->'paymentBreakdown'->>'card')::float8, 0)
          ELSE 0
        END), 0)::float8 AS card,
        coalesce(sum(CASE
          WHEN payment_method = 'bank-transfer' THEN grand_total
          WHEN payment_method = 'split' THEN coalesce((data->'paymentBreakdown'->>'bank-transfer')::float8, 0)
          ELSE 0
        END), 0)::float8 AS transfer
      FROM sale_rows
      WHERE ${where.join(' AND ')}
      GROUP BY COALESCE(NULLIF(data->>'cashierId', ''), 'name:' || cashier), cashier
      ORDER BY revenue DESC, cashier ASC,
               COALESCE(NULLIF(data->>'cashierId', ''), 'name:' || cashier) ASC
      LIMIT $${values.length - 1} OFFSET $${values.length}
      `,
      values
    );
    return NextResponse.json({
      rows: result.rows.map((row) => ({
        ...row,
        transactions: Number(row.transactions ?? 0),
        revenue: Number(row.revenue ?? 0),
        cash: Number(row.cash ?? 0),
        card: Number(row.card ?? 0),
        transfer: Number(row.transfer ?? 0),
        profit: authAllowsReportFinancials(auth, 'view-profit') ? Number(row.profit ?? 0) : 0,
      })),
      limit,
      offset,
    });
  }

  if (report === 'sales-by-cashier-detail') {
    let resolvedCashierId = cashierId ?? '';
    let resolvedCashierName = cashierName ?? '';
    let cashierNameIsUnique = false;
    if (cashierId || cashierName) {
      const normalizedName = cashierName?.trim() ?? '';
      const directoryResult = await getPosPool().query(
        `SELECT id, name
         FROM pos_app_users
         WHERE tenant_id = $1
           AND (
             id = $2
             OR (
               $3 <> ''
               AND lower(regexp_replace(trim(name), '\\s+', ' ', 'g')) =
                   lower(regexp_replace(trim($3), '\\s+', ' ', 'g'))
             )
           )
         ORDER BY CASE WHEN id = $2 THEN 0 ELSE 1 END, id`,
        [auth.tenantId, cashierId ?? '', normalizedName]
      );
      const exactDirectoryUser = directoryResult.rows.find((row) => row.id === cashierId);
      const directoryUser =
        exactDirectoryUser ??
        (directoryResult.rows.length === 1 ? directoryResult.rows[0] : undefined);
      if (directoryUser) {
        resolvedCashierId = String(directoryUser.id);
        resolvedCashierName = String(directoryUser.name);
        const normalizedDirectoryName = resolvedCashierName
          .trim()
          .replace(/\s+/g, ' ')
          .toLowerCase();
        cashierNameIsUnique =
          directoryResult.rows.filter(
            (row) =>
              String(row.name).trim().replace(/\s+/g, ' ').toLowerCase() === normalizedDirectoryName
          ).length === 1;
      }
    }

    const detailValues: unknown[] = [auth.tenantId];
    const detailWhere: string[] = [
      'tenant_id = $1',
      "coalesce(nullif(lower(trim(data->>'status')), ''), nullif(lower(trim(status)), ''), 'completed') = 'completed'",
    ];
    // My Sales History is the proven canonical source for cashier transactions.
    // Query that same indexed table here so the cross-cashier report cannot
    // disagree with the cashier's own history because of a second data source.
    appendDateRange(params, 'timestamp', detailValues, detailWhere);
    const periodWhere = [...detailWhere];
    const periodValues = [...detailValues];
    if (resolvedCashierId || resolvedCashierName) {
      detailValues.push(resolvedCashierId);
      const detailCashierIdParam = `$${detailValues.length}`;
      if (resolvedCashierName && cashierNameIsUnique) {
        detailValues.push(resolvedCashierName);
        const detailCashierNameParam = `$${detailValues.length}`;
        detailWhere.push(`(
          data->>'cashierId' = ${detailCashierIdParam}
          OR lower(regexp_replace(trim(cashier), '\\s+', ' ', 'g')) = lower(regexp_replace(trim(${detailCashierNameParam}), '\\s+', ' ', 'g'))
          OR lower(regexp_replace(trim(data->>'cashier'), '\\s+', ' ', 'g')) = lower(regexp_replace(trim(${detailCashierNameParam}), '\\s+', ' ', 'g'))
        )`);
      } else {
        detailWhere.push(`data->>'cashierId' = ${detailCashierIdParam}`);
      }
    }

    const completedPeriodResult = await getPosPool().query(
      `SELECT count(*)::bigint AS count
       FROM pos_tenant_sales
       WHERE ${periodWhere.join(' AND ')}`,
      periodValues
    );
    const matchedCountResult = await getPosPool().query(
      `SELECT count(*)::bigint AS count
       FROM pos_tenant_sales
       WHERE ${detailWhere.join(' AND ')}`,
      detailValues
    );

    const allTimeValues: unknown[] = [auth.tenantId];
    const allTimeWhere = [
      'tenant_id = $1',
      "coalesce(nullif(lower(trim(data->>'status')), ''), nullif(lower(trim(status)), ''), 'completed') = 'completed'",
    ];
    if (resolvedCashierId || resolvedCashierName) {
      allTimeValues.push(resolvedCashierId);
      const allTimeCashierIdParam = `$${allTimeValues.length}`;
      if (resolvedCashierName && cashierNameIsUnique) {
        allTimeValues.push(resolvedCashierName);
        const allTimeCashierNameParam = `$${allTimeValues.length}`;
        allTimeWhere.push(`(
          data->>'cashierId' = ${allTimeCashierIdParam}
          OR lower(regexp_replace(trim(cashier), '\\s+', ' ', 'g')) = lower(regexp_replace(trim(${allTimeCashierNameParam}), '\\s+', ' ', 'g'))
          OR lower(regexp_replace(trim(data->>'cashier'), '\\s+', ' ', 'g')) = lower(regexp_replace(trim(${allTimeCashierNameParam}), '\\s+', ' ', 'g'))
        )`);
      } else {
        allTimeWhere.push(`data->>'cashierId' = ${allTimeCashierIdParam}`);
      }
    }
    const cashierAllTimeResult = await getPosPool().query(
      `SELECT count(*)::bigint AS count
       FROM pos_tenant_sales
       WHERE ${allTimeWhere.join(' AND ')}`,
      allTimeValues
    );

    detailValues.push(limit, offset);
    const detailResult = await getPosPool().query(
      `SELECT data
       FROM pos_tenant_sales
       WHERE ${detailWhere.join(' AND ')}
       ORDER BY timestamp DESC, id DESC
       LIMIT $${detailValues.length - 1} OFFSET $${detailValues.length}`,
      detailValues
    );
    return NextResponse.json({
      rows: detailResult.rows.map((row) => protectSaleFinancials(row.data, auth)),
      limit,
      offset,
      diagnostics: {
        completedSalesInPeriod: Number(completedPeriodResult.rows[0]?.count ?? 0),
        cashierCompletedSalesAllTime: Number(cashierAllTimeResult.rows[0]?.count ?? 0),
        matchedCompletedSales: Number(matchedCountResult.rows[0]?.count ?? 0),
        resolvedCashierId,
        resolvedCashierName,
      },
    });
  }

  if (
    report === 'sales' ||
    report === 'credit-sales' ||
    report === 'refunds' ||
    report === 'voided'
  ) {
    appendDateRange(params, 'timestamp', values, where);
    if (report === 'sales') where.push("status = 'completed'");
    if (report === 'credit-sales') {
      where.push("status = 'completed'");
      where.push("(payment_method = 'credit' OR amount_due > 0)");
    }
    if (report === 'refunds') where.push("status = 'refunded'");
    if (report === 'voided') where.push("status = 'voided'");
    values.push(limit, offset);
    const result = await getPosPool().query(
      `
      ${SALES_SOURCE_CTE}
      SELECT data
      FROM sale_rows
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY timestamp DESC, id DESC
      LIMIT $${values.length - 1} OFFSET $${values.length}
      `,
      values
    );
    return NextResponse.json({
      rows: result.rows.map((row) => protectSaleFinancials(row.data, auth)),
      limit,
      offset,
    });
  }

  if (report === 'expenses') {
    appendDateRange(params, 'incurred_at', values, where, true);
    where.push("status = 'recorded'");
    values.push(limit, offset);
    const result = await getPosPool().query(
      `
      SELECT data
      FROM pos_tenant_expenses
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY incurred_at DESC, id DESC
      LIMIT $${values.length - 1} OFFSET $${values.length}
      `,
      values
    );
    return NextResponse.json({ rows: result.rows.map((row) => row.data), limit, offset });
  }

  if (report === 'audit') {
    appendDateRange(params, 'audit.created_at', values, where);
    const auditWhere = where.map((condition) =>
      condition === 'tenant_id = $1' ? 'audit.tenant_id = $1' : condition
    );
    values.push(limit, offset);
    const result = await getPosPool().query(
      `
      SELECT audit.id, audit.action, audit.entity_type AS "entityType",
             audit.entity_id AS "entityId", audit.operation_id AS "operationId",
             audit.user_id AS "userId",
             coalesce(actor.name, nullif(audit.after_data->>'userName', ''), audit.user_id) AS "userName",
             audit.created_at AS "createdAt"
      FROM pos_audit_log audit
      LEFT JOIN pos_app_users actor
        ON actor.tenant_id = audit.tenant_id AND actor.id = audit.user_id
      WHERE ${auditWhere.join(' AND ')}
      ORDER BY audit.created_at DESC, audit.id DESC
      LIMIT $${values.length - 1} OFFSET $${values.length}
      `,
      values
    );
    return NextResponse.json({ rows: result.rows, limit, offset });
  }

  if (report === 'input-vat') {
    appendDateRange(params, "(data->>'date')::date", values, where, true);
    where.push("store_name = 'inputVat'");
    where.push("coalesce(data->>'status', 'recorded') = 'recorded'");
    values.push(limit, offset);
    const result = await getPosPool().query(
      `
      SELECT data
      FROM pos_tenant_records
      WHERE ${where.join(' AND ')}
      ORDER BY data->>'date' DESC, record_id DESC
      LIMIT $${values.length - 1} OFFSET $${values.length}
      `,
      values
    );
    return NextResponse.json({ rows: result.rows.map((row) => row.data), limit, offset });
  }

  if (report === 'sales-shifts') {
    appendDateRange(params, "(shifts.data->>'businessDate')::date", values, where, true);
    where.push("shifts.store_name = 'salesShifts'");
    const shiftWhere = where.map((condition) =>
      condition === 'tenant_id = $1' ? 'shifts.tenant_id = $1' : condition
    );
    values.push(limit, offset);
    const result = await getPosPool().query(
      `SELECT shifts.data,
              coalesce(sum(sales.grand_total), 0)::float8 AS "liveTotalSales",
              coalesce(sum(CASE
                WHEN sales.payment_method = 'cash'
                  THEN coalesce(nullif(sales.data->>'amountPaid', '')::numeric, sales.grand_total)
                WHEN sales.payment_method = 'split'
                  THEN coalesce((sales.data->'paymentBreakdown'->>'cash')::numeric, 0)
                ELSE 0
              END), 0)::float8 AS "liveCashSales"
       FROM pos_tenant_records shifts
       LEFT JOIN pos_tenant_sales sales
         ON sales.tenant_id = shifts.tenant_id
        AND sales.status = 'completed'
        AND sales.data->>'shiftId' = shifts.record_id
        AND sales.data->>'cashierId' = shifts.data->>'userId'
       WHERE ${shiftWhere.join(' AND ')}
       GROUP BY shifts.tenant_id, shifts.record_id, shifts.data
       ORDER BY shifts.data->>'businessDate' DESC, shifts.data->>'openedAt' DESC, shifts.record_id DESC
       LIMIT $${values.length - 1} OFFSET $${values.length}`,
      values
    );
    return NextResponse.json({
      rows: result.rows.map((row) => {
        const shift = row.data as Record<string, unknown>;
        const totalSales = Number(row.liveTotalSales ?? 0);
        const cashSales = Number(row.liveCashSales ?? 0);
        const openingCash = Number(shift.openingCash ?? 0);
        const cashPayouts = Array.isArray(shift.cashPayouts) ? shift.cashPayouts : [];
        const payoutTotalByMethod: Record<string, number> = {
          cash: 0,
          card: 0,
          'bank-transfer': 0,
        };
        for (const payout of cashPayouts) {
          const data = payout as Record<string, unknown>;
          const method =
            data.method === 'card' || data.method === 'bank-transfer' ? data.method : 'cash';
          const amount = Number(data.amount ?? 0);
          if (Number.isFinite(amount) && amount > 0) payoutTotalByMethod[method] += amount;
        }
        const payoutTotal = Object.values(payoutTotalByMethod).reduce(
          (sum, amount) => sum + amount,
          0
        );
        const grossPaymentBreakdown =
          shift.paymentBreakdown && typeof shift.paymentBreakdown === 'object'
            ? (shift.paymentBreakdown as Record<string, unknown>)
            : {};
        const netPaymentBreakdown = {
          cash: Math.max(
            0,
            Number(grossPaymentBreakdown.cash ?? cashSales) - payoutTotalByMethod.cash
          ),
          card: Math.max(0, Number(grossPaymentBreakdown.card ?? 0) - payoutTotalByMethod.card),
          'bank-transfer': Math.max(
            0,
            Number(grossPaymentBreakdown['bank-transfer'] ?? 0) -
              payoutTotalByMethod['bank-transfer']
          ),
        };
        return {
          ...shift,
          totalSales,
          cashSales,
          cashPayouts,
          payoutTotal,
          payoutTotalByMethod,
          netPaymentBreakdown,
          expectedCash: openingCash + cashSales - payoutTotalByMethod.cash,
          cashVariance:
            shift.status === 'closed'
              ? Number(shift.closingCash ?? 0) -
                (openingCash + cashSales - payoutTotalByMethod.cash)
              : undefined,
        };
      }),
      limit,
      offset,
    });
  }

  if (report === 'stock-ledger') {
    appendDateRange(params, "(data->>'createdAt')::timestamptz", values, where);
    where.push("store_name = 'stockMovements'");
    const branch = auth.user.branch?.trim() || 'Main Store';
    values.push(branch);
    where.push(
      `(($${values.length} = 'Main Store' AND (NOT data ? 'branch' OR data->>'branch' = 'Main Store')) OR ($${values.length} <> 'Main Store' AND data->>'branch' = $${values.length}))`
    );
    if (productId) {
      values.push(productId);
      where.push(`data->>'inventoryItemId' = $${values.length}`);
    }
    values.push(limit, offset);
    const result = await getPosPool().query(
      `
      SELECT data
      FROM pos_tenant_records
      WHERE ${where.join(' AND ')}
      ORDER BY (data->>'createdAt')::timestamptz DESC, record_id DESC
      LIMIT $${values.length - 1} OFFSET $${values.length}
      `,
      values
    );
    return NextResponse.json({ rows: result.rows.map((row) => row.data), limit, offset });
  }

  if (report === 'sales-stock-balance') {
    const branch = auth.user.branch?.trim() || 'Main Store';
    values.push(branch);
    const branchParam = `$${values.length}`;
    values.push(process.env.POS_TIMEZONE ?? 'Africa/Lagos');
    const timezoneParam = `$${values.length}`;
    const reportWhere = [
      'sales.tenant_id = $1',
      "sales.status = 'completed'",
      `coalesce(nullif(sales.data->>'branch', ''), 'Main Store') = ${branchParam}`,
    ];
    appendDateRange(params, 'sales.timestamp', values, reportWhere);
    values.push(limit, offset);
    const result = await getPosPool().query(
      `
      ${SALES_SOURCE_CTE}, relevant_products AS (
        SELECT DISTINCT item->>'inventoryItemId' AS product_id
        FROM sale_rows sales
        CROSS JOIN LATERAL jsonb_array_elements(coalesce(sales.data->'items', '[]'::jsonb)) AS item
        WHERE ${reportWhere.join(' AND ')}
      ), movement_rows AS (
        SELECT
          records.record_id,
          records.data->>'inventoryItemId' AS product_id,
          coalesce(nullif(records.data->>'branch', ''), 'Main Store') AS branch,
          (records.data->>'createdAt')::timestamptz AS movement_at,
          nullif(records.data->>'quantityBefore', '')::float8 AS quantity_before,
          nullif(records.data->>'quantityDelta', '')::float8 AS quantity_delta,
          nullif(records.data->>'quantityAfter', '')::float8 AS quantity_after,
          count(*) OVER (
            PARTITION BY records.data->>'inventoryItemId',
              coalesce(nullif(records.data->>'branch', ''), 'Main Store'),
              records.data->>'createdAt'
          ) AS same_time_count,
          lag(nullif(records.data->>'quantityAfter', '')::float8) OVER (
            PARTITION BY records.data->>'inventoryItemId',
              coalesce(nullif(records.data->>'branch', ''), 'Main Store')
            ORDER BY (records.data->>'createdAt')::timestamptz, records.record_id
          ) AS previous_quantity_after
        FROM pos_tenant_records records
        WHERE records.tenant_id = $1
          AND records.store_name = 'stockMovements'
          AND records.data->>'inventoryItemId' IN (SELECT product_id FROM relevant_products)
          AND (
            (${branchParam} = 'Main Store' AND (NOT records.data ? 'branch' OR records.data->>'branch' = 'Main Store'))
            OR (${branchParam} <> 'Main Store' AND records.data->>'branch' = ${branchParam})
          )
      ), movement_audit AS (
        SELECT movement_rows.product_id, movement_rows.branch,
          bool_or(
            same_time_count > 1
            OR quantity_before IS NULL
            OR quantity_delta IS NULL
            OR quantity_after IS NULL
            OR abs(quantity_before + quantity_delta - quantity_after) > 0.000001
            OR (
              previous_quantity_after IS NOT NULL
              AND abs(previous_quantity_after - quantity_before) > 0.000001
            )
          ) OR abs(
            (array_agg(quantity_after ORDER BY movement_at DESC, record_id DESC))[1]
            - coalesce(
                branch_inventory.current_qty,
                CASE WHEN movement_rows.branch = 'Main Store' THEN inventory.current_qty ELSE 0 END
              )
          ) > 0.000001 AS has_chain_issue
        FROM movement_rows
        LEFT JOIN pos_tenant_inventory inventory
          ON inventory.tenant_id = $1 AND inventory.id = movement_rows.product_id
        LEFT JOIN pos_branch_inventory branch_inventory
          ON branch_inventory.tenant_id = $1
         AND branch_inventory.branch = movement_rows.branch
         AND branch_inventory.inventory_item_id = movement_rows.product_id
        GROUP BY movement_rows.product_id, movement_rows.branch,
          branch_inventory.current_qty, inventory.current_qty
      )
      SELECT
        sales.id AS "saleId",
        coalesce(sales.data->>'transactionId', sales.id) AS "transactionId",
        sales.timestamp,
        coalesce(nullif(trim(sales.data->>'customerName'), ''), 'Walk-in Customer') AS "customerName",
        coalesce(sales.data->>'cashier', '') AS cashier,
        item->>'inventoryItemId' AS "inventoryItemId",
        coalesce(item->>'name', '') AS "productName",
        coalesce(item->>'sku', '') AS sku,
        coalesce(inventory.data->>'unitOfMeasurement', 'unit') AS "stockUnit",
        coalesce(nullif(item->>'quantity', '')::float8, 0) AS quantity,
        coalesce(nullif(item->>'saleUnit', ''), 'piece') AS "saleUnit",
        coalesce(nullif(item->>'unitsPerSale', '')::float8, 1) AS "unitsPerSale",
        CASE
          WHEN movement.record_id IS NULL THEN NULL
          ELSE abs(coalesce(nullif(movement.data->>'quantityDelta', '')::float8, 0))
        END AS "stockUnitsSold",
        CASE
          WHEN movement.record_id IS NULL THEN 'missing'
          WHEN coalesce(movement_audit.has_chain_issue, false) THEN 'inconsistent'
          WHEN coalesce(nullif(item->>'unitsPerSale', '')::float8, 1) < 1
            OR coalesce(nullif(item->>'unitsPerSale', '')::float8, 1)
              <> trunc(coalesce(nullif(item->>'unitsPerSale', '')::float8, 1))
            OR nullif(movement.data->>'quantityBefore', '') IS NULL
            OR nullif(movement.data->>'quantityAfter', '') IS NULL
            OR nullif(movement.data->>'quantityDelta', '') IS NULL
            OR abs(coalesce(nullif(movement.data->>'quantityDelta', '')::float8, 0)
            + coalesce(nullif(item->>'quantity', '')::float8, 0)
              * coalesce(nullif(item->>'unitsPerSale', '')::float8, 1)) > 0.000001
            OR abs(coalesce(nullif(movement.data->>'quantityBefore', '')::float8, 0)
              + coalesce(nullif(movement.data->>'quantityDelta', '')::float8, 0)
              - coalesce(nullif(movement.data->>'quantityAfter', '')::float8, 0)) > 0.000001
            THEN 'inconsistent'
          ELSE 'recorded'
        END AS "stockHistoryStatus",
        nullif(movement.data->>'quantityBefore', '')::float8 AS "openingStockBeforeSale",
        nullif(movement.data->>'quantityAfter', '')::float8 AS "closingStockAfterSale",
        CASE WHEN coalesce(movement_audit.has_chain_issue, false)
          THEN NULL ELSE daily_balance.opening_stock END AS "openingStockForDay",
        CASE WHEN coalesce(movement_audit.has_chain_issue, false)
          THEN NULL ELSE daily_balance.closing_stock END AS "closingStockForDay"
      FROM sale_rows sales
      CROSS JOIN LATERAL jsonb_array_elements(
        CASE WHEN jsonb_typeof(sales.data->'items') = 'array' THEN sales.data->'items' ELSE '[]'::jsonb END
      ) AS item
      LEFT JOIN pos_tenant_inventory inventory
        ON inventory.tenant_id = sales.tenant_id
       AND inventory.id = item->>'inventoryItemId'
      CROSS JOIN LATERAL (
        SELECT
          (date_trunc('day', sales.timestamp AT TIME ZONE ${timezoneParam}) AT TIME ZONE ${timezoneParam}) AS start_at,
          ((date_trunc('day', sales.timestamp AT TIME ZONE ${timezoneParam}) + interval '1 day') AT TIME ZONE ${timezoneParam}) AS end_at
      ) business_day
      LEFT JOIN LATERAL (
        SELECT records.record_id, records.data
        FROM pos_tenant_records records
        WHERE records.tenant_id = sales.tenant_id
          AND records.store_name = 'stockMovements'
          AND records.data->>'type' = 'sale'
          AND records.data->>'referenceId' = sales.id
          AND records.data->>'inventoryItemId' = item->>'inventoryItemId'
          AND (
            (${branchParam} = 'Main Store' AND (NOT records.data ? 'branch' OR records.data->>'branch' = 'Main Store'))
            OR (${branchParam} <> 'Main Store' AND records.data->>'branch' = ${branchParam})
          )
        ORDER BY (records.data->>'createdAt')::timestamptz, records.record_id
        LIMIT 1
      ) movement ON TRUE
      LEFT JOIN movement_audit
        ON movement_audit.product_id = item->>'inventoryItemId'
       AND movement_audit.branch = ${branchParam}
      LEFT JOIN LATERAL (
        SELECT
          coalesce(
            (
              SELECT nullif(records.data->>'quantityAfter', '')::float8
              FROM pos_tenant_records records
              WHERE records.tenant_id = sales.tenant_id
                AND records.store_name = 'stockMovements'
                AND records.data->>'inventoryItemId' = item->>'inventoryItemId'
                AND (records.data->>'createdAt')::timestamptz < business_day.start_at
                AND (
                  (${branchParam} = 'Main Store' AND (NOT records.data ? 'branch' OR records.data->>'branch' = 'Main Store'))
                  OR (${branchParam} <> 'Main Store' AND records.data->>'branch' = ${branchParam})
                )
              ORDER BY (records.data->>'createdAt')::timestamptz DESC, records.record_id DESC
              LIMIT 1
            ),
            (
              SELECT nullif(records.data->>'quantityBefore', '')::float8
              FROM pos_tenant_records records
              WHERE records.tenant_id = sales.tenant_id
                AND records.store_name = 'stockMovements'
                AND records.data->>'inventoryItemId' = item->>'inventoryItemId'
                AND (records.data->>'createdAt')::timestamptz >= business_day.start_at
                AND (records.data->>'createdAt')::timestamptz < business_day.end_at
                AND (
                  (${branchParam} = 'Main Store' AND (NOT records.data ? 'branch' OR records.data->>'branch' = 'Main Store'))
                  OR (${branchParam} <> 'Main Store' AND records.data->>'branch' = ${branchParam})
                )
              ORDER BY (records.data->>'createdAt')::timestamptz, records.record_id
              LIMIT 1
            )
          ) AS opening_stock,
          (
            SELECT nullif(records.data->>'quantityAfter', '')::float8
            FROM pos_tenant_records records
            WHERE records.tenant_id = sales.tenant_id
              AND records.store_name = 'stockMovements'
              AND records.data->>'inventoryItemId' = item->>'inventoryItemId'
              AND (records.data->>'createdAt')::timestamptz < business_day.end_at
              AND (
                (${branchParam} = 'Main Store' AND (NOT records.data ? 'branch' OR records.data->>'branch' = 'Main Store'))
                OR (${branchParam} <> 'Main Store' AND records.data->>'branch' = ${branchParam})
              )
            ORDER BY (records.data->>'createdAt')::timestamptz DESC, records.record_id DESC
            LIMIT 1
          ) AS closing_stock
      ) daily_balance ON TRUE
      WHERE ${reportWhere.join(' AND ')}
      ORDER BY sales.timestamp DESC, sales.id DESC, item->>'inventoryItemId' ASC
      LIMIT $${values.length - 1} OFFSET $${values.length}
      `,
      values
    );
    return NextResponse.json({
      rows: result.rows.map((row) => ({
        ...row,
        quantity: Number(row.quantity ?? 0),
        unitsPerSale: Number(row.unitsPerSale ?? 1),
        stockUnitsSold: row.stockUnitsSold === null ? null : Number(row.stockUnitsSold ?? 0),
        stockHistoryStatus: row.stockHistoryStatus,
        openingStockBeforeSale:
          row.openingStockBeforeSale === null ? null : Number(row.openingStockBeforeSale),
        closingStockAfterSale:
          row.closingStockAfterSale === null ? null : Number(row.closingStockAfterSale),
        openingStockForDay: row.openingStockForDay === null ? null : Number(row.openingStockForDay),
        closingStockForDay: row.closingStockForDay === null ? null : Number(row.closingStockForDay),
      })),
      limit,
      offset,
    });
  }

  if (report === 'warehouse-ledger') {
    appendDateRange(params, 'created_at', values, where);
    where.push('tenant_id = $1');
    const warehouseType = params.get('warehouseType')?.trim();
    const warehouseLocationId = params.get('warehouseLocationId')?.trim();
    if (warehouseType && warehouseType !== 'all') {
      values.push(warehouseType);
      where.push(`entry_type = $${values.length}`);
    }
    if (warehouseLocationId && warehouseLocationId !== 'all') {
      values.push(warehouseLocationId);
      where.push(`location_id = $${values.length}`);
    }
    if (productId) {
      values.push(productId);
      where.push(`product_id = $${values.length}`);
    }
    values.push(limit, offset);
    const result = await getPosPool().query(
      `SELECT id, created_at AS "createdAt", received_date AS "receivedDate", entry_type AS type, product_id AS "productId", product_name AS "productName", sku, quantity_delta AS "quantityDelta", balance_after AS "balanceAfter", unit, unit_cost AS "unitCost", location_id AS "locationId", performed_by_name AS "performedBy", performed_by_role AS "performedByRole", reason, reference_id AS "referenceId", operation_id AS "operationId", metadata
       FROM pos_warehouse_ledger
       WHERE ${where.join(' AND ')}
       ORDER BY created_at DESC, id DESC
       LIMIT $${values.length - 1} OFFSET $${values.length}`,
      values
    );
    return NextResponse.json({ rows: result.rows, limit, offset });
  }

  if (report === 'customers') {
    values.push(limit, offset);
    const result = await getPosPool().query(
      `
      ${SALES_SOURCE_CTE},
      customer_totals_by_id AS (
        SELECT data->>'customerId' AS customer_id,
               coalesce(sum(grand_total) FILTER (WHERE status = 'completed'), 0)::float8 AS total_spend,
               coalesce(sum(amount_due) FILTER (WHERE status = 'completed'), 0)::float8 AS credit_due
        FROM sale_rows
        WHERE tenant_id = $1 AND nullif(trim(data->>'customerId'), '') IS NOT NULL
        GROUP BY data->>'customerId'
      ), customer_totals_by_name AS (
        SELECT lower(regexp_replace(trim(customer_name), '\\s+', ' ', 'g')) AS customer_key,
               coalesce(sum(grand_total) FILTER (WHERE status = 'completed'), 0)::float8 AS total_spend,
               coalesce(sum(amount_due) FILTER (WHERE status = 'completed'), 0)::float8 AS credit_due
        FROM sale_rows
        WHERE tenant_id = $1
          AND nullif(trim(data->>'customerId'), '') IS NULL
          AND nullif(trim(customer_name), '') IS NOT NULL
          AND lower(regexp_replace(trim(customer_name), '\\s+', ' ', 'g')) <> 'walk-in customer'
        GROUP BY lower(regexp_replace(trim(customer_name), '\\s+', ' ', 'g'))
      )
      SELECT customers.data,
             (coalesce(customer_totals_by_id.total_spend, 0)
               + coalesce(customer_totals_by_name.total_spend, 0))::float8 AS total_spend,
             (coalesce(customer_totals_by_id.credit_due, 0)
               + coalesce(customer_totals_by_name.credit_due, 0))::float8 AS credit_due
      FROM pos_tenant_records customers
      LEFT JOIN customer_totals_by_id
        ON customer_totals_by_id.customer_id = customers.record_id
      LEFT JOIN customer_totals_by_name
        ON customer_totals_by_name.customer_key = lower(regexp_replace(trim(customers.data->>'name'), '\\s+', ' ', 'g'))
       AND NOT EXISTS (
         SELECT 1
         FROM pos_tenant_records duplicate_customer
         WHERE duplicate_customer.tenant_id = customers.tenant_id
           AND duplicate_customer.store_name = 'customers'
           AND duplicate_customer.record_id <> customers.record_id
           AND lower(regexp_replace(trim(duplicate_customer.data->>'name'), '\\s+', ' ', 'g')) =
               lower(regexp_replace(trim(customers.data->>'name'), '\\s+', ' ', 'g'))
       )
      WHERE customers.tenant_id = $1 AND customers.store_name = 'customers'
      ORDER BY lower(customers.data->>'name') ASC, customers.record_id ASC
      LIMIT $${values.length - 1} OFFSET $${values.length}
      `,
      values
    );
    return NextResponse.json({
      rows: result.rows.map((row) => ({
        ...row.data,
        totalSpend: Number(row.total_spend ?? 0),
        creditDue: Number(row.credit_due ?? 0),
      })),
      limit,
      offset,
    });
  }

  if (report === 'sales-by-product') {
    const itemWhere = ['tenant_id = $1', "status = 'completed'"];
    appendDateRange(params, 'timestamp', values, itemWhere);
    values.push(limit, offset);
    const result = await getPosPool().query(
      `
      ${SALES_SOURCE_CTE}
      SELECT
        item->>'inventoryItemId' AS "inventoryItemId",
        coalesce(max(nullif(item->>'name', '')), '') AS name,
        coalesce(sum(${SALE_ITEM_QTY_SQL} * ${SALE_ITEM_UNITS_PER_SALE_SQL}), 0)::float8 AS qty,
        coalesce(sum(${SALE_ITEM_NET_REVENUE_SQL}), 0)::float8 AS revenue,
        coalesce(sum(${SALE_ITEM_PROFIT_SQL}), 0)::float8 AS profit
      FROM sale_rows
      CROSS JOIN LATERAL jsonb_array_elements(
        CASE WHEN jsonb_typeof(data->'items') = 'array' THEN data->'items' ELSE '[]'::jsonb END
      ) AS item
      WHERE ${itemWhere.join(' AND ')}
      GROUP BY item->>'inventoryItemId'
      ORDER BY revenue DESC, name ASC, "inventoryItemId" ASC
      LIMIT $${values.length - 1} OFFSET $${values.length}
      `,
      values
    );
    return NextResponse.json({
      rows: result.rows.map((row) => ({
        ...row,
        profit: authAllowsReportFinancials(auth, 'view-profit') ? Number(row.profit ?? 0) : 0,
      })),
      limit,
      offset,
    });
  }

  if (report === 'product-sales-history') {
    if (!productId || productId.length > 160) {
      throw new HttpError(400, 'A valid product is required', 'VALIDATION_ERROR');
    }
    values.push(productId);
    const productIdParam = `$${values.length}`;
    const itemWhere = [`item->>'inventoryItemId' = ${productIdParam}`, "status = 'completed'"];
    appendDateRange(params, 'timestamp', values, itemWhere);
    values.push(limit, offset);
    const result = await getPosPool().query(
      `
      ${SALES_SOURCE_CTE}
      SELECT
        id AS "saleId",
        coalesce(data->>'transactionId', id) AS "transactionId",
        timestamp,
        cashier,
        coalesce(data->>'cashierId', '') AS "cashierId",
        coalesce(data->>'customerName', 'Walk-in Customer') AS "customerName",
        payment_method AS "paymentMethod",
        data->'paymentBreakdown' AS "paymentBreakdown",
        grand_total AS "saleTotal",
        item->>'id' AS "itemId",
        coalesce(item->>'name', '') AS "productName",
        coalesce(nullif(item->>'sku', ''), '') AS sku,
        coalesce(nullif(item->>'quantity', '')::float8, 0) AS quantity,
        coalesce(nullif(item->>'saleUnit', ''), 'piece') AS "saleUnit",
        ${SALE_ITEM_UNITS_PER_SALE_SQL}::float8 AS "unitsPerSale",
        coalesce(nullif(item->>'unitPrice', '')::float8, 0) AS "unitPrice",
        coalesce(nullif(item->>'discount', '')::float8, 0) AS discount,
        coalesce(nullif(item->>'taxAmount', '')::float8, 0) AS "taxAmount",
        coalesce(nullif(item->>'lineTotal', '')::float8, 0) AS "lineTotal",
        ${SALE_ITEM_NET_REVENUE_SQL}::float8 AS "netRevenue",
        coalesce(nullif(item->>'unitCost', '')::float8, 0) AS "unitCost",
        ${SALE_ITEM_PROFIT_SQL}::float8 AS "grossProfit"
      FROM sale_rows
      CROSS JOIN LATERAL jsonb_array_elements(
        CASE WHEN jsonb_typeof(data->'items') = 'array' THEN data->'items' ELSE '[]'::jsonb END
      ) AS item
      WHERE ${itemWhere.join(' AND ')}
      ORDER BY timestamp DESC, id DESC, "itemId" ASC
      LIMIT $${values.length - 1} OFFSET $${values.length}
      `,
      values
    );
    return NextResponse.json({
      rows: result.rows.map((row) => ({
        ...row,
        quantity: Number(row.quantity ?? 0),
        saleUnit: String(row.saleUnit ?? 'piece'),
        unitsPerSale: Number(row.unitsPerSale ?? 1),
        unitPrice: Number(row.unitPrice ?? 0),
        discount: Number(row.discount ?? 0),
        taxAmount: Number(row.taxAmount ?? 0),
        lineTotal: Number(row.lineTotal ?? 0),
        netRevenue: Number(row.netRevenue ?? row.lineTotal ?? 0),
        unitCost: authAllowsReportFinancials(auth, 'view-cost-price')
          ? Number(row.unitCost ?? 0)
          : 0,
        grossProfit: authAllowsReportFinancials(auth, 'view-profit')
          ? Number(row.grossProfit ?? 0)
          : 0,
        saleTotal: Number(row.saleTotal ?? 0),
      })),
      limit,
      offset,
    });
  }

  if (report === 'sales-by-category') {
    const itemWhere = ['tenant_id = $1', "status = 'completed'"];
    appendDateRange(params, 'timestamp', values, itemWhere);
    values.push(limit, offset);
    const result = await getPosPool().query(
      `
      ${SALES_SOURCE_CTE}
      SELECT
        coalesce(nullif(item->>'category', ''), 'Uncategorized') AS category,
        count(DISTINCT id)::bigint AS transactions,
        coalesce(sum(${SALE_ITEM_NET_REVENUE_SQL}), 0)::float8 AS revenue,
        coalesce(sum(${SALE_ITEM_PROFIT_SQL}), 0)::float8 AS profit
      FROM sale_rows
      CROSS JOIN LATERAL jsonb_array_elements(
        CASE WHEN jsonb_typeof(data->'items') = 'array' THEN data->'items' ELSE '[]'::jsonb END
      ) AS item
      WHERE ${itemWhere.join(' AND ')}
      GROUP BY coalesce(nullif(item->>'category', ''), 'Uncategorized')
      ORDER BY revenue DESC, category ASC
      LIMIT $${values.length - 1} OFFSET $${values.length}
      `,
      values
    );
    return NextResponse.json({
      rows: result.rows.map((row) => ({
        ...row,
        profit: authAllowsReportFinancials(auth, 'view-profit') ? Number(row.profit ?? 0) : 0,
      })),
      limit,
      offset,
    });
  }

  if (report === 'payment-methods') {
    appendDateRange(params, 'timestamp', values, where);
    where.push("status = 'completed'");
    values.push(limit, offset);
    const result = await getPosPool().query(
      `
      ${SALES_SOURCE_CTE}
      , payment_rows AS (
        SELECT
          sale_rows.*,
          CASE
            WHEN payment_method = 'split' THEN split_parts.key
            ELSE payment_method
          END AS method,
          CASE
            WHEN payment_method = 'split' THEN (split_parts.value)::float8
            ELSE grand_total
          END AS method_total,
          CASE
            WHEN payment_method = 'credit' THEN 0
            WHEN payment_method = 'split' THEN (split_parts.value)::float8
            ELSE grand_total
          END AS method_collected,
          CASE WHEN payment_method = 'credit' THEN amount_due ELSE 0 END AS method_receivable
        FROM sale_rows
        LEFT JOIN LATERAL jsonb_each_text(
          CASE
            WHEN payment_method = 'split' THEN coalesce(data->'paymentBreakdown', '{}'::jsonb)
            ELSE jsonb_build_object(coalesce(nullif(payment_method, ''), 'cash'), grand_total)
          END
        ) AS split_parts(key, value) ON true
      )
      SELECT
        method,
        count(*)::bigint AS count,
        coalesce(sum(method_collected), 0)::float8 AS collected,
        coalesce(sum(method_receivable), 0)::float8 AS receivable,
        coalesce(sum(method_total), 0)::float8 AS total
      FROM payment_rows
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      GROUP BY method
      ORDER BY total DESC, method ASC
      LIMIT $${values.length - 1} OFFSET $${values.length}
      `,
      values
    );
    return NextResponse.json({
      rows: result.rows.map((row) => ({
        ...row,
        count: Number(row.count ?? 0),
        collected: Number(row.collected ?? 0),
        receivable: Number(row.receivable ?? 0),
        total: Number(row.total ?? 0),
      })),
      limit,
      offset,
    });
  }

  return NextResponse.json({ rows: [], limit, offset });
}

async function getSalesMetrics(request: NextRequest, auth: AuthContext) {
  const params = request.nextUrl.searchParams;
  const values: unknown[] = [auth.tenantId];
  const salesWhere: string[] = ['tenant_id = $1'];
  appendDateRange(params, 'timestamp', values, salesWhere);
  const rangeSql = `WHERE ${salesWhere.join(' AND ')}`;
  const salesResult = await getPosPool().query(
    `
    ${SALES_SOURCE_CTE}
    SELECT
      count(*) FILTER (WHERE status = 'completed')::bigint AS completed_count,
      count(*) FILTER (WHERE status = 'refunded')::bigint AS refunded_count,
      count(*) FILTER (WHERE status = 'voided')::bigint AS voided_count,
      coalesce(sum(grand_total) FILTER (WHERE status = 'completed'), 0)::float8 AS revenue,
      coalesce(sum(gross_profit) FILTER (WHERE status = 'completed'), 0)::float8 AS gross_profit,
      coalesce(sum(grand_total - tax_amount - gross_profit) FILTER (WHERE status = 'completed'), 0)::float8 AS cogs,
      coalesce(sum(amount_due) FILTER (WHERE status = 'completed'), 0)::float8 AS receivables,
      coalesce(sum(tax_amount) FILTER (WHERE status = 'completed'), 0)::float8 AS vat_collected,
      coalesce(sum(grand_total) FILTER (WHERE status = 'completed' AND payment_method = 'cash'), 0)::float8 AS cash_sales,
      coalesce(sum(grand_total) FILTER (WHERE status = 'completed' AND payment_method <> 'cash'), 0)::float8 AS non_cash_sales
    FROM sale_rows
    ${rangeSql}
    `,
    values
  );

  const expenseValues: unknown[] = [auth.tenantId];
  const expenseWhere: string[] = ['tenant_id = $1'];
  appendDateRange(params, 'incurred_at', expenseValues, expenseWhere, true);
  const expenseRangeSql = `WHERE ${expenseWhere.join(' AND ')}`;
  const expenseResult = await getPosPool().query(
    `
    SELECT coalesce(sum(amount) FILTER (WHERE status = 'recorded'), 0)::float8 AS expenses
    FROM pos_tenant_expenses
    ${expenseRangeSql}
    `,
    expenseValues
  );
  const expenseCategoryWhere = expenseRangeSql
    ? `${expenseRangeSql} AND status = 'recorded'`
    : "WHERE status = 'recorded'";
  const expenseCategoriesResult = await getPosPool().query(
    `
    SELECT
      category,
      coalesce(sum(amount), 0)::float8 AS amount
    FROM pos_tenant_expenses
    ${expenseCategoryWhere}
    GROUP BY category
    ORDER BY amount DESC
    LIMIT 10
    `,
    expenseValues
  );

  const topProductValues: unknown[] = [auth.tenantId];
  const topProductWhere: string[] = ['tenant_id = $1', "status = 'completed'"];
  appendDateRange(params, 'timestamp', topProductValues, topProductWhere);
  const topProductRangeSql = `WHERE ${topProductWhere.join(' AND ')}`;
  const topProductsResult = await getPosPool().query(
    `
    ${SALES_SOURCE_CTE}
    SELECT
      item->>'inventoryItemId' AS "inventoryItemId",
      coalesce(max(nullif(item->>'name', '')), '') AS name,
      coalesce(sum(${SALE_ITEM_QTY_SQL} * ${SALE_ITEM_UNITS_PER_SALE_SQL}), 0)::float8 AS qty,
      coalesce(sum(${SALE_ITEM_NET_REVENUE_SQL}), 0)::float8 AS revenue,
      coalesce(sum(${SALE_ITEM_PROFIT_SQL}), 0)::float8 AS profit
    FROM sale_rows
    CROSS JOIN LATERAL jsonb_array_elements(
      CASE WHEN jsonb_typeof(data->'items') = 'array' THEN data->'items' ELSE '[]'::jsonb END
    ) AS item
    ${topProductRangeSql}
    GROUP BY item->>'inventoryItemId'
    ORDER BY revenue DESC
    LIMIT 10
    `,
    topProductValues
  );

  const sales = salesResult.rows[0] ?? {};
  const expenses = Number(expenseResult.rows[0]?.expenses ?? 0);
  const canViewProfit = authAllowsReportFinancials(auth, 'view-profit');
  const canViewExpenses = authAllowsReportFinancials(auth, 'expenses');
  const grossProfit = canViewProfit ? Number(sales.gross_profit ?? 0) : 0;
  return NextResponse.json({
    completedCount: Number(sales.completed_count ?? 0),
    refundedCount: Number(sales.refunded_count ?? 0),
    voidedCount: Number(sales.voided_count ?? 0),
    revenue: Number(sales.revenue ?? 0),
    grossProfit,
    cogs: authAllowsReportFinancials(auth, 'view-cost-price') ? Number(sales.cogs ?? 0) : 0,
    expenses: canViewExpenses ? expenses : 0,
    netProfit: canViewProfit && canViewExpenses ? grossProfit - expenses : 0,
    receivables: Number(sales.receivables ?? 0),
    cashSales: Number(sales.cash_sales ?? 0),
    nonCashSales: Number(sales.non_cash_sales ?? 0),
    vatCollected: Number(sales.vat_collected ?? 0),
    topProducts: topProductsResult.rows.map((row) => ({
      ...row,
      profit: canViewProfit ? Number(row.profit ?? 0) : 0,
    })),
    expenseCategories: canViewExpenses
      ? expenseCategoriesResult.rows.map((row) => [row.category, Number(row.amount ?? 0)])
      : [],
  });
}

async function getSalesPage(request: NextRequest, auth: AuthContext) {
  const limit = clampLimit(request.nextUrl.searchParams.get('limit'));
  const offset = clampOffset(request.nextUrl.searchParams.get('offset'));
  const result = await getPosPool().query(
    `
    ${SALES_SOURCE_CTE}
    SELECT data
    FROM sale_rows
    WHERE tenant_id = $1
    ORDER BY timestamp DESC, id DESC
    LIMIT $2 OFFSET $3
    `,
    [auth.tenantId, limit, offset]
  );
  return NextResponse.json(result.rows.map((row) => protectSaleFinancials(row.data, auth)));
}

async function getExpensesPage(request: NextRequest, tenantId: string) {
  const limit = clampLimit(request.nextUrl.searchParams.get('limit'));
  const offset = clampOffset(request.nextUrl.searchParams.get('offset'));
  const result = await getPosPool().query(
    `
    SELECT data
    FROM pos_tenant_expenses
    WHERE tenant_id = $1
    ORDER BY incurred_at DESC, id DESC
    LIMIT $2 OFFSET $3
    `,
    [tenantId, limit, offset]
  );
  return NextResponse.json(result.rows.map((row) => row.data));
}

async function getInventoryPage(request: NextRequest, auth: AuthContext) {
  const params = request.nextUrl.searchParams;
  const sellableOnly = params.get('sellable') === 'true';
  const branch = auth.user.branch?.trim() || 'Main Store';
  if (params.get('metrics') === 'true') {
    return getInventoryMetrics(request, auth);
  }

  const scan = params.get('scan')?.trim();
  if (scan) {
    const result = await getPosPool().query(
      `
      SELECT data
      FROM pos_tenant_inventory
      WHERE tenant_id = $1
        AND product_status = 'active'
        ${sellableOnly ? (branch === 'Main Store' ? 'AND current_qty > 0' : 'AND EXISTS (SELECT 1 FROM pos_branch_inventory sellable_branch WHERE sellable_branch.tenant_id = pos_tenant_inventory.tenant_id AND sellable_branch.inventory_item_id = pos_tenant_inventory.id AND sellable_branch.branch = $3 AND sellable_branch.current_qty > 0)') : ''}
        AND (
          lower(sku) = lower($2)
          OR lower(coalesce(barcode, '')) = lower($2)
          OR data->'skuAliases' @> jsonb_build_array(jsonb_build_object('code', $2, 'active', true))
          OR data->'barcodeAliases' @> jsonb_build_array(jsonb_build_object('code', $2, 'active', true))
          OR lower(name) = lower($2)
          OR lower(name) LIKE '%' || lower($2) || '%'
        )
      ORDER BY
        CASE
          WHEN lower(sku) = lower($2) THEN 0
          WHEN lower(coalesce(barcode, '')) = lower($2) THEN 1
          WHEN data->'skuAliases' @> jsonb_build_array(jsonb_build_object('code', $2, 'active', true)) THEN 1
          WHEN data->'barcodeAliases' @> jsonb_build_array(jsonb_build_object('code', $2, 'active', true)) THEN 1
          WHEN lower(name) = lower($2) THEN 2
          ELSE 3
        END,
        lower(name) ASC,
        id ASC
      LIMIT 1
      `,
      sellableOnly && branch !== 'Main Store'
        ? [auth.tenantId, scan, branch]
        : [auth.tenantId, scan]
    );

    const rows = await overlayInventoryBalances(
      auth,
      result.rows[0]?.data ? [result.rows[0].data as Record<string, unknown>] : []
    );
    return NextResponse.json({
      item: rows[0] ? protectInventoryFinancials(rows[0], auth) : null,
    });
  }

  const ids = params.get('ids');
  if (ids) {
    const inventoryIds = ids
      .split(',')
      .map((id) => id.trim())
      .filter(Boolean)
      .slice(0, 500);
    const result = await getPosPool().query(
      `
      SELECT data
      FROM pos_tenant_inventory
      WHERE tenant_id = $1 AND product_status = 'active' AND id = ANY($2::text[])
      ORDER BY lower(name) ASC, id ASC
      `,
      [auth.tenantId, inventoryIds]
    );

    const rows = await overlayInventoryBalances(
      auth,
      result.rows.map((row) => row.data as Record<string, unknown>)
    );
    return NextResponse.json(rows.map((row) => protectInventoryFinancials(row, auth)));
  }

  const limit = clampLimit(params.get('limit'));
  const offset = clampOffset(params.get('offset'));
  const cursor = decodeCursor(params.get('cursor'));
  const values: unknown[] = [auth.tenantId];
  const where: string[] = ['tenant_id = $1', "product_status = 'active'"];
  if (sellableOnly) {
    if (branch === 'Main Store') where.push('current_qty > 0');
    else {
      values.push(branch);
      where.push(
        `EXISTS (SELECT 1 FROM pos_branch_inventory sellable_branch WHERE sellable_branch.tenant_id = pos_tenant_inventory.tenant_id AND sellable_branch.inventory_item_id = pos_tenant_inventory.id AND sellable_branch.branch = $${values.length} AND sellable_branch.current_qty > 0)`
      );
    }
  }

  const q = params.get('q')?.trim();
  if (q) {
    values.push(q);
    const index = values.length;
    where.push(`
      (
        to_tsvector(
          'simple',
          coalesce(name, '') || ' ' ||
          coalesce(generic_name, '') || ' ' ||
          coalesce(sku, '') || ' ' ||
          coalesce(barcode, '') || ' ' ||
          coalesce(batch_lot, '')
        ) @@ plainto_tsquery('simple', $${index})
        OR lower(name) LIKE '%' || lower($${index}) || '%'
        OR lower(generic_name) LIKE '%' || lower($${index}) || '%'
        OR lower(sku) LIKE lower($${index}) || '%'
        OR lower(coalesce(barcode, '')) LIKE lower($${index}) || '%'
        OR lower(batch_lot) LIKE '%' || lower($${index}) || '%'
      )
    `);
  }

  const category = params.get('category');
  if (category && category !== 'all') {
    values.push(category);
    where.push(`category = $${values.length}`);
  }

  const supplier = params.get('supplier');
  if (supplier && supplier !== 'all') {
    values.push(supplier);
    where.push(`supplier = $${values.length}`);
  }

  const status = params.get('status');
  if (status && status !== 'all') {
    if (status === 'low-stock') {
      where.push("stock_status IN ('low', 'critical')");
    } else if (status === 'alerts') {
      const expiryAlertDays = Math.max(
        0,
        Math.min(3650, Number(params.get('expiryAlertDays')) || 30)
      );
      values.push(expiryAlertDays);
      where.push(`
        (
          stock_status IN ('low', 'critical', 'out', 'expired')
          OR (
            expiry_date >= current_date
            AND expiry_date <= current_date + ($${values.length}::int * interval '1 day')
          )
        )
      `);
    } else if (status === 'expiring-soon') {
      const expiryAlertDays = Math.max(
        0,
        Math.min(3650, Number(params.get('expiryAlertDays')) || 30)
      );
      values.push(expiryAlertDays);
      where.push(`
        expiry_date >= current_date
        AND expiry_date <= current_date + ($${values.length}::int * interval '1 day')
      `);
    } else {
      values.push(status);
      where.push(`stock_status = $${values.length}`);
    }
  }

  if (cursor && !params.has('offset')) {
    values.push(cursor.name.toLowerCase(), cursor.id);
    where.push(`(lower(name), id) > ($${values.length - 1}, $${values.length})`);
  }

  values.push(limit + 1);
  const limitIndex = values.length;
  if (params.has('offset')) values.push(offset);
  const offsetSql = params.has('offset') ? `OFFSET $${limitIndex + 1}` : '';
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const result = await getPosPool().query(
    `
    SELECT data, lower(name) AS cursor_name, id
    FROM pos_tenant_inventory
    ${whereSql}
    ORDER BY lower(name) ASC, id ASC
    LIMIT $${limitIndex}
    ${offsetSql}
    `,
    values
  );

  const rows = result.rows.slice(0, limit);
  const last = rows[rows.length - 1];
  const total =
    params.get('includeTotal') === 'true'
      ? Number(
          (
            await getPosPool().query(
              `SELECT count(*)::bigint AS total FROM pos_tenant_inventory ${whereSql}`,
              values.slice(0, params.has('offset') ? -2 : -1)
            )
          ).rows[0]?.total ?? 0
        )
      : undefined;

  const overlaidRows = await overlayInventoryBalances(
    auth,
    rows.map((row) => row.data as Record<string, unknown>)
  );
  return NextResponse.json({
    items: overlaidRows.map((row) => protectInventoryFinancials(row, auth)),
    nextCursor:
      result.rows.length > limit && last
        ? encodeCursor({ name: last.cursor_name, id: last.id })
        : null,
    limit,
    total,
  });
}

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    assertTenantActive(auth);
    const storeName = getStoreName(request);
    await assertRetailOnlyFeature(auth, storeName);
    const permission = READ_PERMISSIONS[storeName];
    if (storeName === 'users') {
      const isUserAdministrator =
        auth.user.role === 'owner' ||
        auth.user.role === 'super-admin' ||
        auth.user.permissions.includes('users');
      const canViewCashierDirectory =
        isUserAdministrator || auth.user.permissions.includes('reports') || isViewOnlyUser(auth);
      if (!canViewCashierDirectory) {
        return NextResponse.json([auth.user]);
      }
      const users = await getPosPool().query(
        `SELECT * FROM pos_app_users WHERE tenant_id = $1 ORDER BY lower(name), id`,
        [auth.tenantId]
      );
      if (isUserAdministrator) return NextResponse.json(users.rows.map(publicUser));

      // Report users need stable cashier ids/names for filtering, but do not
      // need access to private account details or permission assignments.
      return NextResponse.json(
        users.rows.map((row) => {
          const user = publicUser(row);
          if (user.id === auth.user.id) return user;
          return {
            ...user,
            email: '',
            phone: undefined,
            permissions: [],
            pin: '',
          };
        })
      );
    }
    if (permission) assertAnyPermission(auth, permission);
    if (
      storeName === 'inventory' &&
      (request.nextUrl.searchParams.has('limit') ||
        request.nextUrl.searchParams.has('cursor') ||
        request.nextUrl.searchParams.has('scan') ||
        request.nextUrl.searchParams.has('ids') ||
        request.nextUrl.searchParams.has('metrics') ||
        request.nextUrl.searchParams.has('offset') ||
        request.nextUrl.searchParams.has('q') ||
        request.nextUrl.searchParams.has('category') ||
        request.nextUrl.searchParams.has('supplier') ||
        request.nextUrl.searchParams.has('status') ||
        request.nextUrl.searchParams.has('sellable'))
    ) {
      return await getInventoryPage(request, auth);
    }
    if (storeName === 'sales' && request.nextUrl.searchParams.get('metrics') === 'true') {
      assertAnyPermission(auth, ['dashboard', 'reports']);
      return await getSalesMetrics(request, auth);
    }
    if (storeName === 'sales' && request.nextUrl.searchParams.has('report')) {
      return await getReportRows(request, auth);
    }
    if (storeName === 'sales' && request.nextUrl.searchParams.has('limit')) {
      assertAnyPermission(auth, ['reports', 'credit-sales', 'refunds']);
      return await getSalesPage(request, auth);
    }
    if (storeName === 'sales') {
      assertAnyPermission(auth, ['reports', 'credit-sales', 'refunds']);
    }
    if (storeName === 'expenses' && request.nextUrl.searchParams.has('limit')) {
      return await getExpensesPage(request, auth.tenantId);
    }

    const result = await getPosPool().query(
      `SELECT data FROM pos_tenant_records
       WHERE tenant_id = $1 AND store_name = $2 ORDER BY updated_at DESC`,
      [auth.tenantId, storeName]
    );

    if (storeName === 'settings' && isViewOnlyUser(auth)) {
      return NextResponse.json(result.rows.map((row) => reportSafeSettings(row.data)));
    }
    return NextResponse.json(result.rows.map((row) => row.data));
  } catch (error) {
    return errorResponse(error);
  }
}

export async function PUT(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const auth = await requireAuth(request);
    assertTenantActive(auth);
    const storeName = getStoreName(request);
    await assertRetailOnlyFeature(auth, storeName);
    if (['inventory', 'stockMovements', 'sales'].includes(storeName)) {
      throw new HttpError(
        405,
        'Inventory and sales must use validated command endpoints',
        'COMMAND_ENDPOINT_REQUIRED'
      );
    }
    const permission = WRITE_PERMISSIONS[storeName];
    const body = await request.json();
    let records = (Array.isArray(body) ? body : [body]) as PosRecord[];
    if (records.length === 0 || records.length > 500) {
      throw new HttpError(400, 'Write batch must contain 1 to 500 records', 'VALIDATION_ERROR');
    }
    const selfProfileRequest =
      storeName === 'users' &&
      records.length === 1 &&
      records[0]?.id === auth.user.id &&
      !records[0]?.newPassword;
    const expenseHeadsOnly =
      storeName === 'settings' &&
      !auth.user.permissions.includes('settings') &&
      auth.user.permissions.includes('expense-heads');
    const categoriesOnly =
      storeName === 'settings' &&
      !auth.user.permissions.includes('settings') &&
      auth.user.permissions.includes('categories');
    // Every authenticated user may update their own profile name. This is
    // deliberately limited to a single self-profile request; role,
    // permissions, status, and password changes remain protected below.
    if (permission && !selfProfileRequest && !expenseHeadsOnly && !categoriesOnly) {
      assertWritePermission(auth, permission);
      await assertTenantPlanPermission(auth.tenantId, permission);
    }
    if (expenseHeadsOnly) {
      await assertTenantPlanPermission(auth.tenantId, 'expense-heads');
    }
    if (categoriesOnly) {
      await assertTenantPlanPermission(auth.tenantId, 'categories');
    }

    if (storeName === 'inputVat') {
      for (const record of records) {
        const date = typeof record.date === 'string' ? record.date : '';
        const vendorName = typeof record.vendorName === 'string' ? record.vendorName.trim() : '';
        const goodsAmount = Number(record.goodsAmount);
        const inputVatAmount = Number(record.inputVatAmount);
        if (
          !record.id ||
          !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
          !vendorName ||
          !Number.isFinite(goodsAmount) ||
          goodsAmount < 0 ||
          !Number.isFinite(inputVatAmount) ||
          inputVatAmount < 0
        ) {
          throw new HttpError(
            400,
            'Input VAT record contains invalid required fields',
            'VALIDATION_ERROR'
          );
        }
        if (
          Math.abs(goodsAmount * 100 - Math.round(goodsAmount * 100)) > 1e-8 ||
          Math.abs(inputVatAmount * 100 - Math.round(inputVatAmount * 100)) > 1e-8
        ) {
          throw new HttpError(
            400,
            'Input VAT amounts must use at most two decimal places',
            'VALIDATION_ERROR'
          );
        }
        record.vendorName = vendorName;
        record.goodsAmount = goodsAmount;
        record.inputVatAmount = inputVatAmount;
        if (record.totalInvoiceAmount !== undefined && record.totalInvoiceAmount !== null) {
          const totalInvoiceAmount = Number(record.totalInvoiceAmount);
          if (!Number.isFinite(totalInvoiceAmount) || totalInvoiceAmount < 0) {
            throw new HttpError(400, 'Total invoice amount is invalid', 'VALIDATION_ERROR');
          }
          if (Math.abs(totalInvoiceAmount * 100 - Math.round(totalInvoiceAmount * 100)) > 1e-8) {
            throw new HttpError(
              400,
              'Total invoice amount must use at most two decimal places',
              'VALIDATION_ERROR'
            );
          }
          record.totalInvoiceAmount = totalInvoiceAmount;
        }
      }
    }

    if (storeName === 'customers') {
      const phoneOwners = new Map<string, string>();
      for (const record of records) {
        const phone = typeof record.phone === 'string' ? record.phone.trim() : '';
        const normalizedPhone = phone.replace(/[^\d+]/g, '');
        if (!normalizedPhone) {
          throw new HttpError(400, 'Customer phone number is required', 'PHONE_REQUIRED');
        }
        const batchOwner = phoneOwners.get(normalizedPhone);
        if (batchOwner && batchOwner !== record.id) {
          throw new HttpError(409, 'Customer phone numbers must be unique', 'DUPLICATE_PHONE');
        }
        phoneOwners.set(normalizedPhone, record.id as string);
        const duplicate = await getPosPool().query(
          `SELECT data->>'name' AS name
           FROM pos_tenant_records
           WHERE tenant_id = $1 AND store_name = 'customers'
             AND record_id <> $2
             AND regexp_replace(coalesce(data->>'phone', ''), '[^0-9+]', '', 'g') = $3
           LIMIT 1`,
          [auth.tenantId, record.id, normalizedPhone]
        );
        if (duplicate.rowCount) {
          throw new HttpError(
            409,
            `This phone number already belongs to ${duplicate.rows[0]?.name ?? 'another customer'}`,
            'DUPLICATE_PHONE'
          );
        }
        record.phone = normalizedPhone;

        if (record.discountRules !== undefined) {
          if (!Array.isArray(record.discountRules) || record.discountRules.length > 100) {
            throw new HttpError(400, 'Customer discount rules are invalid', 'VALIDATION_ERROR');
          }
          const seenProducts = new Set<string>();
          record.discountRules = record.discountRules.map((value) => {
            if (!value || typeof value !== 'object' || Array.isArray(value)) {
              throw new HttpError(400, 'Customer discount rule is invalid', 'VALIDATION_ERROR');
            }
            const rule = value as Record<string, unknown>;
            const inventoryItemId =
              typeof rule.inventoryItemId === 'string' ? rule.inventoryItemId.trim() : '';
            const discountValue = Number(rule.value);
            const maxQuantity =
              rule.maxQuantity === undefined ? undefined : Number(rule.maxQuantity);
            if (
              typeof rule.id !== 'string' ||
              !inventoryItemId ||
              seenProducts.has(inventoryItemId) ||
              !['percentage', 'fixed-unit-price'].includes(String(rule.type)) ||
              !Number.isFinite(discountValue) ||
              discountValue < 0 ||
              (rule.type === 'percentage' && discountValue > 100) ||
              typeof rule.active !== 'boolean' ||
              (maxQuantity !== undefined && (!Number.isInteger(maxQuantity) || maxQuantity < 1))
            ) {
              throw new HttpError(400, 'Customer discount rule is invalid', 'VALIDATION_ERROR');
            }
            seenProducts.add(inventoryItemId);
            return {
              id: rule.id,
              inventoryItemId,
              type: rule.type,
              value: discountValue,
              active: rule.active,
              ...(maxQuantity === undefined ? {} : { maxQuantity }),
            };
          });
        }
      }
    }

    if (storeName === 'users') {
      const savedUsers = [];
      for (const record of records) {
        if (!record?.id || typeof record.id !== 'string') {
          throw new HttpError(400, 'User id is required', 'VALIDATION_ERROR');
        }
        const email = typeof record.email === 'string' ? record.email.trim().toLowerCase() : '';
        const phone = typeof record.phone === 'string' ? normalizePhoneForLogin(record.phone) : '';
        const name = typeof record.name === 'string' ? record.name.trim() : '';
        if (!name) throw new HttpError(400, 'User name is required', 'VALIDATION_ERROR');
        if (!email && !phone) {
          throw new HttpError(
            400,
            'Provide an email address or phone number for this user to sign in',
            'LOGIN_IDENTIFIER_REQUIRED'
          );
        }
        const existing = await getPosPool().query(
          `SELECT * FROM pos_app_users WHERE tenant_id = $1 AND id = $2`,
          [auth.tenantId, record.id]
        );
        const current = existing.rows[0];
        const emailConflict = email
          ? await getPosPool().query(
              `SELECT 1 FROM pos_app_users
           WHERE lower(email) = $1
             AND NOT (tenant_id = $2 AND id = $3)
           LIMIT 1`,
              [email, auth.tenantId, record.id]
            )
          : { rowCount: 0 };
        if (emailConflict.rowCount) {
          throw new HttpError(409, 'An account already uses this email address', 'DUPLICATE_EMAIL');
        }
        if (phone) {
          const phoneConflict = await getPosPool().query(
            `SELECT name FROM pos_app_users
             WHERE id <> $1
               AND (
                 regexp_replace(coalesce(phone, ''), '[^0-9+]', '', 'g') = $2
                 OR ('+234' || substring(regexp_replace(coalesce(phone, ''), '[^0-9+]', '', 'g') from 2)) = $2
                 OR ('+' || regexp_replace(coalesce(phone, ''), '[^0-9+]', '', 'g')) = $2
               )
             LIMIT 1`,
            [record.id, phone]
          );
          if (phoneConflict.rowCount) {
            throw new HttpError(
              409,
              `This phone number already belongs to ${phoneConflict.rows[0]?.name ?? 'another user'}`,
              'DUPLICATE_PHONE'
            );
          }
        }
        const allowedRoles = new Set([
          'super-admin',
          'owner',
          'manager',
          'cashier',
          'inventory',
          'receptionist',
          'housekeeping',
          'booking-agent',
          'accountant',
          'expense-clerk',
          'auditor',
          'viewer',
          'custom',
        ]);
        const suppliedRole = typeof record.role === 'string' ? record.role : '';
        if (suppliedRole && !allowedRoles.has(suppliedRole)) {
          throw new HttpError(400, 'This user role is not valid.', 'INVALID_ROLE');
        }
        const requestedRole = suppliedRole || current?.role || 'cashier';
        const requestedStatus = record.status
          ? record.status === 'suspended'
            ? 'suspended'
            : 'active'
          : current?.status || 'active';
        const actingUserIsAdmin = ['owner', 'super-admin'].includes(auth.user.role);
        const protectedRoles = ['owner', 'super-admin', 'manager'];
        const isSelf = current?.id === auth.user.id;
        if (isSelf && current && requestedRole !== current.role) {
          throw new HttpError(
            403,
            'You cannot change your own role.',
            'SELF_ROLE_CHANGE_FORBIDDEN'
          );
        }
        if (isSelf && current && requestedStatus !== current.status) {
          throw new HttpError(
            403,
            'You cannot suspend or reactivate your own account.',
            'SELF_STATUS_CHANGE_FORBIDDEN'
          );
        }
        if (isSelf && current && Array.isArray(record.permissions)) {
          const currentPermissions = [
            ...(Array.isArray(current.permissions) ? current.permissions : []),
          ].sort();
          const requestedPermissionsForSelf = [
            ...record.permissions.filter((permission) => typeof permission === 'string'),
          ].sort();
          if (JSON.stringify(currentPermissions) !== JSON.stringify(requestedPermissionsForSelf)) {
            throw new HttpError(
              403,
              'You cannot change your own permissions.',
              'SELF_PERMISSION_CHANGE_FORBIDDEN'
            );
          }
        }
        if (requestedRole === 'super-admin' && auth.user.role !== 'super-admin') {
          throw new HttpError(
            403,
            'Only a super admin can grant the super-admin role.',
            'SUPER_ADMIN_ROLE_REQUIRED'
          );
        }
        if (current?.role === 'super-admin' && auth.user.role !== 'super-admin') {
          throw new HttpError(
            403,
            'Only a super admin can modify a super-admin account.',
            'SUPER_ADMIN_ROLE_REQUIRED'
          );
        }
        if (
          !actingUserIsAdmin &&
          (protectedRoles.includes(requestedRole) || protectedRoles.includes(current?.role))
        ) {
          throw new HttpError(
            403,
            'Only an owner can create or modify owner or manager accounts',
            'ADMIN_ROLE_REQUIRED'
          );
        }
        const requestedPermissions: Permission[] = (() => {
          const suppliedValues: unknown[] = (
            Array.isArray(record.permissions)
              ? record.permissions
              : Array.isArray(current?.permissions)
                ? current.permissions
                : []
          ) as unknown[];
          const supplied = suppliedValues.filter(
            (permission: unknown): permission is string => typeof permission === 'string'
          );
          const unknown = supplied.filter(
            (permission) => !ALL_PERMISSIONS.includes(permission as Permission)
          );
          if (unknown.length > 0) {
            throw new HttpError(400, `Unknown permission: ${unknown[0]}`, 'INVALID_PERMISSION');
          }
          const duplicateFree = [...new Set(supplied)] as Permission[];
          const plan = getSubscriptionPlan('delux');
          const unavailable = duplicateFree.filter(
            (permission) => !plan.permissions.includes(permission)
          );
          if (unavailable.length > 0) {
            throw new HttpError(
              403,
              `The selected permission is not available on the current subscription: ${unavailable[0]}`,
              'PLAN_UPGRADE_REQUIRED'
            );
          }
          return duplicateFree;
        })();
        for (const permission of requestedPermissions) {
          await assertTenantPlanPermission(auth.tenantId, permission);
        }
        if (
          !actingUserIsAdmin &&
          requestedPermissions.some((permission) => !auth.user.permissions.includes(permission))
        ) {
          throw new HttpError(
            403,
            'You cannot grant permissions that your own account does not have',
            'PERMISSION_ESCALATION_FORBIDDEN'
          );
        }
        const newPassword = typeof record.newPassword === 'string' ? record.newPassword : '';
        if (!current && newPassword.length < 10) {
          throw new HttpError(
            400,
            'New users require a password of at least 10 characters',
            'WEAK_PASSWORD'
          );
        }
        const strengthError = newPassword ? passwordStrengthError(newPassword) : null;
        if (strengthError) throw new HttpError(400, strengthError, 'WEAK_PASSWORD');
        const passwordHash = newPassword
          ? await hashPasswordServer(newPassword)
          : current?.password_hash;
        const pin = typeof record.pin === 'string' ? record.pin.trim() : '';
        const pinHash = pin ? await hashPasswordServer(pin) : (current?.pin_hash ?? null);
        const saved = await getPosPool().query(
          `INSERT INTO pos_app_users (
            tenant_id, id, name, email, phone, role, permissions, status, branch,
            pin_hash, password_hash, password_updated_at, created_at, updated_at
          ) VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, nullif($9, ''), $10, $11,
            CASE WHEN $12 THEN now() ELSE NULL END, now(), now())
          ON CONFLICT (tenant_id, id) DO UPDATE SET
            name = EXCLUDED.name,
            email = EXCLUDED.email,
            phone = EXCLUDED.phone,
            role = EXCLUDED.role,
            permissions = EXCLUDED.permissions,
            status = EXCLUDED.status,
            branch = EXCLUDED.branch,
            pin_hash = EXCLUDED.pin_hash,
            password_hash = EXCLUDED.password_hash,
            password_updated_at = CASE WHEN $12 THEN now() ELSE pos_app_users.password_updated_at END,
            updated_at = now()
          RETURNING *`,
          [
            auth.tenantId,
            record.id,
            name,
            email || null,
            phone,
            requestedRole,
            JSON.stringify(requestedPermissions),
            requestedStatus,
            typeof record.branch === 'string' ? record.branch : '',
            pinHash,
            passwordHash,
            Boolean(newPassword),
          ]
        );
        const safeUser = publicUser(saved.rows[0]);
        savedUsers.push(safeUser);
        await getPosPool().query(
          "INSERT INTO pos_audit_log (tenant_id, user_id, action, entity_type, entity_id, after_data) VALUES ($1, $2, $3, 'user', $4, $5::jsonb)",
          [
            auth.tenantId,
            auth.user.id,
            current ? 'user.updated' : 'user.created',
            safeUser.id,
            JSON.stringify(safeUser),
          ]
        );
      }
      return NextResponse.json({ ok: true, users: savedUsers });
    }

    const client = await getPosPool().connect();

    try {
      await client.query('BEGIN');
      if (storeName === 'sales') {
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
          `sales-reset:${auth.tenantId}`,
        ]);
      }
      if (storeName === 'settings') {
        for (const record of records) {
          if (
            record.themeColor !== undefined &&
            (typeof record.themeColor !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(record.themeColor))
          ) {
            throw new HttpError(
              400,
              'Branding colour must be a six-digit hex value',
              'VALIDATION_ERROR'
            );
          }
        }
        const existing = await client.query(
          `SELECT data FROM pos_tenant_records
           WHERE tenant_id = $1 AND store_name = 'settings' AND record_id = 'settings' LIMIT 1`,
          [auth.tenantId]
        );
        const currentSettings = existing.rows[0]?.data;
        if (expenseHeadsOnly) {
          let expenseCategories: string[] | undefined;
          for (const record of records) {
            const categories = record.expenseCategories;
            const cleanedCategories = Array.isArray(categories)
              ? categories.map((category) =>
                  typeof category === 'string' ? category.trim().replace(/\s+/g, ' ') : ''
                )
              : [];
            const normalizedCategories = cleanedCategories.map((category) =>
              category.toLowerCase()
            );
            if (
              !Array.isArray(categories) ||
              categories.length > 200 ||
              cleanedCategories.some(
                (category) => category.trim().length < 1 || category.trim().length > 80
              ) ||
              new Set(normalizedCategories).size !== normalizedCategories.length
            ) {
              throw new HttpError(
                403,
                'This account can only manage valid expense heads.',
                'EXPENSE_HEAD_PERMISSION_REQUIRED'
              );
            }
            expenseCategories = cleanedCategories;
          }
          records = records.map((record) => ({
            ...(currentSettings ?? {}),
            id: 'settings',
            expenseCategories,
            updatedAt: record.updatedAt,
          }));
        }
        if (categoriesOnly) {
          const preservedExpenseCategories = records[0]?.expenseCategories;
          let productCategories: string[] | undefined;
          for (const record of records) {
            const categories = record.productCategories;
            const cleanedCategories = Array.isArray(categories)
              ? categories.map((category) =>
                  typeof category === 'string' ? category.trim().replace(/\s+/g, ' ') : ''
                )
              : [];
            const normalizedCategories = cleanedCategories.map((category) =>
              category.toLowerCase()
            );
            if (
              !Array.isArray(categories) ||
              categories.length > 200 ||
              cleanedCategories.some((category) => category.length < 1 || category.length > 80) ||
              new Set(normalizedCategories).size !== normalizedCategories.length
            ) {
              throw new HttpError(
                403,
                'This account can only manage valid product categories.',
                'CATEGORY_PERMISSION_REQUIRED'
              );
            }
            productCategories = cleanedCategories;
          }
          records = records.map((record) => ({
            ...(currentSettings ?? {}),
            id: 'settings',
            productCategories,
            ...(expenseHeadsOnly && preservedExpenseCategories
              ? { expenseCategories: preservedExpenseCategories }
              : {}),
            updatedAt: record.updatedAt,
          }));
        }
        records = records.map((record) => ({
          ...record,
          subscriptionPlanId:
            record.subscriptionPlanId === 'starter' ||
            record.subscriptionPlanId === 'pro' ||
            record.subscriptionPlanId === 'delux'
              ? record.subscriptionPlanId
              : (currentSettings?.subscriptionPlanId ?? 'starter'),
          subscriptionStatus:
            currentSettings?.subscriptionStatus ?? record.subscriptionStatus ?? 'active',
          subscriptionRenewsAt:
            currentSettings?.subscriptionRenewsAt ?? record.subscriptionRenewsAt,
        }));
      }

      if (storeName === 'inventory') {
        const settingsResult = await client.query(
          `SELECT data FROM pos_tenant_records
           WHERE tenant_id = $1 AND store_name = 'settings' AND record_id = 'settings' LIMIT 1`,
          [auth.tenantId]
        );
        const plan = getSubscriptionPlan(settingsResult.rows[0]?.data?.subscriptionPlanId);
        if (process.env.DEPLOYMENT_MODE !== 'onprem' && plan.productLimit) {
          const existingInventory = await client.query(
            'SELECT count(*)::bigint AS product_count FROM pos_tenant_inventory WHERE tenant_id = $1',
            [auth.tenantId]
          );
          const currentProductCount = Number(existingInventory.rows[0]?.product_count ?? 0);
          const incomingIds = Array.from(
            new Set(records.flatMap((record) => (typeof record.id === 'string' ? [record.id] : [])))
          );
          const existingIncoming = await client.query(
            `
            SELECT id
            FROM pos_tenant_inventory
            WHERE tenant_id = $1 AND id = ANY($2::text[])
            `,
            [auth.tenantId, incomingIds]
          );
          const existingIncomingIds = new Set<string>(
            existingIncoming.rows.map((row) => row.id as string)
          );
          const newProductCount = incomingIds.filter((id) => !existingIncomingIds.has(id)).length;
          if (currentProductCount + newProductCount > plan.productLimit) {
            throw new Error(
              `${plan.name} allows ${plan.productLimit.toLocaleString()} distinct product/batch records. Stock quantities do not count toward this limit.`
            );
          }
        }
      }

      for (const record of records) {
        if (!record?.id || typeof record.id !== 'string') {
          throw new Error('POS record is missing an id');
        }

        if (storeName === 'inventory' && typeof record._expectedUpdatedAt === 'string') {
          const existing = await client.query(
            `
            SELECT data->>'updatedAt' AS updated_at
            FROM pos_tenant_records
            WHERE tenant_id = $1 AND store_name = 'inventory' AND record_id = $2
            FOR UPDATE
            `,
            [auth.tenantId, record.id]
          );
          const currentUpdatedAt = existing.rows[0]?.updated_at;
          if (currentUpdatedAt && currentUpdatedAt !== record._expectedUpdatedAt) {
            throw new Error(
              'Inventory changed while this transaction was being processed. Reload stock and try again.'
            );
          }
        }

        const storedRecord = prepareRecordForStorage(record);
        await client.query(
          `
          INSERT INTO pos_tenant_records (tenant_id, store_name, record_id, data)
          VALUES ($1, $2, $3, $4::jsonb)
          ON CONFLICT (tenant_id, store_name, record_id)
          DO UPDATE SET data = EXCLUDED.data,
            version = pos_tenant_records.version + 1, updated_at = now()
          `,
          [auth.tenantId, storeName, record.id, JSON.stringify(storedRecord)]
        );

        if (storeName === 'inventory') {
          await upsertTenantInventoryIndex(
            client,
            auth.tenantId,
            storedRecord as PosRecord & { id: string }
          );
        }
        if (storeName === 'sales') {
          await upsertTenantSaleIndex(
            client,
            auth.tenantId,
            storedRecord as PosRecord & { id: string }
          );
        }
        if (storeName === 'expenses') {
          await upsertTenantExpenseIndex(
            client,
            auth.tenantId,
            storedRecord as PosRecord & { id: string }
          );
        }
      }
      await client.query(
        `INSERT INTO pos_audit_log
          (tenant_id, user_id, action, entity_type, metadata)
         VALUES ($1, $2, 'records.upserted', $3, $4::jsonb)`,
        [auth.tenantId, auth.user.id, storeName, JSON.stringify({ count: records.length })]
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function DELETE(request: NextRequest) {
  try {
    assertSameOrigin(request);
    const auth = await requireAuth(request);
    assertTenantActive(auth);
    const storeName = getStoreName(request);
    await assertRetailOnlyFeature(auth, storeName);
    if (storeName === 'sales' || storeName === 'stockMovements' || storeName === 'inputVat') {
      throw new HttpError(405, 'Financial records cannot be directly deleted', 'DELETE_FORBIDDEN');
    }
    if (storeName === 'inventory') {
      assertWritePermission(auth, 'delete-product');
      await assertTenantPlanPermission(auth.tenantId, 'delete-product');
    }
    const permission = WRITE_PERMISSIONS[storeName];
    if (permission && storeName !== 'inventory') {
      assertWritePermission(auth, permission);
      await assertTenantPlanPermission(auth.tenantId, permission);
    }
    const { id } = await request.json();
    if (!id || typeof id !== 'string') {
      throw new Error('POS record id is required');
    }

    if (storeName === 'users') {
      if (id === auth.user.id) {
        throw new HttpError(400, 'You cannot delete your active account', 'SELF_DELETE');
      }
      const target = await getPosPool().query(
        'SELECT role FROM pos_app_users WHERE tenant_id = $1 AND id = $2',
        [auth.tenantId, id]
      );
      const actingUserIsAdmin = ['owner', 'super-admin'].includes(auth.user.role);
      if (
        !actingUserIsAdmin &&
        ['owner', 'super-admin', 'manager'].includes(target.rows[0]?.role)
      ) {
        throw new HttpError(
          403,
          'Only an owner can delete owner or manager accounts',
          'ADMIN_ROLE_REQUIRED'
        );
      }
      if (['owner', 'super-admin'].includes(target.rows[0]?.role)) {
        const remaining = await getPosPool().query(
          `SELECT count(*)::int AS count FROM pos_app_users
           WHERE tenant_id = $1 AND id <> $2 AND status = 'active'
             AND role IN ('owner', 'super-admin')`,
          [auth.tenantId, id]
        );
        if (Number(remaining.rows[0]?.count ?? 0) < 1) {
          throw new HttpError(400, 'At least one active owner must remain', 'LAST_OWNER');
        }
      }
      await getPosPool().query('DELETE FROM pos_app_users WHERE tenant_id = $1 AND id = $2', [
        auth.tenantId,
        id,
      ]);
      await getPosPool().query(
        "INSERT INTO pos_audit_log (tenant_id, user_id, action, entity_type, entity_id, metadata) VALUES ($1, $2, 'user.deleted', 'user', $3, $4::jsonb)",
        [
          auth.tenantId,
          auth.user.id,
          id,
          JSON.stringify({ targetRole: target.rows[0]?.role ?? null }),
        ]
      );
      return NextResponse.json({ ok: true });
    }

    const client = await getPosPool().connect();
    try {
      await client.query('BEGIN');
      if (storeName === 'sales') {
        await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
          `sales-reset:${auth.tenantId}`,
        ]);
      }
      await client.query(
        `DELETE FROM pos_tenant_records
         WHERE tenant_id = $1 AND store_name = $2 AND record_id = $3`,
        [auth.tenantId, storeName, id]
      );
      if (storeName === 'inventory') {
        await client.query(
          `DELETE FROM pos_branch_inventory
           WHERE tenant_id = $1 AND inventory_item_id = $2`,
          [auth.tenantId, id]
        );
        await client.query('DELETE FROM pos_tenant_inventory WHERE tenant_id = $1 AND id = $2', [
          auth.tenantId,
          id,
        ]);
      }
      if (storeName === 'sales') {
        await client.query('DELETE FROM pos_tenant_sales WHERE tenant_id = $1 AND id = $2', [
          auth.tenantId,
          id,
        ]);
      }
      if (storeName === 'expenses') {
        await client.query('DELETE FROM pos_tenant_expenses WHERE tenant_id = $1 AND id = $2', [
          auth.tenantId,
          id,
        ]);
      }
      await client.query(
        `INSERT INTO pos_audit_log
          (tenant_id, user_id, action, entity_type, entity_id)
         VALUES ($1, $2, 'record.deleted', $3, $4)`,
        [auth.tenantId, auth.user.id, storeName, id]
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    return errorResponse(error);
  }
}
