import {
  BusinessSettings,
  Customer,
  ExpenseRecord,
  InputVatRecord,
  InventoryItem,
  SaleTransaction,
  StockMovement,
  SyncQueueItem,
  TovaUser,
  Vendor,
  HospitalityService,
  HospitalityReservation,
  HospitalityGuest,
} from './types';
import { isExpiringSoon, normalizeInventoryItem } from './stock';
import { defaultSettings } from './seeds';
import { reportDateKey } from './report-date';

const DB_NAME = 'tovapos-local-first';
// Increment whenever a new object store is added so existing browsers create it.
const DB_VERSION = 7;
let activeTenantId = 'anonymous';
let activeBranch = 'Main Store';

type StoreName =
  | 'inventory'
  | 'stockMovements'
  | 'sales'
  | 'syncQueue'
  | 'users'
  | 'customers'
  | 'vendors'
  | 'expenses'
  | 'inputVat'
  | 'settings'
  | 'hospitalityServices'
  | 'hospitalityReservations'
  | 'hospitalityGuests';

const STORE_NAMES: StoreName[] = [
  'inventory',
  'stockMovements',
  'sales',
  'syncQueue',
  'users',
  'customers',
  'vendors',
  'expenses',
  'inputVat',
  'settings',
  'hospitalityServices',
  'hospitalityReservations',
  'hospitalityGuests',
];

export interface InventoryPageResult {
  items: InventoryItem[];
  nextCursor: string | null;
  limit: number;
  total?: number;
}

export interface InventoryMetrics {
  totalProducts: number;
  totalUnits: number;
  lowStock: number;
  criticalStock: number;
  outOfStock: number;
  expired: number;
  expiringSoon: number;
  totalValue: number;
  potentialProfit: number;
}

export interface SalesMetrics {
  completedCount: number;
  refundedCount: number;
  voidedCount: number;
  revenue: number;
  grossProfit: number;
  cogs: number;
  expenses: number;
  netProfit: number;
  receivables: number;
  cashSales: number;
  nonCashSales: number;
  vatCollected: number;
  topProducts: {
    inventoryItemId: string;
    name: string;
    qty: number;
    revenue: number;
    profit: number;
  }[];
  expenseCategories: [string, number][];
}

export interface ReportRowsResult<T = unknown> {
  rows: T[];
  limit: number;
  offset: number;
  diagnostics?: {
    completedSalesInPeriod: number;
    cashierCompletedSalesAllTime: number;
    matchedCompletedSales: number;
    resolvedCashierId: string;
    resolvedCashierName: string;
  };
}

export interface InventoryPageInput {
  q?: string;
  category?: string;
  supplier?: string;
  status?: string;
  cursor?: string;
  offset?: number;
  limit?: number;
  includeTotal?: boolean;
  expiryAlertDays?: number;
  sellable?: boolean;
  signal?: AbortSignal;
}

function canUseIndexedDb(): boolean {
  return typeof window !== 'undefined' && 'indexedDB' in window;
}

function storageKey(storeName: StoreName): string {
  return `tovapos.${activeTenantId}.${activeBranch}.${storeName}`;
}

function cleanForBrowserStorage<T extends { id: string }>(item: T, storeName?: StoreName): T {
  const cleanItem = { ...item } as Record<string, unknown>;
  delete cleanItem._expectedUpdatedAt;
  if (storeName === 'users') {
    delete cleanItem.passwordHash;
    delete cleanItem.passwordSalt;
    delete cleanItem.newPassword;
    delete cleanItem.pin;
  }
  return cleanItem as T;
}

function shouldUsePostgresStore(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof fetch !== 'undefined' &&
    process.env.NEXT_PUBLIC_STORAGE_DRIVER === 'postgres'
  );
}

let inventoryReconciliationPromise: Promise<void> | null = null;

/** Repair indexed balances from the transactional stock ledger before trusting a snapshot. */
export async function reconcileInventoryBalances(productId?: string): Promise<void> {
  if (!shouldUsePostgresStore()) return;
  if (!productId && inventoryReconciliationPromise) {
    await inventoryReconciliationPromise;
    return;
  }
  const task = (async () => {
    const response = await fetch('/api/commands/inventory-reconcile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(productId ? { productId } : {}),
      cache: 'no-store',
    });
    const payload = (await response.json().catch(() => null)) as { error?: string } | null;
    if (!response.ok) {
      throw new Error(payload?.error ?? 'Inventory reconciliation could not be completed');
    }
  })();
  if (!productId) inventoryReconciliationPromise = task;
  try {
    await task;
  } finally {
    if (!productId) inventoryReconciliationPromise = null;
  }
}

function isNetworkFailure(error: unknown): boolean {
  return (
    (typeof navigator !== 'undefined' && !navigator.onLine) ||
    error instanceof TypeError ||
    (error instanceof Error && /fetch|network|load failed/i.test(error.message))
  );
}

async function apiRequest<T>(
  storeName: StoreName,
  init?: RequestInit,
  params?: Record<string, string | number | boolean | undefined>
): Promise<T> {
  const query = new URLSearchParams({ store: storeName });
  Object.entries(params ?? {}).forEach(([key, value]) => {
    if (value !== undefined && value !== '') query.set(key, String(value));
  });
  const response = await fetch(`/api/pos-store?${query.toString()}`, {
    ...init,
    cache: 'no-store',
    signal: init?.signal ?? AbortSignal.timeout(10_000),
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
  });

  if (!response.ok) {
    const error = (await response.json().catch(() => null)) as { error?: string } | null;
    throw new Error(error?.error ?? `POS store request failed with ${response.status}`);
  }

  return response.json() as Promise<T>;
}

