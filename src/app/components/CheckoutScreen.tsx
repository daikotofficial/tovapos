'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import CartPanel from './CartPanel';
import PaymentPanel from './PaymentPanel';
import ReceiptModal from './ReceiptModal';
import RefundModal from './RefundModal';
import { usePosStore } from '@/lib/pos/PosStoreProvider';
import { InventoryItem, PaymentBreakdown, PaymentMethod, SaleTransaction } from '@/lib/pos/types';
import { loadInventoryByIds, loadInventoryPage, lookupInventoryItem } from '@/lib/pos/local-store';
import { assertSellable, getDaysUntilExpiry } from '@/lib/pos/stock';
import { getSaleUnitPrice, getUnitsPerSale, hasPackPricing, type SaleUnit } from '@/lib/pos/sale-units';
import { formatMoney } from '@/lib/pos/money';
import { money, resolveTaxRate } from '@/lib/pos/sale-calculations';
import { loyaltyRedemption } from '@/lib/pos/loyalty';
import {
  getConfiguredProductDiscountPercent,
  getUniqueCustomerByText,
  resolveCustomerDiscountPercent,
} from '@/lib/pos/customer-discounts';
import Modal from '@/components/ui/Modal';
import { getOpenSalesShift } from '@/lib/pos/sales-shift';
import { writeCustomerDisplay } from '@/lib/customer-display/web-serial';

export interface CartItem {
  id: string;
  inventoryItemId: string;
  productId: string;
  name: string;
  genericName: string;
  sku: string;
  barcode?: string;
  batchLot: string;
  expiryDate: string;
  quantity: number;
  unitPrice: number;
  unitCost: number;
  discount: number;
  baseDiscount: number;
  manualDiscount?: number;
  customerDiscountLocked?: boolean;
  taxApplicable: boolean;
  taxRate: number;
  taxMode: 'inclusive' | 'exclusive';
  requiresApproval: boolean;
  isControlled: boolean;
  category: string;
  availableQty: number;
  saleUnit: SaleUnit;
  unitsPerSale: number;
  packUnit?: 'pack' | 'carton';
}

function getErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Unable to complete the operation';
}

