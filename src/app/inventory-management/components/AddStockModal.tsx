'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useForm } from 'react-hook-form';
import Modal from '@/components/ui/Modal';
import DatePicker from '@/components/ui/DatePicker';
import NiceSelect from '@/components/ui/NiceSelect';
import { ChevronDown, ChevronUp, Loader2, Plus, Save, ScanLine } from 'lucide-react';
import { toast } from 'sonner';
import type { InventoryItem, StockStatus } from '@/lib/pos/types';
import {
  computeProfitMargin,
  computeSellingPriceFromMargin,
  computeStockStatus,
  getTodayIso,
  roundBulkUnitCost,
} from '@/lib/pos/stock';
import { usePosStore } from '@/lib/pos/PosStoreProvider';
import { hasPackPricing } from '@/lib/pos/sale-units';
import { lookupInventoryItem } from '@/lib/pos/local-store';

interface AddStockModalProps {
  open: boolean;
  onClose: () => void;
  editItem: InventoryItem | null;
  onSave: (
    item: InventoryItem,
    expected?: { updatedAt: string; currentQty: number }
  ) => void | Promise<void>;
}

type FormData = Omit<
  InventoryItem,
  'id' | 'stockStatus' | 'packPricingEnabled' | 'packPrice' | 'packQuantity' | 'packUnit'
> & {
  id?: string;
  bulkPurchasePrice?: number | string;
  bulkQuantity?: number | string;
  packPricingEnabled?: boolean;
  packPrice?: number | string;
  packQuantity?: number | string;
  packUnit?: 'pack' | 'carton';
};

function cleanAmount(value: string): string {
  const cleaned = value.replace(/[^0-9.]/g, '').replace(/(\..*)\./g, '$1');
  const [whole, fraction] = cleaned.split('.');
  return fraction === undefined ? cleaned : `${whole}.${fraction.slice(0, 2)}`;
}

function formatAmountInput(value: string): string {
  const cleaned = cleanAmount(value);
  if (!cleaned) return '';
  const [whole, fraction] = cleaned.split('.');
  const formattedWhole = Number(whole || 0).toLocaleString('en-NG');
  return fraction === undefined ? formattedWhole : `${formattedWhole}.${fraction}`;
}