async function getAllFromBrowser<T>(storeName: StoreName): Promise<T[]> {
  if (!canUseIndexedDb()) {
    const raw = window.localStorage.getItem(storageKey(storeName));
    return raw ? (JSON.parse(raw) as T[]) : [];
  }

  const db = await openDb();
  const transaction = db.transaction(storeName, 'readonly');
  const done = transactionDone(transaction);
  const records = await requestToPromise<T[]>(transaction.objectStore(storeName).getAll());
  await done;
  return records;
}

async function putOneInBrowser<T extends { id: string }>(
  storeName: StoreName,
  item: T
): Promise<void> {
  if (!canUseIndexedDb()) {
    const raw = window.localStorage.getItem(storageKey(storeName));
    const existing = raw ? (JSON.parse(raw) as T[]) : [];
    const cleanItem = cleanForBrowserStorage(item, storeName);
    window.localStorage.setItem(
      storageKey(storeName),
      JSON.stringify([...existing.filter((record) => record.id !== item.id), cleanItem])
    );
    return;
  }
  const db = await openDb();
  const transaction = db.transaction(storeName, 'readwrite');
  const done = transactionDone(transaction);
  transaction.objectStore(storeName).put(cleanForBrowserStorage(item, storeName));
  await done;
}

async function putManyInBrowser<T extends { id: string }>(
  storeName: StoreName,
  items: T[]
): Promise<void> {
  if (!canUseIndexedDb()) {
    const raw = window.localStorage.getItem(storageKey(storeName));
    const existing = raw ? (JSON.parse(raw) as T[]) : [];
    const cleanItems = items.map((item) => cleanForBrowserStorage(item, storeName));
    const incoming = new Set(cleanItems.map((item) => item.id));
    window.localStorage.setItem(
      storageKey(storeName),
      JSON.stringify([...existing.filter((record) => !incoming.has(record.id)), ...cleanItems])
    );
    return;
  }
  const db = await openDb();
  const transaction = db.transaction(storeName, 'readwrite');
  const done = transactionDone(transaction);
  const store = transaction.objectStore(storeName);
  items.forEach((item) => store.put(cleanForBrowserStorage(item, storeName)));
  await done;
}

async function replaceBrowserStore<T extends { id: string }>(
  storeName: StoreName,
  items: T[]
): Promise<void> {
  if (!canUseIndexedDb()) {
    window.localStorage.setItem(
      storageKey(storeName),
      JSON.stringify(items.map((item) => cleanForBrowserStorage(item, storeName)))
    );
    return;
  }
  const db = await openDb();
  const transaction = db.transaction(storeName, 'readwrite');
  const done = transactionDone(transaction);
  const store = transaction.objectStore(storeName);
  store.clear();
  items.forEach((item) => store.put(cleanForBrowserStorage(item, storeName)));
  await done;
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const timeout = window.setTimeout(
      () => reject(new Error('Browser storage request timed out')),
      5_000
    );
    request.onsuccess = () => {
      window.clearTimeout(timeout);
      resolve(request.result);
    };
    request.onerror = () => {
      window.clearTimeout(timeout);
      reject(request.error);
    };
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    const timeout = window.setTimeout(() => {
      try {
        transaction.abort();
      } catch {
        // The transaction may already be complete.
      }
      reject(new Error('Browser storage transaction timed out'));
    }, 5_000);
    transaction.oncomplete = () => {
      window.clearTimeout(timeout);
      resolve();
    };
    transaction.onerror = () => {
      window.clearTimeout(timeout);
      reject(transaction.error);
    };
    transaction.onabort = () => {
      window.clearTimeout(timeout);
      reject(transaction.error ?? new Error('Browser storage transaction was cancelled'));
    };
  });
}

let dbPromise: Promise<IDBDatabase> | null = null;

export function setLocalTenant(tenantId: string, branch = 'Main Store'): void {
  const normalized = tenantId.trim() || 'anonymous';
  const normalizedBranch = branch.trim() || 'Main Store';
  if (normalized === activeTenantId && normalizedBranch === activeBranch) return;
  if (dbPromise) void dbPromise.then((database) => database.close()).catch(() => undefined);
  dbPromise = null;
  activeTenantId = normalized;
  activeBranch = normalizedBranch;
}

export async function ensureCleanLocalDatabase(): Promise<void> {
  return Promise.resolve();
}

function openDb(): Promise<IDBDatabase> {
  if (!canUseIndexedDb()) {
    return Promise.reject(new Error('IndexedDB is not available'));
  }

  if (!dbPromise) {
    const pending = new Promise<IDBDatabase>((resolve, reject) => {
      const request = window.indexedDB.open(
        `${DB_NAME}-${activeTenantId}-${activeBranch}`,
        DB_VERSION
      );
      let settled = false;
      const timeout = window.setTimeout(() => {
        settled = true;
        reject(new Error('Browser storage is blocked. Close older TOVAPOS tabs and try again.'));
      }, 4_000);

      request.onupgradeneeded = () => {
        const db = request.result;
        STORE_NAMES.forEach((name) => {
          if (!db.objectStoreNames.contains(name)) {
            db.createObjectStore(name, { keyPath: 'id' });
          }
        });
      };

      request.onsuccess = () => {
        window.clearTimeout(timeout);
        if (settled) request.result.close();
        else resolve(request.result);
      };
      request.onerror = () => {
        window.clearTimeout(timeout);
        reject(request.error);
      };
      request.onblocked = () => {
        window.clearTimeout(timeout);
        settled = true;
        reject(new Error('Browser storage is blocked. Close older TOVAPOS tabs and try again.'));
      };
    });
    dbPromise = pending;
    void pending.catch(() => {
      if (dbPromise === pending) dbPromise = null;
    });
  }

  return dbPromise;
}

