'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarDays, Clock3, Printer, RefreshCw, ShoppingBag } from 'lucide-react';
import AppLayout from '@/components/AppLayout';
import PermissionGate from '@/components/PermissionGate';
import NiceSelect from '@/components/ui/NiceSelect';
import DatePicker from '@/components/ui/DatePicker';
import ReceiptModal from '@/app/components/ReceiptModal';
import { usePosStore } from '@/lib/pos/PosStoreProvider';
import type { SaleTransaction } from '@/lib/pos/types';
import { formatMoney } from '@/lib/pos/money';
import { toast } from 'sonner';

const inputClass =
  'ui-control w-full px-3 text-sm text-foreground';
type SortMode = 'newest' | 'oldest' | 'highest' | 'lowest';
type SalesSummary = {
  total: number;
  collected: number;
  creditDue: number;
  cash: number;
  card: number;
  transfer: number;
  other: number;
};

const emptySummary: SalesSummary = {
  total: 0,
  collected: 0,
  creditDue: 0,
  cash: 0,
  card: 0,
  transfer: 0,
  other: 0,
};
const dateText = (value: string) =>
  new Date(value).toLocaleDateString('en-NG', { dateStyle: 'medium' });
const timeText = (value: string) =>
  new Date(value).toLocaleTimeString('en-NG', { hour: '2-digit', minute: '2-digit' });
const cents = (value: unknown) => Math.round((Number(value) || 0) * 100);
const amount = (value: number) => value / 100;

function summarizeSales(rows: SaleTransaction[]): SalesSummary {
  const summary = { ...emptySummary };
  for (const sale of rows) {
    const saleTotal = cents(sale.grandTotal);
    const paidTotal =
      sale.paymentMethod === 'credit' ? 0 : cents(sale.amountPaid ?? sale.grandTotal);
    summary.total += saleTotal;
    summary.creditDue += cents(sale.amountDue);
    summary.collected += paidTotal;
    if (sale.paymentMethod === 'split' && sale.paymentBreakdown) {
      const cash = cents(sale.paymentBreakdown.cash);
      const card = cents(sale.paymentBreakdown.card);
      const transfer = cents(sale.paymentBreakdown['bank-transfer']);
      summary.cash += cash;
      summary.card += card;
      summary.transfer += transfer;
      summary.other += paidTotal - cash - card - transfer;
    } else if (sale.paymentMethod === 'cash') summary.cash += paidTotal;
    else if (sale.paymentMethod === 'card') summary.card += paidTotal;
    else if (sale.paymentMethod === 'bank-transfer') summary.transfer += paidTotal;
    else summary.other += paidTotal;
  }
  return {
    total: amount(summary.total),
    collected: amount(summary.collected),
    creditDue: amount(summary.creditDue),
    cash: amount(summary.cash),
    card: amount(summary.card),
    transfer: amount(summary.transfer),
    other: amount(summary.other),
  };
}

