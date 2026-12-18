'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { toast } from 'sonner';
import AppLogo from '@/components/ui/AppLogo';
import {
  ShoppingCart,
  Package,
  Boxes,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  TrendingUp,
  Users,
  UserCircle,
  Settings,
  LogOut,
  LayoutDashboard,
  ShieldCheck,
  Truck,
  WalletCards,
  Bell,
  Tags,
  History,
  LifeBuoy,
  BedDouble,
  CalendarCheck,
  ReceiptText,
  Warehouse,
  Barcode,
  RotateCcw,
  CheckCircle2,
} from 'lucide-react';
import { usePosStore } from '@/lib/pos/PosStoreProvider';
import { Permission } from '@/lib/pos/types';

interface NavItem {
  id: string;
  label: string;
  href: string;
  icon: React.ElementType;
  badge?: number;
  badgeColor?: string;
  group: string;
  permission?: Permission | Permission[];
  order: number;
  adminOnly?: boolean;
}

interface ReportNavItem {
  id: string;
  label: string;
  href: string;
  permission?: Permission;
}

const navItems: NavItem[] = [
  {
    id: 'nav-dashboard',
    label: 'Dashboard',
    href: '/dashboard',
    icon: LayoutDashboard,
    group: 'Dashboard',
    permission: 'dashboard',
    order: 1,
  },
  {
    id: 'nav-sales',
    label: 'POS / Sales',
    href: '/sales',
    icon: ShoppingCart,
    group: 'Sales',
    permission: 'checkout',
    order: 1,
  },
  {
    id: 'nav-my-sales-history',
    label: 'My Sales History',
    href: '/my-sales-history',
    icon: History,
    group: 'Sales',
    permission: 'checkout',
    order: 2,
  },
  {
    id: 'nav-refunds',
    label: 'Refunds & Returns',
    href: '/refunds',
    icon: RotateCcw,
    group: 'Sales',
    permission: 'refunds',
    order: 3,
  },
  {
    id: 'nav-inventory',
    label: 'Products & Inventory',
    href: '/inventory-management',
    icon: Package,
    badge: 4,
    badgeColor: 'bg-warning text-white',
    group: 'Inventory',
    permission: 'inventory',
    order: 2,
  },
  {
    id: 'nav-barcodes',
    label: 'Barcode Management',
    href: '/barcode-management',
    icon: Barcode,
    group: 'Inventory',
    permission: 'inventory',
    order: 2.5,
  },
  {
    id: 'nav-stock-management',
    label: 'Stock Management',
    href: '/stock-management',
    icon: Boxes,
    group: 'Inventory',
    permission: ['add-product', 'adjust-stock'],
    order: 3,
  },
  {
    id: 'nav-warehouse-overview',
    label: 'Overview',
    href: '/warehouse',
    icon: Warehouse,
    group: 'Inventory House',
    permission: 'warehouse-view',
    order: 1,
  },
  {
    id: 'nav-warehouse-receive',
    label: 'Receive into Warehouse',
    href: '/warehouse/receive',
    icon: Truck,
    group: 'Inventory House',
    permission: 'warehouse-receive',
    order: 2,
  },
  {
    id: 'nav-warehouse-process',
    label: 'Process Items',
    href: '/warehouse/process',
    icon: Boxes,
    group: 'Inventory House',
    permission: 'warehouse-process',
    order: 3,
  },
  {
    id: 'nav-warehouse-release',
    label: 'Release / Send',
    href: '/warehouse/release',
    icon: Truck,
    group: 'Inventory House',
    permission: ['warehouse-dispatch', 'warehouse-receive-transfer', 'warehouse-approve'],
    order: 4,
  },
  {
    id: 'nav-warehouse-approvals',
    label: 'Approvals',
    href: '/warehouse/approvals',
    icon: CheckCircle2,
    group: 'Inventory House',
    permission: 'warehouse-approve',
    order: 5,
  },
  {
    id: 'nav-warehouse-products',
    label: 'Products',
    href: '/warehouse/products',
    icon: Boxes,
    group: 'Inventory House',
    permission: 'warehouse-receive',
    order: 6,
  },
  {
    id: 'nav-warehouse-locations',
    label: 'Locations',
    href: '/warehouse/locations',
    icon: Warehouse,
    group: 'Inventory House',
    permission: 'warehouse-view',
    order: 7,
  },
  {
    id: 'nav-warehouse-reports',
    label: 'Reports',
    href: '/warehouse/reports',
    icon: TrendingUp,
    group: 'Inventory House',
    permission: 'reports',
    order: 8,
  },
  {
    id: 'nav-reservations',
    label: 'Reservations',
    href: '/reservations',
    icon: CalendarCheck,
    group: 'Hospitality',
    permission: 'dashboard',
    order: 4,
  },
  {
    id: 'nav-rooms-services',
    label: 'Rooms & Services',
    href: '/rooms-services',
    icon: BedDouble,
    group: 'Hospitality',
    permission: 'dashboard',
    order: 5,
  },
  {
    id: 'nav-categories',
    label: 'Categories',
    href: '/categories',
    icon: Tags,
    group: 'Inventory',
    permission: 'categories',
    order: 3,
  },
  {
    id: 'nav-vendors',
    label: 'Suppliers',
    href: '/vendors',
    icon: Truck,
    group: 'Relationships',
    permission: 'vendors',
    order: 2,
  },
  {
    id: 'nav-expenses',
    label: 'Expenses',
    href: '/expenses',
    icon: WalletCards,
    group: 'Money',
    permission: 'expenses',
    order: 1,
  },
  {
    id: 'nav-input-vat',
    label: 'Input VAT Register',
    href: '/input-vat',
    icon: ReceiptText,
    group: 'Money',
    permission: 'manage-tax',
    order: 4,
  },
  {
    id: 'nav-expense-heads',
    label: 'Expense Heads',
    href: '/expense-heads',
    icon: Tags,
    group: 'Money',
    permission: 'expense-heads',
    order: 2,
  },
  {
    id: 'nav-credit-sales',
    label: 'Credit Sales',
    href: '/credit-sales',
    icon: WalletCards,
    group: 'Money',
    permission: 'credit-sales',
    order: 3,
  },
  {
    id: 'nav-customers',
    label: 'Customers',
    href: '/customers',
    icon: Users,
    group: 'Relationships',
    permission: 'customers',
    order: 1,
  },
  {
    id: 'nav-users',
    label: 'Users & Roles',
    href: '/users',
    icon: ShieldCheck,
    group: 'Admin',
    permission: 'users',
    order: 1,
  },
  {
    id: 'nav-sync-logs',
    label: 'Sync Logs',
    href: '/sync-logs',
    icon: History,
    group: 'Admin',
    permission: 'sync-logs',
    order: 2,
  },
  {
    id: 'nav-notifications',
    label: 'Notifications',
    href: '/notifications',
    icon: Bell,
    group: 'Admin',
    permission: 'notifications',
    order: 3,
  },
  {
    id: 'nav-support',
    label: 'Support',
    href: '/support',
    icon: LifeBuoy,
    group: 'Admin',
    permission: 'dashboard',
    order: 4,
  },
  {
    id: 'nav-account',
    label: 'My Account',
    href: '/settings#account-security',
    icon: UserCircle,
    group: 'Admin',
    order: 4.5,
  },
  {
    id: 'nav-settings',
    label: 'Business Settings',
    href: '/settings',
    icon: Settings,
    group: 'Admin',
    permission: 'settings',
    order: 5,
  },
];