async function getAll<T>(storeName: StoreName): Promise<T[]> {
  if (shouldUsePostgresStore() && storeName !== 'syncQueue') {
    try {
      const records = await apiRequest<T[]>(storeName);
      void replaceBrowserStore(
        storeName,
        records.filter(
          (record): record is T & { id: string } =>
            Boolean(record) &&
            typeof record === 'object' &&
            typeof (record as { id?: unknown }).id === 'string'
        )
      ).catch((error) => console.warn(`Unable to cache ${storeName} in this browser`, error));
      return records;
    } catch (error) {
      if (!isNetworkFailure(error)) throw error;
      console.warn(`Postgres unavailable while loading ${storeName}; using tenant cache`, error);
    }
  }

  return getAllFromBrowser<T>(storeName);
}

async function putOne<T extends { id: string }>(storeName: StoreName, item: T): Promise<void> {
  if (shouldUsePostgresStore() && storeName !== 'syncQueue') {
    try {
      await apiRequest<{ ok: true }>(storeName, {
        method: 'PUT',
        body: JSON.stringify(item),
      });
    } catch (error) {
      if (!isNetworkFailure(error)) throw error;
      if (
        storeName === 'hospitalityServices' ||
        storeName === 'hospitalityReservations' ||
        storeName === 'hospitalityGuests'
      ) {
        const entity =
          storeName === 'hospitalityServices'
            ? 'hospitalityService'
            : storeName === 'hospitalityReservations'
              ? 'hospitalityReservation'
              : 'hospitalityGuest';
        await saveSyncQueueItem({
          id: `sync-${entity}-${item.id}`,
          operationId: `offline-${entity}-${item.id}`,
          idempotencyKey: `offline-${entity}-${item.id}`,
          entity,
          entityId: item.id,
          action: 'update',
          payload: item,
          createdAt: new Date().toISOString(),
          createdOffline: true,
          attempts: 0,
          status: 'pending',
        });
      }
    }
    await putOneInBrowser(storeName, item);
    return;
  }

  if (!canUseIndexedDb()) {
    const existing = await getAll<T>(storeName);
    const cleanItem = cleanForBrowserStorage(item, storeName);
    const next = [...existing.filter((record) => record.id !== item.id), cleanItem];
    window.localStorage.setItem(storageKey(storeName), JSON.stringify(next));
    return;
  }

  await putOneInBrowser(storeName, item);
}

async function putMany<T extends { id: string }>(storeName: StoreName, items: T[]): Promise<void> {
  if (shouldUsePostgresStore() && storeName !== 'syncQueue') {
    try {
      await apiRequest<{ ok: true }>(storeName, {
        method: 'PUT',
        body: JSON.stringify(items),
      });
    } catch (error) {
      if (!isNetworkFailure(error)) throw error;
    }
    await putManyInBrowser(storeName, items);
    return;
  }

  if (!canUseIndexedDb()) {
    const existing = await getAll<T>(storeName);
    const cleanItems = items.map((item) => cleanForBrowserStorage(item, storeName));
    const incoming = new Map(cleanItems.map((item) => [item.id, item]));
    const next = [...existing.filter((record) => !incoming.has(record.id)), ...cleanItems];
    window.localStorage.setItem(storageKey(storeName), JSON.stringify(next));
    return;
  }

  await putManyInBrowser(storeName, items);
}

async function deleteOne(storeName: StoreName, id: string): Promise<void> {
  if (shouldUsePostgresStore() && storeName !== 'syncQueue') {
    await apiRequest<{ ok: true }>(storeName, {
      method: 'DELETE',
      body: JSON.stringify({ id }),
    });
    return;
  }

  if (!canUseIndexedDb()) {
    const existing = await getAll<{ id: string }>(storeName);
    window.localStorage.setItem(
      storageKey(storeName),
      JSON.stringify(existing.filter((record) => record.id !== id))
    );
    return;
  }

  const db = await openDb();
  const transaction = db.transaction(storeName, 'readwrite');
  const done = transactionDone(transaction);
  transaction.objectStore(storeName).delete(id);
  await done;
}

export async function loadInventory(seed: InventoryItem[]): Promise<InventoryItem[]> {
  if (shouldUsePostgresStore()) {
    try {
      const result = await apiRequest<InventoryPageResult>('inventory', undefined, {
        limit: 500,
        includeTotal: true,
      });
      void putManyInBrowser('inventory', result.items).catch((error) =>
        console.warn('Unable to cache inventory in this browser', error)
      );
      if (result.items.length > 0 || seed.length === 0) {
        return result.items.map(normalizeInventoryItem);
      }
    } catch (error) {
      if (!isNetworkFailure(error)) throw error;
    }
  }

  const existing = await getAll<InventoryItem>('inventory');
  if (existing.length > 0) {
    return existing.map(normalizeInventoryItem);
  }

  const seeded = seed.map((item) => normalizeInventoryItem(item));
  await putMany('inventory', seeded);
  return seeded;
}

export async function warmInventoryCache(maxPages = 10): Promise<number> {
  if (!shouldUsePostgresStore()) {
    return (await getAllFromBrowser<InventoryItem>('inventory')).length;
  }

  let cursor: string | undefined;
  let cached = 0;
  for (let page = 0; page < maxPages; page += 1) {
    const result = await apiRequest<InventoryPageResult>('inventory', undefined, {
      limit: 500,
      cursor,
    });
    if (result.items.length === 0) break;
    await putManyInBrowser('inventory', result.items.map(normalizeInventoryItem));
    cached += result.items.length;
    if (!result.nextCursor) break;
    cursor = result.nextCursor;
  }
  return cached;
}

