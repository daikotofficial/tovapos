'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  Banknote,
  BedDouble,
  Boxes,
  CalendarCheck,
  PackageCheck,
  Receipt,
  ShieldCheck,
  TrendingDown,
  TrendingUp,
  RefreshCw,
} from 'lucide-react';
import AppLayout from '@/components/AppLayout';
import PermissionGate from '@/components/PermissionGate';
import { formatMoney } from '@/lib/pos/money';
import {
  loadInventoryMetrics,
  loadSalesMetrics,
  loadHospitalityGuests,
  loadHospitalityReservations,
  loadHospitalityServices,
  type InventoryMetrics,
  type SalesMetrics,
} from '@/lib/pos/local-store';
import { usePosStore } from '@/lib/pos/PosStoreProvider';
import { isReservationLive, isRoom } from '@/lib/pos/hospitality';
import { isExpired, isExpiringSoon } from '@/lib/pos/stock';

function NairaIcon({ size = 18 }: { size?: number }) {
  return (
    <span aria-hidden="true" className="font-bold leading-none" style={{ fontSize: size * 0.95 }}>
      ₦
    </span>
  );
}

function dayKey(value: string): string {
  return value.slice(0, 10);
}

function monthKey(value: string): string {
  return value.slice(0, 7);
}

function saleProfit(sale: {
  items: { unitPrice: number; unitCost: number; discount: number; quantity: number }[];
}): number {
  return sale.items.reduce(
    (sum, item) =>
      sum + (item.unitPrice * (1 - item.discount / 100) - item.unitCost) * item.quantity,
    0
  );
}