const reportItems: ReportNavItem[] = [
  { id: 'report-overview', label: 'Overview', href: '/reports?view=overview' },
  { id: 'report-sales', label: 'Sales', href: '/reports?view=sales' },
  {
    id: 'report-credit-sales',
    label: 'Credit Sales',
    href: '/reports?view=credit-sales',
  },
  { id: 'report-cashier', label: 'By Cashier', href: '/reports?view=sales-by-cashier' },
  { id: 'report-product', label: 'By Product', href: '/reports?view=sales-by-product' },
  { id: 'report-category', label: 'By Category', href: '/reports?view=sales-by-category' },
  { id: 'report-payment', label: 'Payments', href: '/reports?view=payment-methods' },
  { id: 'report-profit', label: 'Profit', href: '/reports?view=profit' },
  { id: 'report-inventory', label: 'Inventory', href: '/reports?view=inventory' },
  { id: 'report-low-stock', label: 'Low Stock', href: '/reports?view=low-stock' },
  { id: 'report-expiring', label: 'Expiring', href: '/reports?view=expiring' },
  { id: 'report-expired', label: 'Expired', href: '/reports?view=expired' },
  { id: 'report-stock-ledger', label: 'Stock Movement', href: '/reports?view=stock-ledger' },
  {
    id: 'report-expenses',
    label: 'Expenses',
    href: '/reports?view=expenses',
  },
  { id: 'report-customers', label: 'Customers', href: '/reports?view=customers' },
  {
    id: 'report-suppliers',
    label: 'Suppliers',
    href: '/reports?view=suppliers',
  },
  { id: 'report-tax', label: 'VAT / Tax', href: '/reports?view=vat' },
  { id: 'report-discounts', label: 'Discounts', href: '/reports?view=discounts' },
  { id: 'report-refunds', label: 'Refunds', href: '/reports?view=refunds' },
  { id: 'report-voided', label: 'Voided Sales', href: '/reports?view=voided' },
  { id: 'report-closing', label: 'Cashier Closing', href: '/reports?view=cashier-closing' },
  { id: 'report-eod', label: 'End of Day', href: '/reports?view=end-of-day' },
  { id: 'report-audit', label: 'Audit', href: '/reports?view=audit' },
];

