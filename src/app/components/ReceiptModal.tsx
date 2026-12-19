'use client';

import React from 'react';
import Modal from '@/components/ui/Modal';
import { Printer, Download, Share2, CheckCircle2 } from 'lucide-react';
import { SaleTransaction } from '@/lib/pos/types';
import { formatMoney } from '@/lib/pos/money';
import AppImage from '@/components/ui/AppImage';
import { toast } from 'sonner';

function formatReceiptTimestamp(value: string): string {
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed)) return value;
  return (
    new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Lagos',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(new Date(parsed)).replace(',', '') + ' WAT'
  );
}

function buildThermalReceiptText(sale: SaleTransaction, _currency: string, businessName: string, businessAddress: string | undefined, businessPhone: string | undefined, receiptFooter: string, taxLabel: string) {
  const width = 48;
  // ESC/POS printers commonly use a legacy single-byte code page. Sending the
  // Naira glyph as UTF-8 raw bytes makes many models print unrelated CJK glyphs.
  // Use the ASCII currency code on thermal output so every printer can render it.
  const money = (value: number) => {
    const amount = Number(value) || 0;
    const digits = new Intl.NumberFormat('en-NG', {
      minimumFractionDigits: amount % 1 === 0 ? 0 : 2,
      maximumFractionDigits: 2,
    }).format(amount);
    return `NGN ${digits}`;
  };
  const lines: string[] = [];
  const boldOn = '\u001bE\u0001';
  const boldOff = '\u001bE\u0000';
  const center = (value: string, bold = false) => { const text = value.slice(0, width); const line = ' '.repeat(Math.max(0, Math.floor((width - text.length) / 2))) + text; lines.push(bold ? boldOn + line + boldOff : line); };
  const row = (label: string, value: string, bold = false) => {
    const safeValue = value.slice(0, width);
    const labelWidth = Math.max(0, width - safeValue.length);
    const line = label.slice(0, labelWidth).padEnd(labelWidth) + safeValue;
    lines.push(bold ? boldOn + line + boldOff : line);
  };
  const wrap = (value: string) => { const words = value.trim().split(/\s+/).filter(Boolean); const wrapped: string[] = []; let current = ''; words.forEach((word) => { if (!current) current = word.slice(0, width); else if (current.length + 1 + word.length <= width) current += ' ' + word; else { wrapped.push(current); current = word.slice(0, width); } }); if (current) wrapped.push(current); return wrapped.length ? wrapped : ['']; };
  const timestamp = (() => {
    const parsed = Date.parse(sale.timestamp);
    if (!Number.isFinite(parsed)) return sale.timestamp;
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Lagos',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(new Date(parsed)).replace(',', '') + ' WAT';
  })();
  center('TOVAPOS', true);
  center(businessName, true);
  if (businessAddress) center(businessAddress, true);
  if (businessPhone) center(businessPhone, true);
  center(sale.transactionId, true);
  lines.push('-'.repeat(width));
  row('Date', timestamp, true);
  row('Cashier', sale.cashier, true);
  if (sale.customerName) row('Customer', sale.customerName, true);
  row('Payment', sale.paymentMethod.toUpperCase(), true);
  if (sale.paymentMethod === 'split' && sale.paymentBreakdown) {
    Object.entries(sale.paymentBreakdown)
      .filter(([, amount]) => Number(amount) > 0)
      .forEach(([method, amount]) => {
        row(method === 'bank-transfer' ? 'Transfer' : method.replace(/-/g, ' '), money(Number(amount)));
      });
  }
  lines.push('-'.repeat(width));
  const wrapToWidth = (value: string, lineWidth: number) => {
    const words = value.trim().split(/\s+/).filter(Boolean);
    const wrapped: string[] = [];
    let current = '';
    for (const word of words) {
      if (!current) {
        current = word;
      } else if (current.length + word.length + 1 <= lineWidth) {
        current += ` ${word}`;
      } else {
        wrapped.push(current);
        current = word;
      }
    }
    if (current) wrapped.push(current);
    return wrapped.flatMap((line) => {
      if (line.length <= lineWidth) return [line];
      const pieces: string[] = [];
      for (let index = 0; index < line.length; index += lineWidth) pieces.push(line.slice(index, index + lineWidth));
      return pieces;
    });
  };
  center('ITEMS', true);
  lines.push('-'.repeat(width));
  sale.items.forEach((item) => {
    const unit = item.saleUnit && item.saleUnit !== 'piece' ? ' (' + item.saleUnit + ')' : '';
    const name = item.name + unit;
    const price = money(item.unitPrice);
    const total = money(item.unitPrice * item.quantity * (1 - item.discount / 100));
    wrapToWidth(name, width).forEach((part) => lines.push(part));
    row(`${item.quantity} x ${price}`, total, true);
    lines.push('-'.repeat(width));
  });
  row('Subtotal', money(sale.subtotal));
  if (sale.discountTotal > 0) row('Discount', '-' + money(sale.discountTotal));
  row('Tax (' + taxLabel + ')', money(sale.taxAmount));
  row('AMOUNT PAID', money(Number(sale.amountPaid ?? sale.grandTotal)), true);
  if (sale.paymentMethod === 'cash') { row('Cash Tendered', money(sale.cashTendered ?? 0)); row('Change', money(sale.changeGiven ?? 0)); }
  lines.push('-'.repeat(width));
  (receiptFooter || 'Thank you for shopping with us.').split(/\r?\n/).forEach((paragraph) => wrap(paragraph).forEach((line) => center(line, true)));
  // Leave enough blank feed after the footer for common 80mm cutters to finish before cutting.
  lines.push('', '', '', '');
  return lines.join('\r\n') + '\r\n';
}

