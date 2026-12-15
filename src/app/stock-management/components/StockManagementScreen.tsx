'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { PackagePlus, RotateCcw, Search, ScanLine, History, Plus } from 'lucide-react';
import { toast } from 'sonner';
import Modal from '@/components/ui/Modal';
import DatePicker from '@/components/ui/DatePicker';
import NiceSelect from '@/components/ui/NiceSelect';
import AddStockModal from '@/app/inventory-management/components/AddStockModal';
import { usePosStore } from '@/lib/pos/PosStoreProvider';
import type { InventoryItem, StockBatch, StockMovement } from '@/lib/pos/types';
import { formatMoney } from '@/lib/pos/money';
import { loadInventoryPage, lookupInventoryItem } from '@/lib/pos/local-store';
import { computeWeightedAverageUnitCost } from '@/lib/pos/stock';

const inputClass = 'w-full rounded-lg border border-border bg-background px-3 py-2.5 text-sm text-foreground outline-none transition focus:border-primary focus:ring-2 focus:ring-primary/25';
const labelClass = 'mb-1.5 block text-xs font-semibold text-muted-foreground';

type Action = 'receive' | 'return';
type ReturnableSale = {
  saleId: string;
  transactionId: string;
  timestamp: string;
  itemName: string;
  quantity: number;
  returnableQuantity: number;
  unitPrice: number;
  returnedQuantity: number;
};
function nextExpiry(): string {
  const date = new Date();
  date.setFullYear(date.getFullYear() + 1);
  return date.toISOString().slice(0, 10);
}

