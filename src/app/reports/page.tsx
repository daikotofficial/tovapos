'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import {
  Boxes,
  Calendar,
  CircleDollarSign,
  Download,
  FileText,
  History,
  Loader2,
  Package,
  Receipt,
  RefreshCw,
  ScanLine,
  Search,
  TrendingDown,
  Users,
} from 'lucide-react';
import AppLayout from '@/components/AppLayout';
import PermissionGate from '@/components/PermissionGate';
import DatePicker from '@/components/ui/DatePicker';
import DateTimePicker from '@/components/ui/DateTimePicker';
import NiceSelect from '@/components/ui/NiceSelect';
import { formatMoney } from '@/lib/pos/money';
import {
  loadInventoryMetrics,
  loadInventoryPage,
  loadCompleteInventory,
  loadReportRows,
  loadSalesMetrics,
  loadSettings,
  loadUsers,
  lookupInventoryItem,
  type InventoryMetrics,
  type SalesMetrics,
} from '@/lib/pos/local-store';
import { defaultSettings } from '@/lib/pos/seeds';
import { usePosStore } from '@/lib/pos/PosStoreProvider';
import { isExpired, isExpiringSoon } from '@/lib/pos/stock';
import { useRowsPerPage } from '@/lib/pos/useRowsPerPage';
import RowsPerPageSelect from '@/components/ui/RowsPerPageSelect';
import type {
  BusinessSettings,
  Customer,
  ExpenseRecord,
  InputVatRecord,
  InventoryItem,
  SaleLineItem,
  SaleTransaction,
  StockMovement,
  TovaUser,
  Vendor,
  WarehouseLocation,
} from '@/lib/pos/types';
import { toast } from 'sonner';

type ReportView = string;

type ReportPreset = 'today' | '7d' | '1m' | '2m' | 'custom' | 'all';

interface ReportRange {
  from: string;
  to: string;
  preset: ReportPreset;
}

type ProductSalesHistoryRow = {
  saleId: string;
  transactionId: string;
  timestamp: string;
  cashier: string;
  cashierId: string;
  customerName: string;
  paymentMethod: string;
  paymentBreakdown?: Partial<Record<'cash' | 'card' | 'bank-transfer', number>>;
  saleTotal: number;
  itemId: string;
  productName: string;
  sku: string;
  quantity: number;
  saleUnit: string;
  unitsPerSale: number;
  unitPrice: number;
  discount: number;
  taxAmount: number;
  lineTotal: number;
  netRevenue: number;
  unitCost: number;
  grossProfit: number;
};

type SalesStockBalanceRow = {
  saleId: string;
  transactionId: string;
  timestamp: string;
  customerName: string;
  cashier: string;
  inventoryItemId: string;
  productName: string;
  sku: string;
  stockUnit: string;
  quantity: number;
  saleUnit: string;
  unitsPerSale: number;
  stockUnitsSold: number | null;
  stockHistoryStatus: 'recorded' | 'missing' | 'inconsistent';
  openingStockBeforeSale: number | null;
  closingStockAfterSale: number | null;
  openingStockForDay: number | null;
  closingStockForDay: number | null;
};

const EMPTY_SALES_STOCK_BALANCE_ROWS: SalesStockBalanceRow[] = [];

interface SalesShiftReportRow {
  id: string;
  businessDate: string;
  userId: string;
  userName: string;
  openingCash: number;
  openedAt: string;
  totalSales: number;
  cashSales: number;
  expectedCash: number;
  payoutTotal?: number;
  cashPayouts?: { purpose: string; amount: number }[];
  closingCash?: number;
  cashVariance?: number;
  closedAt?: string;
  status: 'open' | 'closed';
}

const rangePresets: { id: ReportPreset; label: string; days?: number }[] = [
  { id: 'today', label: 'Today', days: 0 },
  { id: '7d', label: '7 Days', days: 7 },
  { id: '1m', label: '1 Month', days: 30 },
  { id: '2m', label: '2 Months', days: 60 },
  { id: 'all', label: 'All Time' },
];

const reports: { id: ReportView; label: string; description: string; icon: React.ElementType }[] = [
  {
    id: 'overview',
    label: 'Overview',
    description: 'Business summary and operating signals',
    icon: FileText,
  },
  {
    id: 'sales',
    label: 'Sales',
    description: 'Daily, weekly, monthly, custom date, receipts, and transactions',
    icon: Receipt,
  },
  {
    id: 'sales-by-cashier',
    label: 'Sales by Cashier',
    description: 'Cashier performance and closing support',
    icon: Users,
  },
  {
    id: 'sales-by-product',
    label: 'Product History',
    description: 'Select a product to inspect sales and stock history',
    icon: Package,
  },
  {
    id: 'sales-by-category',
    label: 'Sales by Category',
    description: 'Category revenue and product mix',
    icon: Boxes,
  },
  {
    id: 'payment-methods',
    label: 'Payment Methods',
    description: 'Cash, card, transfer, split, and credit totals',
    icon: Receipt,
  },
  {
    id: 'credit-sales',
    label: 'Credit Sales',
    description: 'Unpaid customer credit and receivables',
    icon: Users,
  },
  {
    id: 'profit',
    label: 'Profit',
    description: 'Revenue, cost of goods, expenses, and net profit',
    icon: CircleDollarSign,
  },
  {
    id: 'expenses',
    label: 'Expenses',
    description: 'Expense ledger and category pressure',
    icon: TrendingDown,
  },
  {
    id: 'inventory',
    label: 'Inventory',
    description: 'Valuation, stock value, alerts, expiry, and reorder risk',
    icon: Boxes,
  },
  {
    id: 'low-stock',
    label: 'Low Stock',
    description: 'Products at or below reorder level',
    icon: Boxes,
  },
  {
    id: 'expiring',
    label: 'Expiring Products',
    description: 'Batches nearing expiry',
    icon: Calendar,
  },
  {
    id: 'expired',
    label: 'Expired Products',
    description: 'Expired stock requiring action',
    icon: Calendar,
  },
  {
    id: 'stock-ledger',
    label: 'Stock Ledger',
    description: 'Auditable item movements from sales and adjustments',
    icon: History,
  },
  {
    id: 'sales-stock-balance',
    label: 'Items Sold & Stock Balance',
    description: 'Items sold by customer with stock balances before and after each sale',
    icon: Package,
  },
  {
    id: 'warehouse-ledger',
    label: 'Warehouse Movements',
    description: 'Receipts, releases, transfers, acceptances, rejections, and warehouse balances',
    icon: History,
  },
  {
    id: 'customers',
    label: 'Customers',
    description: 'Customer value, loyalty, and credit exposure',
    icon: Users,
  },
  {
    id: 'suppliers',
    label: 'Suppliers',
    description: 'Supplier records and purchase relationships',
    icon: Users,
  },
  {
    id: 'vat',
    label: 'VAT / Tax',
    description: 'VAT collected, taxable sales, and tax settings',
    icon: FileText,
  },
  {
    id: 'discounts',
    label: 'Discounts',
    description: 'Discount usage and value given',
    icon: TrendingDown,
  },
  {
    id: 'refunds',
    label: 'Refunds',
    description: 'Returned sales and stock restoration',
    icon: History,
  },
  {
    id: 'voided',
    label: 'Voided Sales',
    description: 'Voided transactions and audit trail',
    icon: History,
  },
  {
    id: 'cashier-closing',
    label: 'Cashier Closing',
    description: 'End-of-shift tender and sales summary',
    icon: FileText,
  },
  {
    id: 'end-of-day',
    label: 'End of Day',
    description: 'Daily sales, expenses, profit, and sync summary',
    icon: FileText,
  },
  {
    id: 'audit',
    label: 'Audit Trail',
    description: 'Authoritative server-side activity history',
    icon: History,
  },
];

function saleDueAmount(sale: SaleTransaction): number {
  const total = Math.max(0, Number(sale.grandTotal) || 0);
  const storedDue = sale.amountDue == null ? Number.NaN : Number(sale.amountDue);
  if (Number.isFinite(storedDue)) return Math.min(total, Math.max(0, storedDue));
  return sale.paymentMethod === 'credit' ? total : 0;
}

function saleCollectedAmount(sale: SaleTransaction): number {
  const total = Math.max(0, Number(sale.grandTotal) || 0);
  const storedPaid = sale.amountPaid == null ? Number.NaN : Number(sale.amountPaid);
  if (Number.isFinite(storedPaid)) return Math.min(total, Math.max(0, storedPaid));
  return Math.max(0, total - saleDueAmount(sale));
}

function salePaymentStatus(sale: SaleTransaction): string {
  const due = saleDueAmount(sale);
  if (due <= 0) return 'Paid';
  return saleCollectedAmount(sale) > 0 ? 'Partial' : 'Unpaid';
}

function paymentMethodLabel(
  method: string,
  breakdown?: Partial<Record<'cash' | 'card' | 'bank-transfer', number>>,
  currency?: string
): string {
  if (method === 'credit') return 'Customer Credit';
  if (method === 'split' && breakdown) {
    const parts = Object.entries(breakdown)
      .filter(([, amount]) => Number(amount) > 0)
      .map(
        ([name, amount]) =>
          `${name === 'bank-transfer' ? 'Transfer' : name.replace('-', ' ')} ${formatMoney(Number(amount), currency)}`
      );
    return parts.length ? `Split: ${parts.join(' + ')}` : 'Split payment';
  }
  if (method === 'bank-transfer') return 'Transfer';
  return method.charAt(0).toUpperCase() + method.slice(1);
}

function paymentAmountsForSale(sale: SaleTransaction): Record<string, number> {
  if (sale.paymentMethod === 'split' && sale.paymentBreakdown) {
    const amounts = Object.fromEntries(
      Object.entries(sale.paymentBreakdown)
        .filter(([, amount]) => Number(amount) > 0)
        .map(([method, amount]) => [method, Number(amount)])
    );
    const accounted = Object.values(amounts).reduce((sum, amount) => sum + amount, 0);
    const difference = Number((sale.grandTotal - accounted).toFixed(2));
    if (Math.abs(difference) >= 0.01) amounts.other = (amounts.other ?? 0) + difference;
    return amounts;
  }
  return { [sale.paymentMethod]: sale.grandTotal };
}

function outputVatTaxBase(sale: SaleTransaction, item: SaleLineItem | null, vat: number): number {
  if (item) {
    return Math.max(0, item.lineTotal - (item.taxMode === 'inclusive' ? vat : 0));
  }
  return Math.max(0, sale.grandTotal - vat);
}