function HospitalityDashboard({
  currency,
  isHydrated,
  isAuthenticated,
}: {
  currency: string;
  isHydrated: boolean;
  isAuthenticated: boolean;
}) {
  const [services, setServices] = useState<Awaited<ReturnType<typeof loadHospitalityServices>>>([]);
  const [reservations, setReservations] = useState<
    Awaited<ReturnType<typeof loadHospitalityReservations>>
  >([]);
  const [guestCount, setGuestCount] = useState(0);

  useEffect(() => {
    if (!isHydrated || !isAuthenticated) return;
    let cancelled = false;
    const refresh = () =>
      Promise.all([
        loadHospitalityServices(),
        loadHospitalityReservations(),
        loadHospitalityGuests(),
      ])
        .then(([nextServices, nextReservations, nextGuests]) => {
          if (cancelled) return;
          setServices(nextServices);
          setReservations(nextReservations);
          setGuestCount(nextGuests.length);
        })
        .catch((error) => console.error('Failed to load hospitality dashboard data', error));
    void refresh();
    const interval = window.setInterval(() => void refresh(), 30_000);
    window.addEventListener('focus', refresh);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
      window.removeEventListener('focus', refresh);
    };
  }, [isAuthenticated, isHydrated]);

  const today = new Date().toISOString().slice(0, 10);
  const stats = useMemo(() => {
    const now = new Date();
    const activeReservations = reservations.filter((item) => isReservationLive(item, now));
    const rooms = services.filter(isRoom);
    const occupiedRooms = rooms.filter((room) =>
      activeReservations.some(
        (reservation) =>
          reservation.serviceId === room.id &&
          new Date(reservation.checkInAt).getTime() <= now.getTime()
      )
    );
    const paid = activeReservations.reduce((sum, item) => sum + Number(item.amountPaid || 0), 0);
    const outstanding = activeReservations.reduce(
      (sum, item) => sum + Math.max(0, Number(item.total || 0) - Number(item.amountPaid || 0)),
      0
    );
    const vatCollected = activeReservations.reduce((sum, item) => {
      if (!item.total || !item.amountPaid) return sum;
      return sum + (item.taxAmount * Math.min(item.amountPaid, item.total)) / item.total;
    }, 0);
    return {
      services: services.length,
      activeServices: services.filter((item) => item.active).length,
      rooms: rooms.length,
      availableRooms: Math.max(0, rooms.length - occupiedRooms.length),
      occupiedRooms: occupiedRooms.length,
      reservations: activeReservations.length,
      checkedIn: activeReservations.filter((item) => item.status === 'checked-in').length,
      arrivalsToday: activeReservations.filter((item) => item.checkInAt.slice(0, 10) === today)
        .length,
      departuresToday: activeReservations.filter((item) => item.checkOutAt.slice(0, 10) === today)
        .length,
      guests: guestCount,
      paid,
      outstanding,
      vatCollected,
      occupancyRate: rooms.length ? Math.round((occupiedRooms.length / rooms.length) * 100) : 0,
      todayBookings: activeReservations.filter((item) => item.createdAt.slice(0, 10) === today)
        .length,
    };
  }, [guestCount, reservations, services, today]);

  const cards = [
    ['Available Rooms', stats.availableRooms, `${stats.occupancyRate}% occupancy`, BedDouble],
    ['Rooms with Guests', stats.occupiedRooms, `${stats.checkedIn} checked in now`, ShieldCheck],
    [
      'Arrivals Today',
      stats.arrivalsToday,
      `${stats.todayBookings} bookings created today`,
      CalendarCheck,
    ],
    ['Departures Today', stats.departuresToday, 'Scheduled check-outs', CalendarCheck],
    [
      'Active Bookings',
      stats.reservations,
      `${stats.services} rooms & services configured`,
      Receipt,
    ],
    ['Saved Guests', stats.guests, 'Guest profiles available for selection', PackageCheck],
    [
      'Booking Revenue Paid',
      formatMoney(stats.paid, currency),
      'Deposits and payments received',
      NairaIcon,
    ],
    [
      'Outstanding Bookings',
      formatMoney(stats.outstanding, currency),
      'Unpaid booking balances',
      TrendingDown,
    ],
    [
      'VAT on Paid Bookings',
      formatMoney(stats.vatCollected, currency),
      'Calculated from payments received',
      Receipt,
    ],
  ] as const;

  return (
    <div className="mx-auto w-full max-w-screen-2xl space-y-5 p-4 sm:p-6">
      <section className="rounded-xl border border-border bg-card p-5 shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-xs font-bold uppercase text-primary">Front office overview</p>
            <h2 className="mt-1 text-2xl font-bold">Today’s operations</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Real-time summary of rooms, reservations, guests, payments, and VAT.
            </p>
          </div>
          <div className="flex gap-2">
            <Link
              href="/reservations"
              className="rounded-lg bg-primary px-3 py-2 text-sm font-semibold text-white"
            >
              Reservations
            </Link>
            <Link
              href="/rooms-services"
              className="rounded-lg border border-border px-3 py-2 text-sm font-semibold"
            >
              Rooms &amp; Services
            </Link>
          </div>
        </div>
      </section>
      <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {cards.map(([label, value, helper, Icon]) => (
          <article key={label} className="rounded-xl border border-border bg-card p-4 shadow-card">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <Icon size={17} className="text-primary" />
              {label}
            </div>
            <p className="mt-3 text-2xl font-bold font-tabular">{value}</p>
            <p className="mt-1 text-xs text-muted-foreground">{helper}</p>
          </article>
        ))}
      </section>
      <section className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <article className="rounded-xl border border-border bg-card p-5 shadow-card">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-xs font-bold uppercase text-primary">Operational queue</p>
              <h3 className="mt-1 text-lg font-bold">Today&apos;s arrivals and departures</h3>
            </div>
            <Link
              href="/reservations"
              className="text-xs font-semibold text-primary hover:underline"
            >
              Open reservations
            </Link>
          </div>
          <div className="mt-4 grid grid-cols-2 gap-3">
            <div className="rounded-lg bg-primary/5 p-4">
              <p className="text-xs text-muted-foreground">Arrivals</p>
              <p className="mt-1 text-2xl font-bold">{stats.arrivalsToday}</p>
              <p className="mt-1 text-xs text-muted-foreground">Guests expected today</p>
            </div>
            <div className="rounded-lg bg-success/5 p-4">
              <p className="text-xs text-muted-foreground">Departures</p>
              <p className="mt-1 text-2xl font-bold">{stats.departuresToday}</p>
              <p className="mt-1 text-xs text-muted-foreground">Rooms to prepare</p>
            </div>
          </div>
        </article>
        <article className="rounded-xl border border-border bg-card p-5 shadow-card">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-xs font-bold uppercase text-primary">Revenue control</p>
              <h3 className="mt-1 text-lg font-bold">Booking payment position</h3>
            </div>
            <Link
              href="/credit-sales"
              className="text-xs font-semibold text-primary hover:underline"
            >
              View unpaid
            </Link>
          </div>
          <div className="mt-4 space-y-3">
            <div className="flex items-center justify-between text-sm">
              <span>Paid on active bookings</span>
              <strong>{formatMoney(stats.paid, currency)}</strong>
            </div>
            <div className="flex items-center justify-between text-sm">
              <span>Outstanding balance</span>
              <strong className="text-warning">{formatMoney(stats.outstanding, currency)}</strong>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-primary"
                style={{
                  width: `${stats.paid + stats.outstanding ? Math.min(100, (stats.paid / (stats.paid + stats.outstanding)) * 100) : 0}%`,
                }}
              />
            </div>
            <p className="text-xs text-muted-foreground">
              {stats.occupancyRate}% of rooms are occupied right now.
            </p>
          </div>
        </article>
      </section>
    </div>
  );
}