export async function loadInventoryPage(
  input: InventoryPageInput = {}
): Promise<InventoryPageResult> {
  if (shouldUsePostgresStore()) {
    try {
      const { signal, ...params } = input;
      const result = await apiRequest<InventoryPageResult>(
        'inventory',
        { signal },
        {
          ...params,
          limit: input.limit ?? 100,
        }
      );
      void putManyInBrowser('inventory', result.items).catch((error) =>
        console.warn('Unable to cache inventory in this browser', error)
      );
      return {
        ...result,
        items: result.items.map((item) =>
          normalizeInventoryItem(item, input.expiryAlertDays ?? 30)
        ),
      };
    } catch (error) {
      if (input.signal?.aborted) throw error;
      if (!isNetworkFailure(error)) throw error;
    }
  }

  const expiryAlertDays = Math.max(0, Number(input.expiryAlertDays) || 30);
  const allItems = (await getAllFromBrowser<InventoryItem>('inventory'))
    .map((item) => normalizeInventoryItem(item, expiryAlertDays))
    .filter((item) => item.productStatus !== 'inactive');
  const q = input.q?.trim().toLowerCase();
  const filtered = allItems
    .filter((item) => {
      const matchesQuery =
        !q ||
        item.name.toLowerCase().includes(q) ||
        item.genericName.toLowerCase().includes(q) ||
        item.sku.toLowerCase().startsWith(q) ||
        item.barcode?.toLowerCase().startsWith(q) ||
        item.batchLot.toLowerCase().includes(q);
      const matchesCategory =
        !input.category || input.category === 'all' || item.category === input.category;
      const matchesSupplier =
        !input.supplier || input.supplier === 'all' || item.supplier === input.supplier;
      const matchesStatus =
        !input.status || input.status === 'all' || item.stockStatus === input.status;
      const matchesSellable = !input.sellable || item.currentQty > 0;
      return matchesQuery && matchesCategory && matchesSupplier && matchesStatus && matchesSellable;
    })
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  const limit = Math.max(1, Math.min(500, Math.floor(input.limit ?? 100)));
  const offset = Math.max(0, Math.floor(input.offset ?? 0));
  return {
    items: filtered.slice(offset, offset + limit),
    nextCursor: offset + limit < filtered.length ? 'browser-next-page' : null,
    limit,
    total: input.includeTotal ? filtered.length : undefined,
  };
}

/** Load every inventory row matching the supplied filters, without pagination. */
export async function loadCompleteInventory(
  input: Omit<InventoryPageInput, 'cursor' | 'offset' | 'limit' | 'includeTotal'> = {}
): Promise<InventoryItem[]> {
  const rows: InventoryItem[] = [];
  const pageSize = 500;
  let cursor: string | undefined;
  let offset = 0;

  while (true) {
    const result = await loadInventoryPage({
      ...input,
      ...(shouldUsePostgresStore() ? { cursor } : { offset }),
      limit: pageSize,
      includeTotal: false,
    });
    rows.push(...result.items);
    if (!result.nextCursor || result.items.length === 0) return rows;
    if (shouldUsePostgresStore()) cursor = result.nextCursor;
    else offset += result.items.length;
  }
}

export async function loadInventoryMetrics(
  expiryAlertDays = 30,
  options: {
    requireServer?: boolean;
    q?: string;
    category?: string;
    supplier?: string;
    status?: string;
  } = {}
): Promise<InventoryMetrics> {
  if (shouldUsePostgresStore() || options.requireServer) {
    return apiRequest<InventoryMetrics>('inventory', undefined, {
      metrics: true,
      expiryAlertDays,
      q: options.q,
      category: options.category,
      supplier: options.supplier,
      status: options.status,
    });
  }

  const query = options.q?.trim().toLowerCase();
  const allItems = (await getAllFromBrowser<InventoryItem>('inventory'))
    .map((item) => normalizeInventoryItem(item, expiryAlertDays))
    .filter((item) => {
      const matchesQuery =
        !query ||
        [item.name, item.genericName, item.sku, item.barcode ?? '', item.batchLot].some((field) =>
          field.toLowerCase().includes(query)
        );
      const matchesCategory =
        !options.category || options.category === 'all' || item.category === options.category;
      const matchesSupplier =
        !options.supplier || options.supplier === 'all' || item.supplier === options.supplier;
      const matchesStatus =
        !options.status ||
        options.status === 'all' ||
        (options.status === 'low-stock'
          ? ['low', 'critical'].includes(item.stockStatus)
          : options.status === 'alerts'
            ? ['low', 'critical', 'out', 'expired', 'expiring-soon'].includes(item.stockStatus)
            : item.stockStatus === options.status);
      return matchesQuery && matchesCategory && matchesSupplier && matchesStatus;
    });
  return {
    totalProducts: allItems.length,
    totalUnits: allItems.reduce((sum, item) => sum + item.currentQty, 0),
    lowStock: allItems.filter(
      (item) => item.stockStatus === 'low' || item.stockStatus === 'critical'
    ).length,
    criticalStock: allItems.filter((item) => item.stockStatus === 'critical').length,
    outOfStock: allItems.filter((item) => item.stockStatus === 'out').length,
    expired: allItems.filter((item) => item.stockStatus === 'expired').length,
    expiringSoon: allItems.filter((item) => {
      return isExpiringSoon(item.expiryDate, expiryAlertDays);
    }).length,
    totalValue: allItems.reduce((sum, item) => sum + item.currentQty * item.unitCost, 0),
    potentialProfit: allItems.reduce(
      (sum, item) => sum + item.currentQty * (item.sellingPrice - item.unitCost),
      0
    ),
  };
}

