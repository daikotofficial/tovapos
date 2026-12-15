'use client';

import React from 'react';
import {
  ChevronUp,
  ChevronDown,
  ChevronsUpDown,
  Edit2,
  Eye,
  AlertTriangle,
  ShieldAlert,
  FileText,
} from 'lucide-react';
import Badge from '@/components/ui/Badge';
import NiceSelect from '@/components/ui/NiceSelect';
import type { InventoryItem, StockStatus } from '@/lib/pos/types';
import { formatMoney } from '@/lib/pos/money';
import { getDaysUntilExpiry } from '@/lib/pos/stock';

interface InventoryTableProps {
  items: InventoryItem[];
  allItems: InventoryItem[];
  sortField: keyof InventoryItem;
  sortDir: 'asc' | 'desc';
  onSort: (field: keyof InventoryItem) => void;
  selectedIds: Set<string>;
  onToggleSelect: (id: string) => void;
  onToggleSelectAll: () => void;
  onEdit: (item: InventoryItem) => void;
  onViewBatch: (item: InventoryItem) => void;
  page: number;
  totalPages: number;
  perPage: number;
  totalItems: number;
  onPageChange: (page: number) => void;
  onPerPageChange: (v: number) => void;
  expiryAlertDays: number;
}

function SortIcon({
  field,
  sortField,
  sortDir,
}: {
  field: string;
  sortField: string;
  sortDir: 'asc' | 'desc';
}) {
  if (field !== sortField) return <ChevronsUpDown size={12} className="text-muted-foreground/50" />;
  return sortDir === 'asc' ? (
    <ChevronUp size={12} className="text-primary" />
  ) : (
    <ChevronDown size={12} className="text-primary" />
  );
}

function stockStatusVariant(
  status: StockStatus
): 'in-stock' | 'low' | 'critical' | 'out' | 'expiring-soon' | 'expired' {
  return status;
}

function expiryClass(expiryDate: string, expiryAlertDays: number): string {
  const days = getDaysUntilExpiry(expiryDate);
  if (days < 0) return 'text-danger font-semibold';
  if (days <= expiryAlertDays) return 'text-warning font-semibold';
  return 'text-foreground';
}

const columns: { key: keyof InventoryItem; label: string; sortable: boolean; width?: string }[] = [
  { key: 'name', label: 'Product / Brand', sortable: true, width: 'w-44' },
  { key: 'sku', label: 'SKU', sortable: true, width: 'w-32' },
  { key: 'category', label: 'Category', sortable: true, width: 'w-32' },
  { key: 'batchLot', label: 'Batch / Lot', sortable: false, width: 'w-28' },
  { key: 'currentQty', label: 'Qty', sortable: true, width: 'w-20' },
  { key: 'reorderLevel', label: 'Reorder Level', sortable: true, width: 'w-28' },
  { key: 'unitCost', label: 'Cost', sortable: true, width: 'w-28' },
  { key: 'sellingPrice', label: 'Price', sortable: true, width: 'w-28' },
  { key: 'expiryDate', label: 'Expiry Date', sortable: true, width: 'w-28' },
  { key: 'stockStatus', label: 'Status', sortable: true, width: 'w-28' },
];