export default function MySalesHistoryPage() {
  const { settings } = usePosStore();
  const [sales, setSales] = useState<SaleTransaction[]>([]);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [fromTime, setFromTime] = useState('');
  const [toTime, setToTime] = useState('');
  const [draftFrom, setDraftFrom] = useState('');
  const [draftTo, setDraftTo] = useState('');
  const [draftFromTime, setDraftFromTime] = useState('');
  const [draftToTime, setDraftToTime] = useState('');
  const [sort, setSort] = useState<SortMode>('newest');
  const [selectedSale, setSelectedSale] = useState<SaleTransaction | null>(null);
  const [summary, setSummary] = useState<SalesSummary>(emptySummary);
  const [loading, setLoading] = useState(false);

  const loadSales = useCallback(
    async (start: string, end: string, startTime: string, endTime: string) => {
      setLoading(true);
      try {
        const params = new URLSearchParams();
        if (start) params.set('from', `${start}${startTime ? `T${startTime}` : ''}`);
        if (end) params.set('to', `${end}${endTime ? `T${endTime}` : ''}`);
        const response = await fetch(`/api/my-sales-history?${params}`, { cache: 'no-store' });
        const payload = (await response.json()) as {
          rows?: SaleTransaction[];
          summary?: SalesSummary;
          error?: string;
        };
        if (!response.ok) throw new Error(payload.error ?? 'Unable to load your sales history');
        setSales(payload.rows ?? []);
        setSummary(payload.summary ?? summarizeSales(payload.rows ?? []));
      } catch (error) {
        toast.error(error instanceof Error ? error.message : 'Unable to load your sales history');
      } finally {
        setLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    void loadSales(from, to, fromTime, toTime);
  }, [from, fromTime, loadSales, to, toTime]);

  const visibleSales = useMemo(
    () =>
      [...sales].sort((a, b) => {
        if (sort === 'highest') return b.grandTotal - a.grandTotal;
        if (sort === 'lowest') return a.grandTotal - b.grandTotal;
        const difference = new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime();
        return sort === 'oldest' ? difference : -difference;
      }),
    [sales, sort]
  );

  const draftStartBoundary = draftFrom ? `${draftFrom}T${draftFromTime || '00:00'}` : '';
  const draftEndBoundary = draftTo ? `${draftTo}T${draftToTime || '23:59:59'}` : '';
  const draftTimeWithoutDate = Boolean((draftFromTime && !draftFrom) || (draftToTime && !draftTo));
  const draftRangeInvalid =
    draftTimeWithoutDate ||
    Boolean(draftStartBoundary && draftEndBoundary && draftStartBoundary >= draftEndBoundary);
  const draftHasChanges =
    draftFrom !== from || draftTo !== to || draftFromTime !== fromTime || draftToTime !== toTime;
  const clearPeriod = () => {
    setDraftFrom('');
    setDraftTo('');
    setDraftFromTime('');
    setDraftToTime('');
    setFrom('');
    setTo('');
    setFromTime('');
    setToTime('');
  };
  const applyPeriod = () => {
    if (draftRangeInvalid) {
      toast.error('The start date cannot be after the end date.');
      return;
    }
    setFrom(draftFrom);
    setTo(draftTo);
    setFromTime(draftFromTime);
    setToTime(draftToTime);
  };
  const printHistory = () => {
    const popup = window.open('', '_blank', 'width=1100,height=800');
    if (!popup) {
      toast.error('Please allow pop-ups to print your sales history.');
      return;
    }
    const rows = visibleSales
      .map(
        (sale) => `<tr><td>${sale.transactionId}</td><td>${dateText(sale.timestamp)} ${timeText(sale.timestamp)}</td><td>${sale.items.reduce((sum, item) => sum + Number(item.quantity || 0), 0)}</td><td>${sale.paymentMethod.replace('-', ' ')}</td><td>${formatMoney(sale.grandTotal, settings.currency)}</td><td>${formatMoney(Number(sale.amountPaid ?? (sale.paymentMethod === 'credit' ? 0 : sale.grandTotal)), settings.currency)}</td><td>${sale.status}</td></tr>`
      )
      .join('');
    popup.document.write(`<html><head><title>My Sales History</title><style>body{font-family:Inter,Arial,sans-serif;padding:24px;color:#111}h1{margin-bottom:4px}p{color:#555;font-size:12px}table{width:100%;border-collapse:collapse;font-size:11px;margin-top:18px}th,td{border:1px solid #d5d9dd;padding:7px;text-align:left}th{background:#eef2f1}td:nth-child(5),td:nth-child(6){text-align:right}</style></head><body><h1>My Sales History</h1><p>${from || 'All dates'} to ${to || 'Present'} · ${visibleSales.length} transactions · Billed total ${formatMoney(summary.total, settings.currency)} · Collected ${formatMoney(summary.collected, settings.currency)}</p><table><thead><tr><th>Transaction</th><th>Date / time</th><th>Items</th><th>Payment</th><th>Billed total</th><th>Amount paid</th><th>Status</th></tr></thead><tbody>${rows || '<tr><td colspan="7">No sales found for this period.</td></tr>'}</tbody></table></body></html>`);
    popup.document.close();
    popup.focus();
    popup.print();
  };
  const cards = [
    { label: 'Billed total', value: summary.total, className: 'text-foreground' },
    { label: 'Collected', value: summary.collected, className: 'text-emerald-700' },
    { label: 'Cash collected', value: summary.cash, className: 'text-emerald-700' },
    { label: 'Card collected', value: summary.card, className: 'text-blue-700' },
    { label: 'Transfer collected', value: summary.transfer, className: 'text-violet-700' },
    { label: 'Credit due', value: summary.creditDue, className: 'text-amber-700' },
  ];

  return (
    <AppLayout
      title="My Sales History"
      subtitle="Review and reprint the sales recorded under your account"
    >
      <PermissionGate permission="checkout">
        <div className="space-y-4 p-3 sm:p-6">
          <section className="rounded-xl border border-border bg-card p-4 shadow-card sm:p-5">
            <div className="flex flex-col justify-between gap-3 lg:flex-row lg:items-center">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-primary">
                  POS / Sales
                </p>
                <h2 className="mt-1 text-lg font-bold">My Sales History</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  Only transactions recorded by your signed-in account are shown.
                </p>
              </div>
              <button
                type="button"
                onClick={() => void loadSales(from, to, fromTime, toTime)}
                disabled={loading}
                className="ui-button ui-button-secondary disabled:opacity-60"
              >
                <RefreshCw size={15} className={loading ? 'animate-spin' : ''} /> Refresh
              </button>
              <button
                type="button"
                onClick={printHistory}
                disabled={loading}
                className="ui-button ui-button-quiet disabled:opacity-60"
              >
                <Printer size={15} /> Export / Print PDF
              </button>
            </div>
            <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-[minmax(0,1fr)_9rem_minmax(0,1fr)_9rem_15rem_auto_auto] lg:items-end">
              <label>
                <span className="mb-1.5 block text-xs font-semibold text-muted-foreground">
                  From date
                </span>
                <DatePicker value={draftFrom} onChange={setDraftFrom} placeholder="From date" />
              </label>
              <label>
                <span className="mb-1.5 block text-xs font-semibold text-muted-foreground">
                  From time
                </span>
                <input
                  type="time"
                  step="60"
                  value={draftFromTime}
                  onChange={(event) => setDraftFromTime(event.target.value)}
                  className={inputClass}
                />
              </label>
              <label>
                <span className="mb-1.5 block text-xs font-semibold text-muted-foreground">
                  To date
                </span>
                <DatePicker value={draftTo} onChange={setDraftTo} placeholder="To date" />
              </label>
              <label>
                <span className="mb-1.5 block text-xs font-semibold text-muted-foreground">
                  To time
                </span>
                <input
                  type="time"
                  step="60"
                  value={draftToTime}
                  onChange={(event) => setDraftToTime(event.target.value)}
                  className={inputClass}
                />
              </label>
              <label>
                <span className="mb-1.5 block text-xs font-semibold text-muted-foreground">
                  Sort history
                </span>
                <NiceSelect
                  value={sort}
                  onChange={setSort}
                  options={[
                    { value: 'newest', label: 'Newest first' },
                    { value: 'oldest', label: 'Oldest first' },
                    { value: 'highest', label: 'Highest amount' },
                    { value: 'lowest', label: 'Lowest amount' },
                  ]}
                />
              </label>
              <button
                type="button"
                onClick={applyPeriod}
                disabled={!draftHasChanges || draftRangeInvalid || loading}
                className="ui-button ui-button-primary disabled:cursor-not-allowed disabled:opacity-50"
              >
                Apply period
              </button>
              <button
                type="button"
                onClick={clearPeriod}
                disabled={
                  (!from &&
                    !to &&
                    !fromTime &&
                    !toTime &&
                    !draftFrom &&
                    !draftTo &&
                    !draftFromTime &&
                    !draftToTime) ||
                  loading
                }
                className="ui-button ui-button-quiet text-muted-foreground disabled:cursor-not-allowed disabled:opacity-50"
              >
                Clear
              </button>
            </div>
            {draftRangeInvalid && (
              <p className="mt-2 text-xs font-medium text-danger">
                {draftTimeWithoutDate
                  ? 'Choose a date before setting its time.'
                  : 'The start of the period must be before the end. Date-only values include the full selected day.'}
              </p>
            )}
            <p className="mt-3 text-xs text-muted-foreground">
              Choose dates and optional times, then select Apply period. The transaction list and
              summary cards use the exact same period.
            </p>
          </section>
          <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-6">
            {cards.map((card) => (
              <div
                key={card.label}
                className="rounded-xl border border-border bg-card p-4 shadow-card"
              >
                <p className="text-[10px] uppercase tracking-wider text-muted-foreground">
                  {card.label}
                </p>
                <p className={`mt-1 text-2xl font-bold tabular-nums ${card.className}`}>
                  {formatMoney(card.value, settings.currency)}
                </p>
              </div>
            ))}
          </section>
          <section className="rounded-xl border border-border bg-muted/30 px-4 py-3 text-xs text-muted-foreground">
            Cash + card + transfer + other collected ={' '}
            <span className="font-bold text-foreground">
              {formatMoney(summary.collected, settings.currency)}
            </span>{' '}
            · Billed total ={' '}
            <span className="font-bold text-foreground">
              {formatMoney(summary.total, settings.currency)}
            </span>
          </section>
          <section className="ui-table-wrap">
            <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-4 sm:px-5">
              <div className="flex items-center gap-2">
                <ShoppingBag size={17} className="text-primary" />
                <h2 className="text-sm font-semibold">Your transactions</h2>
              </div>
              <span className="text-xs text-muted-foreground">{visibleSales.length} shown</span>
            </div>
            {loading ? (
              <div className="flex min-h-40 items-center justify-center gap-2 text-sm text-muted-foreground">
                <RefreshCw size={16} className="animate-spin" /> Loading your sales...
              </div>
            ) : visibleSales.length === 0 ? (
              <div className="flex min-h-48 items-center justify-center text-sm text-muted-foreground">
                No sales found for this period.
              </div>
            ) : (
              <>
              <div className="space-y-2 p-3 sm:hidden">
                {visibleSales.map((sale) => (
                  <article key={sale.id} className="rounded-lg border border-border bg-card p-3">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="break-all font-mono text-xs font-semibold">
                          {sale.transactionId}
                        </p>
                        <p className="mt-1 text-xs text-muted-foreground">
                          {dateText(sale.timestamp)} · {timeText(sale.timestamp)}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 rounded-full px-2 py-1 text-[10px] font-semibold uppercase ${sale.status === 'completed' ? 'bg-success/10 text-success' : sale.status === 'refunded' ? 'bg-warning/10 text-warning' : 'bg-danger/10 text-danger'}`}
                      >
                        {sale.status}
                      </span>
                    </div>
                    <dl className="mt-3 grid grid-cols-2 gap-2 text-xs">
                      <div className="rounded-md bg-muted/40 p-2">
                        <dt className="text-muted-foreground">Items</dt>
                        <dd className="mt-0.5 font-semibold">
                          {sale.items.reduce((sum, item) => sum + Number(item.quantity || 0), 0)}
                        </dd>
                      </div>
                      <div className="rounded-md bg-muted/40 p-2">
                        <dt className="text-muted-foreground">Payment</dt>
                        <dd className="mt-0.5 font-medium capitalize">
                          {sale.paymentMethod.replace('-', ' ')}
                        </dd>
                      </div>
                      <div className="rounded-md bg-muted/40 p-2">
                        <dt className="text-muted-foreground">Billed total</dt>
                        <dd className="mt-0.5 font-semibold tabular-nums">
                          {formatMoney(sale.grandTotal, settings.currency)}
                        </dd>
                      </div>
                      <div className="rounded-md bg-muted/40 p-2">
                        <dt className="text-muted-foreground">Amount paid</dt>
                        <dd className="mt-0.5 font-semibold tabular-nums">
                          {formatMoney(
                            Number(
                              sale.amountPaid ??
                                (sale.paymentMethod === 'credit' ? 0 : sale.grandTotal)
                            ),
                            settings.currency
                          )}
                        </dd>
                      </div>
                    </dl>
                    <button
                      type="button"
                      onClick={() => setSelectedSale(sale)}
                      className="ui-button ui-button-primary mt-3 min-h-10 w-full px-3 py-2 text-xs"
                    >
                      <Printer size={13} /> Print receipt
                    </button>
                  </article>
                ))}
              </div>
              <div className="hidden overflow-x-auto sm:block">
                <table className="w-full min-w-[860px] text-left text-sm">
                  <thead className="border-b border-border bg-muted/20 text-[10px] uppercase tracking-wider text-muted-foreground">
                    <tr>
                      <th className="px-4 py-3">Transaction</th>
                      <th className="px-4 py-3">Date / time</th>
                      <th className="px-4 py-3">Items</th>
                      <th className="px-4 py-3">Payment</th>
                      <th className="px-4 py-3 text-right">Billed total</th>
                      <th className="px-4 py-3 text-right">Amount paid</th>
                      <th className="px-4 py-3 text-right">Receipt</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {visibleSales.map((sale) => (
                      <tr key={sale.id} className="hover:bg-muted/20">
                        <td className="px-4 py-3">
                          <span className="font-mono text-xs font-semibold">
                            {sale.transactionId}
                          </span>
                          <span
                            className={`mt-1 block text-[10px] font-semibold uppercase ${sale.status === 'completed' ? 'text-success' : sale.status === 'refunded' ? 'text-warning' : 'text-danger'}`}
                          >
                            {sale.status}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          <span className="flex items-center gap-1.5">
                            <CalendarDays size={13} className="text-muted-foreground" />
                            {dateText(sale.timestamp)}
                          </span>
                          <span className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                            <Clock3 size={13} />
                            {timeText(sale.timestamp)}
                          </span>
                        </td>
                        <td className="px-4 py-3 tabular-nums">
                          {sale.items.reduce((sum, item) => sum + Number(item.quantity || 0), 0)}
                        </td>
                        <td className="px-4 py-3 capitalize">
                          {sale.paymentMethod.replace('-', ' ')}
                        </td>
                        <td className="px-4 py-3 text-right font-bold tabular-nums">
                          {formatMoney(sale.grandTotal, settings.currency)}
                        </td>
                        <td className="px-4 py-3 text-right tabular-nums">
                          {formatMoney(
                            Number(
                              sale.amountPaid ??
                                (sale.paymentMethod === 'credit' ? 0 : sale.grandTotal)
                            ),
                            settings.currency
                          )}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={() => setSelectedSale(sale)}
                            className="ui-button ui-button-primary min-h-8 px-3 py-2 text-xs"
                          >
                            <Printer size={13} /> Print
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              </>
            )}
          </section>
        </div>
      </PermissionGate>
      {selectedSale && (
        <ReceiptModal
          open
          onClose={() => setSelectedSale(null)}
          sale={selectedSale}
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
          taxLabel={`${settings.taxRate || 0}%`}
        />
      )}
    </AppLayout>
  );
}