export async function loadSalesMetrics(
  input: { from?: string; to?: string; requireServer?: boolean } = {}
): Promise<SalesMetrics> {
  if (shouldUsePostgresStore() || input.requireServer) {
    return apiRequest<SalesMetrics>('sales', undefined, {
      metrics: true,
      from: input.from,
      to: input.to,
    });
  }

  const [sales, expenses] = await Promise.all([loadSales(), loadExpenses()]);
  const inRange = (value: string) => {
    const date = reportDateKey(value);
    return Boolean(date && (!input.from || date >= input.from) && (!input.to || date <= input.to));
  };
  const completed = sales.filter((sale) => sale.status === 'completed' && inRange(sale.timestamp));
  const recordedExpenses = expenses.filter(
    (expense) => expense.status === 'recorded' && inRange(expense.incurredAt)
  );
  const topProducts = new Map<string, SalesMetrics['topProducts'][number]>();
  let cogs = 0;
  completed.forEach((sale) => {
    sale.items.forEach((item) => {
      const current = topProducts.get(item.inventoryItemId) ?? {
        inventoryItemId: item.inventoryItemId,
        name: item.name,
        qty: 0,
        revenue: 0,
        profit: 0,
      };
      const revenue = Math.max(
        0,
        Number(item.lineTotal ?? item.unitPrice * item.quantity * (1 - item.discount / 100)) -
          (item.taxMode === 'inclusive' ? Number(item.taxAmount ?? 0) : 0)
      );
      const lineCost = Number(item.unitCost || 0) * item.quantity;
      current.qty += item.quantity * Math.max(1, Number(item.unitsPerSale) || 1);
      current.revenue += revenue;
      current.profit += revenue - lineCost;
      cogs += lineCost;
      topProducts.set(item.inventoryItemId, current);
    });
  });
  const grossProfit = [...topProducts.values()].reduce((sum, item) => sum + item.profit, 0);
  const expenseTotal = recordedExpenses.reduce((sum, expense) => sum + expense.amount, 0);
  const expenseCategories = new Map<string, number>();
  recordedExpenses.forEach((expense) => {
    expenseCategories.set(
      expense.category,
      (expenseCategories.get(expense.category) ?? 0) + expense.amount
    );
  });

  return {
    completedCount: completed.length,
    refundedCount: sales.filter((sale) => sale.status === 'refunded' && inRange(sale.timestamp))
      .length,
    voidedCount: sales.filter((sale) => sale.status === 'voided' && inRange(sale.timestamp)).length,
    revenue: completed.reduce((sum, sale) => sum + sale.grandTotal, 0),
    grossProfit,
    cogs,
    expenses: expenseTotal,
    netProfit: grossProfit - expenseTotal,
    receivables: completed.reduce((sum, sale) => sum + Number(sale.amountDue ?? 0), 0),
    cashSales: completed
      .filter((sale) => sale.paymentMethod === 'cash')
      .reduce((sum, sale) => sum + sale.grandTotal, 0),
    nonCashSales: completed
      .filter((sale) => sale.paymentMethod !== 'cash')
      .reduce((sum, sale) => sum + sale.grandTotal, 0),
    vatCollected: completed.reduce((sum, sale) => sum + Number(sale.taxAmount || 0), 0),
    topProducts: [...topProducts.values()].sort((a, b) => b.revenue - a.revenue).slice(0, 10),
    expenseCategories: [...expenseCategories.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10),
  };
}

export async function loadReportRows<T = unknown>(input: {
  report: string;
  from?: string;
  to?: string;
  cashierId?: string;
  cashierName?: string;
  productId?: string;
  warehouseType?: string;
  warehouseLocationId?: string;
  limit?: number;
  offset?: number;
  requireServer?: boolean;
}): Promise<ReportRowsResult<T>> {
  if (shouldUsePostgresStore() || input.requireServer) {
    try {
      return await apiRequest<ReportRowsResult<T>>('sales', undefined, {
        report: input.report,
        from: input.from,
        to: input.to,
        cashierId: input.cashierId,
        cashierName: input.cashierName,
        productId: input.productId,
        warehouseType: input.warehouseType,
        warehouseLocationId: input.warehouseLocationId,
        limit: input.limit ?? 100,
        offset: input.offset ?? 0,
      });
    } catch (error) {
      if (!isNetworkFailure(error) || input.requireServer) throw error;
    }
  }

  if (input.report === 'sales-by-cashier-detail') {
    const sales = await getAllFromBrowser<SaleTransaction>('sales');
    const selectedName = input.cashierName?.trim().toLowerCase();
    const filtered = sales
      .filter((sale) => {
        const timestamp = new Date(sale.timestamp).getTime();
        const fromTime = input.from ? reportBoundaryTimestamp(input.from, false) : undefined;
        const toTime = input.to ? reportBoundaryTimestamp(input.to, true) : undefined;
        const sameCashier =
          !input.cashierId ||
          sale.cashierId === input.cashierId ||
          (!sale.cashierId &&
            selectedName !== undefined &&
            sale.cashier.trim().toLowerCase() === selectedName);
        return Boolean(
          Number.isFinite(timestamp) &&
          sameCashier &&
          (fromTime === undefined || timestamp >= fromTime) &&
          (toTime === undefined || timestamp < toTime) &&
          sale.status === 'completed'
        );
      })
      .sort((left, right) => right.timestamp.localeCompare(left.timestamp));
    const offset = input.offset ?? 0;
    const limit = input.limit ?? 100;
    return {
      rows: filtered.slice(offset, offset + limit) as T[],
      limit,
      offset,
    };
  }

  return {
    rows: [],
    limit: input.limit ?? 100,
    offset: input.offset ?? 0,
  };
}

function reportBoundaryTimestamp(value: string, endBoundary: boolean): number {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(year, month - 1, day);
    if (endBoundary) date.setDate(date.getDate() + 1);
    return date.getTime();
  }
  const parsed = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)
    ? new Date(`${value}:00+01:00`)
    : new Date(value);
  return parsed.getTime();
}