const groups = [
  'Dashboard',
  'Sales',
  'Inventory',
  'Inventory House',
  'Hospitality',
  'Relationships',
  'Money',
  'Insights',
  'Admin',
];

function groupForPath(pathname: string, businessMode: string): string {
  if (pathname === '/reports' || pathname === '/hospitality-reports') return 'Insights';
  const activeItem = navItems.find((item) => {
    if (item.id === 'nav-customers' && businessMode === 'hospitality') {
      return pathname === '/guests';
    }
    return pathname === item.href;
  });
  return activeItem?.group ?? 'Sales';
}

interface SidebarProps {
  collapsed: boolean;
  onToggle: () => void;
  onNavigate?: () => void;
  mobile?: boolean;
}

export default function Sidebar({ collapsed, onToggle, onNavigate, mobile = false }: SidebarProps) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const router = useRouter();
  const { inventory, hasViewPermission, currentUser, signOut, settings, activeBusinessMode } =
    usePosStore();
  const isViewOnly = Boolean(
    currentUser?.permissions.includes('view-only') &&
    currentUser.role !== 'owner' &&
    currentUser.role !== 'super-admin'
  );
  const canUseHospitality = activeBusinessMode === 'hospitality';
  const visibleNavItems = navItems.filter((item) => {
    if (item.id === 'nav-barcodes' && settings.barcodePrintingEnabled === false) return false;
    if (['nav-reservations', 'nav-rooms-services'].includes(item.id)) {
      return canUseHospitality;
    }
    if (activeBusinessMode === 'hospitality') {
      return ![
        'nav-sales',
        'nav-inventory',
        'nav-categories',
        'nav-vendors',
        'nav-input-vat',
      ].includes(item.id);
    }
    return true;
  });
  const [openGroup, setOpenGroup] = useState<string | null>(() =>
    groupForPath(pathname, activeBusinessMode)
  );
  const activeReport = searchParams.get('view') ?? 'overview';
  const lowStockCount = inventory.filter(
    (item) =>
      item.stockStatus === 'low' ||
      item.stockStatus === 'critical' ||
      item.stockStatus === 'out' ||
      item.stockStatus === 'expiring-soon' ||
      item.stockStatus === 'expired'
  ).length;

  return (
    <aside
      className="app-sidebar relative flex h-full min-h-0 flex-col border-r shadow-sidebar transition-all duration-300 ease-smooth"
      style={{ width: collapsed ? 76 : mobile ? '100%' : 272 }}
    >
      {/* Logo */}
      <div
        className={`flex items-center gap-3 border-b border-white/10 bg-black/10 px-4 py-4 ${collapsed ? 'justify-center px-2' : ''}`}
      >
        <AppLogo src={settings.logoUrl || undefined} size={32} />
        {!collapsed && (
          <div className="flex flex-col min-w-0">
            <span className="font-semibold text-sm leading-tight text-white">
              {settings.businessName || 'TOVAPOS'}
            </span>
            <span className="text-xs leading-tight text-white/65">
              {activeBusinessMode === 'hospitality' ? 'Hospitality' : 'Retail POS'}
            </span>
          </div>
        )}
      </div>

      {/* Nav */}
      <nav className="min-h-0 flex-1 overflow-y-auto overscroll-contain scrollbar-thin py-2 pb-4">
        {groups.map((group) => {
          const items = visibleNavItems
            .filter(
              (n) =>
                n.group === group &&
                (!isViewOnly || ['nav-dashboard', 'nav-account'].includes(n.id)) &&
                (!n.permission ||
                  (Array.isArray(n.permission)
                    ? n.permission.some((permission) => hasViewPermission(permission))
                    : hasViewPermission(n.permission))) &&
                (!n.adminOnly ||
                  currentUser?.role === 'owner' ||
                  currentUser?.role === 'super-admin')
            )
            .sort((a, b) => a.order - b.order);
          const showReports =
            group === 'Insights' &&
            activeBusinessMode !== 'hospitality' &&
            hasViewPermission('reports');
          const showHospitalityReports =
            group === 'Insights' &&
            activeBusinessMode === 'hospitality' &&
            hasViewPermission('reports');
          if (items.length === 0 && !showReports && !showHospitalityReports) return null;
          const groupOpen = group === 'Dashboard' || collapsed || openGroup === group;
          return (
            <div key={`group-${group}`} className="mb-1">
              {!collapsed && group !== 'Dashboard' && (
                <button
                  type="button"
                  onClick={() => setOpenGroup((current) => (current === group ? null : group))}
                  className="flex w-full items-center justify-between px-4 pt-4 pb-1.5 text-left text-[10px] font-semibold uppercase tracking-[0.12em] text-white/50 hover:text-white/80"
                  aria-expanded={groupOpen}
                >
                  <span>{group}</span>
                  <ChevronDown
                    size={13}
                    className={`transition-transform ${groupOpen ? 'rotate-180' : ''}`}
                  />
                </button>
              )}
              {showReports && (
                <div className="relative group px-2">
                  <button
                    type="button"
                    onClick={() =>
                      setOpenGroup((current) => (current === 'Insights' ? null : 'Insights'))
                    }
                    className={`flex w-full items-center gap-3 rounded-md px-3 py-2.5 text-left transition-colors duration-150 ${
                      pathname === '/reports'
                        ? 'app-nav-active font-semibold'
                        : 'text-white/70 hover:bg-white/8 hover:text-white'
                    } ${collapsed ? 'justify-center px-2' : ''}`}
                  >
                    <TrendingUp size={18} className="shrink-0" />
                    {!collapsed && <span className="flex-1 truncate text-sm">Reports</span>}
                    {!collapsed && (
                      <ChevronDown
                        size={14}
                        className={`transition-transform ${groupOpen ? 'rotate-180' : ''}`}
                      />
                    )}
                  </button>
                  {collapsed && (
                    <div className="absolute left-full top-1/2 z-50 ml-2 -translate-y-1/2 pointer-events-none opacity-0 transition-opacity duration-150 group-hover:opacity-100">
                      <div className="rounded-md bg-foreground px-2 py-1.5 text-xs font-medium text-background shadow-modal">
                        Reports
                      </div>
                    </div>
                  )}
                  {!collapsed && groupOpen && (
                    <div className="ml-6 mt-1 space-y-1 border-l border-white/15 pl-2">
                      {reportItems
                        .filter(
                          (report) => !report.permission || hasViewPermission(report.permission)
                        )
                        .map((report) => {
                          const isReportActive =
                            pathname === '/reports' && report.href.includes(`view=${activeReport}`);
                          return (
                            <Link
                              key={report.id}
                              href={report.href}
                              onClick={onNavigate}
                              className={`block rounded-md px-3 py-2 text-xs font-semibold transition-colors ${
                                isReportActive
                                  ? 'bg-white/10 text-white'
                                  : 'text-white/65 hover:bg-white/8 hover:text-white'
                              }`}
                            >
                              {report.label}
                            </Link>
                          );
                        })}
                    </div>
                  )}
                </div>
              )}
              {showHospitalityReports && groupOpen && (
                <Link
                  href="/hospitality-reports"
                  onClick={onNavigate}
                  className={`mx-2 flex items-center gap-3 rounded-md px-3 py-2.5 text-sm font-semibold transition-colors ${pathname === '/hospitality-reports' ? 'app-nav-active' : 'text-white/75 hover:bg-white/8 hover:text-white'} ${collapsed ? 'justify-center px-2' : ''}`}
                >
                  <TrendingUp size={18} className="shrink-0" />
                  {!collapsed && <span className="truncate">Reports</span>}
                </Link>
              )}

              {groupOpen &&
                items.map((item) => {
                  const Icon = item.icon;
                  const destination =
                    activeBusinessMode === 'hospitality' && item.id === 'nav-customers'
                      ? '/guests'
                      : item.href;
                  const isActive = pathname === destination;
                  const displayLabel =
                    activeBusinessMode === 'hospitality'
                      ? item.id === 'nav-customers'
                        ? 'Guests'
                        : item.id === 'nav-credit-sales'
                          ? 'Unpaid Bookings'
                          : item.id === 'nav-expenses'
                            ? 'Hospitality Expenses'
                            : item.id === 'nav-expense-heads'
                              ? 'Hospitality Expense Heads'
                              : item.label
                      : item.label;
                  const badge = item.id === 'nav-inventory' ? lowStockCount : (item.badge ?? 0);
                  const badgeColor = item.badgeColor ?? 'bg-warning text-white';
                  return (
                    <div key={item.id} className="relative group px-2">
                      <Link
                        href={destination}
                        onClick={onNavigate}
                        className={`flex items-center gap-3 px-3 py-2.5 rounded-md transition-all duration-150 ${
                          isActive
                            ? 'app-nav-active font-semibold'
                            : 'text-white/75 hover:bg-white/8 hover:text-white'
                        } ${collapsed ? 'justify-center px-2' : ''}`}
                      >
                        <Icon size={18} className="shrink-0" />
                        {!collapsed && (
                          <span className="text-[15px] flex-1 truncate">{displayLabel}</span>
                        )}
                        {!collapsed && badge > 0 && (
                          <span
                            className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${badgeColor}`}
                          >
                            {badge}
                          </span>
                        )}
                      </Link>
                      {/* Tooltip for collapsed */}
                      {collapsed && (
                        <div className="absolute left-full top-1/2 -translate-y-1/2 ml-2 z-50 pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity duration-150">
                          <div className="bg-foreground text-background text-xs font-medium px-2 py-1.5 rounded-md whitespace-nowrap shadow-modal flex items-center gap-2">
                            {displayLabel}
                            {badge > 0 && (
                              <span
                                className={`text-[9px] font-semibold px-1 py-0.5 rounded-full ${badgeColor}`}
                              >
                                {badge}
                              </span>
                            )}
                          </div>
                        </div>
                      )}
                      {collapsed && badge > 0 && (
                        <span
                          className={`absolute top-1 right-1 text-[8px] font-bold w-4 h-4 flex items-center justify-center rounded-full ${badgeColor}`}
                        >
                          {badge}
                        </span>
                      )}
                    </div>
                  );
                })}
            </div>
          );
        })}
      </nav>

      {/* Bottom: User + Collapse */}
      <div className="border-t border-white/12 bg-black/10">
        {!collapsed && (
          <div className="flex items-center gap-3 px-4 py-3.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/15 bg-white/10">
              <span className="text-xs font-semibold text-white">{(currentUser?.name ?? 'U').slice(0, 2).toUpperCase()}</span>
            </div>
            <div className="flex-1 min-w-0">
              <p className="truncate text-sm font-semibold text-white">
                {currentUser?.name ?? 'No user'}
              </p>
              <p className="truncate text-xs capitalize text-white/55">
                {currentUser?.role.replace('-', ' ') ?? 'Unassigned'}
              </p>
            </div>
            <button
              onClick={async () => {
                try {
                  await signOut();
                  router.replace('/sign-up-login');
                  router.refresh();
                } catch (error) {
                  toast.error(error instanceof Error ? error.message : 'Unable to sign out');
                }
              }}
              className="rounded-md p-2 text-white/60 transition-colors duration-150 hover:bg-white/10 hover:text-white"
              title="Sign out"
            >
              <LogOut size={14} />
            </button>
          </div>
        )}
        <button
          onClick={onToggle}
          className={`w-full flex items-center justify-center border-t border-white/10 py-3 text-white/55 transition-colors duration-150 hover:bg-white/8 hover:text-white ${collapsed ? '' : 'gap-2'}`}
        >
          {collapsed ? (
            <ChevronRight size={16} />
          ) : (
            <>
              <ChevronLeft size={16} />
              <span className="text-xs font-medium">Collapse</span>
            </>
          )}
        </button>
      </div>
    </aside>
  );
}
