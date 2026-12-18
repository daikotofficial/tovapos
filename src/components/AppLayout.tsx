'use client';

import React, { Suspense, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { LayoutDashboard, LifeBuoy, Package, ShoppingCart, TrendingUp, X } from 'lucide-react';
import Sidebar from './Sidebar';
import Topbar from './Topbar';
import BrandLoader from './ui/BrandLoader';
import { usePosStore } from '@/lib/pos/PosStoreProvider';
import { Permission } from '@/lib/pos/types';
import { brandForeground, normalizeBrandColor } from '@/lib/pos/theme';

interface AppLayoutProps {
  children: React.ReactNode;
  title: string;
  subtitle?: string;
}

const mobileNavItems: {
  label: string;
  href: string;
  icon: React.ElementType;
  permission: Permission | Permission[];
}[] = [
  { label: 'Home', href: '/dashboard', icon: LayoutDashboard, permission: 'dashboard' },
  { label: 'Sales', href: '/sales', icon: ShoppingCart, permission: 'checkout' },
  { label: 'Stock', href: '/stock-management', icon: Package, permission: ['stock-management', 'adjust-stock'] },
  { label: 'Reports', href: '/reports', icon: TrendingUp, permission: 'reports' },
  { label: 'Support', href: '/support', icon: LifeBuoy, permission: 'dashboard' },
];

function isMobileNavItemActive(pathname: string, href: string): boolean {
  if (href === '/sales') {
    return ['/sales', '/my-sales-history', '/refunds', '/credit-sales'].includes(pathname);
  }
  if (href === '/stock-management') {
    return [
      '/stock-management',
      '/inventory-management',
      '/categories',
      '/barcode-management',
      '/warehouse',
    ].some((path) => pathname === path || pathname.startsWith(`${path}/`));
  }
  if (href === '/reports') {
    return (
      pathname === '/reports' ||
      pathname.startsWith('/reports/') ||
      pathname === '/hospitality-reports'
    );
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}

export default function AppLayout({ children, title, subtitle }: AppLayoutProps) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const router = useRouter();
  const pathname = usePathname();
  const { isHydrated, isAuthenticated, hasViewPermission, currentUser, settings } = usePosStore();
  const brandColor = normalizeBrandColor(settings.themeColor);
  const isViewOnly = Boolean(
    currentUser?.permissions.includes('view-only') &&
      currentUser.role !== 'owner' &&
      currentUser.role !== 'super-admin'
  );

  React.useEffect(() => {
    if (isHydrated && !isAuthenticated) {
      router.replace('/sign-up-login');
    }
  }, [isAuthenticated, isHydrated, router]);

  if (!isHydrated || !isAuthenticated) {
    return (
      <BrandLoader message={isHydrated ? 'Taking you to sign in...' : 'Preparing TOVAPOS...'} />
    );
  }

  return (
    <div
      className="pos-app-shell flex h-screen h-[100dvh] w-full max-w-full overflow-hidden bg-background text-foreground selection:bg-primary/15"
      style={
        {
          '--primary': brandColor,
          '--ring': brandColor,
          '--primary-foreground': brandForeground(brandColor),
        } as React.CSSProperties
      }
    >
      <div className="hidden shrink-0 lg:block">
        <Suspense fallback={<div className="h-full w-60 border-r border-border bg-card" />}>
          <Sidebar collapsed={collapsed} onToggle={() => setCollapsed(!collapsed)} />
        </Suspense>
      </div>
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <Topbar title={title} subtitle={subtitle} onOpenMenu={() => setMobileMenuOpen(true)} />
        <main className="app-main relative flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto bg-background pb-[calc(5.25rem+env(safe-area-inset-bottom))] scrollbar-thin lg:pb-0">
          <div className="pos-page min-w-0 w-full flex-none lg:min-h-0 lg:flex-1">{children}</div>
        </main>

        <footer className={`app-footer hidden shrink-0 border-t px-5 py-2.5 text-xs lg:block ${pathname === '/sales' ? '!hidden' : ''}`}>
          <div className="mx-auto flex max-w-screen-2xl items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <p className="text-xs font-bold tracking-wide text-foreground">TOVAPOS</p>
              <span className="h-3.5 w-px bg-border" />
              <p className="truncate text-muted-foreground">&copy; 2026 TOVAPOS. All rights reserved.</p>
            </div>

            <a
              href="https://daikot.com.ng"
              target="_blank"
              rel="noreferrer"
              className="inline-flex min-h-8 items-center rounded-md border border-border bg-card px-3 py-1.5 text-[10px] font-bold tracking-wide text-muted-foreground transition-colors hover:border-primary/40 hover:bg-primary/5 hover:text-foreground"
            >
              POWERED BY DAIKOT
            </a>
          </div>
        </footer>
      </div>
      <Link
        href="/support#new-ticket"
        className={`fixed right-4 z-40 hidden h-12 w-12 items-center justify-center rounded-full bg-primary text-white shadow-modal transition-transform hover:scale-105 hover:bg-primary/90 focus:outline-none focus:ring-2 focus:ring-primary/30 lg:bottom-5 lg:inline-flex ${
          pathname === '/support' ? 'bottom-20 opacity-70 lg:opacity-70' : 'bottom-20'
        }`}
        aria-label="Open support"
        title="Open support"
      >
        <LifeBuoy size={22} />
      </Link>
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button
            type="button"
            className="absolute inset-0 bg-foreground/40"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Close navigation overlay"
          />
          <div className="relative h-full w-[min(86vw,320px)] bg-card shadow-modal">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(false)}
              className="absolute right-3 top-3 z-10 flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
              aria-label="Close navigation"
            >
              <X size={17} />
            </button>
            <Suspense fallback={<div className="h-screen w-full bg-card" />}>
              <Sidebar
                collapsed={false}
                mobile
                onToggle={() => setMobileMenuOpen(false)}
                onNavigate={() => setMobileMenuOpen(false)}
              />
            </Suspense>
          </div>
        </div>
      )}
      <nav className="app-mobile-nav fixed inset-x-0 bottom-0 z-40 border-t px-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))] pt-2 lg:hidden">
        <div className="mx-auto grid max-w-lg grid-cols-5 gap-1">
          {mobileNavItems
            .filter((item) => (!isViewOnly || ['/dashboard', '/reports'].includes(item.href)) && (Array.isArray(item.permission)
              ? item.permission.some((permission) => hasViewPermission(permission))
              : hasViewPermission(item.permission)))
            .map((item) => {
              const Icon = item.icon;
              const active = isMobileNavItemActive(pathname, item.href);
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`flex h-12 flex-col items-center justify-center gap-1 rounded-md text-[10px] font-semibold transition-colors ${
                    active
                      ? 'app-mobile-nav-active bg-muted text-foreground'
                      : 'text-muted-foreground hover:bg-muted hover:text-foreground'
                  }`}
                >
                  <Icon size={17} />
                  <span>{item.label}</span>
                </Link>
              );
            })}
        </div>
      </nav>
    </div>
  );
}