export async function loadInventoryByIds(ids: string[]): Promise<InventoryItem[]> {
  const uniqueIds = Array.from(new Set(ids.filter(Boolean)));
  if (uniqueIds.length === 0) return [];

  if (shouldUsePostgresStore()) {
    try {
      const records = await apiRequest<InventoryItem[]>('inventory', undefined, {
        ids: uniqueIds.join(','),
      });
      void putManyInBrowser('inventory', records).catch((error) =>
        console.warn('Unable to cache inventory in this browser', error)
      );
      return records.map(normalizeInventoryItem);
    } catch (error) {
      if (!isNetworkFailure(error)) throw error;
    }
  }

  const allItems = await getAllFromBrowser<InventoryItem>('inventory');
  const wanted = new Set(uniqueIds);
  return allItems.filter((item) => wanted.has(item.id)).map(normalizeInventoryItem);
}

export async function lookupInventoryItem(rawCode: string): Promise<InventoryItem | null> {
  const scan = rawCode.trim();
  if (!scan) return null;

  const { findInventoryItemByScan } = await import('./stock');
  // When online, the server is authoritative for branch quantity and price.
  // The cache is only a network-loss fallback.
  if (shouldUsePostgresStore()) {
    try {
      const result = await apiRequest<{ item: InventoryItem | null }>('inventory', undefined, {
        scan,
      });
      if (result.item) {
        void putOneInBrowser('inventory', result.item).catch((error) =>
          console.warn('Unable to cache the product in this browser', error)
        );
      }
      return result.item ? normalizeInventoryItem(result.item) : null;
    } catch (error) {
      if (!isNetworkFailure(error)) throw error;
    }
  }

  const cachedItems = (await getAllFromBrowser<InventoryItem>('inventory')).map(
    normalizeInventoryItem
  );
  const cachedMatch = findInventoryItemByScan(cachedItems, scan);
  if (cachedMatch) return cachedMatch;

  return null;
}

export async function loadUsers(
  seed: TovaUser[],
  options: { requireServer?: boolean } = {}
): Promise<TovaUser[]> {
  if (shouldUsePostgresStore() || options.requireServer) {
    try {
      const users = await apiRequest<TovaUser[]>('users');
      if (!options.requireServer) await replaceBrowserStore('users', users);
      return users;
    } catch (error) {
      if (!isNetworkFailure(error) || options.requireServer) throw error;
    }
  }

  const existing = await getAll<TovaUser>('users');
  if (existing.length > 0) return existing;
  await putMany('users', seed);
  return seed;
}

export async function saveUser(user: TovaUser): Promise<void> {
  await putOne('users', user);
}

export async function deleteUser(userId: string): Promise<void> {
  await deleteOne('users', userId);
}

export async function loadCustomers(seed: Customer[]): Promise<Customer[]> {
  const existing = await getAll<Customer>('customers');
  if (existing.length > 0) return existing;
  await putMany('customers', seed);
  return seed;
}

export async function saveCustomer(customer: Customer): Promise<void> {
  await putOne('customers', customer);
}

export async function deleteCustomer(customerId: string): Promise<void> {
  await deleteOne('customers', customerId);
}

export async function loadVendors(seed: Vendor[]): Promise<Vendor[]> {
  const existing = await getAll<Vendor>('vendors');
  if (existing.length > 0) return existing;
  await putMany('vendors', seed);
  return seed;
}

export async function saveVendor(vendor: Vendor): Promise<void> {
  await putOne('vendors', vendor);
}

export async function deleteVendor(vendorId: string): Promise<void> {
  await deleteOne('vendors', vendorId);
}

export async function loadSettings(
  seed: BusinessSettings,
  options: { requireServer?: boolean } = {}
): Promise<BusinessSettings> {
  if (options.requireServer) {
    const records = await apiRequest<BusinessSettings[]>('settings');
    if (records.length === 0) return seed;
    return normalizeSettings(records[0], seed);
  }
  const existing = await getAll<BusinessSettings>('settings');
  if (existing.length > 0) return normalizeSettings(existing[0], seed);
  await putOne('settings', seed);
  return seed;
}

export async function saveSettings(settings: BusinessSettings): Promise<void> {
  await putOne('settings', normalizeSettings(settings, defaultSettings));
}

export async function loadHospitalityServices(): Promise<HospitalityService[]> {
  return getAll<HospitalityService>('hospitalityServices');
}

export async function saveHospitalityService(service: HospitalityService): Promise<void> {
  await putOne('hospitalityServices', service);
}

export async function loadHospitalityReservations(): Promise<HospitalityReservation[]> {
  return getAll<HospitalityReservation>('hospitalityReservations');
}

export async function saveHospitalityReservation(
  reservation: HospitalityReservation
): Promise<void> {
  await putOne('hospitalityReservations', reservation);
}

export async function loadHospitalityGuests(): Promise<HospitalityGuest[]> {
  return getAll<HospitalityGuest>('hospitalityGuests');
}

export async function saveHospitalityGuest(guest: HospitalityGuest): Promise<void> {
  await putOne('hospitalityGuests', guest);
}

