'use client';

import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  ClipboardList,
  Pencil,
  Plus,
  RefreshCw,
  Warehouse,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import Modal from '@/components/ui/Modal';
import NiceSelect from '@/components/ui/NiceSelect';
import AddStockModal from '@/app/inventory-management/components/AddStockModal';
import { usePosStore } from '@/lib/pos/PosStoreProvider';
import { formatMoney } from '@/lib/pos/money';
import type {
  WarehouseLedgerEntry,
  WarehouseLocation,
  WarehouseStock,
  WarehouseTransfer,
} from '@/lib/pos/types';

const input =
  'w-full rounded-lg border border-border bg-background px-3 py-2.5 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/20';

type WarehousePayload = {
  locations: WarehouseLocation[];
  stock: WarehouseStock[];
  transfers: WarehouseTransfer[];
  ledger: WarehouseLedgerEntry[];
  audits: WarehouseAudit[];
  metrics: {
    stockLines: number;
    products: number;
    units: number;
    costValue: number;
    expiredLines: number;
  };
};

export type WarehouseView = 'overview' | 'receive' | 'process' | 'release' | 'locations';

type WarehouseAudit = {
  id: number;
  action: string;
  entityType: string;
  entityId: string;
  operationId?: string;
  userId?: string;
  metadata?: Record<string, unknown>;
  beforeData?: Record<string, unknown>;
  afterData?: Record<string, unknown>;
  createdAt: string;
};

function newOperationId() {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `warehouse-${Date.now()}`;
}