export default function DashboardPage() {
  const {
    sales,
    expenses,
    inventory,
    settings,
    pendingSyncCount,
    activeBusinessMode,
    isHydrated,
    isAuthenticated,
  } = usePosStore();
  const [salesMetrics, setSalesMetrics] = useState<SalesMetrics | null>(null);
  const [todayMetrics, setTodayMetrics] = useState<SalesMetrics | null>(null);
  const [monthMetrics, setMonthMetrics] = useState<SalesMetrics | null>(null);
  const [inventoryMetrics, setInventoryMetrics] = useState<InventoryMetrics | null>(null);
  const [metricsUpdatedAt, setMetricsUpdatedAt] = useState<Date | null>(null);
  const [isRefreshingMetrics, setIsRefreshingMetrics] = useState(false);
  const refreshSequenceRef = useRef(0);

  const refreshMetrics = useCallback(async () => {
    if (!isHydrated || !isAuthenticated || activeBusinessMode === 'hospitality') return;
    setIsRefreshingMetrics(true);
    const requestSequence = ++refreshSequenceRef.current;
    const now = new Date();
    const today = now.toISOString().slice(0, 10);
    const month = today.slice(0, 7);
    try {
      const [allTime, todayResult, monthResult, nextInventoryMetrics] = await Promise.all([
        loadSalesMetrics(),
        loadSalesMetrics({ from: today, to: today }),
        loadSalesMetrics({ from: month + '-01', to: today }),
        loadInventoryMetrics(Number(settings.expiryAlertDays) || 30),
      ]);
      if (requestSequence !== refreshSequenceRef.current) return;
      setSalesMetrics(allTime);
      setTodayMetrics(todayResult);
      setMonthMetrics(monthResult);
      setInventoryMetrics(nextInventoryMetrics);
      setMetricsUpdatedAt(new Date());
    } catch (error) {
      console.error('Failed to refresh dashboard metrics', error);
    } finally {
      if (requestSequence === refreshSequenceRef.current) setIsRefreshingMetrics(false);
    }
  }, [activeBusinessMode, isAuthenticated, isHydrated, settings.expiryAlertDays]);

  useEffect(() => {
    void refreshMetrics();
    const interval = window.setInterval(() => void refreshMetrics(), 30_000);
    const onFocus = () => void refreshMetrics();
    window.addEventListener('focus', onFocus);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', onFocus);
    };
  }, [refreshMetrics]);

  const data = useMemo(() => {
    const today = new Date().toISOString().slice(0, 10);
    const month = new Date().toISOString().slice(0, 7);
    const completedSales = sales.filter((sale) => sale.status === 'completed');
    const recordedExpenses = expenses.filter((expense) => expense.status === 'recorded');
    const todaySales = completedSales.filter((sale) => dayKey(sale.timestamp) === today);
    const monthSales = completedSales.filter((sale) => monthKey(sale.timestamp) === month);
    const monthExpenses = recordedExpenses.filter(
      (expense) => monthKey(expense.incurredAt) === month
    );

    const revenue = completedSales.reduce((sum, sale) => sum + sale.grandTotal, 0);
    const todayRevenue = todaySales.reduce((sum, sale) => sum + sale.grandTotal, 0);
    const monthRevenue = monthSales.reduce((sum, sale) => sum + sale.grandTotal, 0);
    const grossProfit = completedSales.reduce((sum, sale) => sum + saleProfit(sale), 0);
    const todayProfit = todaySales.reduce((sum, sale) => sum + saleProfit(sale), 0);
    const monthProfit = monthSales.reduce((sum, sale) => sum + saleProfit(sale), 0);
    const expenseTotal = recordedExpenses.reduce((sum, expense) => sum + expense.amount, 0);
    const monthExpenseTotal = monthExpenses.reduce((sum, expense) => sum + expense.amount, 0);
    const stockValue = inventory.reduce((sum, item) => sum + item.currentQty * item.unitCost, 0);
    const retailStockValue = inventory.reduce(
      (sum, item) => sum + item.currentQty * item.sellingPrice,
      0
    );
    const potentialMargin = retailStockValue - stockValue;
    const expiryAlertDays = Math.max(0, Number(settings.expiryAlertDays) || 30);
    const expiringSoonItems = inventory.filter((item) =>
      isExpiringSoon(item.expiryDate, expiryAlertDays)
    );
    const stockAlerts = inventory.filter(
      (item) =>
        ['low', 'critical', 'out'].includes(item.stockStatus) ||
        isExpired(item.expiryDate) ||
        isExpiringSoon(item.expiryDate, expiryAlertDays)
    );
    const expiredItems = inventory.filter((item) => isExpired(item.expiryDate));
    const cashSales = completedSales
      .filter((sale) => sale.paymentMethod === 'cash')
      .reduce((sum, sale) => sum + sale.grandTotal, 0);
    const nonCashSales = revenue - cashSales;

    const productMap = new Map<
      string,
      { name: string; qty: number; revenue: number; profit: number }
    >();
    completedSales.forEach((sale) => {
      sale.items.forEach((item) => {
        const current = productMap.get(item.inventoryItemId) ?? {
          name: item.name,
          qty: 0,
          revenue: 0,
          profit: 0,
        };
        const lineRevenue = item.unitPrice * item.quantity * (1 - item.discount / 100);
        current.qty += item.quantity;
        current.revenue += lineRevenue;
        current.profit +=
          (item.unitPrice * (1 - item.discount / 100) - item.unitCost) * item.quantity;
        productMap.set(item.inventoryItemId, current);
      });
    });

    const topProducts = [...productMap.values()].sort((a, b) => b.revenue - a.revenue).slice(0, 5);
    const expenseCategories = recordedExpenses.reduce((acc, expense) => {
      acc.set(expense.category, (acc.get(expense.category) ?? 0) + expense.amount);
      return acc;
    }, new Map<string, number>());

    const metricRevenue = monthMetrics?.revenue ?? salesMetrics?.revenue ?? revenue;
    const metricTodayRevenue = todayMetrics?.revenue ?? todayRevenue;
    const metricMonthRevenue = monthMetrics?.revenue ?? monthRevenue;
    const metricTodayProfit = todayMetrics?.grossProfit ?? todayProfit;
    const metricMonthProfit = monthMetrics?.grossProfit ?? monthProfit;
    const metricGrossProfit = monthMetrics?.grossProfit ?? salesMetrics?.grossProfit ?? grossProfit;
    const metricExpenseTotal = monthMetrics?.expenses ?? salesMetrics?.expenses ?? expenseTotal;
    const metricMonthExpenseTotal = monthMetrics?.expenses ?? monthExpenseTotal;
    const metricStockValue = inventoryMetrics?.totalValue ?? stockValue;
    const metricPotentialMargin = inventoryMetrics?.potentialProfit ?? potentialMargin;
    const metricTopProducts = monthMetrics?.topProducts ?? salesMetrics?.topProducts ?? topProducts;
    const metricExpenseCategories =
      monthMetrics?.expenseCategories ??
      salesMetrics?.expenseCategories ??
      [...expenseCategories.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);

    return {
      completedSales,
      recordedExpenses,
      todaySales,
      revenue: metricRevenue,
      todaySalesCount: todayMetrics?.completedCount ?? todaySales.length,
      todayRevenue: metricTodayRevenue,
      monthRevenue: metricMonthRevenue,
      grossProfit: metricGrossProfit,
      todayProfit: metricTodayProfit,
      monthProfit: metricMonthProfit,
      expenseTotal: metricExpenseTotal,
      monthExpenseTotal: metricMonthExpenseTotal,
      netProfit: monthMetrics?.netProfit ?? metricGrossProfit - metricExpenseTotal,
      monthNetProfit: metricMonthProfit - metricMonthExpenseTotal,
      stockValue: metricStockValue,
      retailStockValue,
      potentialMargin: metricPotentialMargin,
      stockAlerts,
      stockAlertCount: inventoryMetrics
        ? inventoryMetrics.lowStock +
          inventoryMetrics.outOfStock +
          inventoryMetrics.expired +
          inventoryMetrics.expiringSoon
        : stockAlerts.length,
      expiredCount: inventoryMetrics?.expired ?? expiredItems.length,
      expiringSoonCount: inventoryMetrics?.expiringSoon ?? expiringSoonItems.length,
      expiringSoonItems,
      expiredItems,
      cashSales: monthMetrics?.cashSales ?? salesMetrics?.cashSales ?? cashSales,
      nonCashSales: monthMetrics?.nonCashSales ?? salesMetrics?.nonCashSales ?? nonCashSales,
      vatCollected:
        monthMetrics?.vatCollected ??
        salesMetrics?.vatCollected ??
        completedSales
          .filter((sale) => sale.paymentMethod !== 'credit')
          .reduce((sum, sale) => sum + Number(sale.taxAmount || 0), 0),
      topProducts: metricTopProducts,
      expenseCategories: metricExpenseCategories,
      totalProducts: inventoryMetrics?.totalProducts ?? inventory.length,
    };
  }, [
    expenses,
    inventory,
    inventoryMetrics,
    monthMetrics,
    sales,
    salesMetrics,
    settings,
    todayMetrics,
  ]);

  const kpis = [
    {
      label: 'Today Sales',
      value: formatMoney(data.todayRevenue, settings.currency),
      helper: `${data.todaySalesCount} transaction${data.todaySalesCount === 1 ? '' : 's'} today`,
      icon: Receipt,
      tone: 'text-primary',
      bg: 'bg-primary/10',
    },
    {
      label: 'Gross Profit',
      value: formatMoney(data.grossProfit, settings.currency),
      helper: `${formatMoney(data.monthProfit, settings.currency)} this month`,
      icon: NairaIcon,
      tone: data.grossProfit >= 0 ? 'text-success' : 'text-danger',
      bg: data.grossProfit >= 0 ? 'bg-success/10' : 'bg-danger/10',
    },
    {
      label: 'Expenses',
      value: formatMoney(data.expenseTotal, settings.currency),
      helper: `${formatMoney(data.monthExpenseTotal, settings.currency)} this month`,
      icon: TrendingDown,
      tone: 'text-danger',
      bg: 'bg-danger/10',
    },
    {
      label: 'VAT Collected',
      value: formatMoney(data.vatCollected, settings.currency),
      helper: 'Paid sales only',
      icon: Receipt,
      tone: 'text-primary',
      bg: 'bg-primary/10',
    },
    {
      label: 'Total Stock Value',
      value: formatMoney(data.stockValue, settings.currency),
      helper: `${data.stockAlertCount} item${data.stockAlertCount === 1 ? '' : 's'} need attention`,
      icon: Boxes,
      tone: 'text-foreground',
      bg: 'bg-muted',
    },
  ];

  return (
    <AppLayout title="Dashboard" subtitle="Business summary">
      <PermissionGate permission="dashboard">
        {activeBusinessMode === 'hospitality' ? (
          <HospitalityDashboard
            currency={settings.currency}
            isHydrated={isHydrated}
            isAuthenticated={isAuthenticated}
          />
        ) : (
          <div className="mx-auto w-full max-w-screen-2xl space-y-4 px-3 py-4 sm:space-y-5 sm:p-6">
            <section className="overflow-hidden rounded-lg border border-border bg-[#071412] text-white shadow-card sm:rounded-xl">
              <div className="grid min-w-0 gap-4 p-4 lg:grid-cols-[1fr_420px] lg:p-6">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-md bg-primary/20 px-3 py-1 text-xs font-bold uppercase text-primary">
                      Summary
                    </span>
                    <span className="rounded-md bg-white/10 px-3 py-1 text-xs font-semibold text-white/70">
                      {pendingSyncCount} pending sync
                    </span>
                    <span className="rounded-md bg-white/10 px-3 py-1 text-xs font-semibold text-white/70">
                      Updated{' '}
                      {metricsUpdatedAt
                        ? metricsUpdatedAt.toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })
                        : 'waiting'}
                    </span>
                    <button
                      type="button"
                      onClick={() => void refreshMetrics()}
                      disabled={isRefreshingMetrics}
                      className="inline-flex items-center gap-1.5 rounded-md border border-white/15 px-3 py-1 text-xs font-semibold text-white/80 hover:bg-white/10 disabled:opacity-60"
                    >
                      <RefreshCw size={13} className={isRefreshingMetrics ? 'animate-spin' : ''} />{' '}
                      Refresh
                    </button>
                  </div>
                </div>

                <div className="min-w-0 rounded-lg border border-white/10 bg-white/[0.06] p-4">
                  <p className="text-sm font-bold">Cash position</p>
                  <div className="mt-4 space-y-3">
                    {[
                      ['Cash sales', data.cashSales, 'bg-success'],
                      ['Card / transfer', data.nonCashSales, 'bg-primary'],
                      ['Recorded expenses', data.expenseTotal, 'bg-danger'],
                    ].map(([label, amount, color]) => {
                      const value = Number(amount);
                      const max = Math.max(data.revenue, data.expenseTotal, 1);
                      return (
                        <div key={String(label)}>
                          <div className="mb-1 flex min-w-0 justify-between gap-3 text-xs">
                            <span className="min-w-0 text-white/65">{label}</span>
                            <span className="shrink-0 font-semibold font-tabular">
                              {formatMoney(value, settings.currency)}
                            </span>
                          </div>
                          <div className="h-2 overflow-hidden rounded-full bg-white/10">
                            <div
                              className={`h-full rounded-full ${color}`}
                              style={{ width: `${Math.max(4, (value / max) * 100)}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </section>

            <section className="grid min-w-0 grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-4">
              {kpis.map((item) => {
                const Icon = item.icon;
                return (
                  <article
                    key={item.label}
                    className="min-w-0 rounded-lg border border-border bg-white p-4 shadow-card sm:rounded-xl"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-xs font-bold uppercase text-muted-foreground">
                          {item.label}
                        </p>
                        <p
                          className={`mt-2 break-words text-[1.65rem] font-bold leading-tight font-tabular sm:text-2xl ${item.tone}`}
                        >
                          {item.value}
                        </p>
                      </div>
                      <div
                        className={`flex h-10 w-10 items-center justify-center rounded-md ${item.bg} ${item.tone}`}
                      >
                        <Icon size={18} />
                      </div>
                    </div>
                    <p className="mt-3 text-xs leading-5 text-muted-foreground">{item.helper}</p>
                  </article>
                );
              })}
            </section>

            <section className="grid min-w-0 grid-cols-1 gap-4 sm:gap-5 xl:grid-cols-[1fr_360px]">
              <div className="min-w-0 overflow-hidden rounded-lg border border-border bg-white shadow-card sm:rounded-xl">
                <div className="flex items-center justify-between border-b border-border px-4 py-3">
                  <div>
                    <p className="text-sm font-bold">Product performance</p>
                    <p className="text-xs text-muted-foreground">
                      Top sellers by revenue and margin
                    </p>
                  </div>
                  <TrendingUp size={18} className="text-primary" />
                </div>
                <div className="hidden overflow-x-auto overscroll-x-contain scrollbar-thin lg:block">
                  <table className="w-full min-w-[760px]">
                    <thead className="bg-muted/40 text-left text-[11px] uppercase text-muted-foreground">
                      <tr>
                        <th className="px-4 py-3">Product</th>
                        <th className="px-4 py-3">Units</th>
                        <th className="px-4 py-3">Revenue</th>
                        <th className="px-4 py-3">Profit</th>
                        <th className="px-4 py-3">Margin</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {data.topProducts.length === 0 ? (
                        <tr>
                          <td
                            colSpan={5}
                            className="px-4 py-10 text-center text-sm text-muted-foreground"
                          >
                            No product sales yet.
                          </td>
                        </tr>
                      ) : (
                        data.topProducts.map((product) => (
                          <tr key={product.name}>
                            <td className="px-4 py-3 font-medium">{product.name}</td>
                            <td className="px-4 py-3 font-tabular">{product.qty}</td>
                            <td className="px-4 py-3 font-tabular">
                              {formatMoney(product.revenue, settings.currency)}
                            </td>
                            <td className="px-4 py-3 font-tabular text-success">
                              {formatMoney(product.profit, settings.currency)}
                            </td>
                            <td className="px-4 py-3 font-tabular">
                              {product.revenue > 0
                                ? `${Math.round((product.profit / product.revenue) * 100)}%`
                                : '0%'}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
                <div className="space-y-3 p-3 lg:hidden">
                  {data.topProducts.length === 0 ? (
                    <p className="py-8 text-center text-sm text-muted-foreground">
                      No product sales yet.
                    </p>
                  ) : (
                    data.topProducts.map((product) => (
                      <article key={product.name} className="rounded-lg border border-border p-3">
                        <div className="flex items-start justify-between gap-3">
                          <h3 className="min-w-0 break-words text-sm font-semibold">
                            {product.name}
                          </h3>
                          <span className="shrink-0 rounded-md bg-muted px-2 py-1 text-xs font-medium">
                            {product.qty} units
                          </span>
                        </div>
                        <dl className="mt-3 grid grid-cols-2 gap-2 text-xs">
                          <div className="rounded-md bg-muted/40 p-2">
                            <dt className="text-muted-foreground">Revenue</dt>
                            <dd className="mt-0.5 font-semibold">
                              {formatMoney(product.revenue, settings.currency)}
                            </dd>
                          </div>
                          <div className="rounded-md bg-muted/40 p-2">
                            <dt className="text-muted-foreground">Profit</dt>
                            <dd className="mt-0.5 font-semibold text-success">
                              {formatMoney(product.profit, settings.currency)}
                            </dd>
                          </div>
                          <div className="col-span-2 rounded-md bg-muted/40 p-2">
                            <dt className="text-muted-foreground">Margin</dt>
                            <dd className="mt-0.5 font-semibold">
                              {product.revenue > 0
                                ? `${Math.round((product.profit / product.revenue) * 100)}%`
                                : '0%'}
                            </dd>
                          </div>
                        </dl>
                      </article>
                    ))
                  )}
                </div>
              </div>

              <div className="min-w-0 space-y-4 sm:space-y-5">
                <div className="min-w-0 rounded-lg border border-border bg-white p-4 shadow-card sm:rounded-xl">
                  <div className="flex items-center justify-between">
                    <p className="text-sm font-bold">Stock risk</p>
                    <AlertTriangle size={18} className="text-warning" />
                  </div>
                  <div className="mt-4 grid min-w-0 grid-cols-3 gap-2">
                    <div className="rounded-md bg-warning/10 p-3 text-warning">
                      <p className="text-[10px] font-bold uppercase">Alerts</p>
                      <p className="mt-1 text-2xl font-bold font-tabular">{data.stockAlertCount}</p>
                    </div>
                    <div className="rounded-md bg-danger/10 p-3 text-danger">
                      <p className="text-[10px] font-bold uppercase">Expired</p>
                      <p className="mt-1 text-2xl font-bold font-tabular">{data.expiredCount}</p>
                    </div>
                    <div className="rounded-md bg-warning/10 p-3 text-warning">
                      <p className="text-[10px] font-bold uppercase">About to expire</p>
                      <p className="mt-1 text-2xl font-bold font-tabular">
                        {data.expiringSoonCount}
                      </p>
                    </div>
                    <div className="rounded-md bg-success/10 p-3 text-success">
                      <p className="text-[10px] font-bold uppercase">SKUs</p>
                      <p className="mt-1 text-2xl font-bold font-tabular">{data.totalProducts}</p>
                    </div>
                  </div>
                  <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <Link
                      href="/inventory-management?status=alerts"
                      className="rounded-md border border-border px-3 py-2 text-center text-xs font-semibold text-warning hover:bg-warning/10"
                    >
                      View stock alerts
                    </Link>
                    <Link
                      href="/inventory-management?status=expired"
                      className="rounded-md border border-border px-3 py-2 text-center text-xs font-semibold text-danger hover:bg-danger/10"
                    >
                      View expired
                    </Link>
                    <Link
                      href="/inventory-management?status=expiring-soon"
                      className="rounded-md border border-border px-3 py-2 text-center text-xs font-semibold text-warning hover:bg-warning/10"
                    >
                      View about to expire
                    </Link>
                  </div>
                  <div className="mt-4 divide-y divide-border">
                    {data.stockAlerts.slice(0, 5).map((item) => (
                      <div key={item.id} className="flex items-center justify-between gap-3 py-2">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium">{item.name}</p>
                          <p className="text-xs text-muted-foreground">
                            {item.sku} · {item.stockStatus}
                          </p>
                        </div>
                        <p className="font-bold font-tabular">{item.currentQty}</p>
                      </div>
                    ))}
                    {data.stockAlertCount === 0 && (
                      <p className="py-5 text-center text-sm text-muted-foreground">
                        No active stock alerts.
                      </p>
                    )}
                  </div>
                </div>

                <div className="min-w-0 rounded-lg border border-border bg-white p-4 shadow-card sm:rounded-xl">
                  <div className="flex items-center justify-between">
                    <p className="text-sm font-bold">Expense pressure</p>
                    <Banknote size={18} className="text-danger" />
                  </div>
                  <div className="mt-4 space-y-3">
                    {data.expenseCategories.length === 0 ? (
                      <p className="py-4 text-center text-sm text-muted-foreground">
                        No expenses recorded yet.
                      </p>
                    ) : (
                      data.expenseCategories.map(([category, amount]) => (
                        <div key={category}>
                          <div className="mb-1 flex justify-between text-xs">
                            <span>{category}</span>
                            <span className="font-semibold font-tabular">
                              {formatMoney(amount, settings.currency)}
                            </span>
                          </div>
                          <div className="h-2 overflow-hidden rounded-full bg-muted">
                            <div
                              className="h-full rounded-full bg-danger"
                              style={{
                                width: `${Math.max(5, (amount / Math.max(data.expenseTotal, 1)) * 100)}%`,
                              }}
                            />
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>
            </section>
          </div>
        )}
      </PermissionGate>
    </AppLayout>
  );
}