export default function AddStockModal({ open, onClose, editItem, onSave }: AddStockModalProps) {
  const { settings, updateSettings } = usePosStore();
  const skuInputRef = useRef<HTMLInputElement | null>(null);
  const productNameInputRef = useRef<HTMLInputElement | null>(null);
  const skuCheckIdRef = useRef(0);
  const [showCategoryModal, setShowCategoryModal] = useState(false);
  const [newCategory, setNewCategory] = useState('');
  const [pricingMode, setPricingMode] = useState<'manual' | 'margin'>('manual');
  const [bulkPricingActive, setBulkPricingActive] = useState(false);
  const [packPricingActive, setPackPricingActive] = useState(false);
  const [showSupplierDetails, setShowSupplierDetails] = useState(false);
  const [skuCheck, setSkuCheck] = useState<'idle' | 'checking' | 'available' | 'duplicate'>('idle');
  const {
    register,
    handleSubmit,
    reset,
    watch,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<FormData>();
  const unitCost = Number(watch('unitCost')) || 0;
  const bulkPurchasePrice = Number(watch('bulkPurchasePrice')) || 0;
  const bulkQuantity = Number(watch('bulkQuantity')) || 0;
  const calculatedUnitCost =
    bulkQuantity > 0 ? roundBulkUnitCost(bulkPurchasePrice / bulkQuantity) : 0;
  const profitMargin = Number(watch('profitMargin')) || 0;
  const selectedCategory = watch('category') ?? '';
  const selectedUnit = watch('unitOfMeasurement') ?? 'unit';
  const selectedStatus = watch('productStatus') ?? 'active';
  const selectedDiscountType = watch('discountType') ?? 'none';
  const selectedTaxMode = watch('taxMode') ?? 'exclusive';
  const selectedTaxRate = Number(watch('taxRate')) || 0;
  const selectedTaxId = watch('taxId') ?? '';
  const taxOptions = settings.taxRates?.filter((tax) => tax.active) ?? [];
  const manufactureDate = watch('manufactureDate') ?? '';
  const expiryDate = watch('expiryDate') ?? '';
  const categoryOptions = useMemo(
    () => Array.from(new Set([...(settings.productCategories ?? []), 'General'])).sort(),
    [settings.productCategories]
  );
  const productNameRegistration = register('name', { required: 'Product name is required' });
  const skuRegistration = register('sku', { required: 'SKU, barcode, or QR code is required' });
  const bulkPurchasePriceRegistration = register('bulkPurchasePrice');
  const packPriceRegistration = register('packPrice', {
    validate: (value) => !packPricingActive || Number(value) > 0 || 'Pack/carton price is required',
  });
  const packQuantityRegistration = register('packQuantity', {
    validate: (value) =>
      !packPricingActive ||
      (Number.isInteger(Number(value)) && Number(value) >= 1) ||
      'Enter a whole number of pieces per pack/carton',
  });
  const bulkQuantityRegistration = register('bulkQuantity', {
    min: { value: 0.01, message: 'Quantity must be greater than 0' },
  });
  const unitCostRegistration = register('unitCost', {
    required: 'Unit cost is required',
    min: { value: 0.01, message: 'Must be greater than 0' },
  });
  const profitMarginRegistration = register('profitMargin', {
    min: { value: 0, message: 'Cannot be negative' },
    validate: (value) =>
      Number.isFinite(Number(value)) ? true : 'Enter a valid profit margin percentage',
  });
  const sellingPriceRegistration = register('sellingPrice', {
    required: 'Selling price is required',
    min: { value: 0.01, message: 'Must be greater than 0' },
  });
  const taxRateRegistration = register('taxRate', {
    min: { value: 0, message: 'VAT cannot be negative' },
    max: { value: 100, message: 'VAT cannot exceed 100%' },
  });

  useEffect(() => {
    if (!open) return;
    const frame = window.requestAnimationFrame(() => productNameInputRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [open]);

  useEffect(() => {
    if (editItem) {
      setPricingMode('manual');
      setBulkPricingActive(false);
      setPackPricingActive(hasPackPricing(editItem));
      setShowSupplierDetails(
        Boolean(editItem.supplier || editItem.supplierPhone || editItem.supplierInvoiceNumber)
      );
      setSkuCheck('idle');
      reset({
        name: editItem.name,
        genericName: editItem.genericName,
        sku: editItem.sku,
        barcode: editItem.barcode,
        variantName: editItem.variantName,
        description: editItem.description,
        category: editItem.category,
        batchLot: editItem.batchLot,
        currentQty: editItem.currentQty,
        reorderLevel: editItem.reorderLevel,
        maxStock: editItem.maxStock,
        unitCost: editItem.unitCost,
        bulkPurchasePrice: '',
        bulkQuantity: '',
        packPricingEnabled: hasPackPricing(editItem),
        packPrice: editItem.packPrice ?? '',
        packQuantity: editItem.packQuantity ?? '',
        packUnit: editItem.packUnit ?? 'pack',
        sellingPrice: editItem.sellingPrice,
        profitMargin: editItem.profitMargin,
        discountType: editItem.discountType ?? 'none',
        discountValue: editItem.discountValue ?? 0,
        taxApplicable: editItem.taxApplicable ?? false,
        taxId: editItem.taxId ?? '',
        taxRate: editItem.taxRate ?? settings.taxRate,
        taxMode: editItem.taxMode ?? settings.taxMode ?? 'exclusive',
        expiryDate: editItem.expiryDate,
        manufactureDate: editItem.manufactureDate || '',
        supplier: editItem.supplier || '',
        supplierPhone: editItem.supplierPhone || '',
        supplierInvoiceNumber: editItem.supplierInvoiceNumber || '',
        unitOfMeasurement: editItem.unitOfMeasurement ?? 'unit',
        imageUrl: editItem.imageUrl,
        productStatus: editItem.productStatus ?? 'active',
        requiresApproval: editItem.requiresApproval,
        isControlled: editItem.isControlled,
        location: editItem.location,
        lastRestocked: editItem.lastRestocked,
      });
    } else {
      setPricingMode('manual');
      setBulkPricingActive(false);
      setPackPricingActive(false);
      setShowSupplierDetails(false);
      setSkuCheck('idle');
      const today = getTodayIso();
      const nextYear = new Date();
      nextYear.setFullYear(nextYear.getFullYear() + 1);
      reset({
        category: 'General',
        currentQty: 0,
        reorderLevel: Math.max(1, Number(settings.lowStockAlertDays) || 20),
        maxStock: 200,
        unitCost: 0,
        bulkPurchasePrice: '',
        bulkQuantity: '',
        packPricingEnabled: false,
        packPrice: '',
        packQuantity: '',
        packUnit: 'pack',
        sellingPrice: 0,
        profitMargin: 0,
        discountType: 'none',
        discountValue: 0,
        taxApplicable: settings.taxRate > 0,
        taxId: '',
        taxRate: settings.taxRate,
        taxMode: settings.taxMode ?? 'exclusive',
        unitOfMeasurement: 'unit',
        productStatus: 'active',
        requiresApproval: false,
        isControlled: false,
        manufactureDate: '',
        expiryDate: nextYear.toISOString().slice(0, 10),
        lastRestocked: today,
        supplier: '',
        supplierPhone: '',
        supplierInvoiceNumber: '',
      });
    }
  }, [editItem, reset, open, settings.taxMode, settings.taxRate, settings.lowStockAlertDays]);

  useEffect(() => {
    if (!open) return;
    const frame = window.requestAnimationFrame(() => productNameInputRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [open]);

  useEffect(() => {
    if (bulkPricingActive && calculatedUnitCost > 0) {
      setValue('unitCost', calculatedUnitCost, { shouldDirty: true, shouldValidate: true });
    }
  }, [bulkPricingActive, calculatedUnitCost, setValue]);

  useEffect(() => {
    if (pricingMode !== 'margin' || unitCost <= 0 || profitMargin <= 0) return;
    setValue('sellingPrice', computeSellingPriceFromMargin(unitCost, profitMargin), {
      shouldDirty: true,
      shouldValidate: true,
    });
  }, [pricingMode, profitMargin, setValue, unitCost]);

  useEffect(() => {
    if (selectedTaxRate > 0) {
      setValue('taxApplicable', true, { shouldDirty: true });
    }
  }, [selectedTaxRate, setValue]);

  const checkSku = async (rawSku: string) => {
    const sku = rawSku.trim();
    const requestId = ++skuCheckIdRef.current;
    if (!sku) {
      setSkuCheck('idle');
      return;
    }
    setSkuCheck('checking');
    try {
      const match = await lookupInventoryItem(sku);
      if (requestId !== skuCheckIdRef.current) return;
      setSkuCheck(match && match.id !== editItem?.id ? 'duplicate' : 'available');
    } catch {
      // The authoritative server/database validation still runs on submit.
      if (requestId === skuCheckIdRef.current) setSkuCheck('idle');
    }
  };

  const onSubmit = async (data: FormData) => {
    if (skuCheck === 'duplicate') {
      toast.error('This SKU or barcode already belongs to another product in this business.');
      return;
    }
    const {
      bulkPurchasePrice: _bulkPurchasePrice,
      bulkQuantity: _bulkQuantity,
      imageUrl: _imageUrl,
      ...inventoryData
    } = data;
    const expiryDate = data.expiryDate || '2099-12-31';
    const status: StockStatus = computeStockStatus(
      Number(data.currentQty),
      Number(data.reorderLevel),
      expiryDate
    );
    const saved: InventoryItem = {
      ...inventoryData,
      id:
        editItem?.id ??
        `inv-${typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`}`,
      sku: data.sku.trim(),
      barcode: editItem?.barcode || data.sku.trim(),
      batchLot: data.batchLot?.trim() || 'N/A',
      supplier: data.supplier?.trim() || 'Unassigned',
      supplierPhone: data.supplierPhone?.trim() || undefined,
      supplierInvoiceNumber: data.supplierInvoiceNumber?.trim() || undefined,
      manufactureDate: data.manufactureDate || '',
      variantName: editItem?.variantName,
      description: editItem?.description,
      // Image URLs are no longer entered here, but existing product images are
      // preserved when an older record is edited.
      imageUrl: editItem?.imageUrl,
      expiryDate,
      currentQty: Number(data.currentQty) || 0,
      reorderLevel: Number(data.reorderLevel) || 1,
      maxStock: Number(data.maxStock) || Math.max(Number(data.currentQty) || 0, 1),
      unitCost:
        bulkPricingActive && calculatedUnitCost > 0 ? calculatedUnitCost : Number(data.unitCost),
      packPricingEnabled: packPricingActive,
      packPrice: packPricingActive ? Number(data.packPrice) : undefined,
      packQuantity: packPricingActive ? Math.floor(Number(data.packQuantity)) : undefined,
      packUnit: data.packUnit === 'carton' ? 'carton' : 'pack',
      sellingPrice: Number(data.sellingPrice),
      profitMargin:
        pricingMode === 'margin' && Number(data.profitMargin) > 0
          ? Number(data.profitMargin)
          : computeProfitMargin(
              bulkPricingActive && calculatedUnitCost > 0
                ? calculatedUnitCost
                : Number(data.unitCost),
              Number(data.sellingPrice)
            ),
      discountType: data.discountType ?? 'none',
      discountValue: Number(data.discountValue) || 0,
      taxApplicable: Boolean(data.taxApplicable || Number(data.taxRate) > 0),
      taxRate: Number(data.taxRate) || 0,
      taxMode: data.taxMode ?? 'exclusive',
      unitOfMeasurement: data.unitOfMeasurement?.trim() || 'unit',
      productStatus: data.productStatus ?? 'active',
      requiresApproval: Boolean(data.requiresApproval),
      isControlled: Boolean(data.isControlled),
      stockStatus: status,
      createdAt: editItem?.createdAt ?? new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    try {
      await onSave(
        saved,
        editItem
          ? { updatedAt: editItem.updatedAt ?? '', currentQty: editItem.currentQty }
          : undefined
      );
      toast.success(
        editItem ? `${saved.name} updated successfully` : `${saved.name} added to inventory`
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to save product';
      toast.error(message);
    }
  };

  const focusScannerField = () => {
    skuInputRef.current?.focus();
    skuInputRef.current?.select();
    toast.info('Scanner ready. Scan the product barcode or QR code now.');
  };

  const addCategory = () => {
    const category = newCategory.trim();
    if (!category) return;
    const nextCategories = Array.from(new Set([...(settings.productCategories ?? []), category]))
      .filter(Boolean)
      .sort();
    // Close and update the form immediately. Persisting settings may involve a
    // network round-trip; it must not make this small modal feel frozen.
    setValue('category', category, { shouldDirty: true, shouldValidate: true });
    setNewCategory('');
    setShowCategoryModal(false);
    toast.success(`${category} added to product categories`);
    void updateSettings({ ...settings, productCategories: nextCategories }).catch((error) => {
      toast.error(error instanceof Error ? error.message : 'Unable to save category');
    });
  };

  const inputClass =
    'w-full px-3 py-2 text-sm bg-background border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary transition-all duration-150';
  const labelClass = 'block text-xs font-medium text-muted-foreground mb-1';
  const errorClass = 'text-[11px] text-danger mt-1';

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editItem ? 'Edit Product Record' : 'Add Product / Stock'}
      subtitle={
        editItem
          ? `Editing: ${editItem.name}`
          : 'Create a product and set stock, pricing, barcode, and vendor'
      }
      size="lg"
      footer={
        <>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-muted-foreground bg-secondary hover:bg-muted rounded-lg transition-colors duration-150"
          >
            Cancel
          </button>
          <button
            type="submit"
            form="add-stock-form"
            disabled={isSubmitting}
            className="flex items-center gap-2 px-5 py-2 text-sm font-semibold bg-primary text-white rounded-lg hover:bg-primary/90 active:scale-95 transition-all duration-150 disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {isSubmitting ? <Loader2 size={14} className="animate-spin" /> : <Save size={14} />}
            {editItem ? 'Save Changes' : 'Add to Inventory'}
          </button>
        </>
      }
    >
      <form
        id="add-stock-form"
        onSubmit={handleSubmit(onSubmit)}
        onWheel={(event) => {
          const target = event.target as HTMLInputElement;
          if (target?.type === 'number') target.blur();
        }}
        onKeyDown={(event) => {
          const target = event.target as HTMLInputElement;
          if (target?.type === 'number' && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
            event.preventDefault();
          }
        }}
        className="space-y-5"
      >
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3 pb-2 border-b border-border">
            Product Identity
          </p>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="md:col-span-2">
              <label className={labelClass}>
                Product Name <span className="text-danger">*</span>
              </label>
              <input
                {...productNameRegistration}
                ref={(element) => {
                  productNameRegistration.ref(element);
                  productNameInputRef.current = element;
                }}
                className={inputClass}
                placeholder="Product name"
              />
              {errors.name && <p className={errorClass}>{errors.name.message}</p>}
            </div>
            <div>
              <label className={labelClass}>
                Brand / Description <span className="text-danger">*</span>
              </label>
              <input
                {...register('genericName', { required: 'Brand or description is required' })}
                className={inputClass}
                placeholder="Brand, description, size, or color"
              />
              {errors.genericName && <p className={errorClass}>{errors.genericName.message}</p>}
            </div>
            <div>
              <label className={labelClass}>
                SKU / Barcode / QR Code <span className="text-danger">*</span>
              </label>
              <div className="flex gap-2">
                <input
                  {...skuRegistration}
                  ref={(element) => {
                    skuRegistration.ref(element);
                    skuInputRef.current = element;
                  }}
                  className={`${inputClass} font-mono`}
                  placeholder="Focus here, then scan barcode or QR code"
                  autoComplete="off"
                  onChange={(event) => {
                    skuRegistration.onChange(event);
                    setSkuCheck('idle');
                  }}
                  onBlur={(event) => {
                    skuRegistration.onBlur(event);
                    void checkSku(event.currentTarget.value);
                  }}
                />
                <button
                  type="button"
                  onClick={focusScannerField}
                  className="flex shrink-0 items-center gap-1.5 rounded-lg border border-border bg-secondary px-3 text-xs font-semibold text-secondary-foreground hover:bg-muted"
                >
                  <ScanLine size={14} />
                  Scan
                </button>
              </div>
              <p className="mt-1 text-[10px] text-muted-foreground">
                Barcode scanners work like keyboards. Click Scan, then scan the product code.
              </p>
              {skuCheck === 'checking' && (
                <p className="mt-1 text-[11px] text-muted-foreground">
                  Checking this code in your business…
                </p>
              )}
              {skuCheck === 'available' && (
                <p className="mt-1 text-[11px] text-success">This SKU/barcode is available.</p>
              )}
              {skuCheck === 'duplicate' && (
                <p className="mt-1 text-[11px] text-danger">
                  This SKU/barcode already belongs to another product in this business.
                </p>
              )}
              {errors.sku && <p className={errorClass}>{errors.sku.message}</p>}
            </div>
            <div>
              <div className="flex items-center justify-between gap-3">
                <label className={labelClass}>
                  Category <span className="text-danger">*</span>
                </label>
                <button
                  type="button"
                  onClick={() => setShowCategoryModal(true)}
                  className="mb-1 flex items-center gap-1 text-xs font-semibold text-primary hover:underline"
                >
                  <Plus size={12} />
                  Add new
                </button>
              </div>
              <input
                type="hidden"
                {...register('category', { required: 'Category is required' })}
              />
              <NiceSelect
                value={selectedCategory}
                placeholder="Select category..."
                onChange={(category) =>
                  setValue('category', category, { shouldDirty: true, shouldValidate: true })
                }
                options={categoryOptions.map((category) => ({
                  value: category,
                  label: category,
                }))}
              />
              {errors.category && <p className={errorClass}>{errors.category.message}</p>}
            </div>
            <div>
              <label className={labelClass}>Storage Location</label>
              <input
                {...register('location')}
                className={inputClass}
                placeholder="Shelf, aisle, fridge, or store room"
              />
            </div>
            <div>
              <label className={labelClass}>Unit of Measurement</label>
              <input type="hidden" {...register('unitOfMeasurement')} />
              <NiceSelect
                value={selectedUnit}
                onChange={(unitOfMeasurement) =>
                  setValue('unitOfMeasurement', unitOfMeasurement, { shouldDirty: true })
                }
                options={['unit', 'pack', 'carton', 'kg', 'g', 'litre', 'ml', 'box', 'bottle'].map(
                  (unit) => ({
                    value: unit,
                    label: unit,
                  })
                )}
              />
            </div>
            <div>
              <label className={labelClass}>Product Status</label>
              <input type="hidden" {...register('productStatus')} />
              <NiceSelect
                value={selectedStatus}
                onChange={(productStatus) =>
                  setValue('productStatus', productStatus as FormData['productStatus'], {
                    shouldDirty: true,
                  })
                }
                options={[
                  { value: 'active', label: 'Active' },
                  { value: 'inactive', label: 'Inactive' },
                ]}
              />
            </div>
          </div>

          <div className="flex flex-col gap-3 mt-3 sm:flex-row sm:items-center sm:gap-6">
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                {...register('requiresApproval')}
                className="rounded border-border accent-primary w-4 h-4"
              />
              <span className="text-sm text-foreground font-medium">
                Restricted / Approval Required
              </span>
            </label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                {...register('isControlled')}
                className="rounded border-border accent-danger w-4 h-4"
              />
              <span className="text-sm text-danger font-medium">High Control Item</span>
            </label>
          </div>
        </div>

        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3 pb-2 border-b border-border">
            Batch & Expiry Tracking
          </p>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div>
              <label className={labelClass}>Batch / Lot Number</label>
              <p className="text-[10px] text-muted-foreground mb-1">
                Used for recall tracking and compliance
              </p>
              <input
                {...register('batchLot')}
                className={`${inputClass} font-mono`}
                placeholder="Batch or lot number"
              />
            </div>
            <div className="flex items-end">
              <button
                type="button"
                onClick={() => setShowSupplierDetails((value) => !value)}
                aria-expanded={showSupplierDetails}
                className="flex w-full items-center justify-between rounded-lg border border-border bg-secondary px-3 py-2 text-left text-sm font-medium text-foreground hover:bg-muted"
              >
                <span>
                  Supplier details{' '}
                  <span className="text-xs font-normal text-muted-foreground">(optional)</span>
                </span>
                {showSupplierDetails ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
              </button>
            </div>
            {showSupplierDetails && (
              <div className="md:col-span-2 grid grid-cols-1 gap-4 rounded-lg border border-border bg-muted/20 p-3 md:grid-cols-2">
                <div>
                  <label className={labelClass}>Supplier</label>
                  <input
                    {...register('supplier')}
                    className={inputClass}
                    placeholder="Vendor or supplier name"
                  />
                </div>
                <div>
                  <label className={labelClass}>
                    Vendor Phone{' '}
                    <span className="font-normal text-muted-foreground">(Optional)</span>
                  </label>
                  <input
                    {...register('supplierPhone')}
                    className={inputClass}
                    placeholder="Phone number"
                    inputMode="tel"
                  />
                </div>
                <div>
                  <label className={labelClass}>
                    Invoice Number{' '}
                    <span className="font-normal text-muted-foreground">(Optional)</span>
                  </label>
                  <input
                    {...register('supplierInvoiceNumber')}
                    className={`${inputClass} font-mono`}
                    placeholder="Supplier invoice/reference"
                  />
                </div>
              </div>
            )}
            <div>
              <label className={labelClass}>Manufacture Date</label>
              <input type="hidden" {...register('manufactureDate')} />
              <DatePicker
                value={manufactureDate}
                onChange={(value) => setValue('manufactureDate', value, { shouldDirty: true })}
              />
            </div>
            <div>
              <label className={labelClass}>Expiry Date</label>
              <input type="hidden" {...register('expiryDate')} />
              <DatePicker
                value={expiryDate}
                onChange={(value) =>
                  setValue('expiryDate', value, { shouldDirty: true, shouldValidate: true })
                }
              />
              {errors.expiryDate && <p className={errorClass}>{errors.expiryDate.message}</p>}
            </div>
          </div>
        </div>

        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3 pb-2 border-b border-border">
            Stock Levels
          </p>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label className={labelClass}>
                Current Qty <span className="text-danger">*</span>
              </label>
              <input
                type="number"
                {...register('currentQty', {
                  required: 'Current quantity is required',
                  min: { value: 1, message: 'Must be greater than 0' },
                })}
                className={`${inputClass} font-tabular`}
                min={1}
              />
              {errors.currentQty && <p className={errorClass}>{errors.currentQty.message}</p>}
            </div>
            <div>
              <label className={labelClass}>
                Reorder Level <span className="text-danger">*</span>
              </label>
              <p className="text-[10px] text-muted-foreground mb-1">Alert triggers below this</p>
              <input
                type="number"
                {...register('reorderLevel', {
                  required: 'Reorder level is required',
                  min: { value: 1, message: 'Must be at least 1' },
                })}
                className={`${inputClass} font-tabular`}
                min={1}
              />
              {errors.reorderLevel && <p className={errorClass}>{errors.reorderLevel.message}</p>}
            </div>
            <div>
              <label className={labelClass}>Max Stock Capacity</label>
              <input
                type="number"
                {...register('maxStock', { min: { value: 1, message: 'Must be at least 1' } })}
                className={`${inputClass} font-tabular`}
                min={1}
              />
              {errors.maxStock && <p className={errorClass}>{errors.maxStock.message}</p>}
            </div>
          </div>
        </div>

        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3 pb-2 border-b border-border">
            Pricing
          </p>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="md:col-span-2 rounded-lg border border-border bg-muted/20 p-3">
              <p className="text-xs font-semibold text-foreground">
                Bulk / Carton / Pack Purchase Price{' '}
                <span className="font-normal text-muted-foreground">(Optional)</span>
              </p>
              <p className="mt-1 text-[11px] leading-5 text-muted-foreground">
                Enter the total price and the number of units inside it. Unit cost will be
                calculated automatically. Leave these blank to enter unit cost manually.
              </p>
              <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className={labelClass}>Bulk / Carton / Pack Price</label>
                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground text-sm">
                      {settings.currency}
                    </span>
                    <input
                      type="text"
                      inputMode="decimal"
                      {...bulkPurchasePriceRegistration}
                      onChange={(event) => {
                        const cleaned = cleanAmount(event.target.value);
                        event.target.value = cleaned;
                        bulkPurchasePriceRegistration.onChange(event);
                        setBulkPricingActive(true);
                        event.target.value = formatAmountInput(cleaned);
                      }}
                      onBlur={(event) => {
                        event.target.value = formatAmountInput(event.target.value);
                      }}
                      className={`${inputClass} pl-14 font-tabular`}
                      placeholder="0.00"
                    />
                  </div>
                </div>
                <div>
                  <label className={labelClass}>Quantity in Bulk Pack</label>
                  <input
                    type="number"
                    inputMode="decimal"
                    min="0.01"
                    step="0.01"
                    {...bulkQuantityRegistration}
                    onChange={(event) => {
                      bulkQuantityRegistration.onChange(event);
                      setBulkPricingActive(true);
                    }}
                    className={`${inputClass} font-tabular`}
                    placeholder="e.g. 12"
                  />
                  {errors.bulkQuantity && (
                    <p className={errorClass}>{errors.bulkQuantity.message}</p>
                  )}
                </div>
              </div>
              {bulkPricingActive && calculatedUnitCost > 0 && (
                <p className="mt-2 text-xs font-semibold text-primary">
                  Unit cost calculated: {settings.currency}{' '}
                  {calculatedUnitCost.toLocaleString(undefined, {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}
                </p>
              )}
            </div>
            <div className="md:col-span-2 rounded-lg border border-border bg-muted/10 p-3">
              <label className="flex cursor-pointer items-center gap-2 text-sm font-semibold text-foreground">
                <input
                  type="checkbox"
                  checked={packPricingActive}
                  onChange={(event) => setPackPricingActive(event.target.checked)}
                  className="accent-primary"
                />
                Set Pack/Carton Price
              </label>
              {packPricingActive && (
                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <NiceSelect
                    value={watch('packUnit') ?? 'pack'}
                    onChange={(value) =>
                      setValue('packUnit', value as 'pack' | 'carton', { shouldDirty: true })
                    }
                    options={[
                      { value: 'pack', label: 'Pack' },
                      { value: 'carton', label: 'Carton' },
                    ]}
                  />
                  <input
                    type="text"
                    inputMode="decimal"
                    {...packPriceRegistration}
                    className={`${inputClass} font-tabular`}
                    placeholder="Pack/carton price"
                  />
                  <input
                    type="text"
                    inputMode="numeric"
                    {...packQuantityRegistration}
                    className={`${inputClass} font-tabular`}
                    placeholder="Pieces per pack/carton"
                  />
                </div>
              )}
            </div>
            <div>
              <label className={labelClass}>
                Unit Cost (Purchase Price) <span className="text-danger">*</span>
              </label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground text-sm">
                  {settings.currency}
                </span>
                <input
                  type="text"
                  inputMode="decimal"
                  step="0.01"
                  {...unitCostRegistration}
                  onChange={(event) => {
                    const cleaned = cleanAmount(event.target.value);
                    event.target.value = cleaned;
                    unitCostRegistration.onChange(event);
                    setBulkPricingActive(false);
                    event.target.value = formatAmountInput(cleaned);
                  }}
                  onBlur={(event) => {
                    event.target.value = formatAmountInput(event.target.value);
                  }}
                  className={`${inputClass} pl-14 font-tabular`}
                  placeholder="0.00"
                />
              </div>
              {errors.unitCost && <p className={errorClass}>{errors.unitCost.message}</p>}
            </div>
            <div>
              <label className={labelClass}>Profit Margin (%)</label>
              <input
                type="text"
                inputMode="decimal"
                step="0.01"
                {...profitMarginRegistration}
                onChange={(event) => {
                  const cleaned = cleanAmount(event.target.value);
                  event.target.value = cleaned;
                  profitMarginRegistration.onChange(event);
                  setPricingMode('margin');
                  setValue(
                    'sellingPrice',
                    computeSellingPriceFromMargin(unitCost, Number(cleaned) || 0),
                    {
                      shouldDirty: true,
                      shouldValidate: true,
                    }
                  );
                  event.target.value = formatAmountInput(cleaned);
                }}
                onBlur={(event) => {
                  event.target.value = formatAmountInput(event.target.value);
                }}
                className={`${inputClass} font-tabular`}
                placeholder="0"
              />
              {errors.profitMargin && <p className={errorClass}>{errors.profitMargin.message}</p>}
            </div>
            <div>
              <label className={labelClass}>
                Selling Price <span className="text-danger">*</span>
              </label>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground text-sm">
                  {settings.currency}
                </span>
                <input
                  type="text"
                  inputMode="decimal"
                  step="0.01"
                  {...sellingPriceRegistration}
                  onChange={(event) => {
                    const cleaned = cleanAmount(event.target.value);
                    event.target.value = cleaned;
                    sellingPriceRegistration.onChange(event);
                    event.target.value = formatAmountInput(cleaned);
                    setPricingMode('manual');
                    setValue('profitMargin', 0, {
                      shouldDirty: true,
                      shouldValidate: false,
                    });
                  }}
                  onBlur={(event) => {
                    event.target.value = formatAmountInput(event.target.value);
                  }}
                  className={`${inputClass} pl-14 font-tabular`}
                  placeholder="0.00"
                />
              </div>
              {errors.sellingPrice && <p className={errorClass}>{errors.sellingPrice.message}</p>}
            </div>
            <div>
              <label className={labelClass}>Discount Type</label>
              <input type="hidden" {...register('discountType')} />
              <NiceSelect
                value={selectedDiscountType}
                onChange={(discountType) =>
                  setValue('discountType', discountType as FormData['discountType'], {
                    shouldDirty: true,
                  })
                }
                options={[
                  { value: 'none', label: 'No discount' },
                  { value: 'percentage', label: 'Percentage' },
                  { value: 'fixed', label: 'Fixed amount' },
                ]}
              />
            </div>
            <div>
              <label className={labelClass}>Discount Value</label>
              <input
                type="number"
                step="0.01"
                {...register('discountValue', { min: { value: 0, message: 'Cannot be negative' } })}
                className={`${inputClass} font-tabular`}
                placeholder="0"
              />
              {errors.discountValue && <p className={errorClass}>{errors.discountValue.message}</p>}
            </div>
            <div>
              <label className={labelClass}>VAT / Tax type</label>
              <input type="hidden" {...register('taxId')} />
              <NiceSelect
                value={selectedTaxId}
                onChange={(taxId) => {
                  const tax = taxOptions.find((candidate) => candidate.id === taxId);
                  setValue('taxId', taxId, { shouldDirty: true });
                  const nextRate = tax?.rate ?? settings.taxRate;
                  setValue('taxApplicable', Number(nextRate) > 0, {
                    shouldDirty: true,
                  });
                  setValue('taxRate', nextRate, { shouldDirty: true });
                  setValue('taxMode', tax?.mode ?? settings.taxMode ?? 'exclusive', {
                    shouldDirty: true,
                  });
                }}
                options={[
                  { value: '', label: `Use business default (${settings.taxRate}%)` },
                  ...taxOptions.map((tax) => ({
                    value: tax.id,
                    label: `${tax.name} (${tax.rate}%)`,
                  })),
                ]}
              />
              {taxOptions.length === 0 && (
                <p className="mt-1 text-xs text-muted-foreground">
                  Add tax types in Settings to use them here.
                </p>
              )}
            </div>
            <div>
              <label className={labelClass}>VAT / Tax rate (%)</label>
              <input
                type="number"
                inputMode="decimal"
                step="0.01"
                min={0}
                max={100}
                {...taxRateRegistration}
                onChange={(event) => {
                  taxRateRegistration.onChange(event);
                  setValue('taxId', '', { shouldDirty: true });
                  setValue('taxApplicable', Number(event.target.value) > 0, {
                    shouldDirty: true,
                    shouldValidate: true,
                  });
                }}
                className={`${inputClass} font-tabular`}
                placeholder="e.g. 7.5"
              />
              <p className="mt-1 text-[10px] text-muted-foreground">
                Defaults from Settings. Set to 0 to disable tax for this product.
              </p>
              {errors.taxRate && <p className={errorClass}>{errors.taxRate.message}</p>}
            </div>
            <div>
              <label className={labelClass}>VAT Pricing Mode</label>
              <input type="hidden" {...register('taxMode')} />
              <NiceSelect
                value={selectedTaxMode}
                onChange={(taxMode) => {
                  setValue('taxMode', taxMode as FormData['taxMode'], { shouldDirty: true });
                  setValue('taxApplicable', selectedTaxRate > 0, {
                    shouldDirty: true,
                  });
                }}
                options={[
                  { value: 'exclusive', label: 'VAT added to price' },
                  { value: 'inclusive', label: 'VAT included in price' },
                ]}
              />
            </div>
          </div>
        </div>
      </form>
      <Modal
        open={showCategoryModal}
        onClose={() => setShowCategoryModal(false)}
        title="Add Product Category"
        subtitle="New categories appear immediately in the product category dropdown."
        size="sm"
        footer={
          <>
            <button
              type="button"
              onClick={() => setShowCategoryModal(false)}
              className="rounded-lg bg-secondary px-4 py-2 text-sm font-medium text-muted-foreground hover:bg-muted"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={addCategory}
              className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white hover:bg-primary/90"
            >
              Add Category
            </button>
          </>
        }
      >
        <label className="space-y-1">
          <span className="text-xs text-muted-foreground">Category Name</span>
          <input
            value={newCategory}
            onChange={(event) => setNewCategory(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                addCategory();
              }
            }}
            className={inputClass}
            placeholder="e.g. Cosmetics"
            autoFocus
          />
        </label>
      </Modal>
    </Modal>
  );
}