function normalizeSettings(settings: BusinessSettings, seed: BusinessSettings): BusinessSettings {
  const configuredTaxRates = settings.taxRates ?? seed.taxRates ?? [];
  const taxRates = configuredTaxRates.length
    ? configuredTaxRates
    : Number(settings.taxRate) > 0
      ? [
          {
            id: 'default-vat',
            name: 'VAT',
            rate: Number(settings.taxRate),
            mode: settings.taxMode ?? 'exclusive',
            active: true,
          },
        ]
      : [];
  return {
    ...seed,
    ...settings,
    notificationChannels: {
      inApp: settings.notificationChannels?.inApp ?? seed.notificationChannels?.inApp ?? true,
      dashboard:
        settings.notificationChannels?.dashboard ?? seed.notificationChannels?.dashboard ?? true,
      email: settings.notificationChannels?.email ?? seed.notificationChannels?.email ?? false,
    },
    branches: settings.branches?.length ? settings.branches : seed.branches,
    productCategories: settings.productCategories?.length
      ? settings.productCategories
      : seed.productCategories,
    expenseCategories: settings.expenseCategories?.length
      ? settings.expenseCategories
      : seed.expenseCategories,
    paymentMethods: settings.paymentMethods?.length ? settings.paymentMethods : seed.paymentMethods,
    taxRates,
    barcodeMarginTopMm: settings.barcodeMarginTopMm ?? seed.barcodeMarginTopMm ?? 2,
    barcodeMarginRightMm: settings.barcodeMarginRightMm ?? seed.barcodeMarginRightMm ?? 2,
    barcodeMarginBottomMm: settings.barcodeMarginBottomMm ?? seed.barcodeMarginBottomMm ?? 2,
    barcodeMarginLeftMm: settings.barcodeMarginLeftMm ?? seed.barcodeMarginLeftMm ?? 2,
    barcodeGraphicWidthPercent:
      settings.barcodeGraphicWidthPercent ?? seed.barcodeGraphicWidthPercent ?? 100,
    barcodeGraphicHeightMm: settings.barcodeGraphicHeightMm ?? seed.barcodeGraphicHeightMm ?? 20,
    subscriptionPlanId: settings.subscriptionPlanId ?? seed.subscriptionPlanId ?? 'starter',
    subscriptionStatus: settings.subscriptionStatus ?? seed.subscriptionStatus ?? 'active',
    subscriptionRenewsAt: settings.subscriptionRenewsAt ?? seed.subscriptionRenewsAt,
  };
}

export async function deleteInventoryItem(inventoryId: string): Promise<void> {
  await deleteOne('inventory', inventoryId);
}

export async function saveInventoryItem(item: InventoryItem): Promise<void> {
  await putOne('inventory', normalizeInventoryItem(item));
}

export async function saveInventoryItems(items: InventoryItem[]): Promise<void> {
  await putMany('inventory', items.map(normalizeInventoryItem));
}

