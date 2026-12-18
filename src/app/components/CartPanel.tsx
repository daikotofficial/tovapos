'use client';

import React from 'react';
import {
  Scan,
  Trash2,
  Plus,
  Minus,
  X,
  RefreshCw,
  Search,
  ShieldAlert,
  FileText,
  Calendar,
  Package,
} from 'lucide-react';
import Badge from '@/components/ui/Badge';
import { CartItem } from './CheckoutScreen';
import { InventoryItem } from '@/lib/pos/types';
import { formatMoney } from '@/lib/pos/money';
import { getDaysUntilExpiry } from '@/lib/pos/stock';
import type { SaleUnit } from '@/lib/pos/sale-units';

interface CartPanelProps {
  cart: CartItem[];
  scanInput: string;
  setScanInput: (v: string) => void;
  onScanKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  onScan: (barcode: string, inventoryItemId?: string) => Promise<void>;
  isScanning: boolean;
  scanRef: React.RefObject<HTMLInputElement | null>;
  searchSuggestions: InventoryItem[];
  onUpdateQuantity: (id: string, qty: number) => Promise<void>;
  onUpdateSaleUnit: (id: string, unit: SaleUnit) => Promise<void>;
  onUpdateDiscount: (id: string, discount: number) => void;
  onRemoveItem: (id: string) => void;
  removingIds: Set<string>;
  onClearCart: () => void;
  onShowRefund: () => void;
  canRefund: boolean;
  currency: string;
  quickProducts: { id: string; barcode: string; name: string }[];
}

