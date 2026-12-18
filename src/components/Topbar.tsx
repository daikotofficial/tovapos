'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  AlertTriangle,
  Clock,
  Cloud,
  Wifi,
  WifiOff,
  Menu,
  LoaderCircle,
  LifeBuoy,
} from 'lucide-react';
import Link from 'next/link';
import { usePosStore } from '@/lib/pos/PosStoreProvider';
import type { AppNotification } from '@/lib/pos/types';
import { getDaysUntilExpiry } from '@/lib/pos/stock';

interface TopbarProps {
  title: string;
  subtitle?: string;
  onOpenMenu?: () => void;
}

export default function Topbar({ title, subtitle, onOpenMenu }: TopbarProps) {
  const {
    isOnline,
    connectivity,
    syncProgress,
    pendingSyncCount,
    failedSyncCount,
    currentUser,
    inventory,
    tenant,
  } = usePosStore();
  const [showNotifs, setShowNotifs] = useState(false);
  const [currentTime, setCurrentTime] = useState('');
  const [readIds, setReadIds] = useState<Set<string>>(new Set());
  const [appNotifications, setAppNotifications] = useState<AppNotification[]>([]);
  const notificationPanelRef = useRef<HTMLDivElement>(null);
  const readStorageKey = `tovapos.readNotifications.${tenant?.id ?? 'local'}.${currentUser?.id ?? 'anonymous'}`;
  const notifications = useMemo(() => {
    const stockAlerts = inventory
      .filter((item) =>
        ['low', 'critical', 'out', 'expiring-soon', 'expired'].includes(item.stockStatus)
      )
      .slice(0, 5)
      .map((item) => {
        const daysUntilExpiry = getDaysUntilExpiry(item.expiryDate);
        return {
          id: `stock-${item.id}`,
          type: item.stockStatus === 'expired' || item.stockStatus === 'out' ? 'danger' : 'warning',
          message:
            item.stockStatus === 'expired'
              ? `${item.name} has an expired batch and needs review`
              : item.stockStatus === 'expiring-soon'
                ? `${item.name} expires in ${daysUntilExpiry} day(s)`
                : `${item.name} is ${item.stockStatus.replace('-', ' ')} (${item.currentQty} left)`,
          time: item.updatedAt ? new Date(item.updatedAt).toLocaleDateString() : 'Stock alert',
        };
      });

    if (pendingSyncCount > 0) {
      stockAlerts.push({
        id: 'sync-pending',
        type: 'info',
        message: `${pendingSyncCount} update${pendingSyncCount === 1 ? '' : 's'} waiting to be sent`,
        time: isOnline ? 'Updating' : 'Internet unavailable',
      });
    }
    if (failedSyncCount > 0) {
      stockAlerts.push({
        id: 'sync-failed',
        type: 'danger',
        message: `${failedSyncCount} synchronization ${failedSyncCount === 1 ? 'operation needs' : 'operations need'} attention`,
        time: 'Open Sync Logs',
      });
    }

    const platformAlerts = appNotifications.slice(0, 5).map((notice) => ({
      id: notice.id,
      type: notice.tone,
      message: `${notice.title}: ${notice.message}`,
      time: new Date(notice.createdAt).toLocaleDateString(),
      platform: true,
    }));

    return [...platformAlerts, ...stockAlerts];
  }, [appNotifications, failedSyncCount, inventory, isOnline, pendingSyncCount]);
  const unread = notifications.filter(
    (n) => ('platform' in n || n.type === 'warning' || n.type === 'danger') && !readIds.has(n.id)
  ).length;

  useEffect(() => {
    const raw = window.localStorage.getItem(readStorageKey);
    if (raw) {
      try {
        setReadIds(new Set(JSON.parse(raw) as string[]));
      } catch {
        setReadIds(new Set());
      }
    } else setReadIds(new Set());
  }, [readStorageKey]);

  useEffect(() => {
    let cancelled = false;
    const loadNotifications = async () => {
      try {
        const response = await fetch('/api/notifications', { cache: 'no-store' });
        const payload = (await response.json().catch(() => null)) as {
          notifications?: AppNotification[];
        } | null;
        if (!cancelled && response.ok) setAppNotifications(payload?.notifications ?? []);
      } catch {
        if (!cancelled) setAppNotifications([]);
      }
    };
    void loadNotifications();
    const refreshOnFocus = () => {
      if (document.visibilityState === 'visible') void loadNotifications();
    };
    window.addEventListener('focus', refreshOnFocus);
    document.addEventListener('visibilitychange', refreshOnFocus);
    const interval = window.setInterval(loadNotifications, 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
      window.removeEventListener('focus', refreshOnFocus);
      document.removeEventListener('visibilitychange', refreshOnFocus);
    };
  }, [tenant?.id, currentUser?.id]);

  const saveReadIds = (next: Set<string>) => {
    setReadIds(next);
    window.localStorage.setItem(readStorageKey, JSON.stringify([...next]));
  };

  useEffect(() => {
    if (!showNotifs) return;
    const closeOnOutsidePointer = (event: PointerEvent) => {
      if (
        notificationPanelRef.current &&
        !notificationPanelRef.current.contains(event.target as Node)
      ) {
        setShowNotifs(false);
      }
    };
    document.addEventListener('pointerdown', closeOnOutsidePointer);
    return () => document.removeEventListener('pointerdown', closeOnOutsidePointer);
  }, [showNotifs]);

  const markNotificationRead = (id: string) => {
    saveReadIds(new Set([...readIds, id]));
    void fetch('/api/notifications', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    }).catch(() => undefined);
  };

  useEffect(() => {
    const formatTime = () => {
      setCurrentTime(
        new Date().toLocaleString(undefined, {
          weekday: 'short',
          month: 'short',
          day: 'numeric',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        })
      );
    };

    formatTime();
    const interval = window.setInterval(formatTime, 60_000);
    return () => window.clearInterval(interval);
  }, []);

  return (
    <header className="app-topbar sticky top-0 z-30 shrink-0 border-b border-border bg-card">
      {tenant?.status === 'suspended' && (
        <div className="flex items-center gap-3 bg-danger px-4 py-2 text-xs font-bold text-white sm:px-6">
          <div className="relative z-10 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-white/15">
            <AlertTriangle size={15} />
          </div>
          <div className="relative min-w-0 flex-1 overflow-hidden whitespace-nowrap">
            <span className="inline-block animate-[marquee_18s_linear_infinite] [padding-left:100%]">
              Your account has been blocked. Please contact support to resolve this restriction.
            </span>
          </div>
          <Link
            href="/support#new-ticket"
            className="relative z-10 inline-flex shrink-0 items-center gap-1 rounded-md bg-white/15 px-2 py-1 hover:bg-white/25"
          >
            <LifeBuoy size={13} />
            Support
          </Link>
        </div>
      )}
      <div className="flex min-h-[4.25rem] items-center justify-between gap-3 px-3 py-2.5 sm:px-5 lg:px-7">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            {onOpenMenu && (
              <button
                type="button"
                onClick={onOpenMenu}
                className="flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground lg:hidden"
                aria-label="Open navigation"
              >
                <Menu size={18} />
              </button>
            )}
            <div className="min-w-0">
              <h1 className="truncate text-base font-bold leading-tight tracking-tight text-foreground sm:text-lg">
                {title}
              </h1>
              {subtitle && (
                <p className="hidden truncate pt-0.5 text-xs text-muted-foreground sm:block">{subtitle}</p>
              )}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          {/* Time */}
          <div className="hidden h-8 items-center gap-1.5 rounded-md bg-muted px-3 text-xs text-muted-foreground md:flex">
            <Clock size={12} />
            <span className="font-tabular">{currentTime || 'Loading time...'}</span>
          </div>

          <div
            className={`hidden h-8 items-center gap-1.5 rounded-md px-3 text-xs font-medium sm:flex ${
              connectivity.status === 'online'
                ? 'bg-success/10 text-success'
                : connectivity.status === 'checking'
                  ? 'bg-muted text-muted-foreground'
                  : 'bg-warning/10 text-warning'
            }`}
            title={
              connectivity.status === 'online'
                ? `TOVAPOS is online${connectivity.latencyMs === null ? '' : ` (${connectivity.latencyMs} ms response)`}`
                : connectivity.status === 'degraded'
                  ? 'The connection is unstable; sales can continue safely'
                  : connectivity.status === 'checking'
                    ? 'Checking service availability'
                    : 'TOVAPOS cannot reach the service; sales can continue on this device'
            }
          >
            {connectivity.status === 'checking' ? (
              <LoaderCircle size={12} className="animate-spin" />
            ) : connectivity.status === 'online' ? (
              <Wifi size={12} />
            ) : (
              <WifiOff size={12} />
            )}
            <span>
              {connectivity.status === 'online'
                ? 'Online'
                : connectivity.status === 'checking'
                  ? 'Checking connection'
                  : connectivity.status === 'degraded'
                    ? 'Service connection degraded'
                    : 'Offline — sales can continue'}
            </span>
          </div>

          <div className="hidden h-8 items-center gap-1.5 rounded-md bg-muted px-3 text-xs text-muted-foreground 2xl:flex">
            <Cloud size={12} />
            <span
              className="font-tabular"
              title={
                syncProgress.failed > 0
                  ? `${syncProgress.failed} synchronization group(s) need retry`
                  : undefined
              }
            >
              {syncProgress.isSyncing
                ? `Sending ${syncProgress.completed}/${syncProgress.total}`
                : failedSyncCount > 0 && pendingSyncCount > 0
                  ? `${pendingSyncCount} waiting · ${failedSyncCount} need attention`
                  : failedSyncCount > 0
                    ? `${failedSyncCount} need attention`
                    : `${pendingSyncCount} update${pendingSyncCount === 1 ? '' : 's'} waiting`}
            </span>
          </div>

          {currentUser && (
            <Link
              href="/settings#account-security"
              className="hidden h-8 max-w-[220px] items-center gap-2 rounded-md bg-primary/10 px-3 text-xs font-semibold text-primary hover:bg-primary/15 xl:flex"
              title="Open your account settings"
            >
              <span className="truncate">{currentUser.name}</span>
              <span className="capitalize text-primary/70">
                {currentUser.role.replace('-', ' ')}
              </span>
            </Link>
          )}

          {/* Notifications */}
          <div ref={notificationPanelRef} className="relative">
            <button
              onClick={() => setShowNotifs(!showNotifs)}
              className="relative flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground transition-colors duration-150 hover:bg-muted hover:text-foreground"
              aria-label="Open alerts"
            >
              <Bell size={18} />
              {unread > 0 && (
                <span className="absolute top-1 right-1 w-4 h-4 bg-danger text-white text-[9px] font-bold rounded-full flex items-center justify-center">
                  {unread}
                </span>
              )}
            </button>

            {showNotifs && (
              <div className="absolute right-0 top-full mt-2 w-[min(20rem,calc(100vw-2rem))] bg-card border border-border rounded-xl shadow-modal z-50 fade-in">
                <div className="flex items-center justify-between px-4 py-3 border-b border-border">
                  <span className="text-sm font-semibold text-foreground">Alerts</span>
                  <span className="text-xs text-muted-foreground">{unread} unread</span>
                </div>
                <div className="max-h-72 overflow-y-auto scrollbar-thin">
                  {notifications.length === 0 ? (
                    <div className="px-4 py-8 text-center text-xs text-muted-foreground">
                      No active alerts.
                    </div>
                  ) : (
                    notifications.map((n) => (
                      <div
                        key={n.id}
                        onClick={() => markNotificationRead(n.id)}
                        className="flex items-start gap-3 border-b border-border px-4 py-3 transition-colors duration-100 last:border-0 hover:bg-muted/50"
                      >
                        <AlertTriangle
                          size={14}
                          className={`mt-0.5 shrink-0 ${n.type === 'danger' ? 'text-danger' : n.type === 'warning' ? 'text-warning' : 'text-info'}`}
                        />
                        <div className="flex-1 min-w-0">
                          <p
                            className={`text-xs leading-relaxed ${
                              readIds.has(n.id) ? 'text-muted-foreground' : 'text-foreground'
                            }`}
                          >
                            {n.message}
                          </p>
                          <p className="mt-1 text-[10px] text-muted-foreground">{n.time}</p>
                        </div>
                      </div>
                    ))
                  )}
                </div>
                <div className="px-4 py-2 border-t border-border">
                  <button
                    type="button"
                    onClick={() => saveReadIds(new Set(notifications.map((item) => item.id)))}
                    className="text-xs text-primary font-medium hover:underline"
                  >
                    Mark all as read
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </header>
  );
}