export default function CheckoutScreen() {
  const {
    isHydrated,
    pendingSyncCount,
    completeSale,
    settings,
    currentUser,
    hasPermission,
    customers,
  } = usePosStore();
  const [cartState, setCart] = useState<CartItem[]>([]);
  const [scanInput, setScanInput] = useState('');
  const [globalDiscount, setGlobalDiscount] = useState(0);
  const [customerName, setCustomerName] = useState('');
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [loyaltyPointsToRedeem, setLoyaltyPointsToRedeem] = useState(0);
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('cash');
  const [cashTendered, setCashTendered] = useState('');
  const [paymentBreakdown, setPaymentBreakdown] = useState<PaymentBreakdown>({ cash: 0, 'bank-transfer': 0 });
  const [showReceipt, setShowReceipt] = useState(false);
  const [showRefund, setShowRefund] = useState(false);
  const [pendingPackProduct, setPendingPackProduct] = useState<InventoryItem | null>(null);
  const [pendingSaleUnit, setPendingSaleUnit] = useState<SaleUnit>('piece');
  const [completedSale, setCompletedSale] = useState<SaleTransaction | null>(null);
  const [completedTaxLabel, setCompletedTaxLabel] = useState('0%');
  const [isScanning, setIsScanning] = useState(false);
  const [searchSuggestions, setSearchSuggestions] = useState<InventoryItem[]>([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [removingIds, setRemovingIds] = useState<Set<string>>(new Set());
  const scanRef = useRef<HTMLInputElement>(null);
  const globalScanBufferRef = useRef('');
  const lastGlobalScanKeyAtRef = useRef(0);
  const cartRef = useRef<CartItem[]>([]);
  const scanQueueRef = useRef<Promise<void>>(Promise.resolve());

  const selectedCustomer = getUniqueCustomerByText(customers, customerName, selectedCustomerId);
  const cart = useMemo(
    () =>
      cartState.map((item) => {
        const rule = selectedCustomer?.discountRules?.find(
          (candidate) => candidate.inventoryItemId === item.inventoryItemId && candidate.active
        );
        return {
          ...item,
          discount: rule
            ? resolveCustomerDiscountPercent(
                rule,
                item.unitPrice,
                item.quantity,
                item.baseDiscount
              )
            : (item.manualDiscount ?? item.baseDiscount),
          customerDiscountLocked: Boolean(rule),
        };
      }),
    [cartState, selectedCustomer]
  );
  useEffect(() => {
    cartRef.current = cart;
  }, [cart]);
  const subtotal = money(cart.reduce((sum, item) => sum + item.unitPrice * item.quantity, 0));
  const itemDiscountTotal = money(
    cart.reduce((sum, item) => sum + item.unitPrice * item.quantity * (item.discount / 100), 0)
  );
  const subtotalAfterLineDiscounts = money(subtotal - itemDiscountTotal);
  const orderDiscountEligibleSubtotal = money(
    cart.reduce(
      (sum, item) =>
        sum +
        (item.customerDiscountLocked
          ? 0
          : item.unitPrice * item.quantity * (1 - item.discount / 100)),
      0
    )
  );
  const orderDiscountTotal = money(orderDiscountEligibleSubtotal * (globalDiscount / 100));
  const discountTotal = money(itemDiscountTotal + orderDiscountTotal);
  const discountedSubtotal = money(subtotalAfterLineDiscounts - orderDiscountTotal);
  const defaultTaxRate = Math.max(0, Number(settings.taxRate) || 0);
  const taxLines = cart.map((item) => {
    const gross = money(item.unitPrice * item.quantity);
    const lineTaxRate =
      item.taxApplicable ? resolveTaxRate(item.taxApplicable, item.taxRate, defaultTaxRate) : 0;
    const combinedDiscount = item.customerDiscountLocked
      ? item.discount
      : 100 * (1 - (1 - item.discount / 100) * (1 - globalDiscount / 100));
    const discountedGross = money(gross * (1 - combinedDiscount / 100));
    const taxAmount = item.taxMode === 'inclusive'
      ? money(discountedGross - discountedGross / (1 + lineTaxRate / 100))
      : money(discountedGross * (lineTaxRate / 100));

    return {
      lineTaxRate,
      taxMode: item.taxMode,
      taxAmount,
      exclusiveTaxAmount: item.taxMode === 'exclusive' ? taxAmount : 0,
    };
  });
  const taxAmount = money(taxLines.reduce((sum, line) => sum + line.taxAmount, 0));
  const exclusiveTaxAmount = money(
    taxLines.reduce((sum, line) => sum + line.exclusiveTaxAmount, 0)
  );
  const grandTotal = money(discountedSubtotal + exclusiveTaxAmount);
  const loyaltyPreview = loyaltyRedemption(
    selectedCustomer,
    loyaltyPointsToRedeem,
    grandTotal,
    settings,
    paymentMethod
  );
  const amountToPay = money(Math.max(0, grandTotal - loyaltyPreview.credit));
  const appliedTaxRates = Array.from(
    new Set(taxLines.filter((line) => line.lineTaxRate > 0).map((line) => line.lineTaxRate))
  );
  const taxLabel =
    appliedTaxRates.length === 0
      ? '0%'
      : appliedTaxRates.length === 1
        ? `${appliedTaxRates[0]}%`
        : 'mixed';

  useEffect(() => {
    if (!selectedCustomer || paymentMethod === 'credit') setLoyaltyPointsToRedeem(0);
  }, [paymentMethod, selectedCustomer]);

  useEffect(() => {
    if (!isHydrated || typeof window === 'undefined') return;
    const timer = window.setTimeout(() => {
      const currentItem = cart[cart.length - 1];
      const itemLine = currentItem
        ? `${currentItem.name} x${currentItem.quantity} ${formatMoney(currentItem.unitPrice * currentItem.quantity, settings.currency)}`
        : 'Ready for next customer';
      void writeCustomerDisplay([itemLine, `TOTAL ${formatMoney(amountToPay, settings.currency)}`]).catch(() => undefined);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [amountToPay, cart, isHydrated, settings.currency]);

  const quickProducts = useMemo(() => [], []);

  useEffect(() => {
    const query = scanInput.trim();
    if (query.length < 2 || isScanning) {
      setSearchSuggestions([]);
      return;
    }

    let cancelled = false;
    const timeout = window.setTimeout(() => {
      void loadInventoryPage({ q: query, limit: 8, sellable: true })
        .then((result) => {
          if (cancelled) return;
          setSearchSuggestions(
            result.items.filter(
              (item) => item.productStatus !== 'inactive' && item.stockStatus !== 'expired'
            )
          );
        })
        .catch(() => {
          if (!cancelled) setSearchSuggestions([]);
        });
    }, 150);

    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
    };
  }, [isScanning, scanInput]);

  const handleScan = useCallback(
    async (rawCode: string, selectedSaleUnit?: SaleUnit, selectedProductId?: string) => {
      globalScanBufferRef.current = '';
      if (!isHydrated) {
        toast.error('Inventory is still loading. Try again in a moment.');
        return;
      }

      setIsScanning(true);
      try {
        const product = selectedProductId
          ? (await loadInventoryByIds([selectedProductId]))[0] ?? null
          : await lookupInventoryItem(rawCode);
        if (!product) {
          toast.error(`Product "${rawCode}" was not found by barcode, SKU, or name`);
          setScanInput('');
          return;
        }

        if (product.productStatus === 'inactive') {
          toast.error(`${product.name} is inactive and cannot be sold`);
          setScanInput('');
          return;
        }

        const existingCartItem = cartRef.current.find((item) => item.inventoryItemId === product.id);
        if (hasPackPricing(product) && !selectedSaleUnit) {
          setPendingPackProduct(product);
          setPendingSaleUnit('piece');
          setScanInput('');
          setSearchSuggestions([]);
          return;
        }
        const saleUnit = selectedSaleUnit ?? 'piece';
        const unitsPerSale = getUnitsPerSale(product, saleUnit);
        if (existingCartItem && existingCartItem.saleUnit !== saleUnit) {
          toast.error(product.name + ' is already in the cart as a ' + existingCartItem.saleUnit + '. Remove it first before adding it as a ' + saleUnit + '.');
          setScanInput('');
          return;
        }
        assertSellable(product, (existingCartItem?.quantity ?? 0) * (existingCartItem?.unitsPerSale ?? 1) + unitsPerSale);
        const daysUntilExpiry = getDaysUntilExpiry(product.expiryDate);
        if (daysUntilExpiry <= 30) {
          toast.warning(
            `${product.name} expires in ${daysUntilExpiry} day(s). Confirm before selling.`
          );
        }

        if (product.isControlled) {
          toast.warning('Controlled item. Manager approval may be required before selling.');
        }

        const selectedCustomer = getUniqueCustomerByText(
          customers,
          customerName,
          selectedCustomerId
        );
        const saleUnitPrice = getSaleUnitPrice(product, saleUnit);
        setCart((prev) => {
          const existing = prev.find((item) => item.inventoryItemId === product.id);
          if (existing) {
            const next = prev.map((item) =>
              item.inventoryItemId === product.id
                ? {
                    ...item,
                    quantity: item.quantity + 1,
                    saleUnit,
                    unitsPerSale,
                    unitPrice: saleUnitPrice,
                    availableQty: product.currentQty,
                  }
                : item
            );
            cartRef.current = next;
            return next;
          }

          const newItem: CartItem = {
            id: `cart-${product.id}`,
            inventoryItemId: product.id,
            productId: product.id,
            name: product.name,
            genericName: product.genericName,
            sku: product.sku,
            barcode: product.barcode,
            batchLot: product.batchLot,
            expiryDate: product.expiryDate,
            quantity: 1,
            unitPrice: saleUnitPrice,
            saleUnit,
            unitsPerSale,
            packUnit: hasPackPricing(product) ? product.packUnit : undefined,
            unitCost: product.unitCost,
            baseDiscount: getConfiguredProductDiscountPercent(product, saleUnitPrice),
            manualDiscount: getConfiguredProductDiscountPercent(product, saleUnitPrice),
            discount: getConfiguredProductDiscountPercent(product, saleUnitPrice),
            taxApplicable: Boolean(
              product.taxApplicable || Number(product.taxRate) > 0
            ),
            taxRate: Number(product.taxRate) || Number(settings.taxRate) || 0,
            taxMode: product.taxMode ?? settings.taxMode ?? 'exclusive',
            requiresApproval: product.requiresApproval,
            isControlled: product.isControlled,
            category: product.category,
            availableQty: product.currentQty,
          };
          const next = [...prev, newItem];
          cartRef.current = next;
          return next;
        });

        setScanInput('');
        setSearchSuggestions([]);
        toast.success(`Added: ${product.name}`);
      } catch (error) {
        toast.error(getErrorMessage(error));
        setScanInput('');
      } finally {
        setIsScanning(false);
      }
    },
    [customers, customerName, selectedCustomerId, isHydrated, settings.taxMode, settings.taxRate]
  );

  const confirmPackSelection = () => {
    if (!pendingPackProduct) return;
    const product = pendingPackProduct;
    setPendingPackProduct(null);
    void handleScan(product.barcode || product.sku || product.name, pendingSaleUnit);
  };

  const queueScan = useCallback(
    (rawCode: string, selectedProductId?: string) => {
      const queued = scanQueueRef.current
        .catch(() => undefined)
        .then(() => handleScan(rawCode, undefined, selectedProductId));
      scanQueueRef.current = queued;
      return queued;
    },
    [handleScan]
  );

  useEffect(() => {
    const captureScannerInput = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || showReceipt || showRefund || pendingPackProduct) return;
      const target = event.target as HTMLElement | null;
      const isEditable =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.tagName === 'SELECT' ||
        target?.isContentEditable;
      if (isEditable) return;

      if (event.key === 'Enter') {
        const code = globalScanBufferRef.current.trim();
        if (!code) return;
        event.preventDefault();
        globalScanBufferRef.current = '';
        setScanInput('');
        void queueScan(code);
        return;
      }

      if (event.key.length !== 1) return;
      const now = performance.now();
      if (now - lastGlobalScanKeyAtRef.current > 150) {
        globalScanBufferRef.current = '';
      }
      lastGlobalScanKeyAtRef.current = now;
      globalScanBufferRef.current += event.key;
      setScanInput(globalScanBufferRef.current);
      event.preventDefault();
    };

    window.addEventListener('keydown', captureScannerInput, true);
    return () => window.removeEventListener('keydown', captureScannerInput, true);
  }, [pendingPackProduct, queueScan, showReceipt, showRefund]);

  useEffect(() => {
    if (isScanning || isProcessing || showReceipt || showRefund || pendingPackProduct) return;
    const frame = window.requestAnimationFrame(() => scanRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [isProcessing, isScanning, pendingPackProduct, showReceipt, showRefund]);

  const handleScanKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && scanInput.trim()) {
      e.preventDefault();
      void queueScan(scanInput.trim());
    }
  };

  const removeItem = (id: string) => {
    setRemovingIds((prev) => new Set([...prev, id]));
    setTimeout(() => {
      setCart((prev) => prev.filter((item) => item.id !== id));
      setRemovingIds((prev) => {
        const next = new Set(prev);
        next.delete(id);
        return next;
      });
    }, 250);
  };

  const updateQuantity = async (id: string, qty: number) => {
    const cartItem = cart.find((item) => item.id === id);
    if (!cartItem) return;

    if (qty <= 0) {
      removeItem(id);
      return;
    }

    const [inventoryItem] = await loadInventoryByIds([cartItem.inventoryItemId]);
    if (!inventoryItem) {
      toast.error('This item no longer exists in inventory');
      return;
    }

    try {
      assertSellable(inventoryItem, qty * cartItem.unitsPerSale);
    } catch (error) {
      toast.error(getErrorMessage(error));
      return;
    }

    setCart((prev) =>
      prev.map((item) =>
        item.id === id
          ? {
              ...item,
              quantity: qty,
              availableQty: inventoryItem.currentQty,
            }
          : item
      )
    );
  };

  const updateSaleUnit = async (id: string, saleUnit: SaleUnit) => {
    const cartItem = cart.find((item) => item.id === id);
    if (!cartItem) return;
    const [inventoryItem] = await loadInventoryByIds([cartItem.inventoryItemId]);
    if (!inventoryItem) { toast.error('This item no longer exists in inventory'); return; }
    if (saleUnit !== 'piece' && !hasPackPricing(inventoryItem)) {
      toast.error('This product has no pack/carton price configured');
      return;
    }
    const unitsPerSale = getUnitsPerSale(inventoryItem, saleUnit);
    try { assertSellable(inventoryItem, cartItem.quantity * unitsPerSale); }
    catch (error) { toast.error(getErrorMessage(error)); return; }
    const unitPrice = getSaleUnitPrice(inventoryItem, saleUnit);
    const baseDiscount = getConfiguredProductDiscountPercent(
      inventoryItem,
      getSaleUnitPrice(inventoryItem, saleUnit)
    );
    const manualDiscount =
      cartItem.manualDiscount === cartItem.baseDiscount
        ? baseDiscount
        : (cartItem.manualDiscount ?? baseDiscount);
    setCart((prev) =>
      prev.map((item) =>
        item.id === id
          ? {
              ...item,
              saleUnit,
              unitsPerSale,
              unitPrice,
              baseDiscount,
              manualDiscount,
              discount: manualDiscount,
              availableQty: inventoryItem.currentQty,
            }
          : item
      )
    );
  };

  const updateItemDiscount = (id: string, discount: number) => {
    const item = cart.find((cartItem) => cartItem.id === id);
    if (item?.customerDiscountLocked) {
      toast.info('This customer has a fixed discount for this product.');
      return;
    }
    if (!settings.allowCashierDiscounts && !hasPermission('give-discount')) {
      toast.error('You do not have permission to apply discounts');
      return;
    }
    setCart((prev) =>
      prev.map((item) =>
        item.id === id
          ? {
              ...item,
              discount: Math.min(100, Math.max(0, discount)),
              manualDiscount: Math.min(100, Math.max(0, discount)),
            }
          : item
      )
    );
  };

  const updateGlobalDiscount = (discount: number) => {
    if (!settings.allowCashierDiscounts && !hasPermission('give-discount')) {
      toast.error('You do not have permission to apply discounts');
      return;
    }
    setGlobalDiscount(discount);
  };

  const clearCart = () => {
    setCart([]);
    setGlobalDiscount(0);
    setCashTendered('');
    setCustomerName('');
    setSelectedCustomerId('');
    setLoyaltyPointsToRedeem(0);
    setPaymentMethod('cash');
  };

  const processPayment = async () => {
    if (!hasPermission('checkout')) {
      toast.error('Your current role does not have permission to complete sales.');
      return;
    }
    if (!currentUser || !getOpenSalesShift(currentUser.id)) {
      toast.error('Open Sales first and record the cash handover before completing a sale.');
      return;
    }
    if (paymentMethod === 'credit' && !hasPermission('credit-sales')) {
      toast.error('Your role does not have permission to sell on credit.');
      return;
    }

    if (cart.length === 0) {
      toast.error('Cart is empty. Add items before processing payment.');
      return;
    }

    const tendered = paymentMethod === 'cash' ? parseFloat(cashTendered) : undefined;
    if (paymentMethod === 'cash' && (!tendered || tendered < amountToPay)) {
      toast.error(
        `Cash tendered is less than total (${formatMoney(amountToPay, settings.currency)})`
      );
      return;
    }

    if (paymentMethod === 'credit' && !customerName.trim()) {
      toast.error('Select or enter a customer before posting a sale to credit.');
      return;
    }

    const normalizedSplit = Object.fromEntries(
      Object.entries(paymentBreakdown).map(([method, amount]) => [method, money(Number(amount) || 0)])
    ) as PaymentBreakdown;
    if (paymentMethod === 'split') {
      const splitTotal = money(Object.values(normalizedSplit).reduce((sum, amount) => sum + (amount ?? 0), 0));
      if (splitTotal !== amountToPay || Object.values(normalizedSplit).filter((amount) => (amount ?? 0) > 0).length < 2) {
        toast.error(`Split payments must use at least two methods and equal ${formatMoney(amountToPay, settings.currency)}.`);
        return;
      }
    }

    setIsProcessing(true);
    try {
      const activeShift = currentUser ? getOpenSalesShift(currentUser.id) : null;
      const sale = await completeSale({
        items: cart.map((item) => ({
          inventoryItemId: item.inventoryItemId,
          quantity: item.quantity,
          discount: item.customerDiscountLocked
            ? item.discount
            : 100 * (1 - (1 - item.discount / 100) * (1 - globalDiscount / 100)),
          unitPrice: item.unitPrice,
          saleUnit: item.saleUnit,
        })),
        subtotal,
        discountTotal,
        taxAmount,
        grandTotal,
        paymentMethod,
        cashTendered: tendered,
        changeGiven: paymentMethod === 'cash' && tendered ? tendered - amountToPay : undefined,
        paymentBreakdown: paymentMethod === 'split' ? normalizedSplit : undefined,
        customerName,
        customerId: selectedCustomer?.id,
        loyaltyPointsToRedeem: loyaltyPreview.points,
        cashier: currentUser?.name ?? 'Unknown cashier',
        shiftId: activeShift?.id,
      });

      setCompletedSale(sale);
      setCompletedTaxLabel(taxLabel);
      clearCart();
      setShowReceipt(true);
      toast.success(
        `Payment of ${formatMoney(grandTotal, settings.currency)} recorded. Stock updated.`
      );
    } catch (error) {
      toast.error(getErrorMessage(error));
    } finally {
      setIsProcessing(false);
    }
  };

  return (
    <div className="flex min-h-full flex-col overflow-visible lg:h-full lg:min-h-0 lg:flex-row lg:overflow-hidden">
      <div className="flex min-w-0 flex-1 flex-col border-border lg:border-r lg:overflow-hidden">
        {pendingSyncCount > 0 && (
          <div className="px-4 py-2 bg-warning/10 border-b border-warning/20 text-xs font-medium text-warning">
            {pendingSyncCount} sale{pendingSyncCount === 1 ? '' : 's'} waiting to be sent. This will
            happen automatically when the connection returns.
          </div>
        )}
        <CartPanel
          cart={cart}
          scanInput={scanInput}
          setScanInput={setScanInput}
          onScanKeyDown={handleScanKeyDown}
          onScan={queueScan}
          isScanning={isScanning}
          scanRef={scanRef}
          searchSuggestions={searchSuggestions}
          onUpdateQuantity={updateQuantity}
          onUpdateSaleUnit={updateSaleUnit}
          onUpdateDiscount={updateItemDiscount}
          onRemoveItem={removeItem}
          removingIds={removingIds}
          onClearCart={clearCart}
          onShowRefund={() => setShowRefund(true)}
          canRefund={hasPermission('refunds')}
          currency={settings.currency}
          quickProducts={quickProducts}
        />
      </div>

      <div className="flex w-full shrink-0 flex-col bg-card lg:w-80 lg:overflow-hidden xl:w-96">
        <PaymentPanel
          cart={cart}
          subtotal={subtotal}
          discountTotal={discountTotal}
          taxAmount={taxAmount}
          globalDiscount={globalDiscount}
          setGlobalDiscount={updateGlobalDiscount}
          customerName={customerName}
          selectedCustomerId={selectedCustomerId}
          onCustomerInput={(value) => {
            setCustomerName(value);
            setSelectedCustomerId('');
          }}
          onSelectCustomer={(customer) => {
            setCustomerName(customer?.name ?? 'Walk-in Customer');
            setSelectedCustomerId(customer?.id ?? '');
          }}
          paymentMethod={paymentMethod}
          setPaymentMethod={setPaymentMethod}
          cashTendered={cashTendered}
          setCashTendered={setCashTendered}
          paymentBreakdown={paymentBreakdown}
          setPaymentBreakdown={setPaymentBreakdown}
          onProcessPayment={processPayment}
          isProcessing={isProcessing}
          currency={settings.currency}
          taxLabel={taxLabel}
          loyaltyPointsToRedeem={loyaltyPointsToRedeem}
          setLoyaltyPointsToRedeem={setLoyaltyPointsToRedeem}
          loyaltyCreditAmount={loyaltyPreview.credit}
          amountToPay={amountToPay}
        />
      </div>

      {pendingPackProduct && (
        <Modal
          open
          onClose={() => setPendingPackProduct(null)}
          title="Select quantity type"
          subtitle={pendingPackProduct.name}
          size="sm"
          footer={
            <>
              <button type="button" onClick={() => setPendingPackProduct(null)} className="rounded-lg bg-secondary px-4 py-2 text-sm font-medium text-secondary-foreground">Cancel</button>
              <button type="button" onClick={confirmPackSelection} className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white">Add to cart</button>
            </>
          }
        >
          <label className="block space-y-1">
            <span className="text-xs font-medium text-muted-foreground">Sell as</span>
            <div role="radiogroup" aria-label="Quantity type" className="grid gap-2 sm:grid-cols-2">
              {[
                {
                  value: 'piece' as SaleUnit,
                  label: 'Piece',
                  price: pendingPackProduct.sellingPrice,
                },
                {
                  value: (pendingPackProduct.packUnit ?? 'pack') as SaleUnit,
                  label: pendingPackProduct.packUnit === 'carton' ? 'Carton' : 'Pack',
                  price: pendingPackProduct.packPrice ?? 0,
                },
              ].map((option) => {
                const selected = pendingSaleUnit === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => setPendingSaleUnit(option.value)}
                    className={`flex min-h-16 items-center justify-between gap-3 rounded-lg border-2 px-3 py-3 text-left transition-colors ${selected ? 'border-primary bg-primary/10 text-primary' : 'border-border bg-background text-foreground hover:border-primary/50'}`}
                  >
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold">{option.label}</span>
                      <span className="mt-0.5 block text-xs text-muted-foreground">Price per {option.label.toLowerCase()}</span>
                    </span>
                    <span className="shrink-0 text-sm font-bold font-tabular">{formatMoney(option.price, settings.currency)}</span>
                  </button>
                );
              })}
            </div>
          </label>
        </Modal>
      )}

      {completedSale && (
        <ReceiptModal
          open={showReceipt}
          onClose={() => setShowReceipt(false)}
          sale={completedSale}
          currency={settings.currency}
          businessName={settings.businessName}
          businessLogo={settings.logoUrl}
          businessPhone={settings.phone}
          businessEmail={settings.email}
          businessAddress={settings.address}
          showLogo={settings.receiptShowLogo}
          showBusinessDetails={settings.receiptShowBusinessDetails}
          showCustomer={settings.receiptShowCustomer}
          receiptFooter={settings.receiptFooter}
          taxLabel={completedTaxLabel}
        />
      )}

      {hasPermission('refunds') && (
        <RefundModal open={showRefund} onClose={() => setShowRefund(false)} />
      )}
    </div>
  );
}
