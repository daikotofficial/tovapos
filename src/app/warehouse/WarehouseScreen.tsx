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
import AddStockModal from '@/app/inventory-management/components/AddStockModal';
import NiceSelect from '@/components/ui/NiceSelect';
import { usePosStore } from '@/lib/pos/PosStoreProvider';
import { COMMON_UNITS } from '@/lib/pos/units';
import type {
  WarehouseLedgerEntry,
  WarehouseLocation,
  WarehouseProduct,
  WarehouseStock,
  WarehouseTransfer,
} from '@/lib/pos/types';
import type { InventoryItem } from '@/lib/pos/types';

const input =
  'w-full rounded-lg border border-border bg-background px-3 py-2.5 text-sm outline-none focus:border-primary focus:ring-2 focus:ring-primary/20';

type WarehousePayload = {
  locations: WarehouseLocation[];
  warehouseProducts: WarehouseProduct[];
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

export type WarehouseView =
  'overview' | 'receive' | 'process' | 'release' | 'approvals' | 'products' | 'locations';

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
  const { inventory, hasPermission, upsertInventoryItem } = usePosStore();
  const [payload, setPayload] = useState<WarehousePayload>({
    locations: [],
    warehouseProducts: [],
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
  const [unit, setUnit] = useState('unit');
  const [unitCost, setUnitCost] = useState('');
  const [vendor, setVendor] = useState('');
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [receivedDate, setReceivedDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [expiryDate, setExpiryDate] = useState('');
  const [warehouseId, setWarehouseId] = useState('warehouse-main');
  const [fromLocationId, setFromLocationId] = useState('warehouse-main');
  const [toLocationId, setToLocationId] = useState('store-main');
  const [transferQuantity, setTransferQuantity] = useState('');
  const [transferStockId, setTransferStockId] = useState('');
  const [transferUnit, setTransferUnit] = useState('unit');
  const [inputStockId, setInputStockId] = useState('');
  const [inputUnit, setInputUnit] = useState('unit');
  const [inputQuantity, setInputQuantity] = useState('');
  const [outputProductId, setOutputProductId] = useState('');
  const [outputUnit, setOutputUnit] = useState('unit');
  const [outputQuantity, setOutputQuantity] = useState('');
  const [processingCost, setProcessingCost] = useState('0');
  const [lossQuantity, setLossQuantity] = useState('0');
  const [lossUnit, setLossUnit] = useState('unit');
  const [offcutQuantity, setOffcutQuantity] = useState('0');
  const [offcutUnit, setOffcutUnit] = useState('unit');
  const [locationName, setLocationName] = useState('');
  const [locationKind, setLocationKind] = useState<'warehouse' | 'store'>('store');
  const [locationBranch, setLocationBranch] = useState('');
  const [editingLocation, setEditingLocation] = useState<WarehouseLocation | null>(null);
  const [showWarehouseProductForm, setShowWarehouseProductForm] = useState(false);
  const [warehouseProductName, setWarehouseProductName] = useState('');
  const [warehouseProductSku, setWarehouseProductSku] = useState('');
  const [warehouseProductUnit, setWarehouseProductUnit] = useState('unit');
  const [approvalTransfer, setApprovalTransfer] = useState<WarehouseTransfer | null>(null);
  const [approvalProductLine, setApprovalProductLine] = useState<
    WarehouseTransfer['lines'][number] | null
  >(null);
  const [approvalProductDraft, setApprovalProductDraft] = useState<InventoryItem | null>(null);
  const [approvalProductReady, setApprovalProductReady] = useState(false);
  const [approvalNote, setApprovalNote] = useState('');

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
  const selectedProduct = payload.warehouseProducts.find((item) => item.id === productId);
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
  const selectedTransferStock = availableProcessedStock.find((item) => item.id === transferStockId);
  const numberInput = {
    onWheel: (event: React.WheelEvent<HTMLInputElement>) => event.currentTarget.blur(),
  };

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
      unit,
      unitCost: Number(unitCost),
      vendor,
      invoiceNumber,
      receivedDate,
      expiryDate,
      reason: 'Warehouse receipt',
    });
    setQuantity('');
    setUnit(selectedProduct.unitOfMeasurement);
    setUnitCost('');
    setVendor('');
    setInvoiceNumber('');
    setReceivedDate(new Date().toISOString().slice(0, 10));
    setExpiryDate('');
  };
  const createWarehouseProduct = async (event: React.SyntheticEvent) => {
    event.preventDefault();
    if (!warehouseProductName.trim() || !warehouseProductSku.trim())
      return toast.error('Enter the warehouse product name and SKU');
    const result = await post({
      action: 'create-warehouse-product',
      name: warehouseProductName,
      sku: warehouseProductSku,
      unitOfMeasurement: warehouseProductUnit,
    });
    if (result?.product) {
      setProductId(result.product.id);
      setUnit(result.product.unitOfMeasurement);
      setWarehouseProductName('');
      setWarehouseProductSku('');
      setWarehouseProductUnit('unit');
      setShowWarehouseProductForm(false);
    }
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
    if (!selectedTransferStock) return toast.error('Select processed stock');
    await post({
      action: 'create-transfer',
      fromLocationId,
      toLocationId,
      lines: [
        {
          stockId: selectedTransferStock.id,
          productId: selectedTransferStock.productId,
          productName: selectedTransferStock.productName,
          sku: selectedTransferStock.sku,
          quantity: Number(transferQuantity),
          unit: transferUnit,
          unitCost: selectedTransferStock.unitCost,
          sellingPrice: selectedTransferStock.sellingPrice,
          expiryDate: selectedTransferStock.expiryDate,
          receivedDate: selectedTransferStock.receivedDate,
        },
      ],
    });
    setTransferQuantity('');
    setTransferStockId('');
  };
  const dispatch = async (transfer: WarehouseTransfer) => {
    if (!hasPermission('warehouse-dispatch'))
      return toast.error('You do not have dispatch permission');
    await post({ action: 'dispatch', transferId: transfer.id });
  };
  const processStock = async (event: React.FormEvent) => {
    event.preventDefault();
    const outputProduct = inventory.find((item) => item.id === outputProductId);
    const inputStock = availableProcessingStock.find((item) => item.id === inputStockId);
    if (!inputStock || !outputProduct) return toast.error('Select both input and output products');
    await post({
      action: 'process',
      locationId: warehouseId,
      inputLines: [{ stockId: inputStock.id, quantity: Number(inputQuantity), unit: inputUnit }],
      outputLines: [
        {
          productId: outputProductId,
          quantity: Number(outputQuantity),
          unit: outputUnit,
          sellingPrice: outputProduct.sellingPrice,
          expiryDate: outputProduct.expiryDate,
        },
      ],
      processingCost: Number(processingCost),
      lossQuantity: Number(lossQuantity),
      lossUnit,
      offcutQuantity: Number(offcutQuantity),
      offcutUnit,
    });
    setInputQuantity('');
    setOutputQuantity('');
    setProcessingCost('0');
    setLossQuantity('0');
    setOffcutQuantity('0');
  };
  const approve = async (transfer: WarehouseTransfer) => {
    if (!hasPermission('warehouse-approve'))
      return toast.error('You do not have approval permission');
    setApprovalTransfer(transfer);
    setApprovalProductLine(null);
    setApprovalProductDraft(null);
    setApprovalNote('');
  };
  const openFinalApproval = (transfer: WarehouseTransfer) => {
    if (!hasPermission('warehouse-approve'))
      return toast.error('You do not have approval permission');
    const line = transfer.lines.find(
      (candidate) =>
        candidate.quantityDispatched - candidate.quantityReceived - candidate.quantityRejected > 0
    );
    if (!line) return toast.error('This transfer has no quantity awaiting acceptance');
    const existing = inventory.find((item) => item.id === line.productId);
    const draft: InventoryItem = existing
      ? { ...existing, currentQty: existing.currentQty }
      : {
          id: line.productId,
          name: line.productName,
          genericName: line.productName,
          sku: line.sku || line.productId,
          category: 'General',
          batchLot: '',
          currentQty: 0,
          reorderLevel: 1,
          maxStock: Math.max(1, line.quantityDispatched),
          unitCost: line.unitCost,
          sellingPrice: line.sellingPrice ?? 0,
          expiryDate: line.expiryDate ?? '',
          manufactureDate: '',
          supplier: 'Inventory House transfer',
          unitOfMeasurement: line.unit,
          requiresApproval: false,
          isControlled: false,
          stockStatus: 'out',
          location: '',
          lastRestocked: new Date().toISOString().slice(0, 10),
        };
    setApprovalTransfer(transfer);
    setApprovalProductLine(line);
    setApprovalProductDraft(draft);
    setApprovalProductReady(false);
    setApprovalNote('');
  };
  const authorizeTransfer = async () => {
    if (!approvalTransfer) return;
    const note = approvalNote.trim();
    if (note.length < 3) return toast.error('Write an approval note before approving');
    if (approvalProductLine) {
      setApprovalProductReady(true);
      return;
    }
    const result = await post({
      action: 'approve-transfer',
      transferId: approvalTransfer.id,
      approvalNote: note,
    });
    if (result) {
      setApprovalTransfer(null);
      setApprovalNote('');
      setApprovalProductReady(false);
    }
  };
  const finalizeTransfer = async (item: InventoryItem) => {
    if (!approvalTransfer || !approvalProductLine) return;
    const note = approvalNote.trim();
    if (note.length < 3) throw new Error('Write a final approval note before accepting');
    if (
      item.unitOfMeasurement?.trim().toLowerCase() !== approvalProductLine.unit.trim().toLowerCase()
    ) {
      throw new Error(`Unit of measurement must remain ${approvalProductLine.unit}`);
    }
    const existing = inventory.find((candidate) => candidate.id === item.id);
    const metadataItem = {
      ...item,
      id: approvalProductLine.productId,
      currentQty: existing?.currentQty ?? 0,
    };
    await upsertInventoryItem(
      metadataItem,
      existing
        ? { updatedAt: existing.updatedAt ?? '', currentQty: existing.currentQty }
        : undefined
    );
    const lines = approvalTransfer.lines.map((line) => ({
      lineId: line.id,
      accepted:
        line.id === approvalProductLine.id
          ? line.quantityDispatched - line.quantityReceived - line.quantityRejected
          : 0,
      rejected: 0,
      notes: 'Final approval: product metadata completed',
    }));
    const result = await post({
      action: 'receive-transfer',
      transferId: approvalTransfer.id,
      finalApproval: true,
      finalApprovalNote: note,
      lines,
    });
    if (result) {
      setApprovalTransfer(null);
      setApprovalProductLine(null);
      setApprovalProductDraft(null);
      setApprovalProductReady(false);
      setApprovalNote('');
    }
  };

  const renderTransferAction = (transfer: WarehouseTransfer) => (
    <>
      {view === 'approvals' &&
        transfer.status === 'requested' &&
        hasPermission('warehouse-approve') && (
          <button
            type="button"
            onClick={() => void approve(transfer)}
            className="rounded-lg bg-warning/10 px-3 py-2 text-xs font-bold text-warning hover:bg-warning/20"
          >
            Approve
          </button>
        )}
      {transfer.status === 'approved' && hasPermission('warehouse-dispatch') && (
        <button
          type="button"
          onClick={() => void dispatch(transfer)}
          className="rounded-lg bg-primary/10 px-3 py-2 text-xs font-bold text-primary hover:bg-primary/20"
        >
          Dispatch
        </button>
      )}
      {view === 'approvals' &&
        ['dispatched', 'partially-received'].includes(transfer.status) &&
        hasPermission('warehouse-approve') && (
          <button
            type="button"
            onClick={() => openFinalApproval(transfer)}
            className="rounded-lg bg-primary/10 px-3 py-2 text-xs font-bold text-primary hover:bg-primary/20"
          >
            Review & accept
          </button>
        )}
      {view === 'release' &&
        ['dispatched', 'partially-received'].includes(transfer.status) && (
          <span className="text-xs text-muted-foreground">Awaiting approval</span>
        )}
      {transfer.status === 'received' && (
        <span className="inline-flex items-center gap-1 text-xs text-success">
          <CheckCircle2 size={14} /> Received
        </span>
      )}
    </>
  );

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
                    ? 'Release and send transfers'
                    : view === 'approvals'
                      ? 'Inventory House approvals'
                      : view === 'products'
                        ? 'Warehouse product list'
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
          ['/warehouse/release', 'Release / send'],
          ['/warehouse/approvals', 'Approvals'],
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
      {view === 'products' && hasPermission('warehouse-receive') && (
        <section className="rounded-xl border border-border bg-card p-4 shadow-card">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-bold">Warehouse products</h3>
              <p className="mt-1 text-xs text-muted-foreground">
                This catalog is separate from sellable POS inventory. Products here become
                receivable warehouse inputs only.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowWarehouseProductForm((value) => !value)}
              className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-bold text-white"
            >
              <Plus size={15} /> Add product
            </button>
          </div>
          {showWarehouseProductForm && (
            <form
              onSubmit={createWarehouseProduct}
              className="mt-4 grid gap-3 rounded-lg border border-primary/30 bg-primary/5 p-3 sm:grid-cols-4"
            >
              <label className="text-xs font-semibold">
                Product name
                <input
                  className={input}
                  value={warehouseProductName}
                  onChange={(event) => setWarehouseProductName(event.target.value)}
                  required
                />
              </label>
              <label className="text-xs font-semibold">
                SKU
                <input
                  className={input}
                  value={warehouseProductSku}
                  onChange={(event) => setWarehouseProductSku(event.target.value)}
                  required
                />
              </label>
              <label className="text-xs font-semibold">
                Unit of measurement
                <NiceSelect
                  value={warehouseProductUnit}
                  onChange={setWarehouseProductUnit}
                  options={COMMON_UNITS.map((value) => ({ value, label: value }))}
                />
              </label>
              <button
                disabled={busy}
                className="self-end rounded-lg bg-primary px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50"
              >
                Save product
              </button>
            </form>
          )}
          <div className="mt-4 divide-y divide-border rounded-lg border border-border">
            {payload.warehouseProducts.map((product) => (
              <div
                key={product.id}
                className="flex flex-wrap items-center justify-between gap-3 p-3"
              >
                <div>
                  <p className="text-sm font-bold">{product.name}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {product.sku} · {product.unitOfMeasurement}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <span className="rounded-full border border-border px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
                    {product.active ? 'Active' : 'Archived'}
                  </span>
                  {product.active && (
                    <button
                      type="button"
                      onClick={() => {
                        if (
                          window.confirm(
                            `Archive ${product.name}? Existing stock history will remain.`
                          )
                        )
                          void post({ action: 'archive-warehouse-product', productId: product.id });
                      }}
                      className="rounded-md border border-danger/30 px-2.5 py-1.5 text-xs font-semibold text-danger hover:bg-danger/10"
                    >
                      Archive
                    </button>
                  )}
                </div>
              </div>
            ))}
            {payload.warehouseProducts.length === 0 && (
              <p className="p-4 text-sm text-muted-foreground">
                No warehouse products have been added yet.
              </p>
            )}
          </div>
        </section>
      )}
      {view !== 'overview' && view !== 'locations' && view !== 'products' && (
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
                    {hasPermission('warehouse-receive') && (
                      <button
                        type="button"
                        onClick={() => setShowWarehouseProductForm((value) => !value)}
                        className="text-[11px] font-bold text-primary hover:underline"
                      >
                        + Add product
                      </button>
                    )}
                  </span>
                  <NiceSelect
                    value={productId}
                    onChange={(value) => {
                      setProductId(value);
                      const product = payload.warehouseProducts.find((item) => item.id === value);
                      if (product) setUnit(product.unitOfMeasurement);
                    }}
                    placeholder="Select product"
                    options={payload.warehouseProducts
                      .filter((item) => item.active)
                      .map((item) => ({
                        value: item.id,
                        label: `${item.name} · ${item.sku}`,
                      }))}
                  />
                </label>
                {showWarehouseProductForm && (
                  <div className="rounded-lg border border-primary/30 bg-primary/5 p-3 sm:col-span-2">
                    <div className="mb-2 flex items-center justify-between">
                      <p className="text-xs font-bold text-primary">Add warehouse product</p>
                      <button
                        type="button"
                        onClick={() => setShowWarehouseProductForm(false)}
                        className="text-xs font-semibold text-muted-foreground hover:text-foreground"
                      >
                        Close
                      </button>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-3">
                      <input
                        className={input}
                        value={warehouseProductName}
                        onChange={(event) => setWarehouseProductName(event.target.value)}
                        placeholder="Product name"
                        required
                      />
                      <input
                        className={input}
                        value={warehouseProductSku}
                        onChange={(event) => setWarehouseProductSku(event.target.value)}
                        placeholder="SKU"
                        required
                      />
                      <NiceSelect
                        value={warehouseProductUnit}
                        onChange={setWarehouseProductUnit}
                        options={COMMON_UNITS.map((value) => ({ value, label: value }))}
                      />
                    </div>
                    <button
                      type="button"
                      onClick={(event) => void createWarehouseProduct(event)}
                      disabled={busy}
                      className="mt-3 rounded-lg bg-primary px-3 py-2 text-xs font-bold text-white disabled:opacity-50"
                    >
                      Save warehouse product
                    </button>
                  </div>
                )}
                <label className="text-xs font-semibold">
                  Unit of measurement
                  <NiceSelect
                    value={unit}
                    onChange={setUnit}
                    options={COMMON_UNITS.map((value) => ({ value, label: value }))}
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
                    {...numberInput}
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
                    {...numberInput}
                    required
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
                  Date received
                  <input
                    className={input}
                    type="date"
                    value={receivedDate}
                    onChange={(event) => setReceivedDate(event.target.value)}
                    required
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
                    value={transferStockId}
                    onChange={(value) => {
                      setTransferStockId(value);
                      const stock = availableProcessedStock.find((item) => item.id === value);
                      if (stock) setTransferUnit(stock.unit);
                    }}
                    placeholder="Select processed product"
                    options={availableProcessedStock.map((item) => ({
                      value: item.id,
                      label: `${item.productName} · ${item.quantity} ${item.unit} available`,
                    }))}
                  />
                </label>
                <label className="text-xs font-semibold">
                  Unit of measurement
                  <NiceSelect
                    value={transferUnit}
                    onChange={setTransferUnit}
                    options={COMMON_UNITS.map((value) => ({ value, label: value }))}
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
                    {...numberInput}
                    required
                  />
                </label>
              </div>
              <p className="mt-3 text-xs text-muted-foreground">
                Available in source:{' '}
                {selectedTransferStock
                  ? `${selectedTransferStock.quantity} ${selectedTransferStock.unit}`
                  : 'Select processed stock'}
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
                Consume received warehouse stock and create finished stock. Cost is allocated across
                the output quantity.
              </p>
              <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <label className="text-xs font-semibold">
                  <span className="flex items-center justify-between gap-2">
                    <span>Input product</span>
                  </span>
                  <NiceSelect
                    value={inputStockId}
                    onChange={(value) => {
                      setInputStockId(value);
                      const stock = availableProcessingStock.find((item) => item.id === value);
                      if (stock) setInputUnit(stock.unit);
                    }}
                    placeholder="Select input"
                    options={availableProcessingStock.map((item) => ({
                      value: item.id,
                      label: `${item.productName} · ${item.quantity} ${item.unit} available`,
                    }))}
                  />
                </label>
                <label className="text-xs font-semibold">
                  Input unit of measurement
                  <NiceSelect
                    value={inputUnit}
                    onChange={setInputUnit}
                    options={COMMON_UNITS.map((value) => ({ value, label: value }))}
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
                    {...numberInput}
                    required
                  />
                </label>
                <p className="text-xs text-muted-foreground sm:col-span-2 lg:col-span-4">
                  Only received warehouse stock lines are available as processing inputs. Processing
                  outputs are the only stock eligible for transfer.
                </p>
                <label className="text-xs font-semibold">
                  Output product
                  <NiceSelect
                    value={outputProductId}
                    onChange={(value) => {
                      setOutputProductId(value);
                      const product = inventory.find((item) => item.id === value);
                      if (product) setOutputUnit(product.unitOfMeasurement || 'unit');
                    }}
                    placeholder="Select output"
                    options={inventory.map((item) => ({ value: item.id, label: item.name }))}
                  />
                </label>
                <label className="text-xs font-semibold">
                  Output unit of measurement
                  <NiceSelect
                    value={outputUnit}
                    onChange={setOutputUnit}
                    options={COMMON_UNITS.map((value) => ({ value, label: value }))}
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
                    {...numberInput}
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
                    {...numberInput}
                  />
                </label>
                <label className="text-xs font-semibold">
                  Loss due to processing · unit
                  <NiceSelect
                    value={lossUnit}
                    onChange={setLossUnit}
                    options={COMMON_UNITS.map((value) => ({ value, label: value }))}
                  />
                </label>
                <label className="text-xs font-semibold">
                  Loss due to processing · quantity
                  <input
                    className={input}
                    type="number"
                    min="0"
                    step="any"
                    value={lossQuantity}
                    onChange={(event) => setLossQuantity(event.target.value)}
                    {...numberInput}
                  />
                </label>
                <label className="text-xs font-semibold">
                  Off-cut · unit
                  <NiceSelect
                    value={offcutUnit}
                    onChange={setOffcutUnit}
                    options={COMMON_UNITS.map((value) => ({ value, label: value }))}
                  />
                </label>
                <label className="text-xs font-semibold">
                  Off-cut · quantity
                  <input
                    className={input}
                    type="number"
                    min="0"
                    step="any"
                    value={offcutQuantity}
                    onChange={(event) => setOffcutQuantity(event.target.value)}
                    {...numberInput}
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
      {(view === 'release' || view === 'approvals') && (
        <section
          id="transfers"
          className="scroll-mt-16 rounded-xl border border-border bg-card p-4 shadow-card"
        >
          <div className="flex items-center gap-2">
            <ClipboardList size={16} className="text-primary" />
            <div>
              <h3 className="font-bold">
                {view === 'approvals' ? 'Approval queue' : 'Release and transfer queue'}
              </h3>
              <p className="mt-1 text-xs text-muted-foreground">
                {view === 'approvals'
                  ? 'Authorize requested releases, then complete final acceptance with product metadata before POS stock is created.'
                  : 'Dispatch approved processed stock. Final destination acceptance is completed from the Approvals page.'}
              </p>
            </div>
          </div>
          {loading ? (
            <p className="mt-4 text-sm text-muted-foreground">Loading...</p>
          ) : (
            <>
              <div className="mt-4 space-y-2 sm:hidden">
                {payload.transfers
                  .filter((transfer) =>
                    view === 'approvals'
                      ? ['requested', 'dispatched', 'partially-received'].includes(
                          transfer.status
                        )
                      : true
                  )
                  .map((transfer) => {
                    const fromLocation = payload.locations.find(
                      (location) => location.id === transfer.fromLocationId
                    )?.name ?? 'Unknown location';
                    const toLocation = payload.locations.find(
                      (location) => location.id === transfer.toLocationId
                    )?.name ?? 'Unknown location';
                    const totalItems = transfer.lines.reduce(
                      (sum, line) => sum + line.quantityRequested,
                      0
                    );

                    return (
                      <article key={transfer.id} className="rounded-lg border border-border p-3">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <h4 className="break-words text-sm font-semibold">
                              {transfer.transferNumber}
                            </h4>
                            <p className="mt-1 text-xs text-muted-foreground">
                              {new Date(transfer.requestedAt).toLocaleString()}
                            </p>
                          </div>
                          <span className="shrink-0 rounded-full bg-muted px-2 py-1 text-[10px] font-semibold capitalize">
                            {transfer.status.replace('-', ' ')}
                          </span>
                        </div>
                        <div className="mt-3 rounded-md bg-muted/40 p-2 text-xs">
                          <p className="break-words font-medium">{fromLocation}</p>
                          <ArrowRight size={13} className="my-1 text-muted-foreground" />
                          <p className="break-words font-medium">{toLocation}</p>
                        </div>
                        <p className="mt-2 text-xs text-muted-foreground">
                          Requested quantity: <span className="font-semibold text-foreground">{totalItems}</span>
                        </p>
                        <div className="mt-3 flex flex-wrap gap-2">{renderTransferAction(transfer)}</div>
                      </article>
                    );
                  })}
                {payload.transfers.filter((transfer) =>
                  view === 'approvals'
                    ? ['requested', 'dispatched', 'partially-received'].includes(transfer.status)
                    : true
                ).length === 0 && (
                  <p className="rounded-lg border border-dashed border-border px-3 py-8 text-center text-sm text-muted-foreground">
                    No transfers recorded yet.
                  </p>
                )}
              </div>
              <div className="mt-4 hidden overflow-x-auto sm:block">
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
                  {payload.transfers
                    .filter((transfer) =>
                      view === 'approvals'
                        ? ['requested', 'dispatched', 'partially-received'].includes(
                            transfer.status
                          )
                        : true
                    )
                    .map((transfer) => (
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
                        <td className="px-2 py-3 capitalize">
                          {transfer.status.replace('-', ' ')}
                        </td>
                        <td className="px-2 py-3">{renderTransferAction(transfer)}</td>
                      </tr>
                    ))}
                  {payload.transfers.filter((transfer) =>
                    view === 'approvals'
                      ? ['requested', 'dispatched', 'partially-received'].includes(transfer.status)
                      : true
                  ).length === 0 && (
                    <tr>
                      <td colSpan={5} className="px-2 py-8 text-center text-muted-foreground">
                        No transfers recorded yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
              </div>
            </>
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
          <div className="mt-4 space-y-2 sm:hidden">
            {payload.ledger.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border px-3 py-8 text-center text-sm text-muted-foreground">
                No warehouse activity recorded yet.
              </p>
            ) : (
              payload.ledger.map((entry) => (
                <article key={entry.id} className="rounded-lg border border-border p-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <h4 className="break-words text-sm font-semibold">{entry.productName}</h4>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {entry.sku} · {new Date(entry.createdAt).toLocaleString()}
                      </p>
                    </div>
                    <span
                      className={`shrink-0 text-sm font-bold ${entry.quantityDelta < 0 ? 'text-danger' : 'text-success'}`}
                    >
                      {entry.quantityDelta > 0 ? '+' : ''}
                      {entry.quantityDelta} {entry.unit}
                    </span>
                  </div>
                  <dl className="mt-3 grid grid-cols-2 gap-2 text-xs">
                    <div className="rounded-md bg-muted/40 p-2">
                      <dt className="text-muted-foreground">Action</dt>
                      <dd className="mt-0.5 font-medium capitalize">{entry.type.replace('-', ' ')}</dd>
                    </div>
                    <div className="rounded-md bg-muted/40 p-2">
                      <dt className="text-muted-foreground">Balance</dt>
                      <dd className="mt-0.5 font-medium">{entry.balanceAfter} {entry.unit}</dd>
                    </div>
                    <div className="col-span-2 rounded-md bg-muted/40 p-2">
                      <dt className="text-muted-foreground">Performed by</dt>
                      <dd className="mt-0.5 break-words font-medium">
                        {entry.performedBy} · {entry.performedByRole}
                      </dd>
                    </div>
                  </dl>
                </article>
              ))
            )}
          </div>
          <div className="mt-4 hidden overflow-x-auto sm:block">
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
                        {entry.sku} · Received {entry.receivedDate || '—'}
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
        open={Boolean(approvalTransfer && (!approvalProductLine || !approvalProductReady))}
        onClose={() => setApprovalTransfer(null)}
        title={
          approvalProductLine ? 'Approve destination acceptance' : 'Authorize warehouse release'
        }
        subtitle={approvalTransfer?.transferNumber}
        footer={
          <>
            <button
              type="button"
              onClick={() => setApprovalTransfer(null)}
              className="rounded-lg border border-border px-4 py-2 text-sm font-semibold hover:bg-muted"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busy || approvalNote.trim().length < 3}
              onClick={() => void authorizeTransfer()}
              className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
            >
              {approvalProductLine ? 'Continue to product details' : 'Approve release'}
            </button>
          </>
        }
      >
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">
            {approvalProductLine
              ? 'Write the final approval note first. The product details form will open next; only its confirmation will add the accepted quantity to POS/Sales.'
              : 'This authorizes the warehouse to dispatch the requested processed stock. It does not make the item sellable; final acceptance and product metadata are required at the destination.'}
          </p>
          <label className="block text-sm font-semibold">
            Approval note
            <textarea
              className={`${input} mt-1 min-h-24 resize-y`}
              value={approvalNote}
              onChange={(event) => setApprovalNote(event.target.value)}
              placeholder={
                approvalProductLine
                  ? 'Confirm the physical receipt and product details'
                  : 'Explain why this release is approved'
              }
              maxLength={1000}
            />
          </label>
        </div>
      </Modal>
      <AddStockModal
        open={Boolean(approvalProductDraft && approvalProductLine && approvalProductReady)}
        onClose={() => {
          setApprovalProductDraft(null);
          setApprovalProductLine(null);
          setApprovalTransfer(null);
          setApprovalProductReady(false);
        }}
        editItem={approvalProductDraft}
        onSave={async (item) => {
          await finalizeTransfer(item);
        }}
      />
    </div>
  );
}
