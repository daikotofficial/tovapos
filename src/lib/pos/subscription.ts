import type { Permission } from './types';

export type SubscriptionPlanId = 'starter' | 'pro' | 'delux';

export interface SubscriptionPlan {
  id: SubscriptionPlanId;
  name: string;
  monthlyPrice: number | null;
  productLimit: number | null;
  description: string;
  features: string[];
  permissions: Permission[];
  highlight?: boolean;
}

export type BillingCycle = 'monthly' | 'yearly';

export function getPlanCyclePrice(plan: SubscriptionPlan, cycle: BillingCycle): number | null {
  if (plan.monthlyPrice === null) return null;
  return cycle === 'yearly'
    ? Math.round(plan.monthlyPrice * 12 * 0.95)
    : plan.monthlyPrice;
}

const starterPermissions: Permission[] = [
  'view-only',
  'dashboard',
  'checkout',
  'add-product',
  'edit-product',
  'delete-product',
  'inventory',
  'adjust-stock',
  'stock-management',
  'give-discount',
  'void-sale',
  'reports',
  'settings',
  'customers',
  'expiry-alerts',
  'manage-tax',
  'notifications',
  'categories',
  'hospitality-reservations',
  'hospitality-rooms',
  'hospitality-guests',
  'hospitality-payments',
  'warehouse-view',
  'warehouse-receive',
  'warehouse-process',
  'warehouse-dispatch',
  'warehouse-approve',
  'warehouse-receive-transfer',
  'warehouse-adjust',
];

const proPermissions: Permission[] = [
  ...starterPermissions,
  'credit-sales',
  'export-reports',
  'users',
  'vendors',
  'expenses',
  'refunds',
  'view-profit',
  'view-cost-price',
  'branches',
  'sync-logs',
  'expense-heads',
];

export const subscriptionPlans: Record<SubscriptionPlanId, SubscriptionPlan> = {
  starter: {
    id: 'starter',
    name: 'Starter',
    monthlyPrice: 5000,
    productLimit: 100000,
    description: 'For stores that need reliable POS, inventory, customers, and daily visibility.',
    features: [
      'Up to 100,000 distinct product/batch records (stock quantity is unlimited)',
      'POS sales and receipt history',
      'Barcode, SKU, and product-name checkout',
      'Inventory, batches, expiry, and reorder alerts',
      'Customer records and basic credit visibility',
      'Dashboard and standard sales reports',
      'Offline sales queue after first sign-in',
    ],
    permissions: starterPermissions,
  },
  pro: {
    id: 'pro',
    name: 'Pro',
    monthlyPrice: 15000,
    productLimit: 500000,
    description:
      'For growing teams that need credit control, staff controls, expenses, suppliers, and stronger reporting.',
    highlight: true,
    features: [
      'Everything in Starter',
      'Up to 500,000 distinct product/batch records (stock quantity is unlimited)',
      'Credit sales reconciliation with full or part payments',
      'Advanced reports and CSV/Excel/PDF/JSON exports',
      'Users, roles, and permission control',
      'Expenses, expense heads, and supplier tracking',
      'Profit, cost-price, and manager control reports',
      'Refund workflow and profit/cost visibility',
      'Admin-only Sync Logs with retry and discrepancy resolution',
      'Multi-branch-ready controls and sync audit trail',
    ],
    permissions: proPermissions,
  },
  delux: {
    id: 'delux',
    name: 'Delux',
    monthlyPrice: null,
    productLimit: null,
    description: 'For larger operations that need tailored rollout, onboarding, and support.',
    features: [
      'Everything in Pro',
      'Custom product scale',
      'Multi-branch rollout planning',
      'Custom onboarding and training',
      'Priority support',
      'Custom reports and workflows',
    ],
    permissions: proPermissions,
  },
};

export function isOnPremiseDeployment(): boolean {
  return process.env.NEXT_PUBLIC_DEPLOYMENT_MODE === 'onprem';
}

export function hasActiveSubscription(settings: {
  subscriptionStatus?: string;
  subscriptionRenewsAt?: string;
}): boolean {
  if (isOnPremiseDeployment()) return true;
  const renewsAt = Date.parse(String(settings.subscriptionRenewsAt || ''));
  return (
    settings.subscriptionStatus === 'active' && Number.isFinite(renewsAt) && renewsAt > Date.now()
  );
}

export function getSubscriptionPlan(planId?: string): SubscriptionPlan {
  return (
    subscriptionPlans[(planId as SubscriptionPlanId) || 'starter'] ?? subscriptionPlans.starter
  );
}

export function planAllowsPermission(planId: string | undefined, permission: Permission): boolean {
  if (isOnPremiseDeployment()) return true;
  return getSubscriptionPlan(planId).permissions.includes(permission);
}

export function getProductUsage(planId: string | undefined, currentProducts: number) {
  if (isOnPremiseDeployment()) {
    return {
      plan: subscriptionPlans.delux,
      limit: null,
      currentProducts,
      percent: 0,
      remaining: null,
      isNearLimit: false,
      isAtLimit: false,
    };
  }
  const plan = getSubscriptionPlan(planId);
  const limit = plan.productLimit;
  const percent = limit ? Math.min(100, Math.round((currentProducts / limit) * 100)) : 0;
  return {
    plan,
    limit,
    currentProducts,
    percent,
    remaining: limit ? Math.max(0, limit - currentProducts) : null,
    isNearLimit: Boolean(limit && currentProducts >= limit * 0.9),
    isAtLimit: Boolean(limit && currentProducts >= limit),
  };
}