export default function WarehouseScreen({ view = 'overview' }: { view?: WarehouseView }) {
  const { inventory, settings, hasPermission, upsertInventoryItem } = usePosStore();
  const [payload, setPayload] = useState<WarehousePayload>({
    locations: [],
    stock: [],
    transfers: [],
    ledger: [],
    audits: [],
    metrics: { stockLines: 0, products: 0, units: 0, costValue: 0, expiredLines: 0 },
  });
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [productId, setProductId] = useState('');
  const [quantity, setQuantity] = useState('');
  const [unitCost, setUnitCost] = useState('');
  const [batchLot, setBatchLot] = useState('');
  const [vendor, setVendor] = useState('');
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [expiryDate, setExpiryDate] = useState('');
  const [warehouseId, setWarehouseId] = useState('warehouse-main');
  const [fromLocationId, setFromLocationId] = useState('warehouse-main');
  const [toLocationId, setToLocationId] = useState('store-main');
  const [transferProductId, setTransferProductId] = useState('');
  const [transferQuantity, setTransferQuantity] = useState('');
  const [transferBatchLot, setTransferBatchLot] = useState('');
  const [inputProductId, setInputProductId] = useState('');
  const [inputBatchLot, setInputBatchLot] = useState('');
  const [inputQuantity, setInputQuantity] = useState('');
  const [outputProductId, setOutputProductId] = useState('');
  const [outputBatchLot, setOutputBatchLot] = useState('');
  const [outputQuantity, setOutputQuantity] = useState('');
  const [processingCost, setProcessingCost] = useState('0');
  const [lossQuantity, setLossQuantity] = useState('0');
  const [locationName, setLocationName] = useState('');
  const [locationKind, setLocationKind] = useState<'warehouse' | 'store'>('store');
  const [locationBranch, setLocationBranch] = useState('');
  const [editingLocation, setEditingLocation] = useState<WarehouseLocation | null>(null);
  const [receivingTransfer, setReceivingTransfer] = useState<WarehouseTransfer | null>(null);
  const [showProductModal, setShowProductModal] = useState(false);
  const [receiptLines, setReceiptLines] = useState<
    Record<string, { accepted: string; rejected: string; notes: string }>
  >({});

  const refresh = async () => {
    setLoading(true);
    try {
      const response = await fetch('/api/warehouse', { cache: 'no-store' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? 'Unable to load warehouse data');
      setPayload(data as WarehousePayload);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to load warehouse data');
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    const timer = window.setTimeout(() => void refresh(), 0);
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refresh();
    }, 15000);
    const onFocus = () => void refresh();
    window.addEventListener('focus', onFocus);
    return () => {
      window.clearTimeout(timer);
      window.clearInterval(interval);
      window.removeEventListener('focus', onFocus);
    };
  }, []);

  const warehouses = payload.locations.filter(
    (location) => location.kind === 'warehouse' && location.active
  );
  const stores = payload.locations.filter(
    (location) => location.kind === 'store' && location.active
  );
  const selectedProduct = inventory.find((item) => item.id === productId);
  const selectedTransferProduct = inventory.find((item) => item.id === transferProductId);
  const availableProcessingStock = useMemo(
    () =>
      payload.stock.filter(
        (item) =>
          item.locationId === warehouseId &&
          item.state === 'available' &&
          item.sourceType === 'received' &&
          item.quantity > 0
      ),
    [payload.stock, warehouseId]
  );
  const availableProcessedStock = useMemo(
    () =>
      payload.stock.filter(
        (item) =>
          item.locationId === fromLocationId &&
          item.state === 'available' &&
          item.sourceType === 'processed' &&
          item.quantity > 0
      ),
    [fromLocationId, payload.stock]
  );
  const processingProducts = useMemo(
    () =>
      Array.from(new Map(availableProcessingStock.map((item) => [item.productId, item])).values()),
    [availableProcessingStock]
  );
  const processingBatches = availableProcessingStock.filter(
    (item) => item.productId === inputProductId
  );
  const transferableProducts = useMemo(
    () =>
      Array.from(new Map(availableProcessedStock.map((item) => [item.productId, item])).values()),
    [availableProcessedStock]
  );
  const transferBatches = availableProcessedStock.filter(
    (item) => item.productId === transferProductId && item.quantity > 0
  );

  const post = async (body: Record<string, unknown>) => {
    setBusy(true);
    try {
      const response = await fetch('/api/warehouse', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...body, operationId: newOperationId() }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error ?? 'Warehouse operation failed');
      toast.success('Warehouse operation recorded');
      await refresh();
      return data;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Warehouse operation failed');
      return null;
    } finally {
      setBusy(false);
    }
  };

  const receive = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selectedProduct) return toast.error('Select a product');
    await post({
      action: 'receive',
      locationId: warehouseId,
      productId,
      quantity: Number(quantity),
      unitCost: Number(unitCost),
      batchLot,
      vendor,
      invoiceNumber,
      expiryDate,
      reason: 'Warehouse receipt',
    });
    setQuantity('');
    setUnitCost('');
    setBatchLot('');
    setVendor('');
    setInvoiceNumber('');
    setExpiryDate('');
  };
  const createLocation = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!locationName.trim()) return toast.error('Enter a location name');
    if (locationKind === 'store' && !locationBranch.trim())
      return toast.error('Enter the branch name for this store');
    const result = await post({
      action: 'create-location',
      name: locationName,
      kind: locationKind,
      branch: locationBranch || locationName,
    });
    if (result) {
      setLocationName('');
      setLocationBranch('');
    }
  };
  const editLocation = (location: WarehouseLocation) => {
    setEditingLocation(location);
    setLocationName(location.name);
    setLocationKind(location.kind);
    setLocationBranch(location.branch || '');
    window.setTimeout(
      () =>
        document
          .getElementById('location-management')
          ?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
      0
    );
  };
  const updateLocation = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!editingLocation) return;
    if (!locationName.trim()) return toast.error('Enter a location name');
    if (locationKind === 'store' && !locationBranch.trim())
      return toast.error('Enter the branch name for this store');
    const result = await post({
      action: 'update-location',
      locationId: editingLocation.id,
      name: locationName,
      kind: locationKind,
      branch: locationBranch || locationName,
    });
    if (result) {
      setEditingLocation(null);
      setLocationName('');
      setLocationBranch('');
      setLocationKind('store');
    }
  };
  const archiveLocation = async (location: WarehouseLocation) => {
    if (
      !window.confirm(
        `Archive ${location.name}? It will remain in history but cannot receive new operations.`
      )
    )
      return;
    await post({ action: 'delete-location', locationId: location.id });
  };
  const createTransfer = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selectedTransferProduct) return toast.error('Select a product');
    if (!transferBatchLot) return toast.error('Select a processed batch / lot');
    await post({
      action: 'create-transfer',
      fromLocationId,
      toLocationId,
      lines: [
        {
          productId: transferProductId,
          productName: selectedTransferProduct.name,
          sku: selectedTransferProduct.sku,
          batchLot: transferBatchLot || selectedTransferProduct.batchLot,
          quantity: Number(transferQuantity),
          unit: selectedTransferProduct.unitOfMeasurement || 'unit',
          unitCost: selectedTransferProduct.unitCost,
          sellingPrice: selectedTransferProduct.sellingPrice,
          expiryDate: selectedTransferProduct.expiryDate,
        },
      ],
    });
    setTransferQuantity('');
    setTransferBatchLot('');
  };
  const dispatch = async (transfer: WarehouseTransfer) => {
    if (!hasPermission('warehouse-dispatch'))
      return toast.error('You do not have dispatch permission');
    await post({ action: 'dispatch', transferId: transfer.id });
  };
  const processStock = async (event: React.FormEvent) => {
    event.preventDefault();
    const inputProduct = inventory.find((item) => item.id === inputProductId);
    const outputProduct = inventory.find((item) => item.id === outputProductId);
    if (!inputProduct || !outputProduct)
      return toast.error('Select both input and output products');
    if (!inputBatchLot) return toast.error('Select a received input batch / lot');
    await post({
      action: 'process',
      locationId: warehouseId,
      inputLines: [
        { productId: inputProductId, batchLot: inputBatchLot, quantity: Number(inputQuantity) },
      ],
      outputLines: [
        {
          productId: outputProductId,
          batchLot: outputBatchLot,
          quantity: Number(outputQuantity),
          unit: outputProduct.unitOfMeasurement || 'unit',
          sellingPrice: outputProduct.sellingPrice,
          expiryDate: outputProduct.expiryDate,
        },
      ],
      processingCost: Number(processingCost),
      lossQuantity: Number(lossQuantity),
    });
    setInputQuantity('');
    setOutputQuantity('');
    setProcessingCost('0');
    setLossQuantity('0');
  };
  const approve = async (transfer: WarehouseTransfer) => {
    if (!hasPermission('warehouse-approve'))
      return toast.error('You do not have approval permission');
    await post({ action: 'approve-transfer', transferId: transfer.id });
  };
  const openReceiving = (transfer: WarehouseTransfer) => {
    setReceivingTransfer(transfer);
    setReceiptLines(
      Object.fromEntries(
        transfer.lines.map((line) => [
          line.id,
          {
            accepted: String(
              line.quantityDispatched - line.quantityReceived - line.quantityRejected
            ),
            rejected: '0',
            notes: '',
          },
        ])
      )
    );
  };
  const receiveTransfer = async () => {
    if (!receivingTransfer) return;
    if (!hasPermission('warehouse-receive-transfer'))
      return toast.error('You do not have transfer receiving permission');
    const lines = receivingTransfer.lines.map((line) => ({
      lineId: line.id,
      accepted: Number(receiptLines[line.id]?.accepted ?? 0),
      rejected: Number(receiptLines[line.id]?.rejected ?? 0),
      notes: receiptLines[line.id]?.notes ?? '',
    }));
    const result = await post({
      action: 'receive-transfer',
      transferId: receivingTransfer.id,
      lines,
    });
    if (result) setReceivingTransfer(null);
  };

  return (
    <div id="overview" className="mx-auto w-full max-w-screen-2xl space-y-4 p-3 sm:p-5 lg:p-6">
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-primary">
            Phase 2 · Controlled stock movement and processing
          </p>
          <h2 className="mt-1 text-xl font-bold">
            {view === 'overview'
              ? 'Inventory House overview'
              : view === 'receive'
                ? 'Receive into warehouse'
                : view === 'process'
                  ? 'Process warehouse items'
                  : view === 'release'
                    ? 'Release and receive transfers'
                    : 'Warehouse locations'}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Warehouse quantities are separate from POS stock until a destination confirms receipt.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void refresh()}
          className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-border px-3 text-sm font-semibold hover:bg-muted"
        >
          <RefreshCw size={15} /> Refresh
        </button>
      </div>
      <nav className="sticky top-0 z-10 flex gap-2 overflow-x-auto rounded-xl border border-border bg-card/95 p-2 shadow-card backdrop-blur">
        {[
          ['/warehouse', 'Overview'],
          ['/warehouse/locations', 'Locations'],
          ['/warehouse/receive', 'Receive'],
          ['/warehouse/process', 'Process'],
          ['/warehouse/release', 'Release / receive'],
        ].map(([href, label]) => (
          <a
            key={href}
            href={href}
            className="whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-semibold text-muted-foreground transition-colors hover:bg-primary/10 hover:text-primary"
          >
            {label}
          </a>
        ))}
        <a
          href="/warehouse/reports"
          className="whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-semibold text-primary transition-colors hover:bg-primary/10"
        >
          Full reports
        </a>
      </nav>
      {view === 'overview' && (
        <div className="grid gap-3 sm:grid-cols-5">
          <div className="rounded-xl border border-border bg-card p-4">
            <p className="text-xs text-muted-foreground">Locations</p>
            <p className="mt-1 text-2xl font-bold">{payload.locations.length}</p>
          </div>
          <div className="rounded-xl border border-border bg-card p-4">
            <p className="text-xs text-muted-foreground">Warehouse stock lines</p>
            <p className="mt-1 text-2xl font-bold">{payload.metrics.stockLines}</p>
          </div>
          <div className="rounded-xl border border-border bg-card p-4">
            <p className="text-xs text-muted-foreground">Warehouse units</p>
            <p className="mt-1 text-2xl font-bold">{payload.metrics.units}</p>
          </div>
          <div className="rounded-xl border border-border bg-card p-4">
            <p className="text-xs text-muted-foreground">Open transfers</p>
            <p className="mt-1 text-2xl font-bold">
              {
                payload.transfers.filter(
                  (transfer) => !['received', 'cancelled'].includes(transfer.status)
                ).length
              }
            </p>
          </div>
          <div className="rounded-xl border border-border bg-card p-4">
            <p className="text-xs text-muted-foreground">Ledger entries</p>
            <p className="mt-1 text-2xl font-bold">{payload.ledger.length}</p>
          </div>
        </div>
      )}
      {view === 'locations' && (
        <section
          id="locations"
          className="scroll-mt-16 rounded-xl border border-border bg-card p-4 shadow-card"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-bold">Locations</h3>
              <p className="mt-1 text-xs text-muted-foreground">
                All warehouses and selling stores connected to this business, including archived
                locations.
              </p>
            </div>
            <span className="rounded-full bg-primary/10 px-3 py-1 text-xs font-bold text-primary">
              {payload.locations.length} location{payload.locations.length === 1 ? '' : 's'}
            </span>
          </div>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {payload.locations.map((location) => (
              <div key={location.id} className="rounded-lg border border-border bg-background p-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-bold">{location.name}</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {location.branch || 'No branch assigned'}
                    </p>
                  </div>
                  <span className="shrink-0 rounded-full border border-border px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
                    {location.kind === 'warehouse' ? 'Warehouse' : 'Selling store'}
                  </span>
                </div>
                <p className="mt-3 text-[11px] text-muted-foreground">
                  {location.active ? 'Active and available for controlled movement' : 'Inactive'}
                </p>
                {hasPermission('warehouse-approve') && (
                  <div className="mt-3 flex gap-2 border-t border-border pt-3">
                    <button
                      type="button"
                      onClick={() => editLocation(location)}
                      className="inline-flex items-center gap-1 rounded-md border border-border px-2.5 py-1.5 text-xs font-semibold hover:bg-muted"
                    >
                      <Pencil size={13} /> Edit
                    </button>
                    {location.active && (
                      <button
                        type="button"
                        onClick={() => void archiveLocation(location)}
                        className="inline-flex items-center gap-1 rounded-md border border-danger/30 px-2.5 py-1.5 text-xs font-semibold text-danger hover:bg-danger/10"
                      >
                        <X size={13} /> Archive
                      </button>
                    )}
                  </div>
                )}
              </div>
            ))}
            {payload.locations.length === 0 && (
              <p className="py-4 text-sm text-muted-foreground">
                No locations have been created yet.
              </p>
            )}
          </div>
        </section>
      )}
      {view === 'locations' && hasPermission('warehouse-approve') && (
        <form
          onSubmit={editingLocation ? updateLocation : createLocation}
          id="location-management"
          className="scroll-mt-16 rounded-xl border border-border bg-card p-4 shadow-card [&_label]:flex [&_label]:flex-col [&_label]:gap-1.5"
        >
          <div className="flex items-center gap-2">
            <Warehouse size={16} className="text-primary" />
            <h3 className="font-bold">
              {editingLocation ? 'Edit location' : 'Add warehouse or selling store'}
            </h3>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">
            {editingLocation
              ? 'Keep the location name, type, and branch details accurate for transfers and receiving.'
              : 'Create the warehouse or selling store first. Its branch name controls which POS stock receives the transfer.'}
          </p>
          <div className="mt-3 grid gap-3 sm:grid-cols-3">
            <label className="flex flex-col gap-1.5 text-xs font-semibold">
              Location name
              <input
                className={input}
                value={locationName}
                onChange={(event) => setLocationName(event.target.value)}
                placeholder="Abuja Store"
                required
              />
            </label>
            <label className="flex flex-col gap-1.5 text-xs font-semibold">
              Type
              <NiceSelect
                value={locationKind}
                onChange={setLocationKind}
                options={[
                  { value: 'store', label: 'Selling store' },
                  { value: 'warehouse', label: 'Warehouse' },
                ]}
              />
            </label>
            <label className="flex flex-col gap-1.5 text-xs font-semibold">
              Branch name
              <input
                className={input}
                value={locationBranch}
                onChange={(event) => setLocationBranch(event.target.value)}
                placeholder={locationKind === 'store' ? 'Abuja' : 'Jos Factory'}
                required={locationKind === 'store'}
              />
            </label>
          </div>
          <button
            disabled={busy || loading}
            className="mt-3 inline-flex min-h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-bold text-white disabled:opacity-50"
          >
            {editingLocation ? <Pencil size={15} /> : <Plus size={15} />}
            {editingLocation ? 'Save location' : 'Add location'}
          </button>
          {editingLocation && (
            <button
              type="button"
              onClick={() => {
                setEditingLocation(null);
                setLocationName('');
                setLocationBranch('');
                setLocationKind('store');
              }}
              className="ml-2 inline-flex min-h-10 items-center gap-2 rounded-lg border border-border px-4 text-sm font-bold hover:bg-muted"
            >
              Cancel
            </button>
          )}
        </form>
      )}
      {view !== 'overview' && view !== 'locations' && (
        <div className="grid gap-4 xl:grid-cols-2">
          {view === 'receive' && hasPermission('warehouse-receive') && (
            <form
              onSubmit={receive}
              id="receive"
              className="scroll-mt-16 rounded-xl border border-border bg-card p-4 shadow-card [&_label]:flex [&_label]:flex-col [&_label]:gap-1.5"
            >
              <div className="flex items-center gap-2">
                <Plus size={16} className="text-primary" />
                <h3 className="font-bold">Receive into warehouse</h3>
              </div>
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <label className="text-xs font-semibold">
                  Warehouse
                  <NiceSelect
                    value={warehouseId}
                    onChange={setWarehouseId}
                    placeholder="Select warehouse"
                    options={warehouses.map((location) => ({
                      value: location.id,
                      label: location.name,
                    }))}
                  />
                </label>
                <label className="text-xs font-semibold">
                  <span className="flex items-center justify-between gap-2">
                    <span>Product</span>
                    {hasPermission('add-product') && (
                      <button
                        type="button"
                        onClick={() => setShowProductModal(true)}
                        className="text-[11px] font-bold text-primary hover:underline"
                      >
                        + Add product
                      </button>
                    )}
                  </span>
                  <NiceSelect
                    value={productId}
                    onChange={setProductId}
                    placeholder="Select product"
                    options={inventory.map((item) => ({
                      value: item.id,
                      label: `${item.name} · ${item.sku}`,
                    }))}
                  />
                </label>
                <label className="text-xs font-semibold">
                  Quantity
                  <input
                    className={input}
                    type="number"
                    min="0.001"
                    step="any"
                    value={quantity}
                    onChange={(event) => setQuantity(event.target.value)}
                    required
                  />
                </label>
                <label className="text-xs font-semibold">
                  Unit cost
                  <input
                    className={input}
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={unitCost}
                    onChange={(event) => setUnitCost(event.target.value)}
                    required
                  />
                </label>
                <label className="text-xs font-semibold sm:col-span-2">
                  Batch / lot
                  <input
                    className={input}
                    value={batchLot}
                    onChange={(event) => setBatchLot(event.target.value)}
                    placeholder="Vendor batch or production lot"
                  />
                </label>
                <label className="text-xs font-semibold">
                  Vendor
                  <input
                    className={input}
                    value={vendor}
                    onChange={(event) => setVendor(event.target.value)}
                    placeholder="Vendor or source"
                  />
                </label>
                <label className="text-xs font-semibold">
                  Invoice / delivery note
                  <input
                    className={input}
                    value={invoiceNumber}
                    onChange={(event) => setInvoiceNumber(event.target.value)}
                    placeholder="Reference number"
                  />
                </label>
                <label className="text-xs font-semibold">
                  Expiry date
                  <input
                    className={input}
                    type="date"
                    value={expiryDate}
                    onChange={(event) => setExpiryDate(event.target.value)}
                  />
                </label>
              </div>
              <button
                disabled={busy || loading}
                className="mt-4 inline-flex min-h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-bold text-white disabled:opacity-50"
              >
                <Plus size={15} /> Record receipt
              </button>
            </form>
          )}
          {view === 'release' && hasPermission('warehouse-dispatch') && (
            <form
              onSubmit={createTransfer}
              id="transfers"
              className="scroll-mt-16 rounded-xl border border-border bg-card p-4 shadow-card [&_label]:flex [&_label]:flex-col [&_label]:gap-1.5"
            >
              <div className="flex items-center gap-2">
                <ArrowRight size={16} className="text-primary" />
                <h3 className="font-bold">Create transfer request</h3>
              </div>
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <label className="text-xs font-semibold">
                  From
                  <NiceSelect
                    value={fromLocationId}
                    onChange={setFromLocationId}
                    placeholder="Select source warehouse"
                    options={warehouses.map((location) => ({
                      value: location.id,
                      label: location.name,
                    }))}
                  />
                </label>
                <label className="text-xs font-semibold">
                  To
                  <NiceSelect
                    value={toLocationId}
                    onChange={setToLocationId}
                    placeholder="Select destination store"
                    options={stores.map((location) => ({
                      value: location.id,
                      label: location.name,
                    }))}
                  />
                </label>
                <label className="text-xs font-semibold">
                  Product
                  <NiceSelect
                    value={transferProductId}
                    onChange={(value) => {
                      setTransferProductId(value);
                      setTransferBatchLot('');
                    }}
                    placeholder="Select product"
                    options={transferableProducts.map((item) => ({
                      value: item.productId,
                      label: `${item.productName} · ${item.sku}`,
                    }))}
                  />
                </label>
                <label className="text-xs font-semibold">
                  Quantity
                  <input
                    className={input}
                    type="number"
                    min="0.001"
                    step="any"
                    value={transferQuantity}
                    onChange={(event) => setTransferQuantity(event.target.value)}
                    required
                  />
                </label>
                <label className="text-xs font-semibold sm:col-span-2">
                  Source batch / lot
                  <NiceSelect
                    value={transferBatchLot}
                    onChange={setTransferBatchLot}
                    placeholder="Select processed batch / lot"
                    options={transferBatches.map((item) => ({
                      value: item.batchLot,
                      label: `${item.batchLot} · ${item.quantity} ${item.unit} available`,
                    }))}
                  />
                </label>
              </div>
              <p className="mt-3 text-xs text-muted-foreground">
                Available in source:{' '}
                {availableProcessedStock
                  .filter((item) => item.productId === transferProductId)
                  .reduce((total, item) => total + item.quantity, 0)}
              </p>
              <button
                disabled={busy || loading}
                className="mt-4 inline-flex min-h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-bold text-white disabled:opacity-50"
              >
                <ArrowRight size={15} /> Request transfer
              </button>
            </form>
          )}
          {view === 'process' && hasPermission('warehouse-process') && (
            <form
              onSubmit={processStock}
              id="process"
              className="scroll-mt-16 rounded-xl border border-border bg-card p-4 shadow-card sm:col-span-2 [&_label]:flex [&_label]:flex-col [&_label]:gap-1.5"
            >
              <div className="flex items-center gap-2">
                <RefreshCw size={16} className="text-primary" />
                <h3 className="font-bold">Process / repackage stock</h3>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                Consume raw warehouse stock and create a finished-product batch. Cost is allocated
                across the output quantity.
              </p>
              <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <label className="text-xs font-semibold">
                  <span className="flex items-center justify-between gap-2">
                    <span>Input product</span>
                    {hasPermission('add-product') && (
                      <button
                        type="button"
                        onClick={() => setShowProductModal(true)}
                        className="text-[11px] font-bold text-primary hover:underline"
                      >
                        + Add product
                      </button>
                    )}
                  </span>
                  <NiceSelect
                    value={inputProductId}
                    onChange={(value) => {
                      setInputProductId(value);
                      setInputBatchLot('');
                    }}
                    placeholder="Select input"
                    options={processingProducts.map((item) => ({
                      value: item.productId,
                      label: `${item.productName} · ${item.quantity} ${item.unit} available`,
                    }))}
                  />
                </label>
                <label className="text-xs font-semibold">
                  Input batch / lot
                  <NiceSelect
                    value={inputBatchLot}
                    onChange={setInputBatchLot}
                    placeholder="Select received batch / lot"
                    options={processingBatches.map((item) => ({
                      value: item.batchLot,
                      label: `${item.batchLot} · ${item.quantity} ${item.unit} available · ${formatMoney(item.unitCost, settings.currency)}`,
                    }))}
                  />
                </label>
                <label className="text-xs font-semibold">
                  Input quantity
                  <input
                    className={input}
                    type="number"
                    min="0.001"
                    step="any"
                    value={inputQuantity}
                    onChange={(event) => setInputQuantity(event.target.value)}
                    required
                  />
                </label>
                <p className="text-xs text-muted-foreground sm:col-span-2 lg:col-span-4">
                  Only received warehouse batches are available as processing inputs. Processing
                  outputs are the only stock eligible for transfer.
                </p>
                <label className="text-xs font-semibold">
                  Output product
                  <NiceSelect
                    value={outputProductId}
                    onChange={setOutputProductId}
                    placeholder="Select output"
                    options={inventory.map((item) => ({ value: item.id, label: item.name }))}
                  />
                </label>
                <label className="text-xs font-semibold">
                  Output batch / lot
                  <input
                    className={input}
                    value={outputBatchLot}
                    onChange={(event) => setOutputBatchLot(event.target.value)}
                    placeholder="Auto-generated if blank"
                  />
                </label>
                <label className="text-xs font-semibold">
                  Output quantity
                  <input
                    className={input}
                    type="number"
                    min="0.001"
                    step="any"
                    value={outputQuantity}
                    onChange={(event) => setOutputQuantity(event.target.value)}
                    required
                  />
                </label>
                <label className="text-xs font-semibold">
                  Processing cost
                  <input
                    className={input}
                    type="number"
                    min="0"
                    step="0.01"
                    value={processingCost}
                    onChange={(event) => setProcessingCost(event.target.value)}
                  />
                </label>
                <label className="text-xs font-semibold">
                  Recorded loss
                  <input
                    className={input}
                    type="number"
                    min="0"
                    step="any"
                    value={lossQuantity}
                    onChange={(event) => setLossQuantity(event.target.value)}
                  />
                </label>
              </div>
              <button
                disabled={busy || loading}
                className="mt-4 inline-flex min-h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-bold text-white disabled:opacity-50"
              >
                <RefreshCw size={15} /> Post processing
              </button>
            </form>
          )}
        </div>
      )}
      {view === 'release' && (
        <section
          id="transfers"
          className="scroll-mt-16 rounded-xl border border-border bg-card p-4 shadow-card"
        >
          <div className="flex items-center gap-2">
            <ClipboardList size={16} className="text-primary" />
            <div>
              <h3 className="font-bold">Transfer approvals & receiving queue</h3>
              <p className="mt-1 text-xs text-muted-foreground">
                Requested transfers are approved here, approved transfers are dispatched here, and
                dispatched transfers are received here.
              </p>
            </div>
          </div>
          {loading ? (
            <p className="mt-4 text-sm text-muted-foreground">Loading...</p>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[760px] text-left text-xs">
                <thead>
                  <tr className="border-b border-border text-[10px] uppercase tracking-wider text-muted-foreground">
                    <th className="px-2 py-2">Reference</th>
                    <th className="px-2 py-2">Route</th>
                    <th className="px-2 py-2">Items</th>
                    <th className="px-2 py-2">Status</th>
                    <th className="px-2 py-2">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {payload.transfers.map((transfer) => (
                    <tr key={transfer.id}>
                      <td className="px-2 py-3 font-semibold">
                        {transfer.transferNumber}
                        <span className="block text-muted-foreground">
                          {new Date(transfer.requestedAt).toLocaleString()}
                        </span>
                      </td>
                      <td className="px-2 py-3">
                        {
                          payload.locations.find(
                            (location) => location.id === transfer.fromLocationId
                          )?.name
                        }{' '}
                        <ArrowRight size={13} className="mx-1 inline" />{' '}
                        {
                          payload.locations.find(
                            (location) => location.id === transfer.toLocationId
                          )?.name
                        }
                      </td>
                      <td className="px-2 py-3">
                        {transfer.lines.reduce((sum, line) => sum + line.quantityRequested, 0)}
                      </td>
                      <td className="px-2 py-3 capitalize">{transfer.status.replace('-', ' ')}</td>
                      <td className="px-2 py-3">
                        {transfer.status === 'requested' && hasPermission('warehouse-approve') && (
                          <button
                            type="button"
                            onClick={() => void approve(transfer)}
                            className="mr-2 rounded-lg bg-warning/10 px-3 py-1.5 font-bold text-warning hover:bg-warning/20"
                          >
                            Approve
                          </button>
                        )}
                        {transfer.status === 'approved' && hasPermission('warehouse-dispatch') && (
                          <button
                            type="button"
                            onClick={() => void dispatch(transfer)}
                            className="rounded-lg bg-primary/10 px-3 py-1.5 font-bold text-primary hover:bg-primary/20"
                          >
                            Dispatch
                          </button>
                        )}
                        {['dispatched', 'partially-received'].includes(transfer.status) &&
                          hasPermission('warehouse-receive-transfer') && (
                            <button
                              type="button"
                              onClick={() => openReceiving(transfer)}
                              className="rounded-lg bg-primary/10 px-3 py-1.5 font-bold text-primary hover:bg-primary/20"
                            >
                              Confirm receipt
                            </button>
                          )}
                        {transfer.status === 'received' && (
                          <span className="inline-flex items-center gap-1 text-success">
                            <CheckCircle2 size={14} /> Received
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                  {payload.transfers.length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-2 py-8 text-center text-muted-foreground">
                        No transfers recorded yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
      {view === 'overview' && (
        <section
          id="activity"
          className="scroll-mt-16 rounded-xl border border-border bg-card p-4 shadow-card"
        >
          <div className="flex items-center gap-2">
            <Warehouse size={16} className="text-primary" />
            <h3 className="font-bold">Recent warehouse activity</h3>
          </div>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full min-w-[900px] text-left text-xs">
              <thead>
                <tr className="border-b border-border text-[10px] uppercase tracking-wider text-muted-foreground">
                  <th className="px-2 py-2">Date</th>
                  <th className="px-2 py-2">Action</th>
                  <th className="px-2 py-2">Product</th>
                  <th className="px-2 py-2">Change</th>
                  <th className="px-2 py-2">Balance</th>
                  <th className="px-2 py-2">Performed by</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {payload.ledger.map((entry) => (
                  <tr key={entry.id}>
                    <td className="px-2 py-3">{new Date(entry.createdAt).toLocaleString()}</td>
                    <td className="px-2 py-3 capitalize">{entry.type.replace('-', ' ')}</td>
                    <td className="px-2 py-3">
                      {entry.productName}
                      <span className="block text-muted-foreground">
                        {entry.sku} · {entry.batchLot}
                      </span>
                    </td>
                    <td
                      className={`px-2 py-3 font-bold ${entry.quantityDelta < 0 ? 'text-danger' : 'text-success'}`}
                    >
                      {entry.quantityDelta > 0 ? '+' : ''}
                      {entry.quantityDelta} {entry.unit}
                    </td>
                    <td className="px-2 py-3">
                      {entry.balanceAfter} {entry.unit}
                    </td>
                    <td className="px-2 py-3">
                      {entry.performedBy}
                      <span className="block text-muted-foreground">{entry.performedByRole}</span>
                    </td>
                  </tr>
                ))}
                {payload.ledger.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-2 py-8 text-center text-muted-foreground">
                      No warehouse movements recorded yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}
      {view === 'overview' && (
        <section className="rounded-xl border border-border bg-card p-4 shadow-card">
          <div className="flex items-center gap-2">
            <ClipboardList size={16} className="text-primary" />
            <h3 className="font-bold">Recent operation history</h3>
          </div>
          <div className="mt-4 space-y-2">
            {payload.audits.map((audit) => (
              <div key={audit.id} className="rounded-lg border border-border p-3 text-xs">
                <div className="flex flex-wrap justify-between gap-2">
                  <span className="font-bold capitalize">{audit.action.replaceAll('.', ' ')}</span>
                  <span className="text-muted-foreground">
                    {new Date(audit.createdAt).toLocaleString()}
                  </span>
                </div>
                <p className="mt-1 text-muted-foreground">
                  Operation {audit.operationId || audit.entityId} · Performed by{' '}
                  {String(audit.metadata?.performedByName || audit.userId || 'System')}
                </p>
              </div>
            ))}
            {payload.audits.length === 0 && (
              <p className="py-4 text-sm text-muted-foreground">
                No warehouse audit events recorded yet.
              </p>
            )}
          </div>
        </section>
      )}
      <Modal
        open={Boolean(receivingTransfer)}
        onClose={() => setReceivingTransfer(null)}
        title="Confirm incoming transfer"
        subtitle={receivingTransfer?.transferNumber}
        size="lg"
        footer={
          <>
            <button
              type="button"
              onClick={() => setReceivingTransfer(null)}
              className="rounded-lg border border-border px-4 py-2 text-sm font-semibold hover:bg-muted"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void receiveTransfer()}
              className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
            >
              Confirm receipt
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">
            Record what physically arrived. Accepted quantities become sellable stock; rejected
            quantities remain a discrepancy for investigation.
          </p>
          {receivingTransfer?.lines.map((line) => {
            const values = receiptLines[line.id] ?? { accepted: '0', rejected: '0', notes: '' };
            return (
              <div key={line.id} className="rounded-lg border border-border p-3">
                <div className="flex justify-between gap-3 text-sm font-semibold">
                  <span>{line.productName || line.productId}</span>
                  <span>
                    Dispatched: {line.quantityDispatched} {line.unit}
                  </span>
                </div>
                <div className="mt-3 grid gap-3 sm:grid-cols-3">
                  <label className="text-xs font-semibold">
                    Accepted
                    <input
                      className={input}
                      type="number"
                      min="0"
                      step="any"
                      value={values.accepted}
                      onChange={(event) =>
                        setReceiptLines((current) => ({
                          ...current,
                          [line.id]: { ...values, accepted: event.target.value },
                        }))
                      }
                    />
                  </label>
                  <label className="text-xs font-semibold">
                    Rejected / missing
                    <input
                      className={input}
                      type="number"
                      min="0"
                      step="any"
                      value={values.rejected}
                      onChange={(event) =>
                        setReceiptLines((current) => ({
                          ...current,
                          [line.id]: { ...values, rejected: event.target.value },
                        }))
                      }
                    />
                  </label>
                  <label className="text-xs font-semibold">
                    Notes
                    <input
                      className={input}
                      value={values.notes}
                      onChange={(event) =>
                        setReceiptLines((current) => ({
                          ...current,
                          [line.id]: { ...values, notes: event.target.value },
                        }))
                      }
                    />
                  </label>
                </div>
              </div>
            );
          })}
        </div>
      </Modal>
      <AddStockModal
        open={showProductModal}
        onClose={() => setShowProductModal(false)}
        editItem={null}
        onSave={async (item) => {
          await upsertInventoryItem(item);
          setShowProductModal(false);
          toast.success('Product added. Receive it into the warehouse before processing.');
        }}
      />
    </div>
  );
}