function toDateInputValue(date: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Africa/Lagos',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

function formatReportTimestamp(value: string): string {
  return new Intl.DateTimeFormat('en-NG', {
    timeZone: 'Africa/Lagos',
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(new Date(value));
}

function reportBusinessDate(value: string): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Africa/Lagos',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date(value));
  const part = (type: Intl.DateTimeFormatPartTypes) =>
    parts.find((item) => item.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

function createRange(preset: ReportPreset): ReportRange {
  const today = new Date();
  const to = toDateInputValue(today);
  if (preset === 'all') return { from: '', to, preset };
  const config = rangePresets.find((item) => item.id === preset);
  const days = config?.days ?? 30;
  const fromDate = new Date(`${to}T00:00:00Z`);
  fromDate.setUTCDate(fromDate.getUTCDate() - Math.max(0, days - 1));
  return { from: fromDate.toISOString().slice(0, 10), to, preset };
}

function dateTimeInputValue(value: string): string {
  if (!value) return '';
  if (value.includes('T')) return value.slice(0, 16);
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00` : '';
}

function formatReportBoundary(value: string, endBoundary = false): string {
  if (!value) return endBoundary ? 'Open-ended' : 'Open-ended';
  const [datePart, timePart] = value.split('T');
  const [year, month, day] = datePart.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  const dateLabel = new Intl.DateTimeFormat('en-NG', {
    timeZone: 'UTC',
    year: 'numeric',
    month: 'short',
    day: '2-digit',
  }).format(date);
  if (!timePart) return dateLabel;
  return `${dateLabel}, ${timePart.slice(0, 5)} WAT${endBoundary ? ' (exclusive)' : ''}`;
}

const REPORT_PAGE_SIZE = 500;
const MAX_COMPLETE_REPORT_ROWS = 100_000;

function reportRequestKey(input: {
  tenantId?: string;
  report: string;
  from?: string;
  to?: string;
  cashierId?: string;
  cashierName?: string;
  productId?: string;
  warehouseType?: string;
  warehouseLocationId?: string;
}): string {
  // Build the key in one fixed field order. JSON.stringify preserves insertion
  // order, so stringifying differently constructed objects caused identical
  // requests to receive different keys and valid server rows to be hidden as
  // if they belonged to an older filter.
  return JSON.stringify({
    tenantId: input.tenantId ?? '',
    report: input.report,
    from: input.from ?? '',
    to: input.to ?? '',
    cashierId: input.cashierId ?? '',
    cashierName: input.cashierName ?? '',
    productId: input.productId ?? '',
    warehouseType: input.warehouseType ?? '',
    warehouseLocationId: input.warehouseLocationId ?? '',
  });
}

async function loadCompleteReportRows<T = unknown>(input: {
  report: string;
  from?: string;
  to?: string;
  cashierId?: string;
  cashierName?: string;
  productId?: string;
  warehouseType?: string;
  warehouseLocationId?: string;
}): Promise<T[]> {
  const rows: T[] = [];
  let offset = 0;
  while (true) {
    const result = await loadReportRows<T>({
      ...input,
      limit: REPORT_PAGE_SIZE,
      offset,
      requireServer: true,
    });
    if (rows.length + result.rows.length > MAX_COMPLETE_REPORT_ROWS) {
      throw new Error(
        `This report exceeds ${MAX_COMPLETE_REPORT_ROWS.toLocaleString()} rows. Narrow the reporting period and try again.`
      );
    }
    rows.push(...result.rows);
    if (result.rows.length < REPORT_PAGE_SIZE) return rows;
    offset += REPORT_PAGE_SIZE;
  }
}

type CashierReportDiagnostics = {
  completedSalesInPeriod: number;
  cashierCompletedSalesAllTime: number;
  matchedCompletedSales: number;
  resolvedCashierId: string;
  resolvedCashierName: string;
};

async function loadCompleteCashierReportRows(input: {
  report: 'sales-by-cashier-detail';
  from?: string;
  to?: string;
  cashierId: string;
  cashierName: string;
}): Promise<{ rows: SaleTransaction[]; diagnostics?: CashierReportDiagnostics }> {
  const rows: SaleTransaction[] = [];
  let diagnostics: CashierReportDiagnostics | undefined;
  let offset = 0;
  while (true) {
    const result = await loadReportRows<SaleTransaction>({
      ...input,
      limit: REPORT_PAGE_SIZE,
      offset,
      requireServer: true,
    });
    diagnostics ??= result.diagnostics;
    if (rows.length + result.rows.length > MAX_COMPLETE_REPORT_ROWS) {
      throw new Error(
        `This report exceeds ${MAX_COMPLETE_REPORT_ROWS.toLocaleString()} rows. Narrow the reporting period and try again.`
      );
    }
    rows.push(...result.rows);
    if (result.rows.length < REPORT_PAGE_SIZE) return { rows, diagnostics };
    offset += REPORT_PAGE_SIZE;
  }
}

function csvEscape(value: string): string {
  const numericCell = /^-?\d+(?:\.\d+)?$/.test(value.trim());
  const spreadsheetSafeValue =
    /^[\t\r\n ]*[=+\-@]/.test(value) && !numericCell ? `'${value}` : value;
  return `"${spreadsheetSafeValue.replace(/"/g, '""')}"`;
}

function spreadsheetSafeText(value: string): string {
  const numericCell = /^-?\d+(?:\.\d+)?$/.test(value.trim());
  return /^[\t\r\n ]*[=+\-@]/.test(value) && !numericCell ? `'${value}` : value;
}

function htmlEscape(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function pdfEscape(value: string): string {
  return value
    .replace(/₦/g, 'NGN ')
    .replace(/[–—]/g, '-')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7E]/g, '?')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function downloadTextFile(filename: string, content: string, type: string): void {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function wrapPdfText(value: string, maxChars: number): string[] {
  const words = String(value).replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  if (words.length === 0) return [''];
  const lines: string[] = [];
  let line = '';
  for (const sourceWord of words) {
    let word = sourceWord;
    while (word.length > maxChars) {
      if (line) {
        lines.push(line);
        line = '';
      }
      lines.push(word.slice(0, maxChars));
      word = word.slice(maxChars);
    }
    if (!word) continue;
    if (line && `${line} ${word}`.length > maxChars) {
      lines.push(line);
      line = word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  }
  if (line) lines.push(line);
  return lines.length ? lines : [''];
}

function pdfText(
  value: string,
  x: number,
  y: number,
  font = 'F1',
  size = 8,
  color = '0.07 0.12 0.11'
): string {
  return [
    'BT',
    `${color} rg`,
    `/${font} ${size} Tf`,
    `${x.toFixed(2)} ${y.toFixed(2)} Td`,
    `(${pdfEscape(value)}) Tj`,
    'ET',
  ].join('\n');
}

function downloadPdfFile({
  filename,
  businessName,
  title,
  rangeLabel,
  currency,
  generatedAt,
  headers,
  rows,
}: {
  filename: string;
  businessName: string;
  title: string;
  rangeLabel: string;
  currency: string;
  generatedAt: string;
  headers: string[];
  rows: string[][];
}): void {
  const pageWidth = 842;
  const pageHeight = 595;
  const margin = 28;
  const tableWidth = pageWidth - margin * 2;
  const tableTop = 462;
  const headerHeight = 34;
  const tableBottom = 48;
  const bodyFontSize = 7.2;
  const headerFontSize = 7.4;
  const bodyLineHeight = 9.5;
  const cellPadding = 5;
  const maxColumnsPerPage = 8;
  const repeatedIdentityColumns = Math.min(2, headers.length);
  const footerY = 24;
  const groups: number[][] = [];
  if (headers.length <= maxColumnsPerPage) {
    groups.push(headers.map((_, index) => index));
  } else {
    groups.push(Array.from({ length: maxColumnsPerPage }, (_, index) => index));
    const remainingColumns = maxColumnsPerPage - repeatedIdentityColumns;
    for (let start = maxColumnsPerPage; start < headers.length; start += remainingColumns) {
      groups.push([
        ...Array.from({ length: repeatedIdentityColumns }, (_, index) => index),
        ...Array.from(
          { length: Math.min(remainingColumns, headers.length - start) },
          (_, index) => start + index
        ),
      ]);
    }
  }
  const columnWeight = (header: string) => {
    const value = header.toLowerCase();
    if (/product|customer|supplier|cashier|reason|address|description|item/.test(value))
      return 1.45;
    if (/date|time|receipt|reference|operation/.test(value)) return 1.2;
    if (/opening|closing|quantity|stock units|line total|credit due/.test(value)) return 1.15;
    return 1;
  };
  const groupPages = groups.flatMap((columns) => {
    const weights = columns.map((index) => columnWeight(headers[index]));
    const weightTotal = weights.reduce((sum, weight) => sum + weight, 0) || 1;
    const widths = weights.map((weight) => (tableWidth * weight) / weightTotal);
    const maxCharsByColumn = widths.map((width) =>
      Math.max(8, Math.floor((width - cellPadding * 2) / (bodyFontSize * 0.5)))
    );
    const headerLines = columns.map((index, columnIndex) =>
      wrapPdfText(headers[index], Math.max(8, Math.floor((widths[columnIndex] - 10) / 4.1)))
    );
    const visibleRows = rows.map((row) => {
      const lines = columns.map((index, columnIndex) =>
        wrapPdfText(row[index] ?? '', maxCharsByColumn[columnIndex])
      );
      return {
        lines,
        height: Math.max(
          20,
          Math.max(...lines.map((cellLines) => cellLines.length)) * bodyLineHeight + 8
        ),
      };
    });
    const availableBodyHeight = tableTop - headerHeight - tableBottom;
    const pages: (typeof visibleRows)[] = [];
    let currentPage: (typeof visibleRows)[number][] = [];
    let usedHeight = 0;
    for (const row of visibleRows) {
      if (currentPage.length > 0 && usedHeight + row.height > availableBodyHeight) {
        pages.push(currentPage);
        currentPage = [];
        usedHeight = 0;
      }
      currentPage.push(row);
      usedHeight += row.height;
    }
    if (currentPage.length > 0 || visibleRows.length === 0) pages.push(currentPage);
    return pages.map((pageRows) => ({ columns, widths, headerLines, pageRows }));
  });
  const objects: string[] = [];
  const addObject = (body: string) => {
    objects.push(body);
    return objects.length;
  };

  const fontId = addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const boldFontId = addObject('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');
  const pageIds: number[] = [];
  const contentIds: number[] = [];

  groupPages.forEach(({ columns, widths, headerLines, pageRows }, pageIndex) => {
    const commands: string[] = [
      '0.99 1 0.99 rg',
      `0 0 ${pageWidth} ${pageHeight} re f`,
      pdfText(businessName || 'TOVAPOS', margin, 558, 'F2', 17, '0.02 0.08 0.07'),
      pdfText(title, margin, 535, 'F2', 12, '0.05 0.24 0.21'),
      pdfText(`Range: ${rangeLabel}`, margin, 516, 'F1', 8, '0.28 0.35 0.33'),
      pdfText(`Currency: ${currency}`, margin, 482, 'F1', 7, '0.38 0.45 0.43'),
      pdfText(
        columns.length > repeatedIdentityColumns && columns[2] > repeatedIdentityColumns
          ? `Columns ${columns[2] + 1}-${columns[columns.length - 1] + 1} of ${headers.length} (Receipt and Date repeated)`
          : `Columns ${columns[0] + 1}-${columns[columns.length - 1] + 1} of ${headers.length}`,
        margin,
        497,
        'F1',
        7,
        '0.38 0.45 0.43'
      ),
      pdfText(`Records: ${rows.length}`, pageWidth - margin - 105, 497, 'F1', 7, '0.38 0.45 0.43'),
      pdfText(
        `Generated: ${generatedAt}`,
        pageWidth - margin - 190,
        516,
        'F1',
        8,
        '0.28 0.35 0.33'
      ),
      pdfText(
        `Page ${pageIndex + 1} of ${groupPages.length}`,
        pageWidth - margin - 72,
        footerY,
        'F1',
        7,
        '0.38 0.45 0.43'
      ),
      pdfText('Powered by DAIKOT', margin, footerY, 'F2', 7, '0.05 0.58 0.52'),
    ];

    const drawCell = (
      lines: string[],
      x: number,
      y: number,
      width: number,
      height: number,
      fill: string,
      isHeader = false
    ) => {
      commands.push(fill);
      commands.push(
        `${x.toFixed(2)} ${(y - height).toFixed(2)} ${width.toFixed(2)} ${height.toFixed(2)} re f`
      );
      commands.push('0.78 0.86 0.83 RG');
      commands.push(
        `${x.toFixed(2)} ${(y - height).toFixed(2)} ${width.toFixed(2)} ${height.toFixed(2)} re S`
      );
      const font = isHeader ? 'F2' : 'F1';
      const size = isHeader ? headerFontSize : bodyFontSize;
      const lineHeight = isHeader ? 9 : bodyLineHeight;
      const firstBaseline = y - Math.max(9, (height - lines.length * lineHeight) / 2) - size;
      lines.forEach((line, lineIndex) => {
        commands.push(
          pdfText(
            line,
            x + cellPadding,
            firstBaseline - lineIndex * lineHeight,
            font,
            size,
            isHeader ? '1 1 1' : '0.07 0.12 0.11'
          )
        );
      });
    };

    let x = margin;
    columns.forEach((_, columnIndex) => {
      drawCell(
        headerLines[columnIndex],
        x,
        tableTop,
        widths[columnIndex],
        headerHeight,
        '0.05 0.45 0.42 rg',
        true
      );
      x += widths[columnIndex];
    });
    let y = tableTop - headerHeight;
    pageRows.forEach(({ lines, height }, rowIndex) => {
      x = margin;
      columns.forEach((_, columnIndex) => {
        drawCell(
          lines[columnIndex],
          x,
          y,
          widths[columnIndex],
          height,
          rowIndex % 2 === 0 ? '1 1 1 rg' : '0.96 0.98 0.97 rg'
        );
        x += widths[columnIndex];
      });
      y -= height;
    });

    if (rows.length === 0) {
      commands.push('1 1 1 rg');
      commands.push(`${margin} ${tableTop - headerHeight - 40} ${tableWidth} 32 re f`);
      commands.push('0.78 0.86 0.83 RG');
      commands.push(`${margin} ${tableTop - headerHeight - 40} ${tableWidth} 32 re S`);
      commands.push(
        pdfText('No records for this report.', margin + 10, tableTop - headerHeight - 21, 'F1', 9)
      );
    }

    const text = commands.join('\n');
    const contentId = addObject(`<< /Length ${text.length} >>\nstream\n${text}\nendstream`);
    contentIds.push(contentId);
    pageIds.push(0);
  });

  const pagesId = objects.length + groupPages.length + 1;
  contentIds.forEach((contentId, index) => {
    pageIds[index] = addObject(
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] /Resources << /Font << /F1 ${fontId} 0 R /F2 ${boldFontId} 0 R >> >> /Contents ${contentId} 0 R >>`
    );
  });

  const finalPagesId = addObject(
    `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`
  );
  const catalogId = addObject(`<< /Type /Catalog /Pages ${finalPagesId} 0 R >>`);

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((object, index) => {
    offsets.push(pdf.length);
    pdf += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xrefOffset = pdf.length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  offsets.slice(1).forEach((offset) => {
    pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  });
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF`;

  downloadTextFile(filename, pdf, 'application/pdf');
}

export default function ReportsPage() {
  return (
    <Suspense fallback={<ReportsShellFallback />}>
      <ReportsContent />
    </Suspense>
  );
}

function ReportsContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const {
    tenant,
    syncQueue,
    users,
    settings: storeSettings,
    activeBusinessMode,
    connectivity,
    hasPermission,
    hasViewPermission,
  } = usePosStore();
  const [reportSettings, setReportSettings] = useState<BusinessSettings | null>(null);
  const [reportSettingsTenantId, setReportSettingsTenantId] = useState('');
  const [reportCashierTenantId, setReportCashierTenantId] = useState('');
  const settings =
    reportSettingsTenantId === tenant?.id && reportSettings ? reportSettings : storeSettings;
  const hospitalityOnly = activeBusinessMode === 'hospitality';
  const requestedView = searchParams.get('view') as ReportView | null;
  const activeView: ReportView =
    reports.some((report) => report.id === requestedView) && hasViewPermission('reports')
      ? requestedView!
      : 'overview';
  const [range, setRange] = useState<ReportRange>(() => createRange('1m'));
  const [draftRange, setDraftRange] = useState<ReportRange>(() => createRange('1m'));
  const [cashierId, setCashierId] = useState('all');
  const [cashierName, setCashierName] = useState('');
  const [draftCashierId, setDraftCashierId] = useState('all');
  const [draftCashierName, setDraftCashierName] = useState('');
  const [inventoryCategory, setInventoryCategory] = useState('all');
  const [warehouseType, setWarehouseType] = useState('all');
  const [warehouseLocationId, setWarehouseLocationId] = useState('all');
  const [warehouseLocations, setWarehouseLocations] = useState<WarehouseLocation[]>([]);
  const [salesMetrics, setSalesMetrics] = useState<SalesMetrics | null>(null);
  const [inventoryMetrics, setInventoryMetrics] = useState<InventoryMetrics | null>(null);
  const [serverReportRows, setServerReportRows] = useState<Record<string, unknown[]>>({});
  const [serverReportKeys, setServerReportKeys] = useState<Record<string, string>>({});
  const [serverReportsLoading, setServerReportsLoading] = useState(true);
  const [serverMetricsLoading, setServerMetricsLoading] = useState(true);
  const [serverMetricsError, setServerMetricsError] = useState<string | null>(null);
  const [cashierDetailLoading, setCashierDetailLoading] = useState(false);
  const [serverReportError, setServerReportError] = useState<string | null>(null);
  const [cashierDetailError, setCashierDetailError] = useState<string | null>(null);
  const [cashierDiagnostics, setCashierDiagnostics] = useState<CashierReportDiagnostics | null>(
    null
  );
  const [reportRefreshToken, setReportRefreshToken] = useState(0);
  const [reportCashiers, setReportCashiers] = useState<TovaUser[]>([]);
  const [productSearch, setProductSearch] = useState('');
  const [productSearchResults, setProductSearchResults] = useState<InventoryItem[]>([]);
  const [productSearchLoading, setProductSearchLoading] = useState(false);
  const [selectedProduct, setSelectedProduct] = useState<InventoryItem | null>(null);
  const [productLookupLoading, setProductLookupLoading] = useState(false);
  const [productHistorySort, setProductHistorySort] = useState<'newest' | 'oldest'>('newest');
  const [stockReportProductFilter, setStockReportProductFilter] = useState('');
  const [stockReportCustomerFilter, setStockReportCustomerFilter] = useState('');

  useEffect(() => {
    // Clear tenant-owned report caches and filters as soon as the business changes.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSalesMetrics(null);
    setInventoryMetrics(null);
    setServerReportRows({});
    setServerReportKeys({});
    setServerReportError(null);
    setCashierDetailError(null);
    setCashierDiagnostics(null);
    setCashierId('all');
    setCashierName('');
    setDraftCashierId('all');
    setDraftCashierName('');
    setInventoryCategory('all');
    setWarehouseType('all');
    setWarehouseLocationId('all');
    setWarehouseType('all');
    setWarehouseLocationId('all');
    setReportCashiers([]);
    setReportSettings(null);
    setReportCashierTenantId('');
    setReportSettingsTenantId('');
    setProductSearch('');
    setProductSearchResults([]);
    setSelectedProduct(null);
    setProductHistorySort('newest');
    setStockReportProductFilter('');
    setStockReportCustomerFilter('');
  }, [tenant?.id]);

  useEffect(() => {
    if (activeView !== 'sales-by-product') return;
    const query = productSearch.trim();
    if (query.length < 2 || selectedProduct?.name === query) return;
    let cancelled = false;
    const timeout = window.setTimeout(() => {
      setProductSearchLoading(true);
      void loadInventoryPage({ q: query, limit: 8 })
        .then((result) => {
          if (!cancelled) setProductSearchResults(result.items);
        })
        .catch((error) => {
          if (!cancelled) {
            console.error('Failed to search products for report', error);
            setProductSearchResults([]);
          }
        })
        .finally(() => {
          if (!cancelled) setProductSearchLoading(false);
        });
    }, 220);
    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
    };
  }, [activeView, productSearch, selectedProduct]);

  useEffect(() => {
    if (activeView !== 'warehouse-ledger') return;
    let cancelled = false;
    void fetch('/api/warehouse', { cache: 'no-store' })
      .then((response) => response.json())
      .then((payload: { locations?: WarehouseLocation[] }) => {
        if (!cancelled) setWarehouseLocations(payload.locations ?? []);
      })
      .catch(() => {
        if (!cancelled) setWarehouseLocations([]);
      });
    return () => {
      cancelled = true;
    };
  }, [activeView, reportRefreshToken]);

  useEffect(() => {
    let cancelled = false;
    async function loadReportReferenceData() {
      const [cashiersResult, settingsResult] = await Promise.allSettled([
        loadUsers([], { requireServer: true }),
        loadSettings(defaultSettings, { requireServer: true }),
      ]);
      if (cancelled) return;
      if (cashiersResult.status === 'fulfilled') {
        setReportCashiers(cashiersResult.value);
        setReportCashierTenantId(tenant?.id ?? '');
      } else {
        console.error(
          'Failed to load the cashier directory from the server',
          cashiersResult.reason
        );
        toast.error('The cashier directory could not be verified against the server.');
      }
      if (settingsResult.status === 'fulfilled') {
        setReportSettings(settingsResult.value);
        setReportSettingsTenantId(tenant?.id ?? '');
      } else {
        console.error('Failed to load report settings from the server', settingsResult.reason);
        if (cashiersResult.status === 'fulfilled') {
          toast.error('The business report settings could not be verified against the server.');
        }
      }
    }
    void loadReportReferenceData();
    return () => {
      cancelled = true;
    };
  }, [reportRefreshToken, tenant?.id]);

  useEffect(() => {
    let cancelled = false;
    async function loadServerMetrics() {
      setServerMetricsLoading(true);
      setServerMetricsError(null);
      try {
        const [nextSalesMetrics, nextInventoryMetrics] = await Promise.all([
          loadSalesMetrics({
            from: range.preset === 'all' ? undefined : range.from,
            to: range.preset === 'all' ? undefined : range.to,
            requireServer: true,
          }),
          loadInventoryMetrics(Number(settings.expiryAlertDays) || 30, { requireServer: true }),
        ]);
        if (cancelled) return;
        setSalesMetrics(nextSalesMetrics);
        setInventoryMetrics(nextInventoryMetrics);
      } catch (error) {
        if (!cancelled) {
          console.error('Failed to load report metrics', error);
          setServerMetricsError(
            'The complete report totals could not be verified against the server.'
          );
        }
      } finally {
        if (!cancelled) setServerMetricsLoading(false);
      }
    }
    void loadServerMetrics();
    return () => {
      cancelled = true;
    };
  }, [
    range.from,
    range.preset,
    range.to,
    settings.expiryAlertDays,
    reportRefreshToken,
    tenant?.id,
  ]);

  useEffect(() => {
    let cancelled = false;
    async function loadRows() {
      const from = range.preset === 'all' ? undefined : range.from;
      const to = range.preset === 'all' ? undefined : range.to;
      setServerReportsLoading(true);
      setServerReportError(null);
      try {
        const serverReportViews = [
          'sales',
          'vat',
          'sales-by-cashier',
          'credit-sales',
          'expenses',
          'sales-by-product',
          'sales-by-category',
          'payment-methods',
          'refunds',
          'voided',
          'audit',
          'input-vat',
          'stock-ledger',
          'sales-stock-balance',
          'warehouse-ledger',
          'customers',
          'inventory',
          'suppliers',
          'sales-shifts',
        ];
        const rowReports =
          activeView === 'overview'
            ? ['sales', 'payment-methods']
            : activeView === 'vat'
              ? ['vat', 'input-vat']
              : activeView === 'cashier-closing'
                ? ['sales-shifts']
                : activeView === 'discounts'
                  ? ['sales']
                  : activeView === 'sales-by-product'
                    ? selectedProduct
                      ? ['product-sales-history', 'stock-ledger']
                      : []
                    : activeView === 'profit'
                      ? ['sales-by-product']
                      : ['low-stock', 'expiring', 'expired'].includes(activeView)
                        ? ['inventory']
                        : serverReportViews.includes(activeView) &&
                            activeView !== 'sales-by-cashier-detail'
                          ? [activeView]
                          : [];
        const results = await Promise.all(
          rowReports.map(async (report) => {
            const requestInput = {
              report,
              from,
              to,
              productId:
                activeView === 'sales-by-product' && selectedProduct
                  ? selectedProduct.id
                  : undefined,
              warehouseType: activeView === 'warehouse-ledger' ? warehouseType : undefined,
              warehouseLocationId:
                activeView === 'warehouse-ledger' ? warehouseLocationId : undefined,
            };
            return {
              report,
              key: reportRequestKey({ ...requestInput, tenantId: tenant?.id }),
              rows: await loadCompleteReportRows(requestInput),
            };
          })
        );
        if (!cancelled) {
          setServerReportRows((current) => ({
            ...current,
            ...Object.fromEntries(results.map((result) => [result.report, result.rows])),
          }));
          setServerReportKeys((current) => ({
            ...current,
            ...Object.fromEntries(results.map((result) => [result.report, result.key])),
          }));
        }
      } catch (error) {
        if (!cancelled) {
          console.error('Failed to load server report rows', error);
          const message =
            error instanceof Error
              ? error.message
              : 'The complete report could not be loaded. No partial result is being shown.';
          setServerReportError(message);
          toast.error(message);
        }
      } finally {
        if (!cancelled) setServerReportsLoading(false);
      }
    }
    void loadRows();
    return () => {
      cancelled = true;
    };
  }, [
    activeView,
    range.from,
    range.preset,
    range.to,
    reportRefreshToken,
    selectedProduct,
    tenant?.id,
    warehouseLocationId,
    warehouseType,
  ]);

  useEffect(() => {
    if (activeView !== 'sales-by-cashier' || cashierId === 'all') {
      return;
    }
    let cancelled = false;
    async function loadCashierDetail() {
      setCashierDetailLoading(true);
      setCashierDetailError(null);
      setCashierDiagnostics(null);
      try {
        const requestInput = {
          report: 'sales-by-cashier-detail' as const,
          from: range.preset === 'all' ? undefined : range.from,
          to: range.preset === 'all' ? undefined : range.to,
          cashierId,
          cashierName,
        };
        const result = await loadCompleteCashierReportRows(requestInput);
        if (cancelled) return;
        setServerReportRows((current) => ({
          ...current,
          'sales-by-cashier-detail': result.rows,
        }));
        setCashierDiagnostics(result.diagnostics ?? null);
        setServerReportKeys((current) => ({
          ...current,
          'sales-by-cashier-detail': reportRequestKey({ ...requestInput, tenantId: tenant?.id }),
        }));
      } catch (error) {
        if (!cancelled) {
          console.error('Failed to load cashier detail report', error);
          const message =
            error instanceof Error
              ? error.message
              : 'The complete cashier report could not be loaded.';
          setCashierDetailError(message);
          toast.error(message);
        }
      } finally {
        if (!cancelled) setCashierDetailLoading(false);
      }
    }
    void loadCashierDetail();
    return () => {
      cancelled = true;
    };
  }, [
    activeView,
    cashierId,
    cashierName,
    range.from,
    range.preset,
    range.to,
    reportRefreshToken,
    tenant?.id,
  ]);

  const data = useMemo(() => {
    const pendingSync = syncQueue.filter((item) => item.status !== 'synced').length;
    const metricRevenue = salesMetrics?.revenue ?? 0;
    const metricReceivables = salesMetrics?.receivables ?? 0;
    const metricGrossProfit = salesMetrics?.grossProfit ?? 0;
    const metricExpenseTotal = salesMetrics?.expenses ?? 0;
    const metricProductRows = salesMetrics?.topProducts ?? [];
    const metricExpenseCategories = salesMetrics?.expenseCategories ?? [];
    const metricStockCostValue = inventoryMetrics?.totalValue ?? 0;
    const metricStockMargin = inventoryMetrics?.potentialProfit ?? 0;

    return {
      revenue: metricRevenue,
      receivables: metricReceivables,
      grossProfit: metricGrossProfit,
      expenseTotal: metricExpenseTotal,
      cogs: salesMetrics?.cogs ?? 0,
      vatCollected: salesMetrics?.vatCollected ?? 0,
      netProfit: metricGrossProfit - metricExpenseTotal,
      stockCostValue: metricStockCostValue,
      stockRetailValue: metricStockCostValue + metricStockMargin,
      stockMargin: metricStockMargin,
      pendingSync,
      expensesByCategory: metricExpenseCategories,
      productRows: metricProductRows,
    };
  }, [inventoryMetrics, salesMetrics, syncQueue]);

  const serverSalesRows = (serverReportRows.sales ?? []) as SaleTransaction[];
  const serverVatRows = (serverReportRows.vat ?? []) as SaleTransaction[];
  const serverCashierDetailRows = (serverReportRows['sales-by-cashier-detail'] ??
    []) as SaleTransaction[];
  const serverCashierRows = (serverReportRows['sales-by-cashier'] ?? []) as {
    cashierId: string;
    cashier: string;
    transactions: number;
    revenue: number;
    profit: number;
    cash?: number;
    card?: number;
    transfer?: number;
  }[];
  const serverCreditSalesRows = (serverReportRows['credit-sales'] ?? []) as SaleTransaction[];
  const serverExpenseRows = (serverReportRows.expenses ?? []) as ExpenseRecord[];
  const serverProductRows = (serverReportRows['sales-by-product'] ?? []) as {
    name: string;
    qty: number;
    revenue: number;
    profit: number;
  }[];
  const serverCategoryRows = (serverReportRows['sales-by-category'] ?? []) as {
    category: string;
    transactions: number;
    revenue: number;
  }[];
  const serverPaymentRows = (serverReportRows['payment-methods'] ?? []) as {
    method: string;
    count: number;
    collected: number;
    receivable: number;
    total: number;
  }[];
  const serverRefundRows = (serverReportRows.refunds ?? []) as SaleTransaction[];
  const serverVoidedRows = (serverReportRows.voided ?? []) as SaleTransaction[];
  const serverInputVatRows = (serverReportRows['input-vat'] ?? []) as InputVatRecord[];
  const serverStockMovementRows = (serverReportRows['stock-ledger'] ?? []) as StockMovement[];
  const serverSalesStockBalanceRows =
    (serverReportRows['sales-stock-balance'] as SalesStockBalanceRow[] | undefined) ??
    EMPTY_SALES_STOCK_BALANCE_ROWS;
  const serverWarehouseRows = (serverReportRows['warehouse-ledger'] ?? []) as Array<{
    createdAt: string;
    receivedDate?: string;
    type: string;
    productName: string;
    sku: string;
    quantityDelta: number;
    balanceAfter: number;
    unit: string;
    performedBy: string;
    performedByRole: string;
    reason: string;
    referenceId: string;
    locationId: string;
    metadata?: Record<string, unknown>;
  }>;
  const serverCustomerRows = (serverReportRows.customers ?? []) as Array<
    Customer & { creditDue: number }
  >;
  const serverInventoryRows = (serverReportRows.inventory ?? []) as InventoryItem[];
  const serverVendorRows = (serverReportRows.suppliers ?? []) as Vendor[];
  const serverSalesShiftRows = (serverReportRows['sales-shifts'] ?? []) as SalesShiftReportRow[];

  const hasServerRows = useCallback(
    (report: string, productId?: string) => {
      const requestInput = {
        tenantId: tenant?.id,
        report,
        from: range.preset === 'all' ? undefined : range.from,
        to: range.preset === 'all' ? undefined : range.to,
        ...(report === 'sales-by-cashier-detail' ? { cashierId, cashierName } : {}),
        ...(productId ? { productId } : {}),
        ...(report === 'warehouse-ledger' ? { warehouseType, warehouseLocationId } : {}),
      };
      return (
        Object.prototype.hasOwnProperty.call(serverReportRows, report) &&
        serverReportKeys[report] === reportRequestKey(requestInput)
      );
    },
    [
      cashierId,
      cashierName,
      range.from,
      range.preset,
      range.to,
      warehouseLocationId,
      warehouseType,
      serverReportKeys,
      serverReportRows,
      tenant?.id,
    ]
  );
  const displaySalesShiftRows = hasServerRows('sales-shifts') ? serverSalesShiftRows : [];
  const displaySalesRows = hasServerRows('sales') ? serverSalesRows : [];
  const vatSalesRows = hasServerRows('vat') ? serverVatRows : displaySalesRows;
  const vatOutputRows: { sale: SaleTransaction; item: SaleLineItem | null; vat: number }[] = [];
  vatSalesRows.forEach((sale) => {
    const taxableItems = sale.items.filter((item) => Number(item.taxAmount || 0) > 0);
    if (taxableItems.length > 0) {
      taxableItems.forEach((item) =>
        vatOutputRows.push({ sale, item, vat: Number(item.taxAmount || 0) })
      );
    } else if (Number(sale.taxAmount || 0) > 0) {
      vatOutputRows.push({ sale, item: null, vat: Number(sale.taxAmount || 0) });
    }
  });
  const displayInputVatRows = hasServerRows('input-vat')
    ? serverInputVatRows.filter((record) => record.status === 'recorded')
    : [];
  const totalOutputVat = vatOutputRows.reduce((sum, row) => sum + row.vat, 0);
  const totalInputVat = displayInputVatRows.reduce(
    (sum, record) => sum + Number(record.inputVatAmount || 0),
    0
  );
  const vatBalance = totalOutputVat - totalInputVat;
  const vatRemittable = Math.max(0, vatBalance);
  const inputVatCredit = Math.max(0, -vatBalance);
  const vatReconciliationRows = [
    ...vatOutputRows.map(({ sale, item, vat }) => ({
      sortDate: reportBusinessDate(sale.timestamp),
      sortTime: new Date(sale.timestamp).getTime(),
      type: 'VAT collected',
      reference: sale.transactionId,
      date: formatReportTimestamp(sale.timestamp),
      subject: item?.name ?? 'Sale VAT',
      vat,
      taxBase: outputVatTaxBase(sale, item, vat),
    })),
    ...displayInputVatRows.map((record) => ({
      sortDate: record.date,
      sortTime: 0,
      type: 'VAT paid',
      reference: record.invoiceNumber ?? record.recordNumber,
      date: record.date,
      subject: record.vendorName,
      vat: Number(record.inputVatAmount),
      taxBase: Number(record.goodsAmount),
    })),
  ].sort(
    (left, right) =>
      right.sortDate.localeCompare(left.sortDate) ||
      right.sortTime - left.sortTime ||
      right.reference.localeCompare(left.reference)
  );
  const selectedCashierName =
    cashierName ||
    users.find((user) => user.id === cashierId)?.name ||
    reportCashiers.find((user) => user.id === cashierId)?.name ||
    serverCashierRows.find((row) => row.cashierId === cashierId)?.cashier;
  const selectedCashierKey = selectedCashierName?.trim().toLowerCase();
  const cashierDirectoryUsers = Array.from(
    new Map(
      [...(reportCashierTenantId === tenant?.id ? reportCashiers : []), ...users].map(
        (user) => [user.id, user] as const
      )
    ).values()
  );
  const selectedCashierNameIsUnique = Boolean(
    selectedCashierKey &&
    cashierDirectoryUsers.filter((user) => user.name.trim().toLowerCase() === selectedCashierKey)
      .length === 1
  );
  const hasServerCashierRows = hasServerRows('sales-by-cashier');
  const displayCashierRows = hasServerCashierRows ? serverCashierRows : [];
  // The server has already applied the tenant, cashier, status, and date
  // predicates. Re-filtering here incorrectly discarded legacy sales whose
  // stored payload predates cashierId, even though the server safely matched
  // them by the uniquely identified cashier name.
  const hasServerCashierDetailRows = hasServerRows('sales-by-cashier-detail');
  const cashierDetailSales = hasServerCashierDetailRows ? serverCashierDetailRows : [];
  const cashierDetailItemRows = cashierDetailSales.flatMap((sale) =>
    sale.items.map((item, itemIndex) => ({ sale, item, isFirstReceiptRow: itemIndex === 0 }))
  );
  const selectedCashierRows = displayCashierRows.filter(
    (row) =>
      row.cashierId === cashierId ||
      (row.cashierId.startsWith('name:') &&
        selectedCashierNameIsUnique &&
        Boolean(selectedCashierKey) &&
        row.cashier.trim().toLowerCase() === selectedCashierKey)
  );
  const selectedCashierSummary =
    cashierId !== 'all' && selectedCashierRows.length > 0
      ? selectedCashierRows.reduce(
          (summary, row) => ({
            cashierId,
            cashier: selectedCashierName ?? row.cashier,
            transactions: summary.transactions + row.transactions,
            revenue: summary.revenue + row.revenue,
            profit: summary.profit + row.profit,
            cash: (summary.cash ?? 0) + (row.cash ?? 0),
            card: (summary.card ?? 0) + (row.card ?? 0),
            transfer: (summary.transfer ?? 0) + (row.transfer ?? 0),
          }),
          {
            cashierId,
            cashier: selectedCashierName ?? '',
            transactions: 0,
            revenue: 0,
            profit: 0,
            cash: 0,
            card: 0,
            transfer: 0,
          }
        )
      : undefined;
  const allCashierSummary = displayCashierRows.reduce(
    (summary, row) => ({
      total: summary.total + row.revenue,
      cash: summary.cash + (row.cash ?? 0),
      card: summary.card + (row.card ?? 0),
      transfer: summary.transfer + (row.transfer ?? 0),
    }),
    { total: 0, cash: 0, card: 0, transfer: 0 }
  );
  const itemizedCashierTenderSummary = cashierDetailSales.reduce(
    (summary, sale) => {
      const amounts = paymentAmountsForSale(sale);
      summary.total += sale.grandTotal;
      summary.cash += amounts.cash ?? 0;
      summary.card += amounts.card ?? 0;
      summary.transfer += amounts['bank-transfer'] ?? 0;
      return summary;
    },
    { total: 0, cash: 0, card: 0, transfer: 0 }
  );
  // Once the strict cashier/date request completes, its exact rows are the
  // source of truth for the cards as well as the itemized table. This prevents
  // a legacy cashier id in an older summary row from producing a partial or
  // contradictory total above a correct detail table.
  const cashierTenderSummary = hasServerCashierDetailRows
    ? itemizedCashierTenderSummary
    : selectedCashierSummary
      ? {
          total: selectedCashierSummary.revenue,
          cash: selectedCashierSummary.cash ?? 0,
          card: selectedCashierSummary.card ?? 0,
          transfer: selectedCashierSummary.transfer ?? 0,
        }
      : cashierId === 'all'
        ? allCashierSummary
        : itemizedCashierTenderSummary;
  const cashierOtherTender = Math.max(
    0,
    cashierTenderSummary.total -
      cashierTenderSummary.cash -
      cashierTenderSummary.card -
      cashierTenderSummary.transfer
  );
  const cashierSummaryLoading =
    cashierDetailLoading || (!selectedCashierSummary && serverReportsLoading);
  const cashierSummaryError = cashierDetailError ?? serverReportError;
  const cashierEmptyMessage = cashierDiagnostics
    ? `No completed sales matched. Database verification: ${cashierDiagnostics.completedSalesInPeriod} completed sale(s) exist in this business for the selected period; ${cashierDiagnostics.cashierCompletedSalesAllTime} completed sale(s) are linked to ${cashierDiagnostics.resolvedCashierName || selectedCashierName || 'this cashier'} across all dates; ${cashierDiagnostics.matchedCompletedSales} match both filters.`
    : 'No completed sales for this cashier in the selected period.';

  const displayCreditSalesRows = hasServerRows('credit-sales') ? serverCreditSalesRows : [];
  const displayExpenseRows = hasServerRows('expenses') ? serverExpenseRows : [];
  const displayProductRows = hasServerRows('sales-by-product') ? serverProductRows : [];
  const displayCategoryRows = hasServerRows('sales-by-category') ? serverCategoryRows : [];
  const displayPaymentRows = hasServerRows('payment-methods') ? serverPaymentRows : [];
  const displayRefundRows = hasServerRows('refunds') ? serverRefundRows : [];
  const displayVoidedRows = hasServerRows('voided') ? serverVoidedRows : [];
  const displayStockMovementRows = hasServerRows('stock-ledger') ? serverStockMovementRows : [];
  const filteredSalesStockBalanceRows = useMemo(() => {
    const productQuery = stockReportProductFilter.trim().toLocaleLowerCase();
    const customerQuery = stockReportCustomerFilter.trim().toLocaleLowerCase();
    const rows = hasServerRows('sales-stock-balance') ? serverSalesStockBalanceRows : [];
    return rows.filter((row) => {
      const productMatches =
        !productQuery ||
        row.productName.toLocaleLowerCase().includes(productQuery) ||
        row.sku.toLocaleLowerCase().includes(productQuery);
      const customerMatches =
        !customerQuery || row.customerName.toLocaleLowerCase().includes(customerQuery);
      return productMatches && customerMatches;
    });
  }, [
    hasServerRows,
    serverSalesStockBalanceRows,
    stockReportProductFilter,
    stockReportCustomerFilter,
  ]);
  const displayWarehouseRows = hasServerRows('warehouse-ledger') ? serverWarehouseRows : [];
  const displayCustomerRows = hasServerRows('customers') ? serverCustomerRows : [];
  const displayInventoryRows = hasServerRows('inventory')
    ? serverInventoryRows.filter(
        (item) => inventoryCategory === 'all' || item.category === inventoryCategory
      )
    : [];
  const inventoryCategories = Array.from(
    new Set([
      ...(settings.productCategories ?? []),
      ...serverInventoryRows.map((item) => item.category),
    ])
  )
    .filter(Boolean)
    .sort((a, b) => a.localeCompare(b));
  const displayVendorRows = hasServerRows('suppliers') ? serverVendorRows : [];
  const productHistoryRequest = selectedProduct
    ? {
        tenantId: tenant?.id,
        report: 'product-sales-history',
        from: range.preset === 'all' ? undefined : range.from,
        to: range.preset === 'all' ? undefined : range.to,
        productId: selectedProduct.id,
      }
    : null;
  const productHistoryLoaded = Boolean(
    productHistoryRequest &&
    serverReportKeys['product-sales-history'] === reportRequestKey(productHistoryRequest)
  );
  const productLedgerLoaded = Boolean(
    productHistoryRequest &&
    serverReportKeys['stock-ledger'] ===
      reportRequestKey({ ...productHistoryRequest, report: 'stock-ledger' })
  );
  const displayProductHistoryRows = productHistoryLoaded
    ? (serverReportRows['product-sales-history'] as ProductSalesHistoryRow[])
    : [];
  const sortedProductHistoryRows = [...displayProductHistoryRows].sort((left, right) => {
    const difference = new Date(left.timestamp).getTime() - new Date(right.timestamp).getTime();
    return productHistorySort === 'newest' ? -difference : difference;
  });
  const displayProductLedgerRows = productLedgerLoaded
    ? (serverReportRows['stock-ledger'] as StockMovement[])
    : [];

  const maxPayment = Math.max(
    ...displayPaymentRows.map(
      (item) => item.total + ('creditCollected' in item ? Number(item.creditCollected) : 0)
    ),
    1
  );
  const maxExpense = Math.max(...data.expensesByCategory.map((item) => item[1]), 1);
  const rangeLabel =
    range.preset === 'all'
      ? 'All time'
      : activeView === 'sales-by-cashier' && (range.from.includes('T') || range.to.includes('T'))
        ? `${formatReportBoundary(range.from)} to ${formatReportBoundary(range.to, true)}`
        : `${range.from || 'Start'} to ${range.to || 'Today'}`;
  const draftHasChanges =
    draftRange.from !== range.from ||
    draftRange.to !== range.to ||
    draftRange.preset !== range.preset ||
    draftCashierId !== cashierId ||
    draftCashierName !== cashierName;
  const applyCustomRange = () => {
    if (!draftRange.from || !draftRange.to) {
      toast.error('Select both a start date and an end date.');
      return;
    }
    if (
      draftRange.from > draftRange.to ||
      (draftRange.from.includes('T') &&
        draftRange.to.includes('T') &&
        draftRange.from >= draftRange.to)
    ) {
      toast.error('Start date cannot be after the end date.');
      return;
    }
    setCashierDetailLoading(draftCashierId !== 'all');
    setCashierDetailError(null);
    setCashierDiagnostics(null);
    setServerReportsLoading(true);
    setServerMetricsLoading(true);
    setServerReportError(null);
    setRange({ ...draftRange, preset: 'custom' });
    setCashierId(draftCashierId);
    setCashierName(draftCashierName);
    toast.success(`Date range applied: ${draftRange.from} to ${draftRange.to}`);
  };
  const updateDraftDate = (field: 'from' | 'to', value: string) => {
    // The first manual date picked after a preset means "this day". Keeping the
    // preset's old opposite boundary is surprising and can silently turn a
    // one-day request into a month-long report. A second pick can still expand
    // the custom range normally.
    const nextRange =
      draftRange.preset === 'custom'
        ? { ...draftRange, [field]: value, preset: 'custom' as const }
        : { from: value, to: value, preset: 'custom' as const };
    setDraftRange(nextRange);
  };
  const selectProductForReport = (product: InventoryItem) => {
    setSelectedProduct(product);
    setProductSearch(product.name);
    setProductSearchResults([]);
  };
  const lookupProductForReport = async () => {
    const query = productSearch.trim();
    if (!query) {
      toast.error('Enter a product name, SKU, or barcode.');
      return;
    }
    setProductLookupLoading(true);
    try {
      const product = await lookupInventoryItem(query);
      if (!product) {
        toast.error('No active product matched that name, SKU, or barcode.');
        return;
      }
      selectProductForReport(product);
    } catch (error) {
      console.error('Failed to identify product for report', error);
      toast.error('The product could not be identified. Try again.');
    } finally {
      setProductLookupLoading(false);
    }
  };
  const activeReportInfo = reports.find((report) => report.id === activeView) ?? reports[0];
  const cashierOptionsByName = new Map<string, { value: string; label: string }>();
  cashierDirectoryUsers.forEach((user) => {
    cashierOptionsByName.set(user.name.trim().replace(/\s+/g, ' ').toLowerCase(), {
      value: user.id,
      label: user.name,
    });
  });
  serverCashierRows.forEach((row) => {
    const key = row.cashier.trim().replace(/\s+/g, ' ').toLowerCase();
    if (!cashierOptionsByName.has(key)) {
      cashierOptionsByName.set(key, { value: row.cashierId, label: row.cashier });
    }
  });
  const cashierOptions = [
    { value: 'all', label: 'All cashiers' },
    ...Array.from(cashierOptionsByName.values()).sort((left, right) =>
      left.label.localeCompare(right.label)
    ),
  ];
  const exportTable = (() => {
    if (activeView === 'sales-by-cashier') {
      if (cashierId !== 'all') {
        return {
          filename: 'cashier-sales-detail-report',
          headers: ['Date (WAT)', 'Receipt', 'Item', 'Qty', 'Unit Price', 'Line Total', 'Payment'],
          rows: cashierDetailItemRows.map(({ sale, item, isFirstReceiptRow }) => [
            formatReportTimestamp(sale.timestamp),
            sale.transactionId,
            item.name,
            item.quantity.toString(),
            item.unitPrice.toFixed(2),
            item.lineTotal.toFixed(2),
            isFirstReceiptRow
              ? paymentMethodLabel(sale.paymentMethod, sale.paymentBreakdown, settings.currency)
              : '',
          ]),
        };
      }
      return {
        filename: 'sales-by-cashier-report',
        headers: ['Cashier', 'Transactions', 'Revenue', 'Profit'],
        rows: displayCashierRows.map((row) => [
          row.cashier,
          row.transactions.toString(),
          row.revenue.toFixed(2),
          row.profit.toFixed(2),
        ]),
      };
    }

    if (activeView === 'sales') {
      return {
        filename: 'sales-report',
        headers: [
          'Receipt',
          'Date (WAT)',
          'Customer',
          'Cashier',
          'Items',
          'Payment',
          'Payment Status',
          'Subtotal',
          'Discount',
          'Tax',
          'Total',
          'Collected',
          'Credit Due',
          'Sync',
        ],
        rows: displaySalesRows.map((sale) => [
          sale.transactionId,
          formatReportTimestamp(sale.timestamp),
          sale.customerName ?? 'Walk-in Customer',
          sale.cashier,
          sale.items.reduce((sum, item) => sum + item.quantity, 0).toString(),
          paymentMethodLabel(sale.paymentMethod),
          salePaymentStatus(sale),
          sale.subtotal.toFixed(2),
          sale.discountTotal.toFixed(2),
          sale.taxAmount.toFixed(2),
          sale.grandTotal.toFixed(2),
          saleCollectedAmount(sale).toFixed(2),
          saleDueAmount(sale).toFixed(2),
          sale.syncStatus,
        ]),
      };
    }

    if (activeView === 'credit-sales') {
      return {
        filename: 'credit-sales-report',
        headers: [
          'Receipt',
          'Date (WAT)',
          'Customer',
          'Items',
          'Total',
          'Paid',
          'Amount Due',
          'Status',
          'Cashier',
          'Sync',
        ],
        rows: displayCreditSalesRows.map((sale) => [
          sale.transactionId,
          formatReportTimestamp(sale.timestamp),
          sale.customerName ?? 'Walk-in Customer',
          sale.items.reduce((sum, item) => sum + item.quantity, 0).toString(),
          sale.grandTotal.toFixed(2),
          Number(sale.amountPaid ?? 0).toFixed(2),
          Number(sale.amountDue ?? sale.grandTotal).toFixed(2),
          salePaymentStatus(sale),
          sale.cashier,
          sale.syncStatus,
        ]),
      };
    }

    if (activeView === 'sales-by-product') {
      return {
        filename: 'product-history-report',
        headers: [
          'Date (WAT)',
          'Receipt',
          'Product',
          'SKU',
          'Cashier',
          'Customer',
          'Qty sold',
          'Unit Price',
          'Discount',
          'Line Total',
          'Sale Total',
          'Payment',
        ],
        rows: sortedProductHistoryRows.map((row) => [
          formatReportTimestamp(row.timestamp),
          row.transactionId,
          row.productName,
          row.sku,
          row.cashier,
          row.customerName || 'Walk-in Customer',
          `${row.quantity} ${row.saleUnit}`,
          row.unitPrice.toFixed(2),
          `${row.discount.toFixed(2)}%`,
          row.lineTotal.toFixed(2),
          row.saleTotal.toFixed(2),
          paymentMethodLabel(row.paymentMethod, row.paymentBreakdown, settings.currency),
        ]),
      };
    }

    if (activeView === 'sales-stock-balance') {
      return {
        filename: 'items-sold-stock-balance-report',
        headers: [
          'Date (WAT)',
          'Receipt',
          'Product',
          'SKU',
          'Customer',
          'Quantity Sold',
          'Stock Units Deducted',
          'Sale Stock Record',
          'Opening Stock for Day',
          'Opening Stock Before Sale',
          'Closing Stock After Sale',
          'Closing Stock for Day',
          'Cashier',
        ],
        rows: filteredSalesStockBalanceRows.map((row) => [
          formatReportTimestamp(row.timestamp),
          row.transactionId,
          row.productName,
          row.sku,
          row.customerName || 'Walk-in Customer',
          `${row.quantity} ${row.saleUnit}`,
          row.stockUnitsSold === null ? 'Unavailable' : `${row.stockUnitsSold} ${row.stockUnit}`,
          row.stockHistoryStatus,
          row.openingStockForDay === null
            ? 'Unavailable'
            : `${row.openingStockForDay} ${row.stockUnit}`,
          row.openingStockBeforeSale === null
            ? 'Unavailable'
            : `${row.openingStockBeforeSale} ${row.stockUnit}`,
          row.closingStockAfterSale === null
            ? 'Unavailable'
            : `${row.closingStockAfterSale} ${row.stockUnit}`,
          row.closingStockForDay === null
            ? 'Unavailable'
            : `${row.closingStockForDay} ${row.stockUnit}`,
          row.cashier,
        ]),
      };
    }

    if (activeView === 'profit') {
      return {
        filename: 'profit-report',
        headers: ['Product', 'Stock units', 'Revenue excluding VAT', 'Profit', 'Margin'],
        rows: displayProductRows.map((product) => [
          product.name,
          product.qty.toString(),
          product.revenue.toFixed(2),
          product.profit.toFixed(2),
          product.revenue > 0 ? `${Math.round((product.profit / product.revenue) * 100)}%` : '0%',
        ]),
      };
    }

    if (activeView === 'expenses') {
      return {
        filename: 'expense-report',
        headers: ['Expense', 'Category', 'Date (WAT)', 'Method', 'Recorded By', 'Amount'],
        rows: displayExpenseRows.map((expense) => [
          expense.title,
          expense.category,
          expense.incurredAt,
          expense.paymentMethod.replace('-', ' '),
          expense.recordedBy,
          expense.amount.toFixed(2),
        ]),
      };
    }

    if (activeView === 'payment-methods') {
      return {
        filename: 'payment-methods-report',
        headers: ['Method', 'Transactions', 'Collected', 'Credit Due', 'Total'],
        rows: displayPaymentRows.map((item) => [
          paymentMethodLabel(item.method),
          item.count.toString(),
          (item.collected + ('creditCollected' in item ? Number(item.creditCollected) : 0)).toFixed(
            2
          ),
          item.receivable.toFixed(2),
          item.total.toFixed(2),
        ]),
      };
    }

    if (activeView === 'inventory') {
      return {
        filename: 'inventory-report',
        headers: ['Product', 'SKU', 'Category', 'Qty', 'Cost', 'Price'],
        rows: displayInventoryRows.map((item) => [
          item.name,
          item.sku,
          item.category,
          item.currentQty.toString(),
          item.unitCost.toFixed(2),
          item.sellingPrice.toFixed(2),
        ]),
      };
    }

    if (activeView === 'stock-ledger') {
      return {
        filename: 'stock-ledger-report',
        headers: [
          'Date',
          'Product',
          'SKU',
          'Batch',
          'Type',
          'Ref',
          'Before',
          'Delta',
          'After',
          'Reason',
          'By',
          'Sync',
        ],
        rows: displayStockMovementRows.map((movement) => [
          formatReportTimestamp(movement.createdAt),
          movement.productName,
          movement.sku,
          movement.batchLot,
          movement.type,
          movement.referenceLabel,
          movement.quantityBefore.toString(),
          movement.quantityDelta.toString(),
          movement.quantityAfter.toString(),
          movement.reason,
          movement.createdBy,
          movement.syncStatus,
        ]),
      };
    }

    if (activeView === 'customers') {
      return {
        filename: 'customer-report',
        headers: [
          'Customer',
          'Phone',
          'Email',
          'Address',
          'Loyalty',
          'Credit Limit',
          'Credit Due',
          'Total Spend',
        ],
        rows: displayCustomerRows.map((customer) => [
          customer.name,
          customer.phone || '-',
          customer.email || '-',
          customer.address || '-',
          customer.loyaltyPoints.toString(),
          customer.creditLimit.toFixed(2),
          customer.creditDue.toFixed(2),
          customer.totalSpend.toFixed(2),
        ]),
      };
    }

    if (activeView === 'sales-by-category') {
      return {
        filename: 'sales-by-category-report',
        headers: ['Category', 'Transactions', 'Revenue excluding VAT'],
        rows: displayCategoryRows.map((row) => [
          row.category,
          row.transactions.toString(),
          row.revenue.toFixed(2),
        ]),
      };
    }

    if (activeView === 'low-stock') {
      return {
        filename: 'low-stock-report',
        headers: ['Product', 'SKU', 'Qty', 'Reorder', 'Status'],
        rows: displayInventoryRows
          .filter((item) => item.currentQty <= item.reorderLevel)
          .map((item) => [
            item.name,
            item.sku,
            item.currentQty.toString(),
            item.reorderLevel.toString(),
            item.stockStatus,
          ]),
      };
    }

    if (activeView === 'expiring' || activeView === 'expired') {
      const wantedStatus = activeView === 'expiring' ? 'expiring-soon' : 'expired';
      return {
        filename: `${activeView}-products-report`,
        headers: ['Product', 'SKU', 'Batch', 'Expiry', 'Qty'],
        rows: displayInventoryRows
          .filter((item) =>
            wantedStatus === 'expiring-soon'
              ? isExpiringSoon(item.expiryDate, Math.max(0, Number(settings.expiryAlertDays) || 30))
              : isExpired(item.expiryDate)
          )
          .map((item) => [
            item.name,
            item.sku,
            item.batchLot,
            item.expiryDate,
            item.currentQty.toString(),
          ]),
      };
    }

    if (activeView === 'suppliers') {
      return {
        filename: 'supplier-report',
        headers: ['Supplier', 'Contact', 'Phone', 'Terms', 'Balance'],
        rows: displayVendorRows.map((vendor) => [
          vendor.name,
          vendor.contactName,
          vendor.phone,
          vendor.paymentTerms,
          vendor.outstandingBalance.toFixed(2),
        ]),
      };
    }

    if (activeView === 'vat') {
      return {
        filename: 'vat-report',
        headers: ['Type', 'Reference', 'Date', 'Item / Vendor', 'VAT Amount', 'Tax Base'],
        rows: vatReconciliationRows.map((row) => [
          row.type,
          row.reference,
          row.date,
          row.subject,
          row.vat.toFixed(2),
          row.taxBase.toFixed(2),
        ]),
      };
    }

    if (activeView === 'discounts') {
      return {
        filename: 'discount-report',
        headers: ['Receipt', 'Customer', 'Discount', 'Total'],
        rows: displaySalesRows
          .filter((sale) => sale.discountTotal > 0)
          .map((sale) => [
            sale.transactionId,
            sale.customerName ?? 'Walk-in Customer',
            sale.discountTotal.toFixed(2),
            sale.grandTotal.toFixed(2),
          ]),
      };
    }

    if (activeView === 'refunds' || activeView === 'voided') {
      const reportRows = activeView === 'refunds' ? displayRefundRows : displayVoidedRows;
      return {
        filename: `${activeView}-sales-report`,
        headers: ['Receipt', 'Customer', 'Date (WAT)', 'Total'],
        rows: reportRows.map((sale) => [
          sale.transactionId,
          sale.customerName ?? 'Walk-in Customer',
          formatReportTimestamp(sale.timestamp),
          sale.grandTotal.toFixed(2),
        ]),
      };
    }

    if (activeView === 'audit') {
      const auditRows = hasServerRows('audit') ? serverReportRows.audit : [];
      return {
        filename: 'audit-report',
        headers: ['Created (WAT)', 'Entity', 'Record', 'Action', 'Performed By', 'Operation'],
        rows: auditRows.map((item) => {
          const row = item as {
            createdAt?: string;
            entityType?: string;
            entityId?: string;
            action?: string;
            userId?: string;
            userName?: string;
            operationId?: string;
          };
          return [
            row.createdAt ? formatReportTimestamp(row.createdAt) : '-',
            row.entityType ?? '-',
            row.entityId ?? '-',
            row.action ?? '-',
            row.userName ?? row.userId ?? '-',
            row.operationId ?? '-',
          ];
        }),
      };
    }

    if (activeView === 'cashier-closing') {
      return {
        filename: 'cashier-closing-report',
        headers: [
          'Business Date',
          'Cashier',
          'Status',
          'Opening Cash',
          'Total Sales',
          'Cash Sales',
          'Cash Payouts',
          'Expected Cash',
          'Closing Cash',
          'Variance',
        ],
        rows: displaySalesShiftRows.map((shift) => [
          shift.businessDate,
          shift.userName,
          shift.status,
          Number(shift.openingCash).toFixed(2),
          Number(shift.totalSales).toFixed(2),
          Number(shift.cashSales).toFixed(2),
          Number(shift.payoutTotal ?? 0).toFixed(2),
          Number(shift.expectedCash).toFixed(2),
          shift.closingCash === undefined ? '' : Number(shift.closingCash).toFixed(2),
          shift.cashVariance === undefined ? '' : Number(shift.cashVariance).toFixed(2),
        ]),
      };
    }

    if (activeView === 'end-of-day') {
      return {
        filename: `${activeView}-report`,
        headers: ['Metric', 'Value'],
        rows: [
          ['Sales Revenue', data.revenue.toFixed(2)],
          ['Credit Due', data.receivables.toFixed(2)],
          ['Gross Profit', data.grossProfit.toFixed(2)],
          ['Expenses', data.expenseTotal.toFixed(2)],
          ['Net Profit', data.netProfit.toFixed(2)],
          ['Pending Sync', data.pendingSync.toString()],
        ],
      };
    }

    return {
      filename: 'overview-report',
      headers: ['Metric', 'Value'],
      rows: [
        ['Sales Revenue', data.revenue.toFixed(2)],
        ['Credit Due', data.receivables.toFixed(2)],
        ['Gross Profit', data.grossProfit.toFixed(2)],
        ['Expenses', data.expenseTotal.toFixed(2)],
        ['Net Profit', data.netProfit.toFixed(2)],
        ['Pending Sync', data.pendingSync.toString()],
      ],
    };
  })();

  const exportReport = async (format: 'csv' | 'json' | 'excel' | 'pdf') => {
    if (connectivity.status === 'offline') {
      toast.error('Reconnect before exporting so the report can be verified against the server.');
      return;
    }
    if (activeView === 'sales-by-product' && !selectedProduct) {
      toast.error('Select a product before exporting its sales history.');
      return;
    }
    const requiredReports: Record<string, string[]> = {
      overview: ['sales', 'payment-methods'],
      sales: ['sales'],
      'sales-by-cashier': [cashierId === 'all' ? 'sales-by-cashier' : 'sales-by-cashier-detail'],
      'sales-by-product': selectedProduct ? ['product-sales-history'] : [],
      'sales-by-category': ['sales-by-category'],
      'payment-methods': ['payment-methods'],
      'credit-sales': ['credit-sales'],
      profit: ['sales-by-product'],
      expenses: ['expenses'],
      inventory: ['inventory'],
      'low-stock': ['inventory'],
      expiring: ['inventory'],
      expired: ['inventory'],
      'stock-ledger': ['stock-ledger'],
      'sales-stock-balance': ['sales-stock-balance'],
      'warehouse-ledger': ['warehouse-ledger'],
      customers: ['customers'],
      suppliers: ['suppliers'],
      vat: ['vat', 'input-vat'],
      discounts: ['sales'],
      refunds: ['refunds'],
      voided: ['voided'],
      'cashier-closing': ['sales-shifts'],
      audit: ['audit'],
    };
    const needsMetrics = ['overview', 'profit', 'end-of-day'].includes(activeView);
    const reportRowsReady = (requiredReports[activeView] ?? []).every((report) =>
      report === 'product-sales-history' && selectedProduct
        ? hasServerRows(report, selectedProduct.id)
        : hasServerRows(report)
    );
    if (serverReportsLoading || !reportRowsReady || (needsMetrics && serverMetricsLoading)) {
      toast.error('This report is still loading. Try the export again when it is ready.');
      return;
    }
    if (serverReportError || (needsMetrics && serverMetricsError)) {
      toast.error('The complete report could not be verified. No export was created.');
      return;
    }
    let exportRows = exportTable.rows;
    if (activeView === 'inventory') {
      try {
        const completeInventory = await loadCompleteInventory({
          expiryAlertDays: Number(settings.expiryAlertDays) || 30,
        });
        exportRows = completeInventory
          .filter((item) => inventoryCategory === 'all' || item.category === inventoryCategory)
          .map((item) => [
            item.name,
            item.sku,
            item.category,
            item.currentQty.toString(),
            item.unitCost.toFixed(2),
            item.sellingPrice.toFixed(2),
          ]);
      } catch (error) {
        console.error('Failed to load complete inventory report rows', error);
        toast.error('Could not load the complete inventory report for export. Try again.');
        return;
      }
    }
    if (activeView === 'sales-by-cashier' && cashierId !== 'all') {
      try {
        const allCashierSales = await loadCompleteReportRows<SaleTransaction>({
          report: 'sales-by-cashier-detail',
          from: range.preset === 'all' ? undefined : range.from,
          to: range.preset === 'all' ? undefined : range.to,
          cashierId,
          cashierName,
        });
        exportRows = allCashierSales.flatMap((sale) =>
          sale.items.map((item, itemIndex) => [
            formatReportTimestamp(sale.timestamp),
            sale.transactionId,
            item.name,
            item.quantity.toString(),
            item.unitPrice.toFixed(2),
            item.lineTotal.toFixed(2),
            itemIndex === 0
              ? paymentMethodLabel(sale.paymentMethod, sale.paymentBreakdown, settings.currency)
              : '',
          ])
        );
      } catch (error) {
        console.error('Failed to load all cashier rows for export', error);
        toast.error('Could not load the complete cashier report for export. Try again.');
        return;
      }
    }

    const activeReport = reports.find((report) => report.id === activeView);
    const reportLabel = activeReport?.label ?? activeView;
    const reportTitle = `${reportLabel} Report`;
    const generatedAt = formatReportTimestamp(new Date().toISOString());
    const currentSnapshotReport = [
      'inventory',
      'low-stock',
      'expiring',
      'expired',
      'customers',
      'suppliers',
    ].includes(activeView);
    const categorySuffix =
      activeView === 'inventory' && inventoryCategory !== 'all'
        ? `-${inventoryCategory.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`
        : '';
    const rangeFilePart = currentSnapshotReport
      ? 'current-snapshot'
      : `${range.from || 'all'}-${range.to || 'today'}`;
    const safeRangeFilePart = rangeFilePart.replace(/[^a-z0-9-]+/gi, '-').replace(/-+/g, '-');
    const baseName = `${exportTable.filename}${categorySuffix}-${safeRangeFilePart}`;
    const scopeDetails = [
      currentSnapshotReport ? 'Current snapshot (not date-filtered)' : rangeLabel,
      activeView === 'inventory' && inventoryCategory !== 'all'
        ? `Category: ${inventoryCategory}`
        : '',
      activeView === 'sales-stock-balance' && stockReportProductFilter.trim()
        ? `Product/SKU contains: ${stockReportProductFilter.trim()}`
        : '',
      activeView === 'sales-stock-balance' && stockReportCustomerFilter.trim()
        ? `Customer contains: ${stockReportCustomerFilter.trim()}`
        : '',
      activeView === 'sales-by-product' && selectedProduct
        ? `Product: ${selectedProduct.name} (${selectedProduct.sku})`
        : '',
      activeView === 'warehouse-ledger' && warehouseType !== 'all'
        ? `Movement type: ${warehouseType}`
        : '',
      activeView === 'warehouse-ledger' && warehouseLocationId !== 'all'
        ? `Location: ${warehouseLocations.find((location) => location.id === warehouseLocationId)?.name ?? warehouseLocationId}`
        : '',
    ].filter(Boolean);
    const exportScopeLabel = scopeDetails.join(' · ');
    const metadataRows = [
      ['Organization', settings.businessName || 'TOVAPOS'],
      ['Report', reportTitle],
      ['Range', exportScopeLabel],
      ['Currency', settings.currency],
      ['Records', exportRows.length.toString()],
      ...(activeView === 'sales-by-cashier'
        ? [['Cashier', selectedCashierName ?? 'All cashiers']]
        : []),
      ['Generated', generatedAt],
    ];
    const fullRows = [...metadataRows, [], exportTable.headers, ...exportRows];

    if (format === 'json') {
      downloadTextFile(
        `${baseName}.json`,
        JSON.stringify(
          {
            organization: settings.businessName || 'TOVAPOS',
            report: reportTitle,
            range: exportScopeLabel,
            currency: settings.currency,
            generatedAt: new Date().toISOString(),
            headers: exportTable.headers,
            rows: exportRows,
          },
          null,
          2
        ),
        'application/json;charset=utf-8'
      );
      return;
    }

    if (format === 'excel') {
      const worksheet = `<!doctype html><html><head><meta charset="utf-8" /><style>
        body{font-family:Inter,Arial,sans-serif;color:#071412}
        h1{font-size:20px;margin:0}
        h2{font-size:15px;margin:4px 0 14px;color:#0d9488}
        .meta{margin:0 0 14px;font-size:12px;color:#485653}
        table{border-collapse:collapse;width:100%;table-layout:auto}
        th{background:#0d9488;color:#fff;font-weight:700}
        th,td{border:1px solid #b8c7c3;padding:7px 8px;font-size:12px;vertical-align:top;white-space:normal;overflow-wrap:anywhere}
        tr:nth-child(even) td{background:#f6faf9}
      </style></head><body>
        <h1>${htmlEscape(settings.businessName || 'TOVAPOS')}</h1>
        <h2>${htmlEscape(reportTitle)}</h2>
        <p class="meta">Range: ${htmlEscape(exportScopeLabel)} &nbsp; | &nbsp; Currency: ${htmlEscape(settings.currency)} &nbsp; | &nbsp; Records: ${exportRows.length} &nbsp; | &nbsp; Generated: ${htmlEscape(generatedAt)}</p>
        <table><thead><tr>${exportTable.headers
          .map((header) => `<th>${htmlEscape(String(header))}</th>`)
          .join('')}</tr></thead><tbody>${exportRows
          .map(
            (row) =>
              `<tr>${exportTable.headers
                .map((_, index) => {
                  const value = spreadsheetSafeText(String(row[index] ?? ''));
                  return `<td>${htmlEscape(value)}</td>`;
                })
                .join('')}</tr>`
          )
          .join('')}</tbody></table>
      </body></html>`;
      downloadTextFile(`${baseName}.xls`, worksheet, 'application/vnd.ms-excel;charset=utf-8');
      return;
    }

    if (format === 'pdf') {
      downloadPdfFile({
        filename: `${baseName}.pdf`,
        businessName: settings.businessName || 'TOVAPOS',
        title: reportTitle,
        rangeLabel: exportScopeLabel,
        currency: settings.currency,
        generatedAt,
        headers: exportTable.headers,
        rows: exportRows,
      });
      return;
    }

    const csv = fullRows
      .map((row) => row.map((cell) => csvEscape(String(cell))).join(','))
      .join('\n');

    downloadTextFile(`${baseName}.csv`, csv, 'text/csv;charset=utf-8');
  };

  return (
    <AppLayout title="Reports" subtitle="Sales, profit, expenses, inventory, customers">
      {hospitalityOnly ? (
        <PermissionGate permission="reports">
          <div className="mx-auto max-w-3xl p-4 sm:p-6">
            <div className="rounded-xl border border-border bg-white p-6 text-center shadow-card">
              <h2 className="text-xl font-bold">Retail reports are not enabled</h2>
              <p className="mt-2 text-sm text-muted-foreground">
                Hospitality businesses use Reservations and Rooms &amp; Services. Retail product,
                inventory, stock, and sales reports are available only to retail businesses.
              </p>
            </div>
          </div>
        </PermissionGate>
      ) : (
        <PermissionGate permission="reports">
          <div className="mx-auto max-w-screen-2xl space-y-5 p-4 sm:p-6">
            <section className="rounded-xl border border-border bg-white p-4 shadow-card sm:p-5">
              <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                <div>
                  <p className="text-xs font-bold uppercase text-primary">Reports</p>
                  <h2 className="mt-1 text-2xl font-bold">Business reports</h2>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {activeReportInfo.description}
                  </p>
                </div>
                <div className="w-full lg:w-[360px]">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-[10px] font-bold uppercase text-muted-foreground">
                      Select report
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setServerReportsLoading(true);
                        setServerMetricsLoading(true);
                        setServerReportError(null);
                        setServerMetricsError(null);
                        setReportRefreshToken((token) => token + 1);
                      }}
                      disabled={serverReportsLoading || cashierDetailLoading}
                      className="inline-flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1.5 text-xs font-semibold text-muted-foreground hover:bg-muted disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <RefreshCw
                        size={13}
                        className={
                          serverReportsLoading || cashierDetailLoading ? 'animate-spin' : ''
                        }
                      />
                      {serverReportsLoading || cashierDetailLoading ? 'Refreshing' : 'Refresh'}
                    </button>
                  </div>
                  <NiceSelect
                    value={activeView}
                    onChange={(value) => router.push(`/reports?view=${value}`)}
                    className="mt-1"
                    options={reports.map((report) => ({
                      value: report.id,
                      label: report.label,
                    }))}
                  />
                </div>
              </div>
            </section>

            <section className="rounded-xl border border-border bg-white p-4 shadow-card sm:p-5">
              <div className="flex flex-col gap-4">
                <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
                  <div>
                    <div className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
                      <Calendar size={14} className="text-primary" />
                      Reporting period
                    </div>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {rangePresets.map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => {
                            const nextRange = createRange(preset.id);
                            setDraftRange(nextRange);
                          }}
                          className={`h-9 rounded-md border px-3 text-sm font-semibold transition-colors ${
                            draftRange.preset === preset.id
                              ? 'border-primary bg-primary/10 text-primary'
                              : 'border-border bg-white text-muted-foreground hover:bg-muted hover:text-foreground'
                          }`}
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {(hasPermission('export-reports') || hasViewPermission('export-reports')) && (
                    <div className="flex flex-wrap items-center gap-2 lg:justify-end">
                      <span className="mr-1 text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
                        Export
                      </span>
                      {(['csv', 'excel', 'pdf', 'json'] as const).map((format) => (
                        <button
                          key={format}
                          type="button"
                          onClick={() => exportReport(format)}
                          className={`flex h-9 items-center gap-2 rounded-md border px-3 text-sm font-semibold transition-colors ${
                            format === 'csv'
                              ? 'border-primary bg-primary text-white hover:bg-primary/90'
                              : 'border-border bg-white text-muted-foreground hover:bg-muted hover:text-foreground'
                          }`}
                        >
                          <Download size={14} />
                          {format.toUpperCase()}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-3 border-t border-border pt-4 sm:grid-cols-2 lg:grid-cols-[repeat(auto-fit,minmax(15rem,15rem))] lg:items-end">
                  {activeView === 'inventory' && (
                    <label className="space-y-1">
                      <span className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
                        Inventory category
                      </span>
                      <NiceSelect
                        value={inventoryCategory}
                        onChange={setInventoryCategory}
                        options={[
                          { value: 'all', label: 'All categories' },
                          ...inventoryCategories.map((category) => ({
                            value: category,
                            label: category,
                          })),
                        ]}
                      />
                    </label>
                  )}
                  {activeView === 'sales-by-cashier' && (
                    <label className="space-y-1">
                      <span className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
                        Cashier
                      </span>
                      <NiceSelect
                        value={draftCashierId}
                        onChange={(value) => {
                          setDraftCashierId(value);
                          const nextCashierName =
                            cashierOptions.find((option) => option.value === value)?.label ?? '';
                          setDraftCashierName(nextCashierName);
                        }}
                        options={cashierOptions}
                      />
                    </label>
                  )}
                  {activeView === 'warehouse-ledger' && (
                    <>
                      <label className="space-y-1">
                        <span className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
                          Warehouse event
                        </span>
                        <NiceSelect
                          value={warehouseType}
                          onChange={setWarehouseType}
                          options={[
                            { value: 'all', label: 'All warehouse events' },
                            { value: 'receipt', label: 'Items received' },
                            { value: 'dispatch', label: 'Items released' },
                            { value: 'transfer-receipt', label: 'Items accepted at destination' },
                            { value: 'rejection', label: 'Rejected or missing' },
                            { value: 'processing-input', label: 'Processing consumed' },
                            { value: 'processing-output', label: 'Processing produced' },
                            { value: 'processing-loss', label: 'Loss due to processing' },
                            { value: 'processing-offcut', label: 'Off-cut recorded' },
                            { value: 'adjustment', label: 'Warehouse adjustments' },
                          ]}
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
                          Location
                        </span>
                        <NiceSelect
                          value={warehouseLocationId}
                          onChange={setWarehouseLocationId}
                          options={[
                            { value: 'all', label: 'All locations' },
                            ...warehouseLocations.map((location) => ({
                              value: location.id,
                              label: location.name,
                            })),
                          ]}
                        />
                      </label>
                    </>
                  )}
                  <label className="min-w-0 space-y-1">
                    <span className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
                      {activeView === 'sales-by-cashier'
                        ? 'From date and time'
                        : 'From (YYYY-MM-DD)'}
                    </span>
                    {activeView === 'sales-by-cashier' ? (
                      <DateTimePicker
                        value={dateTimeInputValue(draftRange.from)}
                        onChange={(from) => updateDraftDate('from', from)}
                        placeholder="Select start date and time"
                      />
                    ) : (
                      <DatePicker
                        value={draftRange.from}
                        onChange={(from) => updateDraftDate('from', from)}
                        displayFormat="iso"
                      />
                    )}
                  </label>
                  <label className="min-w-0 space-y-1">
                    <span className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
                      {activeView === 'sales-by-cashier'
                        ? 'To date and time (exclusive)'
                        : 'To (YYYY-MM-DD)'}
                    </span>
                    {activeView === 'sales-by-cashier' ? (
                      <DateTimePicker
                        value={dateTimeInputValue(draftRange.to)}
                        onChange={(to) => updateDraftDate('to', to)}
                        placeholder="Select end date and time"
                      />
                    ) : (
                      <DatePicker
                        value={draftRange.to}
                        onChange={(to) => updateDraftDate('to', to)}
                        displayFormat="iso"
                      />
                    )}
                  </label>
                  <button
                    type="button"
                    onClick={applyCustomRange}
                    disabled={!draftRange.from || !draftRange.to || !draftHasChanges}
                    className="h-10 rounded-md bg-primary px-4 text-sm font-semibold text-white transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50 lg:w-fit lg:justify-self-start"
                  >
                    Apply filters
                  </button>
                </div>
              </div>
              <p className="mt-3 text-xs text-muted-foreground">
                Active date range:{' '}
                <span className="font-semibold text-foreground">
                  {activeView === 'sales-by-cashier' &&
                  (range.from.includes('T') || range.to.includes('T'))
                    ? `${formatReportBoundary(range.from)} to ${formatReportBoundary(range.to, true)}`
                    : rangeLabel}
                </span>
                .{draftHasChanges ? ' Select Apply range to update the reports.' : ' '}
                Sales, profit, expenses, and stock ledger use this period; inventory and customer
                balances show their current state.
              </p>
              {activeView === 'sales-by-cashier' && (
                <p className="mt-1 text-xs text-muted-foreground">
                  Cashier results use the exact interval in WAT: the start is included and the end
                  is excluded.
                </p>
              )}
            </section>

            {connectivity.status === 'offline' && (
              <section className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
                <p className="font-semibold">Server connection required</p>
                <p className="mt-1">
                  Reports are never substituted with browser-only data. Any rows still visible are
                  the last successfully verified server result; reconnect and press Refresh for the
                  latest database values.
                </p>
              </section>
            )}

            {(serverReportError || cashierDetailError) && (
              <section className="rounded-xl border border-danger/30 bg-danger/10 p-4 text-sm text-danger">
                <p className="font-semibold">Report could not be verified</p>
                <p className="mt-1">
                  {cashierDetailError ?? serverReportError} No unverified or older result is being
                  presented as the selected report. Press Refresh to try again.
                </p>
              </section>
            )}

            {activeView === 'overview' && (
              <div className="grid grid-cols-1 gap-5 xl:grid-cols-[1fr_380px]">
                <ReportTable
                  title="Recent sales movement"
                  subtitle={`${data.pendingSync} update${data.pendingSync === 1 ? '' : 's'} waiting to be sent`}
                  headers={['Receipt', 'Customer', 'Payment', 'Status', 'Collected', 'Credit Due']}
                  empty="No sales recorded yet."
                  rows={displaySalesRows
                    .slice(0, 12)
                    .map((sale) => [
                      sale.transactionId,
                      sale.customerName ?? 'Walk-in Customer',
                      paymentMethodLabel(
                        sale.paymentMethod,
                        sale.paymentBreakdown,
                        settings.currency
                      ),
                      salePaymentStatus(sale),
                      formatMoney(saleCollectedAmount(sale), settings.currency),
                      formatMoney(saleDueAmount(sale), settings.currency),
                    ])}
                />
                <ReportPanel title="Payment mix">
                  <div className="space-y-4">
                    {displayPaymentRows.map((item) => (
                      <MetricBar
                        key={item.method}
                        label={`${paymentMethodLabel(item.method)} (${item.count})`}
                        value={
                          item.receivable > 0
                            ? `${formatMoney(item.receivable, settings.currency)} due`
                            : formatMoney(
                                item.collected +
                                  ('creditCollected' in item ? Number(item.creditCollected) : 0),
                                settings.currency
                              )
                        }
                        percent={
                          ((item.total +
                            ('creditCollected' in item ? Number(item.creditCollected) : 0)) /
                            maxPayment) *
                          100
                        }
                      />
                    ))}
                  </div>
                </ReportPanel>
              </div>
            )}

            {activeView === 'sales' && (
              <ReportTable
                title="Sales report"
                subtitle="Completed transactions split into collected sales and customer credit"
                headers={[
                  'Receipt',
                  'Date',
                  'Customer',
                  'Cashier',
                  'Items',
                  'Payment',
                  'Status',
                  'Subtotal',
                  'Discount',
                  'Tax',
                  'Total',
                  'Collected',
                  'Credit Due',
                  'Sync',
                ]}
                empty="No sales recorded yet."
                rows={displaySalesRows.map((sale) => [
                  sale.transactionId,
                  formatReportTimestamp(sale.timestamp),
                  sale.customerName ?? 'Walk-in Customer',
                  sale.cashier,
                  sale.items.reduce((sum, item) => sum + item.quantity, 0).toString(),
                  paymentMethodLabel(sale.paymentMethod, sale.paymentBreakdown, settings.currency),
                  salePaymentStatus(sale),
                  formatMoney(sale.subtotal, settings.currency),
                  formatMoney(sale.discountTotal, settings.currency),
                  formatMoney(sale.taxAmount, settings.currency),
                  formatMoney(sale.grandTotal, settings.currency),
                  formatMoney(saleCollectedAmount(sale), settings.currency),
                  formatMoney(saleDueAmount(sale), settings.currency),
                  sale.syncStatus,
                ])}
              />
            )}

            {activeView === 'credit-sales' && (
              <ReportTable
                title="Credit sales"
                subtitle="Unpaid customer credit for the selected period"
                headers={[
                  'Receipt',
                  'Date',
                  'Customer',
                  'Items',
                  'Total',
                  'Paid',
                  'Amount Due',
                  'Status',
                  'Cashier',
                  'Sync',
                ]}
                empty="No credit sales recorded for this period."
                rows={displayCreditSalesRows.map((sale) => [
                  sale.transactionId,
                  new Date(sale.timestamp).toLocaleString(),
                  sale.customerName ?? 'Walk-in Customer',
                  sale.items.reduce((sum, item) => sum + item.quantity, 0).toString(),
                  formatMoney(sale.grandTotal, settings.currency),
                  formatMoney(Number(sale.amountPaid ?? 0), settings.currency),
                  formatMoney(Number(sale.amountDue ?? sale.grandTotal), settings.currency),
                  salePaymentStatus(sale),
                  sale.cashier,
                  sale.syncStatus,
                ])}
              />
            )}

            {activeView === 'profit' && (
              <div className="grid grid-cols-1 gap-5 xl:grid-cols-[380px_1fr]">
                <ReportPanel title="Profit bridge">
                  <div className="space-y-3">
                    <SummaryLine
                      label="Sales revenue (excluding VAT)"
                      value={formatMoney(data.revenue - data.vatCollected, settings.currency)}
                    />
                    <SummaryLine
                      label="Credit due"
                      value={formatMoney(data.receivables, settings.currency)}
                    />
                    <SummaryLine
                      label="Cost of goods"
                      value={`-${formatMoney(data.cogs, settings.currency)}`}
                    />
                    <SummaryLine
                      label="Gross profit"
                      value={formatMoney(data.grossProfit, settings.currency)}
                      strong
                    />
                    <SummaryLine
                      label="Expenses"
                      value={`-${formatMoney(data.expenseTotal, settings.currency)}`}
                    />
                    <SummaryLine
                      label="Net profit"
                      value={formatMoney(data.netProfit, settings.currency)}
                      strong
                    />
                  </div>
                </ReportPanel>
                <ReportTable
                  title="Product profit"
                  subtitle="Profit contribution by sold product"
                  headers={['Product', 'Stock units', 'Revenue excl. VAT', 'Profit', 'Margin']}
                  empty="No product profit yet."
                  rows={displayProductRows.map((product) => [
                    product.name,
                    product.qty.toString(),
                    formatMoney(product.revenue, settings.currency),
                    formatMoney(product.profit, settings.currency),
                    product.revenue > 0
                      ? `${Math.round((product.profit / product.revenue) * 100)}%`
                      : '0%',
                  ])}
                />
              </div>
            )}

            {activeView === 'expenses' && (
              <div className="grid grid-cols-1 gap-5 xl:grid-cols-[380px_1fr]">
                <ReportPanel title="Expense categories">
                  <div className="space-y-4">
                    {data.expensesByCategory.length === 0 ? (
                      <p className="py-6 text-center text-sm text-muted-foreground">
                        No expenses recorded yet.
                      </p>
                    ) : (
                      data.expensesByCategory.map(([category, amount]) => (
                        <MetricBar
                          key={category}
                          label={category}
                          value={formatMoney(amount, settings.currency)}
                          percent={(amount / maxExpense) * 100}
                          color="bg-danger"
                        />
                      ))
                    )}
                  </div>
                </ReportPanel>
                <ReportTable
                  title="Expense ledger"
                  subtitle="Recorded operating costs"
                  headers={['Expense', 'Category', 'Date', 'Method', 'Recorded By', 'Amount']}
                  empty="No expenses recorded yet."
                  rows={displayExpenseRows.map((expense) => [
                    expense.title,
                    expense.category,
                    expense.incurredAt,
                    expense.paymentMethod.replace('-', ' '),
                    expense.recordedBy,
                    formatMoney(expense.amount, settings.currency),
                  ])}
                />
              </div>
            )}

            {activeView === 'inventory' && (
              <ReportTable
                title="Inventory report"
                subtitle={`${formatMoney(data.stockCostValue, settings.currency)} cost value · ${formatMoney(data.stockRetailValue, settings.currency)} retail value`}
                headers={['Product', 'SKU', 'Category', 'Qty', 'Cost', 'Price']}
                empty="No inventory records."
                rows={displayInventoryRows.map((item) => [
                  item.name,
                  item.sku,
                  item.category,
                  item.currentQty.toString(),
                  formatMoney(item.unitCost, settings.currency),
                  formatMoney(item.sellingPrice, settings.currency),
                ])}
              />
            )}

            {activeView === 'stock-ledger' && (
              <ReportTable
                title="Stock movement ledger"
                subtitle="Authoritative stock deductions and adjustments recorded by the server"
                headers={[
                  'Date',
                  'Product',
                  'SKU',
                  'Batch',
                  'Type',
                  'Ref',
                  'Before',
                  'Delta',
                  'After',
                  'Value Before',
                  'Value After',
                  'Reason',
                  'By',
                  'Sync',
                ]}
                empty="No stock movement records yet."
                rows={displayStockMovementRows.map((movement) => [
                  new Date(movement.createdAt).toLocaleString(),
                  movement.productName,
                  movement.sku,
                  movement.batchLot,
                  movement.type,
                  movement.referenceLabel,
                  movement.quantityBefore.toString(),
                  movement.quantityDelta.toString(),
                  movement.quantityAfter.toString(),
                  movement.valueBefore === undefined
                    ? '—'
                    : formatMoney(movement.valueBefore, settings.currency),
                  movement.valueAfter === undefined
                    ? '—'
                    : formatMoney(movement.valueAfter, settings.currency),
                  movement.reason,
                  movement.createdBy,
                  movement.syncStatus,
                ])}
              />
            )}

            {activeView === 'sales-stock-balance' && (
              <>
                <section className="grid grid-cols-1 gap-3 rounded-xl border border-border bg-white p-4 shadow-card sm:grid-cols-2">
                  <label className="space-y-1">
                    <span className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
                      Filter by product or SKU
                    </span>
                    <input
                      value={stockReportProductFilter}
                      onChange={(event) => setStockReportProductFilter(event.target.value)}
                      placeholder="All products"
                      className="h-10 w-full rounded-md border border-border bg-white px-3 text-sm"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
                      Filter by customer
                    </span>
                    <input
                      value={stockReportCustomerFilter}
                      onChange={(event) => setStockReportCustomerFilter(event.target.value)}
                      placeholder="All customers"
                      className="h-10 w-full rounded-md border border-border bg-white px-3 text-sm"
                    />
                  </label>
                </section>
                <SalesStockBalanceReport
                  rows={filteredSalesStockBalanceRows}
                  loading={serverReportsLoading}
                  filtered={Boolean(
                    stockReportProductFilter.trim() || stockReportCustomerFilter.trim()
                  )}
                />
              </>
            )}

            {activeView === 'warehouse-ledger' && (
              <ReportTable
                title="Warehouse movement report"
                subtitle="Authoritative warehouse receipts, releases, transfer acceptance, rejections, processing, and adjustments"
                headers={[
                  'Event date',
                  'Date received',
                  'Event',
                  'Product',
                  'SKU',
                  'Change',
                  'Balance',
                  'Location',
                  'Reference',
                  'Performed by',
                  'Reason',
                ]}
                empty="No warehouse movements match the selected filters."
                rows={displayWarehouseRows.map((entry) => [
                  new Date(entry.createdAt).toLocaleString(),
                  entry.receivedDate || '—',
                  entry.type.replaceAll('-', ' '),
                  entry.productName,
                  entry.sku,
                  entry.type === 'processing-loss'
                    ? `Recorded: ${String(entry.metadata?.lossQuantity ?? 0)} ${String(entry.metadata?.lossUnit ?? entry.unit)}`
                    : entry.type === 'processing-offcut'
                      ? `Recorded: ${String(entry.metadata?.offcutQuantity ?? 0)} ${String(entry.metadata?.offcutUnit ?? entry.unit)}`
                      : `${entry.quantityDelta > 0 ? '+' : ''}${entry.quantityDelta} ${entry.unit}`,
                  `${entry.balanceAfter} ${entry.unit}`,
                  warehouseLocations.find((location) => location.id === entry.locationId)?.name ??
                    entry.locationId,
                  entry.referenceId,
                  `${entry.performedBy} (${entry.performedByRole})`,
                  entry.reason,
                ])}
              />
            )}

            {activeView === 'customers' && (
              <ReportTable
                title="Customer report"
                subtitle="Customer spend, loyalty points, and credit exposure"
                headers={[
                  'Customer',
                  'Phone',
                  'Email',
                  'Address',
                  'Loyalty',
                  'Credit Limit',
                  'Credit Due',
                  'Total Spend',
                ]}
                empty="No customer records."
                rows={displayCustomerRows.map((customer) => [
                  customer.name,
                  customer.phone || '-',
                  customer.email || '-',
                  customer.address || '-',
                  customer.loyaltyPoints.toString(),
                  formatMoney(customer.creditLimit, settings.currency),
                  formatMoney(customer.creditDue, settings.currency),
                  formatMoney(customer.totalSpend, settings.currency),
                ])}
              />
            )}

            {activeView === 'sales-by-cashier' && cashierId === 'all' && (
              <ReportTable
                title="Cashier summary"
                subtitle="Select a cashier above to inspect the itemized statement."
                headers={['Cashier', 'Transactions', 'Revenue', 'Profit']}
                empty={
                  serverReportError
                    ? 'The cashier report is unavailable because the server request failed.'
                    : 'No cashier sales recorded in this period.'
                }
                rows={displayCashierRows
                  .slice()
                  .sort((left, right) => right.revenue - left.revenue)
                  .map((row) => [
                    row.cashier,
                    row.transactions.toString(),
                    formatMoney(row.revenue, settings.currency),
                    formatMoney(row.profit, settings.currency),
                  ])}
              />
            )}
            {activeView === 'sales-by-cashier' && (
              <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
                {[
                  ['Total Sales', cashierTenderSummary.total],
                  ['Cash', cashierTenderSummary.cash],
                  ['Card', cashierTenderSummary.card],
                  ['Bank Transfer', cashierTenderSummary.transfer],
                  ['Other / Credit', cashierOtherTender],
                ].map(([label, amount]) => (
                  <article
                    key={String(label)}
                    className="rounded-xl border border-border bg-white p-4 shadow-card"
                  >
                    <p className="text-xs font-bold uppercase text-muted-foreground">{label}</p>
                    <p className="mt-2 text-2xl font-bold font-tabular">
                      {cashierSummaryLoading
                        ? 'Loading…'
                        : cashierSummaryError
                          ? 'Unavailable'
                          : formatMoney(Number(amount), settings.currency)}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {cashierId === 'all'
                        ? 'All cashiers in the selected period'
                        : 'Exact selected cashier and period'}
                    </p>
                  </article>
                ))}
              </section>
            )}
            {activeView === 'sales-by-cashier' && cashierId !== 'all' && (
              <ReportTable
                title={`Itemized sales — ${selectedCashierName ?? 'Cashier'}`}
                subtitle="Every item sold in the selected period; returned/refunded sales are excluded from completed sales."
                headers={['Date', 'Receipt', 'Item', 'Qty', 'Unit Price', 'Line Total', 'Payment']}
                empty={
                  cashierDetailError
                    ? 'The cashier report is unavailable because the server request failed.'
                    : cashierDetailLoading
                      ? 'Loading this cashier’s sales from the database…'
                      : cashierEmptyMessage
                }
                rows={cashierDetailItemRows.map(({ sale, item, isFirstReceiptRow }) => [
                  formatReportTimestamp(sale.timestamp),
                  sale.transactionId,
                  item.name,
                  item.quantity.toString(),
                  formatMoney(item.unitPrice, settings.currency),
                  formatMoney(item.lineTotal, settings.currency),
                  isFirstReceiptRow
                    ? paymentMethodLabel(
                        sale.paymentMethod,
                        sale.paymentBreakdown,
                        settings.currency
                      )
                    : '—',
                ])}
              />
            )}

            {activeView === 'sales-by-product' && (
              <div className="space-y-5">
                <section className="rounded-xl border border-border bg-white p-4 shadow-card sm:p-5">
                  <div className="flex flex-col gap-1">
                    <p className="text-sm font-bold text-foreground">Product history</p>
                    <p className="text-xs text-muted-foreground">
                      Search by product name, SKU, or barcode, or scan a barcode to view the
                      product&apos;s sales and stock history.
                    </p>
                  </div>
                  <form
                    className="relative mt-4 flex flex-col gap-2 sm:flex-row"
                    onSubmit={(event) => {
                      event.preventDefault();
                      void lookupProductForReport();
                    }}
                  >
                    <div className="relative min-w-0 flex-1">
                      <Search
                        size={16}
                        className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
                      />
                      <input
                        value={productSearch}
                        onChange={(event) => {
                          const value = event.target.value;
                          setProductSearch(value);
                          if (value.trim().length < 2) setProductSearchResults([]);
                        }}
                        placeholder="Search product, SKU, or barcode"
                        className="h-11 w-full rounded-lg border border-border bg-background pl-9 pr-3 text-sm text-foreground shadow-sm outline-none transition-colors placeholder:text-muted-foreground/70 focus:border-primary focus:ring-2 focus:ring-primary/20"
                        aria-label="Search product for history report"
                      />
                      {(productSearchLoading || productLookupLoading) && (
                        <Loader2
                          size={16}
                          className="absolute right-3 top-1/2 -translate-y-1/2 animate-spin text-primary"
                        />
                      )}
                      {productSearchResults.length > 0 && (
                        <div className="absolute left-0 right-0 top-full z-20 mt-1 overflow-hidden rounded-lg border border-border bg-card shadow-modal">
                          {productSearchResults.map((product) => (
                            <button
                              key={product.id}
                              type="button"
                              onClick={() => selectProductForReport(product)}
                              className="flex w-full items-start justify-between gap-3 border-b border-border px-3 py-2.5 text-left last:border-b-0 hover:bg-muted"
                            >
                              <span className="min-w-0">
                                <span className="block truncate text-sm font-semibold text-foreground">
                                  {product.name}
                                </span>
                                <span className="block truncate text-xs text-muted-foreground">
                                  {product.sku}
                                  {product.barcode ? ` · ${product.barcode}` : ''}
                                </span>
                              </span>
                              <span className="shrink-0 text-xs text-muted-foreground">
                                Stock {product.currentQty}
                              </span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    <button
                      type="submit"
                      disabled={productLookupLoading}
                      className="inline-flex h-11 items-center justify-center gap-2 rounded-lg bg-primary px-4 text-sm font-semibold text-white transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      <ScanLine size={16} />
                      Find product
                    </button>
                  </form>
                  {selectedProduct && (
                    <div className="mt-4 flex flex-col gap-3 rounded-lg border border-primary/20 bg-primary/5 p-3 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-foreground">
                          {selectedProduct.name}
                        </p>
                        <p className="mt-0.5 truncate text-xs text-muted-foreground">
                          SKU {selectedProduct.sku}
                          {selectedProduct.barcode ? ` · Barcode ${selectedProduct.barcode}` : ''}
                          {' · '}Current stock {selectedProduct.currentQty}
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedProduct(null);
                          setProductSearch('');
                          setProductSearchResults([]);
                        }}
                        className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-md border border-border bg-background px-3 text-xs font-semibold text-muted-foreground hover:bg-muted hover:text-foreground"
                      >
                        <span>Clear product</span>
                      </button>
                    </div>
                  )}
                </section>

                {!selectedProduct ? (
                  <section className="rounded-xl border border-dashed border-border bg-muted/20 p-8 text-center">
                    <Package size={28} className="mx-auto text-muted-foreground/60" />
                    <p className="mt-3 text-sm font-semibold text-foreground">
                      Select a product to begin
                    </p>
                    <p className="mx-auto mt-1 max-w-md text-xs text-muted-foreground">
                      The report will show every sale, cashier, payment breakdown, and stock
                      movement for the selected product.
                    </p>
                  </section>
                ) : (
                  <>
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-end">
                      <span className="text-xs font-semibold text-muted-foreground">
                        Sales history order
                      </span>
                      <NiceSelect
                        value={productHistorySort}
                        onChange={(value) => setProductHistorySort(value as 'newest' | 'oldest')}
                        className="w-full sm:w-44"
                        options={[
                          { value: 'newest', label: 'Newest first' },
                          { value: 'oldest', label: 'Oldest first' },
                        ]}
                      />
                    </div>
                    <section className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                      {[
                        [
                          'Stock units sold',
                          sortedProductHistoryRows
                            .reduce((sum, row) => sum + row.quantity * row.unitsPerSale, 0)
                            .toString(),
                        ],
                        [
                          'Sales revenue',
                          formatMoney(
                            sortedProductHistoryRows.reduce((sum, row) => sum + row.netRevenue, 0),
                            settings.currency
                          ),
                        ],
                        [
                          'Transactions',
                          new Set(
                            sortedProductHistoryRows.map((row) => row.saleId)
                          ).size.toString(),
                        ],
                        ['Current stock', selectedProduct.currentQty.toString()],
                      ].map(([label, value]) => (
                        <div
                          key={label}
                          className="rounded-xl border border-border bg-white p-4 shadow-card"
                        >
                          <p className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground">
                            {label}
                          </p>
                          <p className="mt-1 text-xl font-bold tabular-nums text-foreground">
                            {value}
                          </p>
                        </div>
                      ))}
                    </section>
                    <ReportTable
                      title={`${selectedProduct.name} sales history`}
                      subtitle="Completed sales containing this product, within the selected reporting period"
                      headers={[
                        'Date',
                        'Receipt',
                        'Cashier',
                        'Customer',
                        'Qty sold',
                        'Unit price',
                        'Discount',
                        'Line total',
                        'Sale total',
                        'Payment',
                      ]}
                      empty="No completed sales for this product in the selected period."
                      rows={sortedProductHistoryRows.map((row) => [
                        formatReportTimestamp(row.timestamp),
                        row.transactionId,
                        row.cashier,
                        row.customerName || 'Walk-in Customer',
                        `${row.quantity} ${row.saleUnit}`,
                        formatMoney(row.unitPrice, settings.currency),
                        `${row.discount.toFixed(2)}%`,
                        formatMoney(row.lineTotal, settings.currency),
                        formatMoney(row.saleTotal, settings.currency),
                        paymentMethodLabel(
                          row.paymentMethod,
                          row.paymentBreakdown,
                          settings.currency
                        ),
                      ])}
                    />
                    <ReportTable
                      title={`${selectedProduct.name} stock ledger`}
                      subtitle="Stock changes recorded for this product, including sales and adjustments"
                      headers={[
                        'Date',
                        'Type',
                        'Reference',
                        'Quantity change',
                        'Balance after',
                        'Reason',
                        'By',
                      ]}
                      empty="No stock movements for this product in the selected period."
                      rows={displayProductLedgerRows.map((movement) => [
                        formatReportTimestamp(movement.createdAt),
                        movement.type,
                        movement.referenceLabel,
                        movement.quantityDelta.toString(),
                        movement.quantityAfter.toString(),
                        movement.reason,
                        movement.createdBy,
                      ])}
                    />
                  </>
                )}
              </div>
            )}

            {activeView === 'sales-by-category' && (
              <ReportTable
                title="Sales by category"
                subtitle="Completed sale transactions and revenue excluding VAT"
                headers={['Category', 'Transactions', 'Revenue excluding VAT']}
                empty="No category sales recorded yet."
                rows={displayCategoryRows.map((row) => [
                  row.category,
                  row.transactions.toString(),
                  formatMoney(row.revenue, settings.currency),
                ])}
              />
            )}

            {activeView === 'payment-methods' && (
              <ReportTable
                title="Payment methods"
                subtitle="Tender totals by payment method, with customer credit separated as receivable"
                headers={['Method', 'Transactions', 'Collected', 'Credit Due', 'Total']}
                empty="No payments recorded yet."
                rows={displayPaymentRows.map((item) => [
                  paymentMethodLabel(item.method),
                  item.count.toString(),
                  formatMoney(
                    item.collected + ('creditCollected' in item ? Number(item.creditCollected) : 0),
                    settings.currency
                  ),
                  formatMoney(item.receivable, settings.currency),
                  formatMoney(item.total, settings.currency),
                ])}
              />
            )}

            {activeView === 'low-stock' && (
              <ReportTable
                title="Low stock report"
                subtitle="Products at or below reorder level"
                headers={['Product', 'SKU', 'Qty', 'Reorder', 'Status']}
                empty="No low-stock products."
                rows={displayInventoryRows
                  .filter((item) => item.currentQty <= item.reorderLevel)
                  .map((item) => [
                    item.name,
                    item.sku,
                    item.currentQty.toString(),
                    item.reorderLevel.toString(),
                    item.stockStatus,
                  ])}
              />
            )}

            {activeView === 'expiring' && (
              <ReportTable
                title="Expiring products"
                subtitle="Products marked as expiring soon"
                headers={['Product', 'SKU', 'Batch', 'Expiry', 'Qty']}
                empty="No expiring products."
                rows={displayInventoryRows
                  .filter((item) =>
                    isExpiringSoon(
                      item.expiryDate,
                      Math.max(0, Number(settings.expiryAlertDays) || 30)
                    )
                  )
                  .map((item) => [
                    item.name,
                    item.sku,
                    item.batchLot,
                    item.expiryDate,
                    item.currentQty.toString(),
                  ])}
              />
            )}

            {activeView === 'expired' && (
              <ReportTable
                title="Expired products"
                subtitle="Products blocked from sale because expiry date has passed"
                headers={['Product', 'SKU', 'Batch', 'Expiry', 'Qty']}
                empty="No expired products."
                rows={displayInventoryRows
                  .filter((item) => isExpired(item.expiryDate))
                  .map((item) => [
                    item.name,
                    item.sku,
                    item.batchLot,
                    item.expiryDate,
                    item.currentQty.toString(),
                  ])}
              />
            )}

            {activeView === 'suppliers' && (
              <ReportTable
                title="Supplier report"
                subtitle="Supplier records and balances"
                headers={['Supplier', 'Contact', 'Phone', 'Terms', 'Balance']}
                empty="No suppliers recorded yet."
                rows={displayVendorRows.map((vendor) => [
                  vendor.name,
                  vendor.contactName,
                  vendor.phone,
                  vendor.paymentTerms,
                  formatMoney(vendor.outstandingBalance, settings.currency),
                ])}
              />
            )}

            {activeView === 'vat' && (
              <>
                <section className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  {[
                    [
                      'Total Output VAT Collected',
                      totalOutputVat,
                      'VAT collected on completed taxable sales in this period.',
                    ],
                    [
                      'Total Input VAT Paid',
                      totalInputVat,
                      'Recorded VAT paid to vendors in this period.',
                    ],
                    [
                      'Total VAT Amount Remittable',
                      vatRemittable,
                      inputVatCredit > 0
                        ? `${formatMoney(inputVatCredit, settings.currency)} input VAT credit remains.`
                        : 'Output VAT less input VAT for this period.',
                    ],
                  ].map(([label, amount, subtitle]) => (
                    <article
                      key={String(label)}
                      className="rounded-xl border border-border bg-white p-4 shadow-card"
                    >
                      <p className="text-xs font-bold uppercase text-muted-foreground">{label}</p>
                      <p className="mt-2 text-2xl font-bold font-tabular">
                        {serverReportsLoading
                          ? 'Loading…'
                          : serverReportError
                            ? 'Unavailable'
                            : formatMoney(Number(amount), settings.currency)}
                      </p>
                      <p className="mt-1 text-xs text-muted-foreground">{subtitle}</p>
                    </article>
                  ))}
                </section>
                <ReportTable
                  title="VAT reconciliation"
                  subtitle="Output VAT less recorded input VAT determines the amount remittable for the selected period."
                  headers={['Type', 'Reference', 'Date', 'Item / Vendor', 'VAT Amount', 'Tax Base']}
                  empty="No VAT collected or paid in this period."
                  rows={vatReconciliationRows.map((row): string[] => [
                    row.type,
                    row.reference,
                    row.date,
                    row.subject,
                    formatMoney(row.vat, settings.currency),
                    formatMoney(row.taxBase, settings.currency),
                  ])}
                />
              </>
            )}

            {activeView === 'discounts' && (
              <ReportTable
                title="Discount report"
                subtitle="Discounts applied to completed sales"
                headers={['Receipt', 'Customer', 'Discount', 'Total']}
                empty="No discounts recorded yet."
                rows={displaySalesRows
                  .filter((sale) => sale.discountTotal > 0)
                  .map((sale) => [
                    sale.transactionId,
                    sale.customerName ?? 'Walk-in Customer',
                    formatMoney(sale.discountTotal, settings.currency),
                    formatMoney(sale.grandTotal, settings.currency),
                  ])}
              />
            )}

            {activeView === 'refunds' && (
              <ReportTable
                title="Refund report"
                subtitle="Refunded sales"
                headers={['Receipt', 'Customer', 'Date', 'Total']}
                empty="No refunds recorded yet."
                rows={displayRefundRows.map((sale) => [
                  sale.transactionId,
                  sale.customerName ?? 'Walk-in Customer',
                  new Date(sale.timestamp).toLocaleString(),
                  formatMoney(sale.grandTotal, settings.currency),
                ])}
              />
            )}

            {activeView === 'voided' && (
              <ReportTable
                title="Voided sales report"
                subtitle="Voided transactions"
                headers={['Receipt', 'Customer', 'Date', 'Total']}
                empty="No voided sales recorded yet."
                rows={displayVoidedRows.map((sale) => [
                  sale.transactionId,
                  sale.customerName ?? 'Walk-in Customer',
                  new Date(sale.timestamp).toLocaleString(),
                  formatMoney(sale.grandTotal, settings.currency),
                ])}
              />
            )}

            {activeView === 'cashier-closing' && (
              <ReportTable
                title="Cashier closing report"
                subtitle="Server-recorded opening cash, completed sales, expected cash, counted cash, and variance for each shift."
                headers={[
                  'Business Date',
                  'Cashier',
                  'Status',
                  'Opening Cash',
                  'Total Sales',
                  'Cash Sales',
                  'Cash Payouts',
                  'Expected Cash',
                  'Closing Cash',
                  'Variance',
                ]}
                empty="No cashier shifts were recorded in this period."
                rows={displaySalesShiftRows.map((shift) => [
                  shift.businessDate,
                  shift.userName,
                  shift.status === 'closed' ? 'Closed' : 'Open',
                  formatMoney(shift.openingCash, settings.currency),
                  formatMoney(shift.totalSales, settings.currency),
                  formatMoney(shift.cashSales, settings.currency),
                  formatMoney(shift.payoutTotal ?? 0, settings.currency),
                  formatMoney(shift.expectedCash, settings.currency),
                  shift.closingCash === undefined
                    ? '—'
                    : formatMoney(shift.closingCash, settings.currency),
                  shift.cashVariance === undefined
                    ? '—'
                    : formatMoney(shift.cashVariance, settings.currency),
                ])}
              />
            )}

            {activeView === 'end-of-day' && (
              <ReportTable
                title="End-of-day report"
                subtitle="Sales, expenses, profit, and sync summary for the selected period"
                headers={['Metric', 'Value']}
                empty="No report data yet."
                rows={[
                  ['Sales Revenue', formatMoney(data.revenue, settings.currency)],
                  ['Credit Due', formatMoney(data.receivables, settings.currency)],
                  ['Gross Profit', formatMoney(data.grossProfit, settings.currency)],
                  ['Expenses', formatMoney(data.expenseTotal, settings.currency)],
                  ['Net Profit', formatMoney(data.netProfit, settings.currency)],
                  ['Pending Sync', data.pendingSync.toString()],
                ]}
              />
            )}

            {activeView === 'audit' && (
              <ReportTable
                title="Audit trail"
                subtitle="Authoritative server audit events"
                headers={['Created', 'Entity', 'Record', 'Action', 'Performed By', 'Operation']}
                empty="No audit events yet."
                rows={(hasServerRows('audit') ? serverReportRows.audit : []).map((item) => {
                  const row = item as {
                    createdAt?: string;
                    entityType?: string;
                    entityId?: string;
                    action?: string;
                    userId?: string;
                    userName?: string;
                    operationId?: string;
                  };
                  return [
                    row.createdAt ? new Date(row.createdAt).toLocaleString() : '-',
                    row.entityType ?? '-',
                    row.entityId ?? '-',
                    row.action ?? '-',
                    row.userName ?? row.userId ?? '-',
                    row.operationId ?? '-',
                  ];
                })}
              />
            )}
          </div>
        </PermissionGate>
      )}
    </AppLayout>
  );
}

function ReportsShellFallback() {
  return (
    <AppLayout title="Reports" subtitle="Sales, profit, expenses, inventory, customers">
      <div className="mx-auto max-w-screen-2xl space-y-5 p-4 sm:p-6">
        <section className="h-28 animate-pulse rounded-xl border border-border bg-white shadow-card" />
        <section className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
          {[1, 2, 3, 4].map((item) => (
            <div
              key={item}
              className="h-28 animate-pulse rounded-xl border border-border bg-white shadow-card"
            />
          ))}
        </section>
        <section className="h-96 animate-pulse rounded-xl border border-border bg-white shadow-card" />
      </div>
    </AppLayout>
  );
}

function ReportPanel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-border bg-white p-4 shadow-card">
      <p className="text-sm font-bold">{title}</p>
      <div className="mt-4">{children}</div>
    </section>
  );
}

function ReportTable({
  title,
  subtitle,
  headers,
  rows,
  empty,
  serverPagination,
}: {
  title: string;
  subtitle: string;
  headers: string[];
  rows: string[][];
  empty: string;
  serverPagination?: {
    page: number;
    hasMore: boolean;
    loading: boolean;
    onPrevious: () => void;
    onNext: () => void;
  };
}) {
  const [rowsPerPage] = useRowsPerPage();
  const [page, setPage] = useState(1);
  const totalPages = Math.max(1, Math.ceil(rows.length / rowsPerPage));
  const currentPage = Math.min(page, totalPages);
  const visibleRows = rows.slice((currentPage - 1) * rowsPerPage, currentPage * rowsPerPage);

  return (
    <section className="overflow-hidden rounded-xl border border-border bg-white shadow-card">
      <div className="border-b border-border px-4 py-3">
        <p className="text-sm font-bold">{title}</p>
        <p className="text-xs text-muted-foreground">{subtitle}</p>
      </div>
      <div className="space-y-2 p-3 sm:hidden">
        {visibleRows.length === 0 ? (
          <p className="px-2 py-8 text-center text-sm text-muted-foreground">{empty}</p>
        ) : (
          visibleRows.map((row, index) => (
            <article key={`${row[0]}-${index}`} className="rounded-lg border border-border p-3">
              {row.map((cell, cellIndex) => (
                <div
                  key={`${headers[cellIndex] ?? cellIndex}-${cellIndex}`}
                  className={`flex items-start justify-between gap-3 py-1.5 text-xs ${cellIndex === 0 ? 'border-b border-border pb-2 text-sm font-semibold' : ''}`}
                >
                  <span className="shrink-0 text-muted-foreground">
                    {headers[cellIndex] ?? `Field ${cellIndex + 1}`}
                  </span>
                  <span
                    className={`min-w-0 break-words text-right ${cellIndex === 0 ? 'font-semibold text-foreground' : 'text-foreground'}`}
                  >
                    {cell || '—'}
                  </span>
                </div>
              ))}
            </article>
          ))
        )}
      </div>
      <div className="hidden overflow-x-auto overscroll-x-contain scrollbar-thin sm:block">
        <table className="w-full min-w-[860px]">
          <thead className="bg-muted/40 text-left text-[11px] uppercase text-muted-foreground">
            <tr>
              {headers.map((header) => (
                <th
                  key={header}
                  className={`px-4 py-3 ${title === 'Inventory report' && header === 'Product' ? 'min-w-[280px]' : ''}`}
                >
                  {header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.length === 0 ? (
              <tr>
                <td
                  colSpan={headers.length}
                  className="px-4 py-12 text-center text-sm text-muted-foreground"
                >
                  {empty}
                </td>
              </tr>
            ) : (
              visibleRows.map((row, index) => (
                <tr key={`${row[0]}-${index}`} className="hover:bg-muted/30">
                  {row.map((cell, cellIndex) => (
                    <td
                      key={`${cell}-${cellIndex}`}
                      className={`px-4 py-3 text-sm ${cellIndex === 0 ? 'font-medium' : 'text-muted-foreground'} ${title === 'Inventory report' && cellIndex === 0 ? 'min-w-[280px] whitespace-normal' : ''} ${cellIndex >= row.length - 2 ? 'font-tabular' : ''}`}
                    >
                      {cell}
                    </td>
                  ))}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-muted/20 px-4 py-2">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <RowsPerPageSelect />
          <span>
            Showing {rows.length === 0 ? 0 : (currentPage - 1) * rowsPerPage + 1}-
            {Math.min(currentPage * rowsPerPage, rows.length)} of {rows.length}
          </span>
        </div>
        {serverPagination ? (
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={serverPagination.onPrevious}
              disabled={serverPagination.loading || serverPagination.page === 1}
              className="rounded px-2 py-1 text-xs disabled:opacity-40"
            >
              Previous
            </button>
            <span className="px-2 text-xs text-muted-foreground">Page {serverPagination.page}</span>
            <button
              type="button"
              onClick={serverPagination.onNext}
              disabled={serverPagination.loading || !serverPagination.hasMore}
              className="rounded px-2 py-1 text-xs disabled:opacity-40"
            >
              Next
            </button>
          </div>
        ) : (
          totalPages > 1 && (
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => setPage((current) => Math.max(1, current - 1))}
                disabled={currentPage === 1}
                className="rounded px-2 py-1 text-xs disabled:opacity-40"
              >
                Previous
              </button>
              <span className="px-2 text-xs text-muted-foreground">
                Page {currentPage} of {totalPages}
              </span>
              <button
                type="button"
                onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
                disabled={currentPage === totalPages}
                className="rounded px-2 py-1 text-xs disabled:opacity-40"
              >
                Next
              </button>
            </div>
          )
        )}
      </div>
    </section>
  );
}

function SalesStockBalanceReport({
  rows,
  loading,
  filtered,
}: {
  rows: SalesStockBalanceRow[];
  loading: boolean;
  filtered: boolean;
}) {
  const [rowsPerPage] = useRowsPerPage();
  const [page, setPage] = useState(1);
  const totalPages = Math.max(1, Math.ceil(rows.length / rowsPerPage));
  const currentPage = Math.min(page, totalPages);
  const visibleRows = rows.slice((currentPage - 1) * rowsPerPage, currentPage * rowsPerPage);
  const value = (stock: number | null, unit: string) =>
    stock === null ? 'Unavailable' : `${stock} ${unit}`;
  const emptyMessage = loading
    ? 'Loading sales and stock movements…'
    : filtered
      ? 'No sales matched the product or customer filters.'
      : 'No completed sales matched this date range.';

  return (
    <section className="overflow-hidden rounded-xl border border-border bg-white shadow-card">
      <div className="border-b border-border px-4 py-3">
        <p className="text-sm font-bold">Items sold and stock balance</p>
        <p className="text-xs text-muted-foreground">
          Day opening and closing include all recorded stock movements, so yesterday&apos;s closing
          carries into today&apos;s opening. Sale balances show stock immediately before and after
          each sale. Stock quantities use the product base unit. Daily balances are withheld when
          the movement history has gaps, missing values, ambiguous timestamps, or disagrees with
          current stock.
        </p>
      </div>
      <div className="hidden overflow-x-auto overscroll-x-contain scrollbar-thin sm:block">
        <table className="w-full min-w-[1120px]">
          <thead className="bg-muted/40 text-left text-[11px] uppercase text-muted-foreground">
            <tr>
              {[
                'Date (WAT)',
                'Receipt',
                'Product',
                'Customer',
                'Qty Sold',
                'Stock Units',
                'Ledger Check',
                'Day Opening',
                'Before Sale',
                'After Sale',
                'Day Closing',
                'Cashier',
              ].map((header) => (
                <th key={header} className="whitespace-nowrap px-4 py-3">
                  {header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {visibleRows.length === 0 ? (
              <tr>
                <td colSpan={12} className="px-4 py-12 text-center text-sm text-muted-foreground">
                  {emptyMessage}
                </td>
              </tr>
            ) : (
              visibleRows.map((row, index) => (
                <tr
                  key={`${row.saleId}-${row.inventoryItemId}-${index}`}
                  className="hover:bg-muted/30"
                >
                  <td className="whitespace-nowrap px-4 py-3 text-sm">
                    {formatReportTimestamp(row.timestamp)}
                  </td>
                  <td className="px-4 py-3 text-sm">{row.transactionId}</td>
                  <td className="px-4 py-3 text-sm">
                    <span className="font-medium">{row.productName}</span>
                    <span className="ml-2 text-xs text-muted-foreground">{row.sku}</span>
                  </td>
                  <td className="px-4 py-3 text-sm">{row.customerName || 'Walk-in Customer'}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-sm">
                    {row.quantity} {row.saleUnit}
                  </td>
                  <td className="px-4 py-3 text-sm">{value(row.stockUnitsSold, row.stockUnit)}</td>
                  <td className="px-4 py-3 text-sm">
                    {row.stockHistoryStatus === 'recorded'
                      ? 'Recorded'
                      : row.stockHistoryStatus === 'missing'
                        ? 'Unavailable'
                        : 'Check required'}
                  </td>
                  <td className="px-4 py-3 text-sm">
                    {value(row.openingStockForDay, row.stockUnit)}
                  </td>
                  <td className="px-4 py-3 text-sm">
                    {value(row.openingStockBeforeSale, row.stockUnit)}
                  </td>
                  <td className="px-4 py-3 text-sm">
                    {value(row.closingStockAfterSale, row.stockUnit)}
                  </td>
                  <td className="px-4 py-3 text-sm">
                    {value(row.closingStockForDay, row.stockUnit)}
                  </td>
                  <td className="px-4 py-3 text-sm">{row.cashier || '—'}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
      <div className="space-y-3 p-3 sm:hidden">
        {visibleRows.length === 0 ? (
          <p className="px-2 py-8 text-center text-sm text-muted-foreground">{emptyMessage}</p>
        ) : (
          visibleRows.map((row, index) => (
            <article
              key={`${row.saleId}-${row.inventoryItemId}-${index}`}
              className="rounded-lg border border-border p-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h3 className="truncate text-sm font-semibold">{row.productName}</h3>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {row.sku || 'No SKU'} · {row.transactionId}
                  </p>
                </div>
                <span className="shrink-0 rounded-md bg-muted px-2 py-1 text-xs font-semibold">
                  {row.quantity} {row.saleUnit}
                </span>
              </div>
              <p className="mt-2 text-xs text-muted-foreground">
                {formatReportTimestamp(row.timestamp)} · {row.customerName || 'Walk-in Customer'}
              </p>
              <dl className="mt-3 grid grid-cols-2 gap-2 text-xs">
                <div className="rounded-md bg-muted/40 p-2">
                  <dt className="text-muted-foreground">Day opening</dt>
                  <dd className="mt-0.5 font-semibold">
                    {value(row.openingStockForDay, row.stockUnit)}
                  </dd>
                </div>
                <div className="rounded-md bg-muted/40 p-2">
                  <dt className="text-muted-foreground">Day closing</dt>
                  <dd className="mt-0.5 font-semibold">
                    {value(row.closingStockForDay, row.stockUnit)}
                  </dd>
                </div>
                <div className="rounded-md bg-muted/40 p-2">
                  <dt className="text-muted-foreground">Before sale</dt>
                  <dd className="mt-0.5 font-semibold">
                    {value(row.openingStockBeforeSale, row.stockUnit)}
                  </dd>
                </div>
                <div className="rounded-md bg-muted/40 p-2">
                  <dt className="text-muted-foreground">After sale</dt>
                  <dd className="mt-0.5 font-semibold">
                    {value(row.closingStockAfterSale, row.stockUnit)}
                  </dd>
                </div>
                <div className="rounded-md bg-muted/40 p-2">
                  <dt className="text-muted-foreground">Stock units deducted</dt>
                  <dd className="mt-0.5 font-semibold">
                    {value(row.stockUnitsSold, row.stockUnit)}
                  </dd>
                </div>
                <div className="rounded-md bg-muted/40 p-2">
                  <dt className="text-muted-foreground">Sale stock record</dt>
                  <dd className="mt-0.5 font-semibold">
                    {row.stockHistoryStatus === 'recorded'
                      ? 'Recorded'
                      : row.stockHistoryStatus === 'missing'
                        ? 'Unavailable'
                        : 'Check required'}
                  </dd>
                </div>
                <div className="rounded-md bg-muted/40 p-2">
                  <dt className="text-muted-foreground">Cashier</dt>
                  <dd className="mt-0.5 truncate font-semibold">{row.cashier || '—'}</dd>
                </div>
              </dl>
            </article>
          ))
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-muted/20 px-4 py-2">
        <div className="flex items-center gap-2 text-xs text-muted-foreground">
          <RowsPerPageSelect />
          <span>
            Showing {rows.length === 0 ? 0 : (currentPage - 1) * rowsPerPage + 1}-
            {Math.min(currentPage * rowsPerPage, rows.length)} of {rows.length}
          </span>
        </div>
        {totalPages > 1 && (
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setPage((current) => Math.max(1, current - 1))}
              disabled={currentPage === 1}
              className="rounded px-2 py-1 text-xs disabled:opacity-40"
            >
              Previous
            </button>
            <span className="px-2 text-xs text-muted-foreground">
              Page {currentPage} of {totalPages}
            </span>
            <button
              type="button"
              onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
              disabled={currentPage === totalPages}
              className="rounded px-2 py-1 text-xs disabled:opacity-40"
            >
              Next
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

function MetricBar({
  label,
  value,
  percent,
  color = 'bg-primary',
}: {
  label: string;
  value: string;
  percent: number;
  color?: string;
}) {
  return (
    <div>
      <div className="mb-1 flex justify-between gap-3 text-sm">
        <span className="capitalize text-muted-foreground">{label}</span>
        <span className="font-semibold font-tabular">{value}</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-muted">
        <div
          className={`h-full rounded-full ${color}`}
          style={{ width: `${Math.max(4, percent)}%` }}
        />
      </div>
    </div>
  );
}

function SummaryLine({
  label,
  value,
  strong = false,
}: {
  label: string;
  value: string;
  strong?: boolean;
}) {
  return (
    <div
      className={`flex justify-between gap-3 rounded-md px-3 py-2 ${strong ? 'bg-primary/10 text-primary' : 'bg-muted/50'}`}
    >
      <span className="text-sm font-medium">{label}</span>
      <span className="text-sm font-bold font-tabular">{value}</span>
    </div>
  );
}