interface ReceiptModalProps {
  open: boolean;
  onClose: () => void;
  sale: SaleTransaction;
  currency: string;
  businessName: string;
  businessLogo?: string;
  businessPhone?: string;
  businessEmail?: string;
  businessAddress?: string;
  showLogo?: boolean;
  showBusinessDetails?: boolean;
  showCustomer?: boolean;
  receiptFooter: string;
  taxLabel: string;
}

export default function ReceiptModal({
  open,
  onClose,
  sale,
  currency,
  businessName,
  businessLogo,
  businessPhone,
  businessEmail,
  businessAddress,
  showLogo = true,
  showBusinessDetails = true,
  showCustomer = true,
  receiptFooter,
  taxLabel,
}: ReceiptModalProps) {
  const receiptTimestamp = formatReceiptTimestamp(sale.timestamp);

  const handlePrint = async () => {
    const receiptPaper = document.querySelector<HTMLElement>(
      '[data-print-target="receipt"] .receipt-paper'
    );

    if (!receiptPaper) {
      return;
    }

    const cleanup = () => {
      document.querySelectorAll('.receipt-print-root').forEach((node) => node.remove());
      document.getElementById('receipt-print-page-style')?.remove();
      window.removeEventListener('afterprint', cleanup);
    };

    cleanup();

    const printRoot = document.createElement('div');
    printRoot.className = 'receipt-print-root';
    printRoot.style.cssText =
      'display:block;position:fixed;left:-100000px;top:0;width:80mm;min-width:80mm;visibility:visible;';
    printRoot.appendChild(receiptPaper.cloneNode(true));
    document.body.appendChild(printRoot);

    await document.fonts.ready;
    const pageStyle = document.createElement('style');
    pageStyle.id = 'receipt-print-page-style';
    pageStyle.textContent = '@media print { @page { size: 80mm auto; margin: 0 !important; } html, body { width: 80mm !important; min-width: 80mm !important; height: auto !important; min-height: 0 !important; margin: 0 !important; padding: 0 !important; overflow: visible !important; background: #fff !important; } body > * { display: none !important; } body > .receipt-print-root { display: block !important; width: 80mm !important; height: auto !important; min-height: 0 !important; margin: 0 !important; padding: 0 !important; overflow: visible !important; position: static !important; left: 0 !important; top: 0 !important; visibility: visible !important; } .receipt-print-root .receipt-paper { display: block !important; width: 80mm !important; max-width: 80mm !important; height: auto !important; min-height: 0 !important; margin: 0 !important; padding: 0 !important; overflow: visible !important; border: 0 !important; border-radius: 0 !important; box-shadow: none !important; color: #000 !important; background: #fff !important; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, \'Liberation Mono\', \'Courier New\', monospace !important; font-size: 11px !important; line-height: 1.25 !important; } .receipt-print-root .receipt-paper * { color: #000 !important; } * { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; } }';
    document.head.appendChild(pageStyle);

    window.addEventListener('afterprint', cleanup, { once: true });
    window.print();
  };

  const handleDirectPrint = async () => {
    const payload = { businessName, businessAddress, businessPhone, transactionId: sale.transactionId, timestamp: sale.timestamp, cashier: sale.cashier, paymentMethod: sale.paymentMethod, paymentBreakdown: sale.paymentBreakdown, customerName: sale.customerName, items: sale.items, subtotal: sale.subtotal, discountTotal: sale.discountTotal, taxAmount: sale.taxAmount, taxLabel, grandTotal: sale.grandTotal, amountPaid: sale.amountPaid, cashTendered: sale.cashTendered, changeGiven: sale.changeGiven, footer: receiptFooter, rawText: buildThermalReceiptText(sale, currency, businessName, businessAddress, businessPhone, receiptFooter, taxLabel) };
    try {
      const response = await fetch('http://127.0.0.1:4318/print', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(4000), body: JSON.stringify(payload) });
      if (!response.ok) {
        const result = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(result?.error || 'Local printer helper failed to print.');
      }
      toast.success('Receipt sent to the thermal printer.');
    } catch (error) {
      toast.error('Printer helper is not running. Opening the normal print dialog instead.');
      await handlePrint();
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Transaction Complete"
      subtitle={`Receipt — ${sale.transactionId}`}
      size="md"
      printTarget="receipt"
      footer={
        <>
          <button
            onClick={onClose}
            className="px-4 py-2 text-sm font-medium text-muted-foreground bg-secondary hover:bg-muted rounded-lg transition-colors duration-150"
          >
            Close
          </button>
          <button
            onClick={handleDirectPrint}
            className="flex items-center gap-2 px-4 py-2 text-sm font-medium bg-primary text-white rounded-lg hover:bg-primary/90 active:scale-95 transition-all duration-150"
          >
            <Printer size={14} />
            Print Directly
          </button>
        </>
      }
    >
      <div className="receipt-print-content space-y-4">
        {/* Success Banner */}
        <div className="receipt-print-hide flex items-center gap-3 bg-success/10 border border-success/20 rounded-xl px-4 py-3">
          <CheckCircle2 size={20} className="text-success shrink-0" />
          <div>
            <p className="text-sm font-semibold text-success">Payment Successful</p>
            <p className="text-xs text-success/80">
              {sale.paymentMethod.toUpperCase()} — {sale.timestamp}
            </p>
          </div>
          <span className="ml-auto text-lg font-bold text-success font-tabular">
            {formatMoney(sale.grandTotal, currency)}
          </span>
        </div>

        {/* Receipt Paper */}
        <div className="receipt-paper bg-white border border-border rounded-xl overflow-hidden">
          {/* Header */}
          <div className="receipt-print-header text-center px-6 py-4 border-b border-dashed border-border bg-muted/20">
            {showLogo && businessLogo && (
              <AppImage
                src={businessLogo}
                alt={`${businessName} logo`}
                width={56}
                height={56}
                className="receipt-print-logo mx-auto mb-2 h-14 w-14 object-contain"
                unoptimized
              />
            )}
            <p className="receipt-print-brand text-[10px] font-semibold uppercase tracking-wide text-foreground">TOVAPOS</p>
            <p className="text-base font-bold text-foreground">{businessName}</p>
            {showBusinessDetails && (businessAddress || businessPhone) && (
              <div className="mt-1 text-[10px] leading-4 text-muted-foreground">
                {businessAddress && <p>{businessAddress}</p>}
                {businessPhone && <p>{businessPhone}</p>}
              </div>
            )}
            <p className="text-xs font-mono text-muted-foreground mt-1">{sale.transactionId}</p>
          </div>

          {/* Meta */}
          <div className="receipt-print-meta px-6 py-3 border-b border-dashed border-border">
            <div className="receipt-meta-row text-xs">
              <span className="text-muted-foreground">Date:</span>
              <span className="font-medium text-foreground">{receiptTimestamp}</span>
            </div>
            <div className="receipt-meta-row text-xs">
              <span className="text-muted-foreground">Cashier:</span>
              <span className="font-medium text-foreground">{sale.cashier}</span>
            </div>
            {showCustomer && (
              <div className="receipt-meta-row text-xs">
                <span className="text-muted-foreground">Customer:</span>
                <span className="font-medium text-foreground">{sale.customerName || 'Walk-in Customer'}</span>
              </div>
            )}
            <div className="receipt-meta-row text-xs">
              <span className="text-muted-foreground">Payment:</span>
              <span className="font-medium text-foreground uppercase">{sale.paymentMethod}</span>
            </div>
            {sale.paymentMethod === 'split' && sale.paymentBreakdown &&
              Object.entries(sale.paymentBreakdown)
                .filter(([, amount]) => Number(amount) > 0)
                .map(([method, amount]) => (
                  <div className="receipt-meta-row text-xs" key={`receipt-payment-${method}`}>
                    <span className="text-muted-foreground capitalize">
                      {method === 'bank-transfer' ? 'Transfer' : method}
                    </span>
                    <span className="font-medium text-foreground font-tabular">
                      {formatMoney(Number(amount), currency)}
                    </span>
                  </div>
                ))}
          </div>

          {/* Items */}
          <div className="receipt-print-items px-3 py-3 border-b border-dashed border-border">
            <p className="receipt-print-items-title text-[10px] font-semibold uppercase tracking-widest text-muted-foreground mb-2">
              Items Sold
            </p>
            <div className="receipt-print-item-head grid grid-cols-[minmax(0,1fr)_8mm_18mm_20mm] gap-x-2 border-b border-border pb-1 text-[9px] font-semibold uppercase tracking-wide text-muted-foreground">
              <span>Description</span>
              <span className="text-right">Qty</span>
              <span className="text-right">Price</span>
              <span className="text-right">Total</span>
            </div>
            <div className="receipt-print-item-list mt-2 space-y-2">
              {sale.items.map((item) => {
                const lineTotal = item.unitPrice * item.quantity * (1 - item.discount / 100);

                return (
                  <div
                    key={`receipt-${item.id}`}
                    className="receipt-print-item-row grid grid-cols-[minmax(0,1fr)_8mm_18mm_20mm] items-start gap-x-2 text-[10px]"
                  >
                    <div className="min-w-0">
                      <p className="font-medium leading-tight text-foreground break-words">
                        {item.name}
                      </p>
                      {item.discount > 0 && (
                        <p className="mt-0.5 text-[9px] text-success">{item.discount}% discount</p>
                      )}
                    </div>
                    <span className="text-right font-tabular text-foreground">{item.quantity}</span>
                    <span className="text-right font-tabular text-foreground">
                      {formatMoney(item.unitPrice, currency)}
                    </span>
                    <span className="text-right font-semibold font-tabular text-foreground">
                      {formatMoney(lineTotal, currency)}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Totals */}
          <div className="receipt-print-totals px-6 py-3 border-b border-dashed border-border">
            <div className="space-y-1 text-xs">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Subtotal</span>
                <span className="font-tabular font-medium">
                  {formatMoney(sale.subtotal, currency)}
                </span>
              </div>
              {sale.discountTotal > 0 && (
                <div className="flex justify-between text-success">
                  <span>Discount</span>
                  <span className="font-tabular font-medium">
                    -{formatMoney(sale.discountTotal, currency)}
                  </span>
                </div>
              )}
              <div className="flex justify-between">
                <span className="text-muted-foreground">Tax ({taxLabel})</span>
                <span className="font-tabular font-medium">
                  {formatMoney(sale.taxAmount, currency)}
                </span>
              </div>
              {Number(sale.loyaltyCreditAmount ?? 0) > 0 && (
                <div className="flex justify-between text-success">
                  <span>Loyalty credit</span>
                  <span className="font-tabular font-medium">
                    -{formatMoney(Number(sale.loyaltyCreditAmount), currency)}
                  </span>
                </div>
              )}
              <div className="flex justify-between text-sm font-bold pt-1 border-t border-border mt-1">
                <span>AMOUNT PAID</span>
                <span className="font-tabular">
                  {formatMoney(Number(sale.amountPaid ?? sale.grandTotal), currency)}
                </span>
              </div>
              {Number(sale.loyaltyPointsEarned ?? 0) > 0 && (
                <p className="pt-1 text-[11px] text-success">
                  Loyalty credit earned: {formatMoney(Number(sale.loyaltyPointsEarned), currency)}
                </p>
              )}
              {sale.paymentMethod === 'cash' && sale.cashTendered !== undefined && (
                <>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Cash Tendered</span>
                    <span className="font-tabular font-medium">
                      {formatMoney(sale.cashTendered, currency)}
                    </span>
                  </div>
                  <div className="flex justify-between font-semibold text-success">
                    <span>Change</span>
                    <span className="font-tabular">
                      {formatMoney(sale.changeGiven ?? 0, currency)}
                    </span>
                  </div>
                </>
              )}
            </div>
          </div>

          {/* Footer */}
          <div className="receipt-print-footer text-center px-6 py-4 bg-muted/10">
            <p className="text-xs text-muted-foreground">{receiptFooter}</p>
          </div>
        </div>

        {/* Action Row */}
        <div className="receipt-print-hide flex gap-2">
          <button className="flex-1 flex items-center justify-center gap-1.5 py-2 text-xs font-medium bg-secondary hover:bg-muted rounded-lg text-secondary-foreground transition-colors duration-150">
            <Download size={13} />
            Save PDF
          </button>
          <button className="flex-1 flex items-center justify-center gap-1.5 py-2 text-xs font-medium bg-secondary hover:bg-muted rounded-lg text-secondary-foreground transition-colors duration-150">
            <Share2 size={13} />
            Email Receipt
          </button>
        </div>
      </div>
    </Modal>
  );
}