export async function loadStockMovements(): Promise<StockMovement[]> {
  if (shouldUsePostgresStore()) {
    try {
      const movements = await apiRequest<StockMovement[]>('stockMovements', undefined, {
        limit: 1000,
      });
      void putManyInBrowser('stockMovements', movements).catch(() => undefined);
      return movements.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    } catch (error) {
      if (!isNetworkFailure(error)) throw error;
    }
  }
  const movements = await getAll<StockMovement>('stockMovements');
  return movements.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function saveStockMovements(movements: StockMovement[]): Promise<void> {
  await putMany('stockMovements', movements);
}

export async function loadSales(): Promise<SaleTransaction[]> {
  if (shouldUsePostgresStore()) {
    try {
      const sales = await apiRequest<SaleTransaction[]>('sales', undefined, { limit: 500 });
      void replaceBrowserStore('sales', sales).catch((error) =>
        console.warn('Unable to replace cached sales in this browser', error)
      );
      return sales.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
    } catch (error) {
      if (!isNetworkFailure(error)) throw error;
    }
  }

  const sales = await getAll<SaleTransaction>('sales');
  return sales.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
}

export async function saveSale(sale: SaleTransaction): Promise<void> {
  await putOne('sales', sale);
}

export async function loadExpenses(): Promise<ExpenseRecord[]> {
  if (shouldUsePostgresStore()) {
    try {
      const expenses = await apiRequest<ExpenseRecord[]>('expenses', undefined, { limit: 500 });
      void putManyInBrowser('expenses', expenses).catch((error) =>
        console.warn('Unable to cache expenses in this browser', error)
      );
      return expenses.sort((a, b) => b.incurredAt.localeCompare(a.incurredAt));
    } catch (error) {
      if (!isNetworkFailure(error)) throw error;
    }
  }

  const expenses = await getAll<ExpenseRecord>('expenses');
  return expenses.sort((a, b) => b.incurredAt.localeCompare(a.incurredAt));
}

export async function saveExpense(expense: ExpenseRecord): Promise<void> {
  await putOne('expenses', expense);
}

export async function loadInputVatRecords(): Promise<InputVatRecord[]> {
  if (shouldUsePostgresStore()) {
    try {
      const records = await apiRequest<InputVatRecord[]>('inputVat', undefined, { limit: 500 });
      void putManyInBrowser('inputVat', records).catch(() => undefined);
      return records.sort((a, b) => b.date.localeCompare(a.date));
    } catch (error) {
      if (!isNetworkFailure(error)) throw error;
    }
  }
  const records = await getAll<InputVatRecord>('inputVat');
  return records.sort((a, b) => b.date.localeCompare(a.date));
}

export async function saveInputVatRecord(record: InputVatRecord): Promise<void> {
  await putOne('inputVat', record);
}

export async function loadSyncQueue(): Promise<SyncQueueItem[]> {
  const queue = await getAllFromBrowser<SyncQueueItem>('syncQueue');
  return queue.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function saveSyncQueueItem(item: SyncQueueItem): Promise<void> {
  await putOne('syncQueue', item);
}

export async function saveSyncQueueItems(items: SyncQueueItem[]): Promise<void> {
  await putMany('syncQueue', items);
}

/**
 * Persists every part of an offline checkout as one IndexedDB transaction.
 * A browser/process interruption therefore leaves either the complete sale or
 * none of it, never inventory without its matching sale and replay command.
 */
export async function saveOfflineSaleBundle(input: {
  inventory: InventoryItem[];
  stockMovements: StockMovement[];
  sale: SaleTransaction;
  customer?: Customer | null;
  queueItems: SyncQueueItem[];
}): Promise<void> {
  if (!canUseIndexedDb()) {
    // localStorage has no cross-key transactions. Keep snapshots so ordinary
    // quota/write failures can still be rolled back on legacy browsers.
    const stores: StoreName[] = ['inventory', 'stockMovements', 'sales', 'customers', 'syncQueue'];
    const snapshots = new Map(
      stores.map((store) => [store, window.localStorage.getItem(storageKey(store))])
    );
    try {
      await putManyInBrowser('inventory', input.inventory.map(normalizeInventoryItem));
      await putManyInBrowser('stockMovements', input.stockMovements);
      await putOneInBrowser('sales', input.sale);
      if (input.customer) await putOneInBrowser('customers', input.customer);
      await putManyInBrowser('syncQueue', input.queueItems);
    } catch (error) {
      snapshots.forEach((value, store) => {
        if (value === null) window.localStorage.removeItem(storageKey(store));
        else window.localStorage.setItem(storageKey(store), value);
      });
      throw error;
    }
    return;
  }

  const db = await openDb();
  const transaction = db.transaction(
    ['inventory', 'stockMovements', 'sales', 'customers', 'syncQueue'],
    'readwrite'
  );
  const done = transactionDone(transaction);
  input.inventory.forEach((item) =>
    transaction
      .objectStore('inventory')
      .put(cleanForBrowserStorage(normalizeInventoryItem(item), 'inventory'))
  );
  input.stockMovements.forEach((item) =>
    transaction.objectStore('stockMovements').put(cleanForBrowserStorage(item, 'stockMovements'))
  );
  transaction.objectStore('sales').put(cleanForBrowserStorage(input.sale, 'sales'));
  if (input.customer) {
    transaction.objectStore('customers').put(cleanForBrowserStorage(input.customer, 'customers'));
  }
  input.queueItems.forEach((item) =>
    transaction.objectStore('syncQueue').put(cleanForBrowserStorage(item, 'syncQueue'))
  );
  await done;
}

/** Persist an offline inventory adjustment and its replay record atomically. */
export async function saveOfflineStockBundle(input: {
  inventory: InventoryItem;
  stockMovement?: StockMovement | null;
  queueItems: SyncQueueItem[];
}): Promise<void> {
  if (!canUseIndexedDb()) {
    const stores: StoreName[] = ['inventory', 'stockMovements', 'syncQueue'];
    const snapshots = new Map(
      stores.map((store) => [store, window.localStorage.getItem(storageKey(store))])
    );
    try {
      await putOneInBrowser('inventory', normalizeInventoryItem(input.inventory));
      if (input.stockMovement) await putOneInBrowser('stockMovements', input.stockMovement);
      await putManyInBrowser('syncQueue', input.queueItems);
    } catch (error) {
      snapshots.forEach((value, store) => {
        if (value === null) window.localStorage.removeItem(storageKey(store));
        else window.localStorage.setItem(storageKey(store), value);
      });
      throw error;
    }
    return;
  }

  const db = await openDb();
  const transaction = db.transaction(['inventory', 'stockMovements', 'syncQueue'], 'readwrite');
  const done = transactionDone(transaction);
  transaction
    .objectStore('inventory')
    .put(cleanForBrowserStorage(normalizeInventoryItem(input.inventory), 'inventory'));
  if (input.stockMovement) {
    transaction
      .objectStore('stockMovements')
      .put(cleanForBrowserStorage(input.stockMovement, 'stockMovements'));
  }
  input.queueItems.forEach((item) =>
    transaction.objectStore('syncQueue').put(cleanForBrowserStorage(item, 'syncQueue'))
  );
  await done;
}

export async function cacheInventoryLocally(items: InventoryItem[]): Promise<void> {
  await putManyInBrowser('inventory', items.map(normalizeInventoryItem));
}

export async function cacheSalesLocally(items: SaleTransaction[]): Promise<void> {
  await putManyInBrowser('sales', items);
}

export async function cacheCustomersLocally(items: Customer[]): Promise<void> {
  await putManyInBrowser('customers', items);
}

export async function cacheStockMovementsLocally(items: StockMovement[]): Promise<void> {
  await putManyInBrowser('stockMovements', items);
}

export async function cacheSyncQueueLocally(items: SyncQueueItem[]): Promise<void> {
  await putManyInBrowser('syncQueue', items);
}

/** Remove one offline operation and its unsent stock movement cache without touching products. */
export async function discardLocalSyncOperation(operationId: string): Promise<void> {
  const [queue, movements] = await Promise.all([
    loadSyncQueue(),
    getAllFromBrowser<StockMovement>('stockMovements'),
  ]);
  await Promise.all([
    replaceBrowserStore(
      'syncQueue',
      queue.filter((item) => item.operationId !== operationId)
    ),
    replaceBrowserStore(
      'stockMovements',
      movements.filter((movement) => movement.operationId !== operationId)
    ),
  ]);
}

/** Remove queued updates for a product before queuing its deletion. */
export async function discardPendingInventoryOperations(inventoryId: string): Promise<void> {
  const queue = await loadSyncQueue();
  const operationIds = new Set(
    queue
      .filter(
        (item) =>
          item.entity === 'inventory' &&
          item.entityId === inventoryId &&
          item.action !== 'delete' &&
          item.status !== 'synced'
      )
      .map((item) => item.operationId)
  );
  await Promise.all([...operationIds].map((operationId) => discardLocalSyncOperation(operationId)));
}

export function createSyncQueueItem(
  input: Pick<SyncQueueItem, 'entity' | 'entityId' | 'action' | 'payload'> &
    Partial<Pick<SyncQueueItem, 'operationId' | 'conflictStrategy' | 'dependsOn'>>
): SyncQueueItem {
  const now = new Date().toISOString();
  const operationId = input.operationId ?? `op-${input.entity}-${input.entityId}-${Date.now()}`;
  return {
    ...input,
    id: `sync-${operationId}-${input.entity}`,
    operationId,
    idempotencyKey: `${input.entity}:${input.action}:${input.entityId}:${operationId}`,
    createdAt: now,
    createdOffline: typeof navigator === 'undefined' ? true : !navigator.onLine,
    attempts: 0,
    status: 'pending',
  };
}