export default function InventoryTable({
  items,
  allItems: _allItems,
  sortField,
  sortDir,
  onSort,
  selectedIds,
  onToggleSelect,
  onToggleSelectAll,
  onEdit,
  onViewBatch,
  page,
  totalPages,
  perPage,
  totalItems,
  onPageChange,
  onPerPageChange,
  expiryAlertDays,
}: InventoryTableProps) {
  const pageNumbers = Array.from({ length: Math.min(totalPages, 7) }, (_, i) => {
    if (totalPages <= 7) return i + 1;
    if (page <= 4) return i + 1;
    if (page >= totalPages - 3) return totalPages - 6 + i;
    return page - 3 + i;
  });

  return (
    <div className="bg-card border border-border rounded-xl shadow-card overflow-hidden">
      <div className="flex items-center justify-between gap-3 border-b border-border px-3 py-2.5 lg:hidden">
        <label className="inline-flex min-h-10 items-center gap-2 text-xs font-semibold text-foreground">
          <input
            type="checkbox"
            checked={items.length > 0 && items.every((item) => selectedIds.has(item.id))}
            onChange={onToggleSelectAll}
            aria-label="Select all products on this page"
            className="h-5 w-5 rounded border-border accent-primary"
          />
          Select page
        </label>
        <span className="text-xs text-muted-foreground">{selectedIds.size} selected</span>
      </div>
      <div className="space-y-3 p-3 lg:hidden">
        {items.length === 0 ? (
          <div className="px-4 py-12 text-center text-sm text-muted-foreground">
            No products found. Add a product or adjust the current filters.
          </div>
        ) : (
          items.map((item) => (
            <article key={item.id} className="rounded-lg border border-border p-3">
              <div className="flex items-start gap-3">
                <input
                  type="checkbox"
                  checked={selectedIds.has(item.id)}
                  onChange={() => onToggleSelect(item.id)}
                  aria-label={`Select ${item.name}`}
                  className="mt-1 h-5 w-5 shrink-0 rounded border-border accent-primary"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <h3 className="break-words text-sm font-semibold text-foreground">
                      {item.name}
                    </h3>
                    {item.isControlled && (
                      <ShieldAlert
                        size={13}
                        className="text-danger"
                        aria-label="Controlled substance"
                      />
                    )}
                    {item.requiresApproval && !item.isControlled ? (
                      <Badge variant="approval" />
                    ) : (
                      !item.isControlled && <Badge variant="standard" />
                    )}
                    <Badge variant={stockStatusVariant(item.stockStatus)} />
                  </div>
                  {item.genericName && (
                    <p className="mt-0.5 text-xs text-muted-foreground">{item.genericName}</p>
                  )}
                  {item.variantName && (
                    <p className="mt-0.5 break-words text-xs text-muted-foreground">
                      {item.variantName}
                    </p>
                  )}
                  <p className="mt-1 break-all text-[11px] text-muted-foreground">
                    {item.sku} · {item.category}
                  </p>
                  {item.barcode && (
                    <p className="mt-0.5 break-all font-mono text-[10px] text-muted-foreground">
                      Barcode: {item.barcode}
                    </p>
                  )}
                </div>
              </div>
              <dl className="mt-3 grid grid-cols-2 gap-2 text-xs">
                <div className="rounded-md bg-muted/40 p-2">
                  <dt className="text-muted-foreground">Stock</dt>
                  <dd className="mt-0.5 font-semibold tabular-nums">
                    {item.currentQty} {item.unitOfMeasurement || 'units'}{' '}
                    <span className="font-normal text-muted-foreground">
                      · reorder at {item.reorderLevel}
                    </span>
                  </dd>
                </div>
                <div className="rounded-md bg-muted/40 p-2">
                  <dt className="text-muted-foreground">Unit cost</dt>
                  <dd className="mt-0.5 font-semibold tabular-nums">
                    {formatMoney(item.unitCost)}
                  </dd>
                </div>
                <div className="rounded-md bg-muted/40 p-2">
                  <dt className="text-muted-foreground">Selling price</dt>
                  <dd className="mt-0.5 font-semibold tabular-nums">
                    {formatMoney(item.sellingPrice)}
                  </dd>
                </div>
                <div className="rounded-md bg-muted/40 p-2">
                  <dt className="text-muted-foreground">Expiry</dt>
                  <dd className={`mt-0.5 ${expiryClass(item.expiryDate, expiryAlertDays)}`}>
                    {item.expiryDate || '—'}
                  </dd>
                </div>
                <div className="rounded-md bg-muted/40 p-2">
                  <dt className="text-muted-foreground">Batch / lot</dt>
                  <dd className="mt-0.5 truncate font-medium">{item.batchLot || '—'}</dd>
                </div>
                <div className="col-span-2 rounded-md bg-muted/40 p-2">
                  <dt className="text-muted-foreground">Location</dt>
                  <dd className="mt-0.5 break-words font-medium">{item.location || '—'}</dd>
                </div>
              </dl>
              <div className="mt-3 flex gap-2 border-t border-border pt-3">
                <button
                  type="button"
                  onClick={() => onViewBatch(item)}
                  className="inline-flex min-h-10 flex-1 items-center justify-center gap-2 rounded-md border border-border text-sm font-medium text-foreground"
                >
                  <Eye size={15} /> View details
                </button>
                <button
                  type="button"
                  onClick={() => onEdit(item)}
                  className="inline-flex min-h-10 flex-1 items-center justify-center gap-2 rounded-md bg-primary/10 text-sm font-semibold text-primary"
                >
                  <Edit2 size={15} /> Edit
                </button>
              </div>
            </article>
          ))
        )}
      </div>
      {/* Table */}
      <div className="hidden overflow-x-auto overscroll-x-contain scrollbar-thin lg:block">
        <table className="inventory-data-table w-full min-w-[1280px]">
          <thead>
            <tr className="bg-muted/40 border-b border-border">
              <th className="w-12 px-4 py-3">
                <input
                  type="checkbox"
                  checked={items.length > 0 && selectedIds.size === items.length}
                  onChange={onToggleSelectAll}
                  className="rounded border-border accent-primary"
                />
              </th>
              {columns.map((col) => (
                <th
                  key={`th-${col.key}`}
                  className={`px-4 py-3 text-left text-[11px] font-semibold uppercase tracking-wider text-muted-foreground ${col.width ?? ''} ${col.sortable ? 'cursor-pointer hover:text-foreground select-none' : ''}`}
                  onClick={() => col.sortable && onSort(col.key)}
                >
                  <div className="flex items-center gap-1.5">
                    {col.label}
                    {col.sortable && (
                      <SortIcon field={col.key} sortField={sortField as string} sortDir={sortDir} />
                    )}
                  </div>
                </th>
              ))}
              <th className="w-28 px-4 py-3 text-right text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Actions
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {items.length === 0 ? (
              <tr>
                <td colSpan={12} className="px-4 py-16 text-center">
                  <div className="flex flex-col items-center gap-3">
                    <div className="w-12 h-12 rounded-xl bg-primary/5 flex items-center justify-center">
                      <FileText size={22} className="text-primary/40" />
                    </div>
                    <div>
                      <p className="text-sm font-medium text-foreground">No products found</p>
                      <p className="text-xs text-muted-foreground mt-1">
                        Add the first product, or adjust the current filters.
                      </p>
                    </div>
                  </div>
                </td>
              </tr>
            ) : (
              items.map((item, idx) => (
                <tr
                  key={item.id}
                  data-selected={selectedIds.has(item.id) || undefined}
                  className={`group align-top hover:bg-muted/30 transition-colors duration-100 ${idx % 2 === 0 ? '' : 'bg-muted/10'} ${selectedIds.has(item.id) ? 'bg-primary/5' : ''}`}
                >
                  <td className="w-12 px-4 py-3">
                    <input
                      type="checkbox"
                      checked={selectedIds.has(item.id)}
                      onChange={() => onToggleSelect(item.id)}
                      className="rounded border-border accent-primary"
                    />
                  </td>
                  {/* Name + Generic */}
                  <td className="px-4 py-3 align-top">
                    <div className="flex items-start gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="max-w-[18rem] break-words text-sm font-semibold leading-tight text-foreground">
                            {item.name}
                          </span>
                          {item.isControlled && (
                            <ShieldAlert
                              size={12}
                              className="text-danger shrink-0"
                              aria-label="Controlled substance"
                            />
                          )}
                          {item.requiresApproval && !item.isControlled && (
                            <Badge variant="approval" />
                          )}
                          {!item.requiresApproval && <Badge variant="standard" />}
                        </div>
                        <p className="text-xs text-muted-foreground mt-0.5">{item.genericName}</p>
                        {item.variantName && (
                          <p className="text-[10px] text-muted-foreground">{item.variantName}</p>
                        )}
                        <p className="text-[10px] text-muted-foreground">{item.location}</p>
                      </div>
                    </div>
                  </td>
                  {/* SKU */}
                  <td className="px-4 py-3">
                    <span className="text-xs font-mono text-muted-foreground">{item.sku}</span>
                    {item.barcode && (
                      <p className="text-[10px] font-mono text-muted-foreground/80">
                        {item.barcode}
                      </p>
                    )}
                  </td>
                  {/* Category */}
                  <td className="px-4 py-3">
                    <span className="text-xs font-medium text-foreground">{item.category}</span>
                  </td>
                  {/* Batch/Lot */}
                  <td className="px-4 py-3">
                    <span className="text-xs font-mono text-muted-foreground">{item.batchLot}</span>
                  </td>
                  {/* Qty */}
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`text-sm font-bold font-tabular ${
                          item.currentQty === 0
                            ? 'text-danger'
                            : item.currentQty <= item.reorderLevel
                              ? 'text-warning'
                              : 'text-foreground'
                        }`}
                      >
                        {item.currentQty}
                      </span>
                      {item.currentQty > 0 && item.currentQty <= item.reorderLevel && (
                        <AlertTriangle size={11} className="text-warning" />
                      )}
                    </div>
                    {/* Stock bar */}
                    <div className="w-16 h-1 bg-muted rounded-full mt-1 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${
                          item.currentQty === 0
                            ? 'bg-danger'
                            : item.currentQty <= item.reorderLevel * 0.5
                              ? 'bg-danger'
                              : item.currentQty <= item.reorderLevel
                                ? 'bg-warning'
                                : 'bg-success'
                        }`}
                        style={{
                          width: `${Math.min(100, (item.currentQty / item.maxStock) * 100)}%`,
                        }}
                      />
                    </div>
                  </td>
                  {/* Reorder */}
                  <td className="px-4 py-3">
                    <span className="whitespace-nowrap text-xs font-tabular text-muted-foreground">
                      {item.reorderLevel}
                    </span>
                  </td>
                  {/* Cost */}
                  <td className="px-4 py-3">
                    <span className="whitespace-nowrap text-xs font-tabular text-muted-foreground">
                      {formatMoney(item.unitCost)}
                    </span>
                  </td>
                  {/* Price */}
                  <td className="px-4 py-3">
                    <span className="whitespace-nowrap text-sm font-semibold font-tabular text-foreground">
                      {formatMoney(item.sellingPrice)}
                    </span>
                    {item.profitMargin !== undefined && (
                      <p className="text-[10px] text-success font-tabular">
                        {item.profitMargin.toFixed(1)}% margin
                      </p>
                    )}
                  </td>
                  {/* Expiry */}
                  <td className="px-4 py-3">
                    <span
                      className={`whitespace-nowrap text-xs font-tabular ${expiryClass(item.expiryDate, expiryAlertDays)}`}
                    >
                      {item.expiryDate}
                    </span>
                    {(() => {
                      const days = getDaysUntilExpiry(item.expiryDate);
                      if (days < 0)
                        return <p className="text-[10px] text-danger font-medium">EXPIRED</p>;
                      if (days <= expiryAlertDays)
                        return (
                          <p className="text-[10px] text-warning font-medium">{days}d remaining</p>
                        );
                      return null;
                    })()}
                  </td>
                  {/* Status */}
                  <td className="px-4 py-3">
                    <Badge variant={stockStatusVariant(item.stockStatus)} />
                  </td>
                  {/* Actions */}
                  <td className="px-4 py-3">
                    <div className="flex items-center justify-end gap-1 opacity-100 transition-opacity duration-150 lg:opacity-0 lg:group-hover:opacity-100">
                      <div className="relative group/btn">
                        <button
                          onClick={() => onViewBatch(item)}
                          className="p-1.5 rounded-md hover:bg-primary/10 text-muted-foreground hover:text-primary transition-colors duration-150"
                        >
                          <Eye size={14} />
                        </button>
                        <div className="absolute bottom-full right-0 mb-1 px-2 py-1 bg-foreground text-background text-[10px] font-medium rounded whitespace-nowrap opacity-0 group-hover/btn:opacity-100 transition-opacity duration-150 pointer-events-none z-10">
                          View batch details
                        </div>
                      </div>
                      <div className="relative group/btn">
                        <button
                          onClick={() => onEdit(item)}
                          className="p-1.5 rounded-md hover:bg-primary/10 text-muted-foreground hover:text-primary transition-colors duration-150"
                        >
                          <Edit2 size={14} />
                        </button>
                        <div className="absolute bottom-full right-0 mb-1 px-2 py-1 bg-foreground text-background text-[10px] font-medium rounded whitespace-nowrap opacity-0 group-hover/btn:opacity-100 transition-opacity duration-150 pointer-events-none z-10">
                          Edit stock record
                        </div>
                      </div>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-t border-border bg-muted/20">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <span className="text-xs text-muted-foreground">
            Showing {totalItems === 0 ? 0 : Math.min((page - 1) * perPage + 1, totalItems)}-
            {Math.min(page * perPage, totalItems)} of {totalItems} products
          </span>
          <div className="flex items-center gap-1.5">
            <span className="text-xs text-muted-foreground">Per page:</span>
            <NiceSelect
              value={String(perPage)}
              onChange={(value) => onPerPageChange(parseInt(value, 10))}
              className="w-24"
              options={[10, 20, 50, 100].map((value) => ({
                value: String(value),
                label: String(value),
              }))}
            />
          </div>
        </div>

        <div className="flex max-w-full items-center gap-1 overflow-x-auto pb-1 scrollbar-thin">
          <button
            onClick={() => onPageChange(1)}
            disabled={page === 1}
            className="px-2 py-1.5 text-xs font-medium rounded-md hover:bg-muted text-muted-foreground disabled:opacity-40 disabled:cursor-not-allowed transition-colors duration-100"
          >
            «
          </button>
          <button
            onClick={() => onPageChange(page - 1)}
            disabled={page === 1}
            className="px-2 py-1.5 text-xs font-medium rounded-md hover:bg-muted text-muted-foreground disabled:opacity-40 disabled:cursor-not-allowed transition-colors duration-100"
          >
            ‹
          </button>
          {pageNumbers.map((n) => (
            <button
              key={`page-${n}`}
              onClick={() => onPageChange(n)}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors duration-100 ${
                n === page ? 'bg-primary text-white' : 'hover:bg-muted text-muted-foreground'
              }`}
            >
              {n}
            </button>
          ))}
          <button
            onClick={() => onPageChange(page + 1)}
            disabled={page >= totalPages}
            className="px-2 py-1.5 text-xs font-medium rounded-md hover:bg-muted text-muted-foreground disabled:opacity-40 disabled:cursor-not-allowed transition-colors duration-100"
          >
            ›
          </button>
          <button
            onClick={() => onPageChange(totalPages)}
            disabled={page >= totalPages}
            className="px-2 py-1.5 text-xs font-medium rounded-md hover:bg-muted text-muted-foreground disabled:opacity-40 disabled:cursor-not-allowed transition-colors duration-100"
          >
            »
          </button>
        </div>
      </div>
    </div>
  );
}