export default function StockManagementScreen() {
  const { inventory, settings, upsertInventoryItem, applyInventorySnapshot, hasPermission } = usePosStore();
  const [query, setQuery] = useState('');
  const [selectedProduct, setSelectedProduct] = useState<InventoryItem | null>(null);
  const [action, setAction] = useState<Action>('receive');
  const [showActionModal, setShowActionModal] = useState(false);
  const [showAddProduct, setShowAddProduct] = useState(false);
  const [liveSuggestions, setLiveSuggestions] = useState<InventoryItem[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [batches, setBatches] = useState<StockBatch[]>([]);
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [audits, setAudits] = useState<{ id: number; action: string; metadata?: Record<string, unknown>; createdAt: string; userId: string }[]>([]);
  const [returnableSales, setReturnableSales] = useState<ReturnableSale[]>([]);
  const [selectedReturnSale, setSelectedReturnSale] = useState<ReturnableSale | null>(null);
  const [returnSearch, setReturnSearch] = useState('');
  const [selectedBatch, setSelectedBatch] = useState<StockBatch | null>(null);
  const [loadingBatches, setLoadingBatches] = useState(false);
  const [quantity, setQuantity] = useState('');
  const [unitCost, setUnitCost] = useState('');
  const [sellingPrice, setSellingPrice] = useState('');
  const [expiryDate, setExpiryDate] = useState(nextExpiry());
  const [sku, setSku] = useState('');
  const [barcode, setBarcode] = useState('');
  const [supplier, setSupplier] = useState('');
  const [supplierPhone, setSupplierPhone] = useState('');
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [batchId, setBatchId] = useState('');
  const [reason, setReason] = useState('Damaged');
  const [notes, setNotes] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  const projectedRestock = useMemo(() => {
    if (!selectedProduct || action !== 'receive') return null;
    const receivedQuantity = Number(quantity);
    const receivedUnitCost = Number(unitCost);
    if (receivedQuantity <= 0 || receivedUnitCost <= 0) return null;
    const resultingQuantity = selectedProduct.currentQty + receivedQuantity;
    const resultingUnitCost = computeWeightedAverageUnitCost(
      selectedProduct.currentQty,
      selectedProduct.unitCost,
      receivedQuantity,
      receivedUnitCost
    );
    return {
      resultingQuantity,
      resultingUnitCost,
      resultingValue: resultingQuantity * resultingUnitCost,
    };
  }, [action, quantity, selectedProduct, unitCost]);

  const localSuggestions = useMemo(() => {
    const value = query.trim().toLowerCase();
    if (!value) return inventory.slice(0, 8);
    return inventory.filter((item) => [item.name, item.sku, item.barcode ?? '', ...(item.skuAliases ?? []).map((alias) => alias.code), ...(item.barcodeAliases ?? []).map((alias) => alias.code)].some((field) => field.toLowerCase().includes(value))).slice(0, 8);
  }, [inventory, query]);

  useEffect(() => {
    const value = query.trim();
    if (!value || selectedProduct) {
      setLiveSuggestions([]);
      setIsSearching(false);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setIsSearching(true);
      try {
        const result = await loadInventoryPage({ q: value, limit: 8, signal: controller.signal });
        if (!controller.signal.aborted) setLiveSuggestions(result.items);
      } catch (error) {
        if (!controller.signal.aborted) {
          setLiveSuggestions([]);
          console.warn('Live stock product search failed', error);
        }
      } finally {
        if (!controller.signal.aborted) setIsSearching(false);
      }
    }, 120);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [query, selectedProduct]);

  const suggestions = useMemo(() => {
    const merged = [...liveSuggestions, ...localSuggestions];
    return Array.from(new Map(merged.map((item) => [item.id, item])).values()).slice(0, 8);
  }, [liveSuggestions, localSuggestions]);

  const loadBatches = async (product: InventoryItem) => {
    setSelectedProduct(product);
    setQuery(product.name);
    setBatches([]);
    setLoadingBatches(true);
    try {
      const response = await fetch(`/api/commands/stock-management?productId=${encodeURIComponent(product.id)}`, { cache: 'no-store', credentials: 'same-origin' });
      const payload = (await response.json()) as { batches?: StockBatch[]; movements?: StockMovement[]; audits?: { id: number; action: string; metadata?: Record<string, unknown>; createdAt: string; userId: string }[]; returnableSales?: ReturnableSale[]; error?: string };
      if (!response.ok) throw new Error(payload.error ?? `Unable to load product history (${response.status})`);
      setBatches(payload.batches ?? []);
      setMovements(payload.movements ?? []);
      setAudits(payload.audits ?? []);
      setReturnableSales(payload.returnableSales ?? []);
      setSelectedReturnSale(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to load the selected product history');
    } finally {
      setLoadingBatches(false);
    }
  };

  const openAction = (nextAction: Action) => {
    if (!selectedProduct) {
      toast.error('Search for and select an existing product first.');
      return;
    }
    setAction(nextAction);
    setQuantity('');
    setUnitCost(nextAction === 'receive' ? String(selectedProduct.unitCost || '') : '');
    setSellingPrice(nextAction === 'receive' ? String(selectedProduct.sellingPrice || '') : '');
    setExpiryDate(nextAction === 'receive' ? nextExpiry() : '');
    setSku(nextAction === 'receive' ? selectedProduct.sku : '');
    setBarcode(nextAction === 'receive' ? selectedProduct.barcode ?? '' : '');
    setSupplier(selectedProduct.supplier ?? '');
    setSupplierPhone(selectedProduct.supplierPhone ?? '');
    setInvoiceNumber('');
    setBatchId('');
    setReason('Damaged');
    setNotes('');
    setReturnSearch('');
    setSelectedReturnSale(null);
    if (nextAction === 'return' && returnableSales.length === 0) {
      toast.error('This product has no remaining quantity from a completed sale to return.');
      return;
    }
    setShowActionModal(true);
  };

  const submitAction = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selectedProduct) return;
    const parsedQuantity = Number(quantity);
    if (!Number.isFinite(parsedQuantity) || parsedQuantity <= 0) { toast.error('Enter a quantity greater than zero.'); return; }
    if (action === 'receive' && (!Number(unitCost) || Number(unitCost) <= 0)) { toast.error('Enter the purchase/cost price.'); return; }
    if (action === 'return' && !selectedReturnSale) { toast.error('Select the sold item you are returning.'); return; }
    if (action === 'return' && selectedReturnSale && parsedQuantity > selectedReturnSale.returnableQuantity) {
      toast.error(`You can return at most ${selectedReturnSale.returnableQuantity} unit(s) from this sale.`);
      return;
    }
    setIsSaving(true);
    try {
      const operationId = typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `return-${Date.now()}`;
      const response = await fetch(action === 'return' ? '/api/commands/stock-return' : '/api/commands/stock-management', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(action === 'return'
          ? { operationId, productId: selectedProduct.id, saleId: selectedReturnSale?.saleId, quantity: parsedQuantity, reason, notes }
          : { operationId, action, productId: selectedProduct.id, quantity: parsedQuantity, unitCost: Number(unitCost), sellingPrice: sellingPrice ? Number(sellingPrice) : undefined, expiryDate, sku, barcode, supplier, supplierPhone, invoiceNumber, reason, notes }),
      });
      const payload = (await response.json()) as { inventory?: InventoryItem; movement?: StockMovement; error?: string };
      if (!response.ok || !payload.inventory) throw new Error(payload.error ?? 'Unable to save stock transaction');
      await applyInventorySnapshot(payload.inventory, payload.movement);
      setSelectedProduct(payload.inventory);
      setShowActionModal(false);
      toast.success(action === 'receive' ? 'Stock received and average cost updated.' : 'Return recorded: sales, reports, and stock were updated atomically.');
      void loadBatches(payload.inventory);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to save stock transaction');
    } finally { setIsSaving(false); }
  };

  const printAudit = () => {
    if (!selectedProduct) return;
    const popup = window.open('', '_blank', 'width=900,height=700');
    if (!popup) { toast.error('Please allow pop-ups to print the stock audit.'); return; }
    const rows = movements.map((movement) => `<tr><td>${new Date(movement.createdAt).toLocaleString()}</td><td>${movement.type}</td><td>${movement.sku}</td><td>${movement.quantityDelta}</td><td>${movement.quantityBefore} → ${movement.quantityAfter}</td><td>${movement.reason}</td><td>${movement.createdBy}</td></tr>`).join('');
    popup.document.write(`<html><head><title>Stock Audit - ${selectedProduct.name}</title><style>body{font-family:Arial,sans-serif;padding:24px;color:#111}table{width:100%;border-collapse:collapse;font-size:12px}th,td{border:1px solid #ddd;padding:8px;text-align:left}th{background:#f0f4f3}</style></head><body><h1>Stock Audit: ${selectedProduct.name}</h1><p>Generated ${new Date().toLocaleString()}</p><table><thead><tr><th>Date</th><th>Type</th><th>SKU</th><th>Change</th><th>Balance</th><th>Reason</th><th>By</th></tr></thead><tbody>${rows || '<tr><td colspan="7">No movements recorded.</td></tr>'}</tbody></table></body></html>`);
    popup.document.close(); popup.focus(); popup.print();
  };

  return (
    <div className="mx-auto w-full max-w-screen-2xl space-y-4 p-3 sm:p-5 lg:p-6">
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]">
        <section className="rounded-xl border border-border bg-card p-4 shadow-card sm:p-5">
          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-primary">Operations</p>
              <h2 className="mt-1 text-lg font-bold text-foreground">Stock Management</h2>
              <p className="mt-1 max-w-2xl text-sm text-muted-foreground">Receive new batches against an existing product, preserve every SKU, and keep stock valuation accurate with weighted-average costing.</p>
            </div>
            {hasPermission('add-product') && <button type="button" onClick={() => setShowAddProduct(true)} className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white hover:bg-primary/90"><Plus size={15} /> Add Product</button>}
          </div>
          <div className="relative mt-5">
            <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <input value={query} onChange={(event) => { setQuery(event.target.value); if (selectedProduct && event.target.value !== selectedProduct.name) setSelectedProduct(null); }} onKeyDown={async (event) => { if (event.key !== 'Enter') return; event.preventDefault(); const exact = await lookupInventoryItem(query); if (exact) { await loadBatches(exact); return; } if (suggestions[0]) await loadBatches(suggestions[0]); else toast.error(`No active product found for “${query.trim()}”.`); }} className={`${inputClass} pl-10`} placeholder="Search or scan product name, SKU, or barcode" autoComplete="off" />
            {query && !selectedProduct && (suggestions.length > 0 || isSearching) && <div className="absolute z-20 mt-1 max-h-72 w-full overflow-y-auto rounded-lg border border-border bg-card p-1 shadow-modal">{isSearching && suggestions.length === 0 ? <p className="px-3 py-3 text-sm text-muted-foreground">Searching live inventory...</p> : suggestions.map((item) => <button key={item.id} type="button" onClick={() => void loadBatches(item)} className="flex w-full items-center justify-between rounded-md px-3 py-2 text-left hover:bg-muted"><span className="min-w-0"><span className="block truncate text-sm font-semibold">{item.name}</span><span className="block truncate text-xs text-muted-foreground">{item.sku} {item.barcode ? `· ${item.barcode}` : ''}</span></span><span className="shrink-0 text-xs text-primary">Qty {item.currentQty}</span></button>)}</div>}
          </div>
          <p className="mt-2 flex items-center gap-1.5 text-[11px] text-muted-foreground"><ScanLine size={13} /> Scanner input is ready — scan into the search field and press Enter.</p>
        </section>
        <section className="rounded-xl border border-border bg-card p-4 shadow-card sm:p-5">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Selected Product</p>
          {selectedProduct ? <><h3 className="mt-2 text-base font-bold text-foreground">{selectedProduct.name}</h3><p className="mt-1 text-xs text-muted-foreground">{selectedProduct.genericName || 'No generic name'} · {selectedProduct.category}</p><div className="mt-4 grid grid-cols-2 gap-3"><div className="rounded-lg bg-muted/40 p-3"><p className="text-[10px] uppercase text-muted-foreground">Available</p><p className="mt-1 text-lg font-bold tabular-nums">{selectedProduct.currentQty}</p></div><div className="rounded-lg bg-muted/40 p-3"><p className="text-[10px] uppercase text-muted-foreground">Avg. Cost</p><p className="mt-1 text-sm font-bold tabular-nums">{formatMoney(selectedProduct.unitCost, settings.currency)}</p></div></div><div className="mt-4 flex flex-col gap-2 sm:flex-row xl:flex-col">{hasPermission('adjust-stock') && <button type="button" onClick={() => openAction('receive')} className="inline-flex min-h-10 flex-1 items-center justify-center gap-2 rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-white hover:bg-primary/90"><PackagePlus size={15} /> Receive Stock</button>}<button type="button" onClick={printAudit} className="inline-flex min-h-10 flex-1 items-center justify-center gap-2 rounded-lg bg-secondary px-3 py-2 text-sm font-semibold text-secondary-foreground hover:bg-muted"><History size={15} /> Print Audit</button>{hasPermission('adjust-stock') && <button type="button" onClick={() => openAction('return')} className="inline-flex min-h-10 flex-1 items-center justify-center gap-2 rounded-lg bg-danger/10 px-3 py-2 text-sm font-semibold text-danger hover:bg-danger/15"><RotateCcw size={15} /> Return Stock</button>}</div></> : <div className="flex min-h-44 flex-col items-center justify-center text-center text-sm text-muted-foreground"><PackagePlus size={28} className="mb-2 text-primary/40" /><p>Select a product to receive stock or process a return.</p></div>}
        </section>
      </div>
      <section className="rounded-xl border border-border bg-card p-4 shadow-card sm:p-5"><div className="flex items-center gap-2"><History size={16} className="text-primary" /><h2 className="text-sm font-semibold">Batch & SKU History</h2></div>{selectedProduct ? <><div className="mt-4 space-y-2 lg:hidden">{loadingBatches ? <p className="py-6 text-center text-sm text-muted-foreground">Loading batches...</p> : batches.length ? batches.map((batch) => <button key={batch.id} type="button" onClick={() => setSelectedBatch(batch)} className={`w-full rounded-lg border p-3 text-left ${selectedBatch?.id === batch.id ? 'border-primary bg-primary/5' : 'border-border hover:bg-muted/40'}`}><div className="flex items-start justify-between gap-3"><span className="min-w-0"><span className="block break-all text-sm font-semibold">{batch.sku}</span><span className="mt-0.5 block text-xs text-muted-foreground">{batch.barcode || 'No barcode'}</span></span><span className="shrink-0 rounded-md bg-muted px-2 py-1 text-xs font-medium capitalize">{batch.status}</span></div><dl className="mt-3 grid grid-cols-2 gap-2 text-xs"><div className="rounded-md bg-muted/40 p-2"><dt className="text-muted-foreground">Received</dt><dd className="mt-0.5 font-semibold">{batch.quantityReceived}</dd></div><div className="rounded-md bg-muted/40 p-2"><dt className="text-muted-foreground">Remaining</dt><dd className="mt-0.5 font-semibold">{batch.quantityRemaining}</dd></div><div className="rounded-md bg-muted/40 p-2"><dt className="text-muted-foreground">Unit cost</dt><dd className="mt-0.5 font-semibold">{formatMoney(batch.unitCost, settings.currency)}</dd></div><div className="rounded-md bg-muted/40 p-2"><dt className="text-muted-foreground">Expiry</dt><dd className="mt-0.5 font-semibold">{batch.expiryDate || '—'}</dd></div></dl><p className="mt-2 truncate text-xs text-muted-foreground">{batch.supplier || 'No vendor'}{batch.invoiceNumber ? ` · ${batch.invoiceNumber}` : ''}</p></button>) : <p className="rounded-lg border border-dashed border-border px-3 py-6 text-center text-sm text-muted-foreground">No receipt batches recorded yet.</p>}</div><div className="mt-4 hidden overflow-x-auto lg:block"><table className="w-full min-w-[680px] text-left text-xs"><thead><tr className="border-b border-border text-[10px] uppercase tracking-wider text-muted-foreground"><th className="px-2 py-2">SKU / Barcode</th><th className="px-2 py-2">Received</th><th className="px-2 py-2">Remaining</th><th className="px-2 py-2">Cost</th><th className="px-2 py-2">Expiry</th><th className="px-2 py-2">Vendor / Invoice</th><th className="px-2 py-2">Status</th></tr></thead><tbody className="divide-y divide-border">{loadingBatches ? <tr><td colSpan={7} className="px-2 py-6 text-center text-muted-foreground">Loading batches...</td></tr> : batches.length ? batches.map((batch) => <tr key={batch.id} onClick={() => setSelectedBatch(batch)} className="cursor-pointer hover:bg-muted/40"><td className="px-2 py-3"><span className="font-medium">{batch.sku}</span><span className="block text-muted-foreground">{batch.barcode || '—'}</span></td><td className="px-2 py-3 tabular-nums">{batch.quantityReceived}</td><td className="px-2 py-3 tabular-nums">{batch.quantityRemaining}</td><td className="px-2 py-3">{formatMoney(batch.unitCost, settings.currency)}</td><td className="px-2 py-3">{batch.expiryDate}</td><td className="px-2 py-3"><span>{batch.supplier || '—'}</span><span className="block text-muted-foreground">{batch.invoiceNumber || '—'}</span></td><td className="px-2 py-3 capitalize">{batch.status}</td></tr>) : <tr><td colSpan={7} className="px-2 py-6 text-center text-muted-foreground">No receipt batches recorded yet.</td></tr>}</tbody></table></div></> : <p className="mt-3 text-sm text-muted-foreground">Select a product to view its receipt and SKU history.</p>}</section>
      <Modal open={Boolean(selectedBatch)} onClose={() => setSelectedBatch(null)} title="Stock Batch Audit" subtitle={selectedBatch ? `${selectedProduct?.name ?? ''} · ${selectedBatch.sku}` : ''} size="lg" footer={<><button type="button" onClick={() => setSelectedBatch(null)} className="rounded-lg border border-border px-4 py-2 text-sm font-semibold text-foreground hover:bg-muted">Close</button><button type="button" onClick={printAudit} className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white">Print / Save PDF</button></>}>
        {selectedBatch && <div className="space-y-4"><div className="grid grid-cols-2 gap-3 sm:grid-cols-4"><div className="rounded-lg bg-muted/40 p-3"><p className="text-[10px] uppercase text-muted-foreground">Received</p><p className="mt-1 font-bold">{selectedBatch.quantityReceived}</p></div><div className="rounded-lg bg-muted/40 p-3"><p className="text-[10px] uppercase text-muted-foreground">Remaining</p><p className="mt-1 font-bold">{selectedBatch.quantityRemaining}</p></div><div className="rounded-lg bg-muted/40 p-3"><p className="text-[10px] uppercase text-muted-foreground">Unit Cost</p><p className="mt-1 font-bold">{formatMoney(selectedBatch.unitCost, settings.currency)}</p></div><div className="rounded-lg bg-muted/40 p-3"><p className="text-[10px] uppercase text-muted-foreground">Status</p><p className="mt-1 font-bold capitalize">{selectedBatch.status}</p></div></div><div><h3 className="mb-2 text-sm font-semibold">Complete product audit trail</h3><div className="space-y-2">{[...movements.map((movement) => ({ id: movement.id, action: movement.type, date: movement.createdAt, by: movement.createdBy, detail: `${movement.quantityDelta > 0 ? '+' : ''}${movement.quantityDelta} units · ${movement.reason}` })), ...audits.map((audit) => ({ id: `audit-${audit.id}`, action: audit.action, date: audit.createdAt, by: audit.userId, detail: audit.metadata?.reason ? String(audit.metadata.reason) : 'Inventory audit event' }))].sort((a, b) => b.date.localeCompare(a.date)).map((entry) => <div key={entry.id} className="rounded-lg border border-border p-3 text-xs"><div className="flex justify-between gap-3"><span className="font-semibold capitalize">{entry.action.replace('.', ' ')}</span><span className="text-muted-foreground">{new Date(entry.date).toLocaleString()}</span></div><p className="mt-1 text-muted-foreground">{entry.detail}</p><p className="mt-1 text-muted-foreground">Recorded by {entry.by}</p></div>)}{movements.length === 0 && audits.length === 0 && <p className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">No audit events have been recorded for this product.</p>}</div></div></div>}
      </Modal>
      <AddStockModal open={showAddProduct} onClose={() => setShowAddProduct(false)} editItem={null} onSave={async (item) => { await upsertInventoryItem(item); setShowAddProduct(false); toast.success('Product added successfully.'); }} />
      <Modal open={showActionModal} onClose={() => setShowActionModal(false)} title={action === 'receive' ? 'Receive Products' : 'Return Stock'} subtitle={selectedProduct ? `${selectedProduct.name} · Current stock ${selectedProduct.currentQty}` : ''} size="lg" footer={<><button type="button" onClick={() => setShowActionModal(false)} className="rounded-lg border border-border px-4 py-2 text-sm font-semibold text-foreground hover:bg-muted">Cancel</button><button type="submit" form="stock-action-form" disabled={isSaving} className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white disabled:opacity-60">{isSaving ? 'Saving...' : action === 'receive' ? 'Receive Stock' : 'Return Stock'}</button></>}>
        <form id="stock-action-form" onSubmit={submitAction} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div><label className={labelClass}>Quantity {action === 'receive' ? 'Received' : 'Returned'} *</label><input required type="text" inputMode="decimal" value={quantity} onChange={(event) => setQuantity(event.target.value.replace(/[^0-9.]/g, ''))} className={inputClass} placeholder="0" /></div>
            {action === 'receive' ? <><div><label className={labelClass}>Purchase / Cost Price *</label><input required type="text" inputMode="decimal" value={unitCost} onChange={(event) => setUnitCost(event.target.value.replace(/[^0-9.]/g, ''))} className={inputClass} placeholder="0.00" /></div><div><label className={labelClass}>Selling Price</label><input type="text" inputMode="decimal" value={sellingPrice} onChange={(event) => setSellingPrice(event.target.value)} className={inputClass} placeholder="Keep existing price" /></div><div><label className={labelClass}>Expiry Date *</label><DatePicker value={expiryDate} onChange={setExpiryDate} placeholder="Expiry date" /></div><div><label className={labelClass}>New SKU</label><input value={sku} onChange={(event) => setSku(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); } }} className={inputClass} placeholder="Existing SKU if unchanged" /></div><div><label className={labelClass}>New Barcode</label><input value={barcode} onChange={(event) => setBarcode(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); event.stopPropagation(); } }} className={inputClass} placeholder="Scan or type barcode" /></div><div><label className={labelClass}>Vendor Name <span className="font-normal text-muted-foreground">(Optional)</span></label><input value={supplier} onChange={(event) => setSupplier(event.target.value)} className={inputClass} placeholder="Vendor or supplier name" /></div><div><label className={labelClass}>Vendor Phone <span className="font-normal text-muted-foreground">(Optional)</span></label><input value={supplierPhone} onChange={(event) => setSupplierPhone(event.target.value)} className={inputClass} placeholder="Vendor or supplier phone" inputMode="tel" /></div><div><label className={labelClass}>Invoice Number <span className="font-normal text-muted-foreground">(Optional)</span></label><input value={invoiceNumber} onChange={(event) => setInvoiceNumber(event.target.value)} className={`${inputClass} font-mono`} placeholder="Invoice/reference number" /></div></> : <div className="sm:col-span-2 space-y-3"><div><label className={labelClass}>Search sold items</label><input value={returnSearch} onChange={(event) => setReturnSearch(event.target.value)} className={inputClass} placeholder="Search receipt number or item" /></div><div className="max-h-52 space-y-2 overflow-y-auto rounded-lg border border-border p-2">{returnableSales.filter((sale) => `${sale.transactionId} ${sale.itemName}`.toLowerCase().includes(returnSearch.toLowerCase())).map((sale) => <button key={`${sale.saleId}-${sale.itemName}`} type="button" onClick={() => { setSelectedReturnSale(sale); setQuantity('1'); }} className={`flex w-full items-center justify-between gap-3 rounded-lg border p-3 text-left ${selectedReturnSale?.saleId === sale.saleId ? 'border-primary bg-primary/5' : 'border-border hover:bg-muted'}`}><span className="min-w-0"><span className="block truncate text-sm font-semibold">{sale.itemName}</span><span className="block text-xs text-muted-foreground">Receipt {sale.transactionId} · {new Date(sale.timestamp).toLocaleString()}</span></span><span className="shrink-0 text-right text-xs"><span className="block font-semibold">{formatMoney(sale.unitPrice, settings.currency)} each</span><span className="block text-muted-foreground">{sale.returnableQuantity} available</span></span></button>)}{returnableSales.filter((sale) => `${sale.transactionId} ${sale.itemName}`.toLowerCase().includes(returnSearch.toLowerCase())).length === 0 && <p className="p-3 text-sm text-muted-foreground">No sold items match this search.</p>}</div><div><label className={labelClass}>Return Reason *</label><NiceSelect value={reason} onChange={setReason} options={[{ value: 'Damaged', label: 'Damaged' }, { value: 'Expired', label: 'Expired' }, { value: 'Defective', label: 'Defective' }, { value: 'Customer return', label: 'Customer return' }, { value: 'Other', label: 'Other' }]} /></div>{selectedReturnSale && <p className="text-xs text-muted-foreground">Returning from receipt <span className="font-semibold text-foreground">{selectedReturnSale.transactionId}</span> at the original selling price of {formatMoney(selectedReturnSale.unitPrice, settings.currency)} per unit. You can return up to {selectedReturnSale.returnableQuantity}.</p>}</div>}
          </div>
          {action === 'receive' && projectedRestock && <div className="rounded-lg border border-primary/25 bg-primary/5 p-3"><p className="text-xs font-semibold text-foreground">Weighted-average result</p><div className="mt-2 grid grid-cols-1 gap-2 text-xs sm:grid-cols-3"><div><span className="block text-muted-foreground">New total quantity</span><span className="font-bold tabular-nums text-foreground">{projectedRestock.resultingQuantity}</span></div><div><span className="block text-muted-foreground">New average cost</span><span className="font-bold tabular-nums text-foreground">{formatMoney(projectedRestock.resultingUnitCost, settings.currency)}</span></div><div><span className="block text-muted-foreground">New stock value</span><span className="font-bold tabular-nums text-foreground">{formatMoney(projectedRestock.resultingValue, settings.currency)}</span></div></div><p className="mt-2 text-[11px] text-muted-foreground">Calculated from the value of existing stock plus the value of this received batch, divided by the combined quantity.</p></div>}
          {action === 'return' && <div><label className={labelClass}>Notes / Return Details</label><textarea value={notes} onChange={(event) => setNotes(event.target.value)} className={`${inputClass} min-h-24 resize-y`} placeholder="Add return or supplier reference details" /></div>}
        </form>
      </Modal>
    </div>
  );
}