export default function CartPanel({
  cart,
  scanInput,
  setScanInput,
  onScanKeyDown,
  onScan,
  isScanning,
  scanRef,
  searchSuggestions,
  onUpdateQuantity,
  onUpdateSaleUnit,
  onUpdateDiscount,
  onRemoveItem,
  removingIds,
  onClearCart,
  onShowRefund,
  canRefund,
  currency,
  quickProducts,
}: CartPanelProps) {
  return (
    <div className="flex min-h-[21rem] flex-col bg-muted/20 sm:min-h-[23rem] lg:h-full lg:min-h-0">
      {/* Scan Bar */}
      <div className="border-b border-border bg-card px-3 py-3 sm:px-4">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[min(100%,18rem)] flex-1">
            <Scan size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-primary" />
            <input
              ref={scanRef}
              type="text"
              value={scanInput}
              onChange={(e) => setScanInput(e.target.value)}
              onKeyDown={onScanKeyDown}
              placeholder="Scan barcode or search product..."
              className="w-full pl-9 pr-4 py-2.5 text-sm bg-background border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary transition-all duration-150 scan-pulse font-tabular"
              disabled={isScanning}
              autoFocus
            />
            {searchSuggestions.length > 0 && (
              <div className="absolute left-0 right-0 top-full z-30 mt-1 overflow-hidden rounded-lg border border-border bg-card shadow-modal fade-in">
                <div className="max-h-72 overflow-y-auto py-1">
                  {searchSuggestions.map((product) => (
                    <button
                      key={product.id}
                      type="button"
                      onMouseDown={(event) => {
                        event.preventDefault();
                        void onScan(product.barcode || product.sku || product.name, product.id);
                      }}
                      className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-muted"
                    >
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-semibold text-foreground">
                          {product.name}
                        </span>
                        <span className="block truncate text-[10px] text-muted-foreground">
                          {product.sku}
                          {product.barcode ? ` · ${product.barcode}` : ''}
                        </span>
                      </span>
                      <span className="shrink-0 text-right">
                        <span className="block text-xs font-semibold text-primary">
                          {formatMoney(product.sellingPrice, currency)}
                        </span>
                        <span className="block text-[10px] text-muted-foreground">
                          Stock: {product.currentQty}
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
          <button
            aria-label={isScanning ? 'Finding product' : 'Scan or search'}
            title={isScanning ? 'Finding product' : 'Scan or search'}
            onClick={() => {
              if (scanInput) void onScan(scanInput);
            }}
            disabled={isScanning || !scanInput.trim()}
            className="flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-lg bg-primary px-3 py-2.5 text-sm font-medium text-white transition-all duration-150 hover:bg-primary/90 active:scale-95 disabled:cursor-not-allowed disabled:opacity-60 sm:flex-none"
          >
            <Search size={14} />
            <span className="hidden sm:inline">{isScanning ? 'Finding...' : 'Scan'}</span>
          </button>
          {canRefund && (
            <button
              onClick={onShowRefund}
              className="flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-lg bg-secondary px-3 py-2.5 text-sm font-medium text-secondary-foreground transition-all duration-150 hover:bg-muted active:scale-95 sm:flex-none"
              title="Process refund or return"
            >
              <RefreshCw size={14} />
              <span className="hidden sm:inline">Refund</span>
            </button>
          )}
        </div>

        <p className="mt-1.5 text-[11px] font-medium text-muted-foreground">
          Scanner always ready — scan a barcode anywhere on this page. Press Enter to search typed
          names or SKUs.
        </p>

        {quickProducts.length > 0 && (
          <div className="flex items-center gap-2 mt-2 overflow-x-auto scrollbar-thin pb-1">
            <span className="text-[10px] font-medium text-muted-foreground shrink-0">Quick:</span>
            {quickProducts.map((p) => (
              <button
                key={p.id}
                onClick={() => {
                  void onScan(p.barcode);
                }}
                className="shrink-0 flex items-center gap-1.5 px-2.5 py-1 bg-primary/5 hover:bg-primary/10 border border-primary/20 rounded-md text-xs font-medium text-primary transition-colors duration-100"
              >
                <Plus size={10} />
                {p.name}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Cart Header */}
      <div className="flex items-center justify-between border-b border-border bg-card px-3 py-2 sm:px-4">
        <div className="flex items-center gap-2">
          <span className="text-sm font-semibold text-foreground">Cart</span>
          {cart.length > 0 && (
            <span className="bg-primary text-white text-[10px] font-bold px-1.5 py-0.5 rounded-full">
              {cart.reduce((s, i) => s + i.quantity, 0)} items
            </span>
          )}
        </div>
        {cart.length > 0 && (
          <button
            onClick={onClearCart}
            className="flex items-center gap-1 text-xs text-danger hover:text-danger/80 font-medium transition-colors duration-150"
          >
            <Trash2 size={12} />
            Clear All
          </button>
        )}
      </div>

      {/* Cart Items */}
      <div className="flex-1 overflow-visible scrollbar-thin lg:overflow-y-auto">
        {cart.length === 0 ? (
          <div className="flex min-h-[13rem] flex-col items-center justify-center gap-3 py-8 lg:h-full lg:min-h-0 lg:py-16">
            <div className="w-16 h-16 rounded-2xl bg-primary/5 flex items-center justify-center">
              <Package size={28} className="text-primary/40" />
            </div>
            <div className="text-center">
              <p className="text-sm font-medium text-foreground">Cart is empty</p>
              <p className="text-xs text-muted-foreground mt-1">
                Scan a barcode or use Quick Add to begin
              </p>
            </div>
          </div>
        ) : (
          <div className="divide-y divide-border">
            {cart.map((item) => (
                <div
                key={item.id}
                className={`px-3 py-3 transition-all duration-150 hover:bg-card/80 sm:px-4 ${removingIds.has(item.id) ? 'cart-item-exit' : 'fade-in'}`}
              >
                <div className="flex items-start gap-3">
                  {/* Info */}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="max-w-full truncate text-sm font-semibold leading-tight text-foreground sm:max-w-[18rem]">
                        {item.name}
                      </span>
                      {item.requiresApproval && <Badge variant="approval" />}
                      {item.isControlled && <Badge variant="controlled" />}
                      {!item.requiresApproval && !item.isControlled && <Badge variant="standard" />}
                    </div>
                    <p className="text-xs text-muted-foreground mt-0.5">{item.genericName}</p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5">
                      <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
                        <Package size={9} />
                        <span>SKU <span className="font-mono">{item.sku}</span></span>
                      </span>
                      {item.barcode && item.barcode.trim() !== item.sku.trim() && (
                        <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
                          <Scan size={9} />
                          <span>Barcode <span className="font-mono">{item.barcode}</span></span>
                        </span>
                      )}
                      <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
                        <FileText size={9} />
                        Lot {item.batchLot}
                      </span>
                      {item.taxApplicable && item.taxRate > 0 && (
                        <span className="text-[11px] font-medium text-primary">
                          VAT {item.taxRate}%
                        </span>
                      )}
                      <span
                        className={`flex items-center gap-1 text-[11px] font-medium ${(() => {
                          const days = getDaysUntilExpiry(item.expiryDate);
                          return days <= 30 ? 'text-warning' : 'text-muted-foreground';
                        })()}`}
                      >
                        <Calendar size={9} />
                        Exp: {item.expiryDate}
                      </span>
                    </div>
                  </div>

                  {/* Remove */}
                  <button
                    onClick={() => onRemoveItem(item.id)}
                    className="p-1.5 rounded-md hover:bg-danger/10 text-muted-foreground hover:text-danger transition-colors duration-150 shrink-0 mt-0.5"
                    title="Remove from cart"
                  >
                    <X size={14} />
                  </button>
                </div>

                {/* Qty + Price Row */}
                <div className="mt-3 flex flex-col items-stretch gap-2.5 lg:flex-row lg:items-center lg:justify-between lg:gap-3">
                  {/* Quantity Controls */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      onClick={() => {
                        void onUpdateQuantity(item.id, item.quantity - 1);
                      }}
                      className="w-6 h-6 rounded-md bg-secondary flex items-center justify-center hover:bg-muted text-foreground transition-colors duration-100 active:scale-95"
                    >
                      <Minus size={11} />
                    </button>
                    <input
                      type="number"
                      value={item.quantity}
                      onChange={(e) => {
                        void onUpdateQuantity(item.id, parseInt(e.target.value) || 1);
                      }}
                      className="w-10 text-center text-sm font-semibold text-foreground bg-secondary border border-border rounded-md py-0.5 focus:outline-none focus:ring-1 focus:ring-primary/30 font-tabular"
                      min={1}
                    />
                    <button
                      onClick={() => {
                        void onUpdateQuantity(item.id, item.quantity + 1);
                      }}
                      className="w-6 h-6 rounded-md bg-secondary flex items-center justify-center hover:bg-muted text-foreground transition-colors duration-100 active:scale-95"
                    >
                      <Plus size={11} />
                    </button>
                    {item.packUnit && (
                      <select
                        value={item.saleUnit}
                        onChange={(event) => void onUpdateSaleUnit(item.id, event.target.value as SaleUnit)}
                        className="rounded-md border border-border bg-secondary px-1.5 py-0.5 text-[10px] font-medium text-foreground focus:outline-none focus:ring-1 focus:ring-primary/30"
                        aria-label={`Selling unit for ${item.name}`}
                      >
                        <option value="piece">Piece</option>
                        <option value={item.packUnit}>{item.packUnit === 'carton' ? 'Carton' : 'Pack'}</option>
                      </select>
                    )}
                    <span className="text-xs text-muted-foreground">
                      x {formatMoney(item.unitPrice, currency)}
                    </span>
                    <span className="text-[10px] text-muted-foreground">
                      Stock: {item.availableQty}
                    </span>
                  </div>

                  {/* Discount + Subtotal */}
                  <div className="flex w-full min-w-0 items-center justify-between gap-3 border-t border-border/70 pt-2 lg:w-auto lg:border-0 lg:pt-0">
                    <div className="flex items-center gap-1">
                      <span className="whitespace-nowrap text-xs text-muted-foreground">
                        {item.customerDiscountLocked ? 'Customer:' : 'Disc:'}
                      </span>
                      {item.customerDiscountLocked ? (
                        <span className="inline-flex min-h-7 items-center rounded-md border border-primary/25 bg-primary/10 px-2 text-xs font-semibold tabular-nums text-foreground">
                          {item.discount.toFixed(2)}% <span className="ml-1 font-normal text-muted-foreground">off</span>
                        </span>
                      ) : <div className="relative">
                        <input
                          type="number"
                          value={item.discount}
                          onChange={(e) =>
                            onUpdateDiscount(item.id, parseFloat(e.target.value) || 0)
                          }
                          disabled={item.customerDiscountLocked}
                          className="w-14 text-center text-xs font-medium bg-secondary border border-border rounded py-0.5 pr-3 focus:outline-none focus:ring-1 focus:ring-primary/30 font-tabular disabled:cursor-not-allowed disabled:opacity-70"
                          min={0}
                          max={100}
                        />
                        <span className="absolute right-1 top-1/2 -translate-y-1/2 text-[9px] text-muted-foreground">
                          %
                        </span>
                      </div>}
                    </div>
                    <span className="min-w-0 text-right text-base font-bold tabular-nums text-foreground lg:min-w-[5rem]">
                      {formatMoney(
                        item.unitPrice * item.quantity * (1 - item.discount / 100),
                        currency
                      )}
                    </span>
                  </div>
                </div>

                {/* Controlled item warning */}
                {item.isControlled && (
                  <div className="mt-2 flex items-center gap-1.5 bg-danger/5 border border-danger/20 rounded-md px-2.5 py-1.5">
                    <ShieldAlert size={11} className="text-danger shrink-0" />
                    <span className="text-[10px] text-danger font-medium">
                      Controlled item - manager approval may be required
                    </span>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
