'use client';

import React, { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  Bell,
  Barcode,
  Building2,
  CheckCircle2,
  CreditCard,
  KeyRound,
  Loader2,
  Palette,
  Printer,
  Receipt,
  Save,
  Settings,
  ShieldCheck,
  Wifi,
  Eye,
  EyeOff,
  Plus,
  Trash2,
  MonitorSmartphone,
} from 'lucide-react';
import AppLayout from '@/components/AppLayout';
import PermissionGate from '@/components/PermissionGate';
import NiceSelect from '@/components/ui/NiceSelect';
import { usePosStore } from '@/lib/pos/PosStoreProvider';
import { BusinessSettings, BusinessMode, InventoryItem } from '@/lib/pos/types';
import AppImage from '@/components/ui/AppImage';
import { toast } from 'sonner';
import { brandForeground, normalizeBrandColor, tenantThemeModeKey } from '@/lib/pos/theme';
import {
  getCustomerDisplayDevices,
  pairCustomerDisplay,
  saveCustomerDisplayPath,
  saveCustomerDisplayToken,
  updateCustomerDisplay,
  type CustomerDisplayDevice,
} from '@/lib/customer-display/connector';
import {
  getProductUsage,
  hasActiveSubscription,
  isOnPremiseDeployment,
  subscriptionPlans,
  type SubscriptionPlanId,
} from '@/lib/pos/subscription';

export default function SettingsPage() {
  return (
    <Suspense fallback={null}>
      <SettingsPageContent />
    </Suspense>
  );
}

function SettingsPageContent() {
  const { settings, updateSettings, pendingSyncCount, inventory, isHydrated, currentUser, tenant, applyInventorySnapshot } =
    usePosStore();
  const [form, setForm] = useState<BusinessSettings>(settings);
  const [saved, setSaved] = useState(false);
  const [billingCycle, setBillingCycle] = useState<'monthly' | 'yearly'>('monthly');
  const [payingPlan, setPayingPlan] = useState<SubscriptionPlanId | null>(null);
  const [bulkTaxCategory, setBulkTaxCategory] = useState('');
  const [bulkTaxId, setBulkTaxId] = useState('');
  const [bulkTaxRate, setBulkTaxRate] = useState(0);
  const [bulkTaxMode, setBulkTaxMode] = useState<'inclusive' | 'exclusive'>('exclusive');
  const [isApplyingBulkTax, setIsApplyingBulkTax] = useState(false);
  const searchParams = useSearchParams();
  const isHospitality = settings.businessMode === 'hospitality';
  const isOnPremise = isOnPremiseDeployment();
  const productUsage = getProductUsage(settings.subscriptionPlanId, inventory.length);
  const planOptions = Object.values(subscriptionPlans);
  const subscriptionIsActive = hasActiveSubscription(settings);
  const subscriptionExpiry = settings.subscriptionRenewsAt
    ? new Date(settings.subscriptionRenewsAt)
    : null;
  const hasValidExpiry = Boolean(subscriptionExpiry && Number.isFinite(subscriptionExpiry.getTime()));
  const expiryLabel = hasValidExpiry
    ? subscriptionExpiry!.toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      })
    : 'Not set';
  const subscriptionState = subscriptionIsActive
    ? 'Active'
    : settings.subscriptionStatus === 'active'
      ? 'Expired or incomplete'
      : settings.subscriptionStatus ?? 'Not active';
  const isViewOnly = Boolean(
    currentUser?.permissions.includes('view-only') &&
    currentUser.role !== 'owner' &&
    currentUser.role !== 'super-admin'
  );

  useEffect(() => {
    setForm(settings);
  }, [settings]);

  useEffect(() => {
    const reference = searchParams.get('reference') || searchParams.get('trxref');
    if (!reference || searchParams.get('payment') !== 'callback') return;
    let cancelled = false;
    void fetch('/api/subscription/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reference }),
    })
      .then(async (response) => {
        const payload = (await response.json().catch(() => null)) as { error?: string } | null;
        if (!response.ok) throw new Error(payload?.error || 'Payment verification failed.');
        if (!cancelled) toast.success('Payment verified. Your subscription is now active.');
        window.history.replaceState({}, '', '/settings');
        window.location.reload();
      })
      .catch((error) => {
        if (!cancelled)
          toast.error(error instanceof Error ? error.message : 'Payment verification failed.');
      });
    return () => {
      cancelled = true;
    };
  }, [searchParams]);

  useEffect(() => {
    if (!isHydrated) return;
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    const appShell = document.querySelector<HTMLElement>('.pos-app-shell');
    const nextTheme = form.themeMode ?? 'light';
    root.dataset.theme = nextTheme;
    if (tenant?.id) window.localStorage.setItem(tenantThemeModeKey(tenant.id), nextTheme);
    if (appShell) {
      const brandColor = normalizeBrandColor(form.themeColor);
      appShell.style.setProperty('--primary', brandColor);
      appShell.style.setProperty('--ring', brandColor);
      appShell.style.setProperty('--primary-foreground', brandForeground(brandColor));
      appShell.style.setProperty(
        '--font-sans',
        `${form.fontFamily ?? 'Inter'}, ui-sans-serif, system-ui, sans-serif`
      );
    }
  }, [form.fontFamily, form.themeColor, form.themeMode, isHydrated, tenant?.id]);

  const save = async () => {
    try {
      await updateSettings(form);
      setSaved(true);
      toast.success('Settings saved successfully.');
      window.setTimeout(() => setSaved(false), 1800);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to save settings.');
    }
  };

  const bulkTaxOptions = settings.taxRates?.filter((tax) => tax.active) ?? [];
  const bulkCategoryOptions = Array.from(
    new Set([...(settings.productCategories ?? []), ...inventory.map((item) => item.category)])
  ).filter(Boolean).sort();
  const bulkTaxProductCount = bulkTaxCategory
    ? inventory.filter((item) => item.category.trim().toLowerCase() === bulkTaxCategory.trim().toLowerCase()).length
    : 0;
  const applyBulkTax = async () => {
    if (!bulkTaxCategory) {
      toast.error('Select a product category first.');
      return;
    }
    setIsApplyingBulkTax(true);
    try {
      const response = await fetch('/api/commands/tax-category', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category: bulkTaxCategory, taxId: bulkTaxId, taxRate: bulkTaxRate, taxMode: bulkTaxMode }),
      });
      const payload = (await response.json().catch(() => null)) as { updatedItems?: InventoryItem[]; updatedCount?: number; error?: string } | null;
      if (!response.ok || !payload?.updatedItems) {
        throw new Error(payload?.error ?? 'Unable to apply VAT settings to this category.');
      }
      await Promise.all(payload.updatedItems.map((item) => applyInventorySnapshot(item)));
      toast.success(`VAT settings applied to ${payload.updatedCount ?? payload.updatedItems.length} product(s) in ${bulkTaxCategory}.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to apply VAT settings.');
    } finally {
      setIsApplyingBulkTax(false);
    }
  };

  const changePlan = async (subscriptionPlanId: SubscriptionPlanId) => {
    if (subscriptionPlanId === 'delux') {
      toast.info('Delux is custom-priced. Please contact Tova for onboarding.');
      return;
    }
    setPayingPlan(subscriptionPlanId);
    try {
      const response = await fetch('/api/subscription/initialize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ planId: subscriptionPlanId, billingCycle }),
      });
      const payload = (await response.json().catch(() => null)) as {
        authorization_url?: string;
        error?: string;
      } | null;
      if (!response.ok || !payload?.authorization_url) {
        throw new Error(payload?.error || 'Unable to start secure payment.');
      }
      window.location.assign(payload.authorization_url);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Unable to update plan.');
      setPayingPlan(null);
    }
  };

  return (
    <AppLayout
      title="Settings"
      subtitle={
        isHospitality
          ? 'Manage your hospitality business, guests, bookings, payments, and receipts'
          : 'Manage your retail business, products, sales, inventory, and receipts'
      }
    >
      <div id="account-security">
        <AccountSecurityCard />
      </div>
      <WorkstationPrinterCard />
      <CustomerDisplayCard />
      {!isViewOnly && (
        <PermissionGate permission="settings">
          <div className="mx-auto max-w-6xl space-y-4 px-3 py-4 sm:space-y-5 sm:p-6">
            <nav className="sticky top-0 z-10 flex gap-2 overflow-x-auto rounded-xl border border-border bg-card/95 p-2 shadow-card backdrop-blur scrollbar-thin">
              {[
                ...(!isOnPremise ? [['subscription', 'Plan']] : []),
                ['loyalty', 'Loyalty'],
                ['business-profile', 'Business'],
                ['tax-receipts', 'Tax & Receipts'],
                ['barcode-labels', 'Barcode Labels'],
                ['tax-types', 'Tax Types'],
                ['alerts', 'Alerts'],
                ['pos-rules', 'POS Rules'],
                ['branches', 'Branches'],
                ['appearance', 'Appearance'],
              ]
                .filter(
                  ([id]) => !isHospitality || !['loyalty', 'alerts', 'pos-rules'].includes(id)
                )
                .map(([id, label]) => (
                  <a
                    key={id}
                    href={`#${id}`}
                    className="whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-semibold text-muted-foreground transition-colors hover:bg-primary/10 hover:text-primary"
                  >
                    {label}
                  </a>
                ))}
            </nav>
            {!isOnPremise && (
              <div
                id="subscription"
                className="scroll-mt-16 bg-card border border-border rounded-xl shadow-card"
              >
                <div className="px-4 py-3 border-b border-border flex items-center gap-2">
                  <CreditCard size={16} className="text-primary" />
                  <span className="text-sm font-semibold">Subscription & Plan</span>
                </div>
                <div className="grid grid-cols-1 gap-3 p-5 md:grid-cols-4">
                  <div className="rounded-lg bg-muted/40 px-4 py-3">
                    <p className="text-xs font-bold uppercase text-muted-foreground">
                      Current plan
                    </p>
                    <p className="mt-1 text-lg font-bold">{productUsage.plan.name}</p>
                  </div>
                  <div className="rounded-lg bg-muted/40 px-4 py-3">
                    <p className="text-xs font-bold uppercase text-muted-foreground">
                      Product usage
                    </p>
                    <p className="mt-1 text-lg font-bold font-tabular">
                      {productUsage.currentProducts.toLocaleString()}
                      {productUsage.limit
                        ? ` / ${productUsage.limit.toLocaleString()}`
                        : ' / Custom'}
                    </p>
                    <p className="mt-1 text-[11px] text-muted-foreground">
                      Counts distinct product/batch records, not units in stock.
                    </p>
                  </div>
                  <div className="rounded-lg bg-muted/40 px-4 py-3">
                    <p className="text-xs font-bold uppercase text-muted-foreground">Status</p>
                    <p className={`mt-1 text-lg font-bold ${subscriptionIsActive ? 'text-primary' : 'text-warning'}`}>
                      {subscriptionState}
                    </p>
                    <p className="mt-1 text-[11px] text-muted-foreground">
                      {subscriptionIsActive ? 'Your account can use subscribed features.' : 'Renew or contact support to restore access.'}
                    </p>
                  </div>
                  <div className="rounded-lg bg-muted/40 px-4 py-3">
                    <p className="text-xs font-bold uppercase text-muted-foreground">Renewal date</p>
                    <p className="mt-1 text-lg font-bold">{expiryLabel}</p>
                    <p className="mt-1 text-[11px] text-muted-foreground">
                      {hasValidExpiry ? 'Subscription access ends on this date.' : 'A valid renewal date is required.'}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 border-t border-border px-5 py-4">
                  <span className="text-xs font-semibold text-muted-foreground">Billing:</span>
                  {(['monthly', 'yearly'] as const).map((cycle) => (
                    <button
                      key={cycle}
                      type="button"
                      onClick={() => setBillingCycle(cycle)}
                      className={`rounded-md px-3 py-1.5 text-xs font-bold capitalize ${billingCycle === cycle ? 'bg-primary text-primary-foreground' : 'border border-border text-muted-foreground'}`}
                    >
                      {cycle}
                    </button>
                  ))}
                  <span className="text-xs text-muted-foreground">
                    Yearly billing includes the published 5% discount. Payment is renewed manually.
                  </span>
                </div>
                <div className="grid grid-cols-1 gap-3 border-t border-border p-5 lg:grid-cols-3">
                  {planOptions.map((plan) => {
                    const active = (settings.subscriptionPlanId ?? 'starter') === plan.id;
                    const currentAndActive = active && subscriptionIsActive;
                    const planPrice =
                      billingCycle === 'yearly' && plan.monthlyPrice
                        ? Math.round(plan.monthlyPrice * 12 * 0.95)
                        : plan.monthlyPrice;
                    return (
                      <div
                        key={plan.id}
                        className={`flex flex-col rounded-xl border p-4 ${
                          active ? 'border-primary bg-primary/5' : 'border-border bg-background'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div>
                            <p className="text-base font-black">{plan.name}</p>
                            <p className="mt-1 text-xs leading-5 text-muted-foreground">
                              {plan.description}
                            </p>
                          </div>
                          {active && <CheckCircle2 size={18} className="shrink-0 text-primary" />}
                        </div>
                        <p className="mt-3 text-sm font-bold">
                          {planPrice
                            ? `NGN ${planPrice.toLocaleString()} / ${billingCycle === 'yearly' ? 'year' : 'month'}`
                            : 'Custom'}
                        </p>
                        <p className="mt-2 text-xs text-muted-foreground">
                          Product limit:{' '}
                          {plan.productLimit ? plan.productLimit.toLocaleString() : 'Custom'}
                        </p>
                        <button
                          type="button"
                          onClick={() => void changePlan(plan.id)}
                          disabled={currentAndActive || payingPlan !== null}
                          className="mt-4 rounded-lg border border-border px-3 py-2 text-sm font-semibold disabled:opacity-60"
                        >
                          {currentAndActive
                            ? 'Current plan'
                            : payingPlan === plan.id
                              ? 'Opening Paystack…'
                              : plan.id === 'delux'
                                ? 'Contact sales'
                                : active
                                  ? `Renew ${plan.name}`
                                  : `Subscribe to ${plan.name}`}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            <div
              id="loyalty"
              style={{ display: isHospitality ? 'none' : undefined }}
              className="scroll-mt-16 bg-card border border-border rounded-xl shadow-card"
            >
              <div className="px-4 py-3 border-b border-border">
                <span className="text-sm font-semibold">Customer Loyalty</span>
                <p className="mt-1 text-xs text-muted-foreground">
                  Configure monetary loyalty credit earned from paid purchases and when it can be
                  used.
                </p>
              </div>
              <div className="grid grid-cols-1 gap-4 p-5 md:grid-cols-2">
                <label className="flex items-center justify-between rounded-lg border border-border bg-muted/30 px-3 py-3 md:col-span-2">
                  <span>
                    <span className="block text-sm font-medium">Enable customer loyalty</span>
                    <span className="block text-xs text-muted-foreground">
                      Credit sales do not earn or redeem loyalty credit.
                    </span>
                  </span>
                  <input
                    type="checkbox"
                    checked={form.loyaltyEnabled ?? false}
                    onChange={(event) => setForm({ ...form, loyaltyEnabled: event.target.checked })}
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-xs text-muted-foreground">Loyalty credit earned (%)</span>
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={form.loyaltyEarnPercent ?? 1}
                    onChange={(event) =>
                      setForm({
                        ...form,
                        loyaltyEarnPercent: Math.max(0, Number(event.target.value) || 0),
                      })
                    }
                    className="w-full rounded-lg border border-border bg-background px-3 py-2"
                  />
                  <span className="text-[11px] text-muted-foreground">
                    Example: 1% of NGN 100,000 adds NGN 1,000 to the customer&apos;s loyalty credit.
                  </span>
                </label>
                <label className="space-y-1">
                  <span className="text-xs text-muted-foreground">
                    Minimum loyalty credit before use
                  </span>
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    value={form.loyaltyRedemptionThreshold ?? 100}
                    onChange={(event) =>
                      setForm({
                        ...form,
                        loyaltyRedemptionThreshold: Math.max(0, Number(event.target.value) || 0),
                      })
                    }
                    className="w-full rounded-lg border border-border bg-background px-3 py-2"
                  />
                  <span className="text-[11px] text-muted-foreground">
                    The credit stays on the customer account until it reaches this amount.
                  </span>
                </label>
              </div>
            </div>

            <div
              id="business-profile"
              className="scroll-mt-16 bg-card border border-border rounded-xl shadow-card"
            >
              <div className="px-4 py-3 border-b border-border flex items-center gap-2">
                <Building2 size={16} className="text-primary" />
                <span className="text-sm font-semibold">Business Profile</span>
              </div>
              <div className="p-5 grid grid-cols-1 md:grid-cols-2 gap-4">
                <label className="space-y-1">
                  <span className="text-xs text-muted-foreground">Business / Store Name</span>
                  <input
                    value={form.businessName}
                    onChange={(e) => setForm({ ...form, businessName: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-border bg-background"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-xs text-muted-foreground">Business Type</span>
                  <NiceSelect
                    value={form.businessMode ?? 'retail'}
                    onChange={(businessMode) =>
                      setForm({
                        ...form,
                        businessMode: businessMode as BusinessMode,
                        activeBusinessMode:
                          businessMode === 'hospitality' ? 'hospitality' : 'retail',
                      })
                    }
                    options={
                      form.businessMode === 'retail-hospitality'
                        ? [{ value: 'retail-hospitality', label: 'Retail + Hospitality' }]
                        : form.businessMode === 'hospitality'
                          ? [{ value: 'hospitality', label: 'Hospitality only' }]
                          : [{ value: 'retail', label: 'Retail only' }]
                    }
                  />
                  <span className="text-[11px] text-muted-foreground">
                    This business type is selected during signup. Retail and hospitality records
                    remain in separate sections.
                  </span>
                </label>
                {form.businessMode === 'retail-hospitality' && (
                  <label className="space-y-1">
                    <span className="text-xs text-muted-foreground">Active operating area</span>
                    <NiceSelect
                      value={form.activeBusinessMode ?? 'retail'}
                      onChange={(activeBusinessMode) =>
                        setForm({
                          ...form,
                          activeBusinessMode: activeBusinessMode as 'retail' | 'hospitality',
                        })
                      }
                      options={[
                        { value: 'retail', label: 'Retail — products, POS, inventory' },
                        {
                          value: 'hospitality',
                          label: 'Hospitality — reservations, rooms & services',
                        },
                      ]}
                    />
                    <span className="text-[11px] text-muted-foreground">
                      Save this setting before changing operating areas. Only the selected area will
                      appear in navigation.
                    </span>
                  </label>
                )}
                <label className="space-y-1">
                  <span className="text-xs text-muted-foreground">Company logo</span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/svg+xml"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      if (file.size > 2 * 1024 * 1024) {
                        toast.error('Logo must be 2 MB or smaller.');
                        return;
                      }
                      const reader = new FileReader();
                      reader.onload = () => setForm({ ...form, logoUrl: String(reader.result) });
                      reader.readAsDataURL(file);
                    }}
                    className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
                  />
                  {form.logoUrl && (
                    <AppImage
                      src={form.logoUrl}
                      alt="Company logo preview"
                      width={72}
                      height={72}
                      className="mt-2 h-16 w-16 rounded object-contain"
                      unoptimized
                    />
                  )}
                </label>
                <label className="space-y-1">
                  <span className="text-xs text-muted-foreground">Phone</span>
                  <input
                    value={form.phone ?? ''}
                    onChange={(e) => setForm({ ...form, phone: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-border bg-background"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-xs text-muted-foreground">Email</span>
                  <input
                    value={form.email ?? ''}
                    onChange={(e) => setForm({ ...form, email: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-border bg-background"
                  />
                </label>
                <label className="space-y-1 md:col-span-2">
                  <span className="text-xs text-muted-foreground">Address</span>
                  <input
                    value={form.address ?? ''}
                    onChange={(e) => setForm({ ...form, address: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-border bg-background"
                  />
                </label>
              </div>
            </div>

            <div
              id="tax-receipts"
              className="scroll-mt-16 bg-card border border-border rounded-xl shadow-card"
            >
              <div className="px-4 py-3 border-b border-border flex items-center gap-2">
                <Receipt size={16} className="text-primary" />
                <span className="text-sm font-semibold">Tax, Receipts & Payments</span>
              </div>
              <div className="p-5 grid grid-cols-1 md:grid-cols-2 gap-4">
                <label className="space-y-1">
                  <span className="text-xs text-muted-foreground">Currency</span>
                  <NiceSelect
                    value={form.currency}
                    onChange={(currency) => setForm({ ...form, currency })}
                    options={[
                      { value: 'NGN', label: 'NGN' },
                      { value: 'USD', label: 'USD' },
                      { value: 'GHS', label: 'GHS' },
                      { value: 'KES', label: 'KES' },
                    ]}
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-xs text-muted-foreground">Default VAT / Tax Rate (%)</span>
                  <input
                    type="number"
                    value={form.taxRate}
                    onChange={(e) => setForm({ ...form, taxRate: Number(e.target.value) })}
                    className="w-full px-3 py-2 rounded-lg border border-border bg-background"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-xs text-muted-foreground">VAT Pricing Mode</span>
                  <NiceSelect
                    value={form.taxMode ?? 'exclusive'}
                    onChange={(taxMode) =>
                      setForm({ ...form, taxMode: taxMode as BusinessSettings['taxMode'] })
                    }
                    options={[
                      { value: 'exclusive', label: 'VAT added to selling price' },
                      { value: 'inclusive', label: 'VAT included in selling price' },
                    ]}
                  />
                </label>
                <div className="md:col-span-2 rounded-xl border border-primary/20 bg-primary/5 p-4">
                  <div className="flex flex-col gap-1">
                    <span className="text-sm font-semibold text-foreground">Apply VAT to a product category</span>
                    <span className="text-xs leading-5 text-muted-foreground">
                      This permanently updates every product in the selected category, including products with a different VAT setting. Existing prices are not changed.
                    </span>
                  </div>
                  <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-4 md:items-end">
                    <label className="space-y-1">
                      <span className="text-xs font-semibold text-muted-foreground">Category</span>
                      <NiceSelect
                        value={bulkTaxCategory}
                        onChange={setBulkTaxCategory}
                        options={[
                          { value: '', label: 'Select category' },
                          ...bulkCategoryOptions.map((category) => ({ value: category, label: category })),
                        ]}
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-xs font-semibold text-muted-foreground">VAT type</span>
                      <NiceSelect
                        value={bulkTaxId || '__default__'}
                        onChange={(taxId) => {
                          if (taxId === '__default__') {
                            setBulkTaxId('');
                            setBulkTaxRate(Number(form.taxRate) || 0);
                            setBulkTaxMode(form.taxMode ?? 'exclusive');
                            return;
                          }
                          const tax = bulkTaxOptions.find((item) => item.id === taxId);
                          setBulkTaxId(taxId);
                          setBulkTaxRate(Number(tax?.rate) || 0);
                          if (tax) setBulkTaxMode(tax.mode);
                        }}
                        options={[
                          { value: '__default__', label: `Default (${form.taxRate || 0}%)` },
                          ...bulkTaxOptions.map((tax) => ({ value: tax.id, label: `${tax.name} (${tax.rate}%)` })),
                        ]}
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-xs font-semibold text-muted-foreground">VAT rate (%)</span>
                      <input
                        type="number"
                        min="0"
                        max="100"
                        step="0.01"
                        value={bulkTaxRate}
                        onChange={(event) => setBulkTaxRate(Number(event.target.value))}
                        className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-xs font-semibold text-muted-foreground">Pricing mode</span>
                      <NiceSelect
                        value={bulkTaxMode}
                        onChange={(mode) => setBulkTaxMode(mode as 'inclusive' | 'exclusive')}
                        options={[
                          { value: 'exclusive', label: 'VAT added to price' },
                          { value: 'inclusive', label: 'VAT included in price' },
                        ]}
                      />
                    </label>
                  </div>
                  <div className="mt-3 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <p className="text-xs text-muted-foreground">
                      {bulkTaxCategory ? `${bulkTaxProductCount} product(s) will be updated.` : 'Choose a category to preview the affected products.'}
                    </p>
                    <button
                      type="button"
                      onClick={() => void applyBulkTax()}
                      disabled={!bulkTaxCategory || isApplyingBulkTax}
                      className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      {isApplyingBulkTax ? 'Applying...' : 'Apply to category'}
                    </button>
                  </div>
                </div>
                <label className="space-y-1">
                  <span className="text-xs text-muted-foreground">Tax Name</span>
                  <input
                    value={form.taxName ?? form.taxNumber ?? ''}
                    onChange={(e) => setForm({ ...form, taxName: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-border bg-background"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-xs text-muted-foreground">Receipt Prefix</span>
                  <input
                    value={form.receiptPrefix ?? 'TXN'}
                    onChange={(e) => setForm({ ...form, receiptPrefix: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-border bg-background"
                  />
                </label>
                <label className="space-y-1 md:col-span-2">
                  <span className="text-xs text-muted-foreground">Receipt Footer</span>
                  <textarea
                    value={form.receiptFooter}
                    onChange={(e) => setForm({ ...form, receiptFooter: e.target.value })}
                    className="w-full px-3 py-2 rounded-lg border border-border bg-background min-h-24"
                  />
                </label>
                <div className="grid gap-3 border-t border-border pt-4 md:col-span-2 md:grid-cols-3">
                  <label className="flex items-center gap-2 text-xs text-muted-foreground">
                    <input
                      type="checkbox"
                      checked={form.receiptShowLogo ?? true}
                      onChange={(e) => setForm({ ...form, receiptShowLogo: e.target.checked })}
                    />
                    Show logo on receipt
                  </label>
                  <label className="flex items-center gap-2 text-xs text-muted-foreground">
                    <input
                      type="checkbox"
                      checked={form.receiptShowBusinessDetails ?? true}
                      onChange={(e) =>
                        setForm({ ...form, receiptShowBusinessDetails: e.target.checked })
                      }
                    />
                    Show business contact
                  </label>
                  <label className="flex items-center gap-2 text-xs text-muted-foreground">
                    <input
                      type="checkbox"
                      checked={form.receiptShowCustomer ?? true}
                      onChange={(e) => setForm({ ...form, receiptShowCustomer: e.target.checked })}
                    />
                    Show customer details
                  </label>
                </div>
              </div>
            </div>

            <div
              id="tax-types"
              className="scroll-mt-16 bg-card border border-border rounded-xl shadow-card"
            >
              <div className="flex items-center justify-between border-b border-border px-4 py-3">
                <span className="text-sm font-semibold">VAT / Tax types</span>
                <button
                  type="button"
                  onClick={() =>
                    setForm({
                      ...form,
                      taxRates: [
                        ...(form.taxRates ?? []),
                        {
                          id: `tax-${Date.now()}`,
                          name: 'New tax',
                          rate: 0,
                          mode: 'exclusive',
                          active: true,
                        },
                      ],
                    })
                  }
                  className="inline-flex items-center gap-1 rounded-lg bg-secondary px-3 py-2 text-xs font-semibold"
                >
                  <Plus size={13} /> Add tax
                </button>
              </div>
              <div className="space-y-2 p-5">
                {(form.taxRates ?? []).map((tax, index) => (
                  <div
                    key={tax.id}
                    className="grid grid-cols-1 gap-2 md:grid-cols-[1fr_120px_160px_auto]"
                  >
                    <input
                      value={tax.name}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          taxRates: form.taxRates!.map((item, i) =>
                            i === index ? { ...item, name: e.target.value } : item
                          ),
                        })
                      }
                      className="rounded-lg border border-border bg-background px-3 py-2 text-sm"
                      placeholder="VAT"
                    />
                    <input
                      type="number"
                      min="0"
                      value={tax.rate}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          taxRates: form.taxRates!.map((item, i) =>
                            i === index ? { ...item, rate: Number(e.target.value) } : item
                          ),
                        })
                      }
                      className="rounded-lg border border-border bg-background px-3 py-2 text-sm"
                    />
                    <NiceSelect
                      value={tax.mode}
                      onChange={(mode) =>
                        setForm({
                          ...form,
                          taxRates: form.taxRates!.map((item, i) =>
                            i === index
                              ? { ...item, mode: mode as 'inclusive' | 'exclusive' }
                              : item
                          ),
                        })
                      }
                      options={[
                        { value: 'exclusive', label: 'VAT added to selling price' },
                        { value: 'inclusive', label: 'VAT included in selling price' },
                      ]}
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setForm({ ...form, taxRates: form.taxRates!.filter((_, i) => i !== index) })
                      }
                      className="text-danger"
                    >
                      <Trash2 size={16} />
                    </button>
                  </div>
                ))}
              </div>
            </div>

            <div
              id="barcode-labels"
              className="mb-5 scroll-mt-16 rounded-xl border border-border bg-card shadow-card"
            >
              <div className="flex items-center gap-2 border-b border-border px-4 py-3">
                <Barcode size={16} className="text-primary" />
                <div>
                  <span className="text-sm font-semibold">Barcode labels</span>
                  <p className="text-xs text-muted-foreground">
                    Code 128 labels for products that need a shelf or item barcode. The saved
                    dimensions and layout are used every time you print.
                  </p>
                </div>
              </div>
              <div className="grid gap-4 p-5 md:grid-cols-2 lg:grid-cols-4">
                <label className="flex items-center justify-between rounded-lg border border-border bg-muted/30 px-3 py-2 text-sm md:col-span-2">
                  <span>
                    <span className="block font-medium">Enable barcode printing</span>
                    <span className="block text-xs text-muted-foreground">
                      Show Barcode Management in Operations.
                    </span>
                  </span>
                  <input
                    type="checkbox"
                    checked={form.barcodePrintingEnabled ?? true}
                    onChange={(e) => setForm({ ...form, barcodePrintingEnabled: e.target.checked })}
                  />
                </label>
                <label className="flex items-center gap-2 rounded-lg border border-border bg-muted/30 px-3 py-2 text-sm">
                  <input
                    type="checkbox"
                    checked={form.barcodeShowDescription ?? true}
                    onChange={(e) => setForm({ ...form, barcodeShowDescription: e.target.checked })}
                  />{' '}
                  Description
                </label>
                <label className="flex items-center gap-2 rounded-lg border border-border bg-muted/30 px-3 py-2 text-sm">
                  <input
                    type="checkbox"
                    checked={form.barcodeShowPrice ?? false}
                    onChange={(e) => setForm({ ...form, barcodeShowPrice: e.target.checked })}
                  />{' '}
                  Price
                </label>
                <label className="flex items-center gap-2 rounded-lg border border-border bg-muted/30 px-3 py-2 text-sm">
                  <input
                    type="checkbox"
                    checked={form.barcodeShowCodeText ?? true}
                    onChange={(e) => setForm({ ...form, barcodeShowCodeText: e.target.checked })}
                  />{' '}
                  Show code text
                </label>
                <label className="space-y-1">
                  <span className="text-xs text-muted-foreground">Label width (cm)</span>
                  <input
                    type="number"
                    min={2}
                    max={15}
                    value={Number(((form.barcodeLabelWidthMm ?? 60) / 10).toFixed(1))}
                    onChange={(e) =>
                      setForm({ ...form, barcodeLabelWidthMm: Number(e.target.value) * 10 })
                    }
                    className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-xs text-muted-foreground">Label height (cm)</span>
                  <input
                    type="number"
                    min={1.5}
                    max={10}
                    value={Number(((form.barcodeLabelHeightMm ?? 40) / 10).toFixed(1))}
                    onChange={(e) =>
                      setForm({ ...form, barcodeLabelHeightMm: Number(e.target.value) * 10 })
                    }
                    className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-xs text-muted-foreground">Columns per row</span>
                  <input
                    type="number"
                    min={1}
                    max={6}
                    value={form.barcodeColumns ?? 3}
                    onChange={(e) => setForm({ ...form, barcodeColumns: Number(e.target.value) })}
                    className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-xs text-muted-foreground">Space between labels (cm)</span>
                  <input
                    type="number"
                    min={0}
                    max={20}
                    value={Number(((form.barcodeGapMm ?? 2) / 10).toFixed(1))}
                    onChange={(e) =>
                      setForm({ ...form, barcodeGapMm: Number(e.target.value) * 10 })
                    }
                    className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
                  />
                  <span className="text-[11px] text-muted-foreground">
                    This is the blank space between one label and the next. For a 6 × 4 cm label,
                    enter 6 for width and 4 for height.
                  </span>
                </label>
                <label className="space-y-1">
                  <span className="text-xs text-muted-foreground">
                    Barcode width (% of safe area)
                  </span>
                  <input
                    type="number"
                    min={60}
                    max={100}
                    step={1}
                    value={form.barcodeGraphicWidthPercent ?? 100}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        barcodeGraphicWidthPercent: Math.max(
                          60,
                          Math.min(100, Number(e.target.value) || 100)
                        ),
                      })
                    }
                    className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-xs text-muted-foreground">Barcode height (mm)</span>
                  <input
                    type="number"
                    min={10}
                    max={30}
                    step={1}
                    value={form.barcodeGraphicHeightMm ?? 20}
                    onChange={(e) =>
                      setForm({
                        ...form,
                        barcodeGraphicHeightMm: Math.max(
                          10,
                          Math.min(30, Number(e.target.value) || 20)
                        ),
                      })
                    }
                    className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
                  />
                </label>
                <div className="rounded-lg border border-border bg-muted/20 p-3 md:col-span-2 lg:col-span-4">
                  <p className="text-xs font-semibold text-foreground">Content margins (mm)</p>
                  <p className="mt-1 text-[11px] text-muted-foreground">
                    Label width/height define the physical paper page. These margins and barcode
                    dimensions define the content inside that label. All values are saved and reused
                    when printing.
                  </p>
                  <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                    {(
                      [
                        ['barcodeMarginTopMm', 'Top'],
                        ['barcodeMarginRightMm', 'Right'],
                        ['barcodeMarginBottomMm', 'Bottom'],
                        ['barcodeMarginLeftMm', 'Left'],
                      ] as const
                    ).map(([key, label]) => (
                      <label key={key} className="space-y-1">
                        <span className="text-[11px] text-muted-foreground">{label}</span>
                        <input
                          type="number"
                          min={0}
                          max={15}
                          step={0.5}
                          value={form[key] ?? 2}
                          onChange={(e) =>
                            setForm({
                              ...form,
                              [key]: Math.max(0, Math.min(15, Number(e.target.value) || 0)),
                            })
                          }
                          className="w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
                        />
                      </label>
                    ))}
                  </div>
                </div>
              </div>
            </div>
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <div
                id="alerts"
                style={{ display: isHospitality ? 'none' : undefined }}
                className="scroll-mt-16 bg-card border border-border rounded-xl shadow-card"
              >
                <div className="px-4 py-3 border-b border-border flex items-center gap-2">
                  <Bell size={16} className="text-primary" />
                  <span className="text-sm font-semibold">Alerts & Notifications</span>
                </div>
                <div className="p-5 grid grid-cols-1 gap-4">
                  <label className="space-y-1">
                    <span className="text-xs text-muted-foreground">
                      Low Stock Threshold Default
                    </span>
                    <input
                      type="number"
                      min={1}
                      max={365}
                      value={form.lowStockAlertDays}
                      onChange={(e) =>
                        setForm({ ...form, lowStockAlertDays: Number(e.target.value) })
                      }
                      className="w-full px-3 py-2 rounded-lg border border-border bg-background"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-xs text-muted-foreground">Expiry Alert Days</span>
                    <input
                      type="number"
                      value={form.expiryAlertDays ?? 30}
                      onChange={(e) =>
                        setForm({ ...form, expiryAlertDays: Number(e.target.value) })
                      }
                      className="w-full px-3 py-2 rounded-lg border border-border bg-background"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-xs text-muted-foreground">Notification Recipients</span>
                    <input
                      value={form.notificationRecipients ?? ''}
                      onChange={(e) => setForm({ ...form, notificationRecipients: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border border-border bg-background"
                      placeholder="manager@store.com, owner@store.com"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-xs text-muted-foreground">Expiry Email Recipients</span>
                    <input
                      value={form.expiryEmailRecipients ?? ''}
                      onChange={(e) => setForm({ ...form, expiryEmailRecipients: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg border border-border bg-background"
                      placeholder="stock@store.com, owner@store.com"
                    />
                    <span className="block text-[11px] text-muted-foreground">
                      A complete expiry report is emailed every Monday at 7:00 AM West Africa Time.
                      Products already expired and products expiring within the configured window
                      are included. Separate multiple addresses with commas.
                    </span>
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    {[
                      ['inApp', 'In-app'],
                      ['dashboard', 'Dashboard'],
                      ['email', 'Email'],
                    ].map(([key, label]) => (
                      <label
                        key={key}
                        className="flex items-center gap-2 rounded-lg border border-border bg-muted/30 px-3 py-2 text-sm"
                      >
                        <input
                          type="checkbox"
                          checked={
                            form.notificationChannels?.[
                              key as keyof NonNullable<BusinessSettings['notificationChannels']>
                            ] ?? false
                          }
                          onChange={(e) =>
                            setForm({
                              ...form,
                              notificationChannels: {
                                inApp: form.notificationChannels?.inApp ?? true,
                                dashboard: form.notificationChannels?.dashboard ?? true,
                                email: form.notificationChannels?.email ?? false,
                                [key]: e.target.checked,
                              },
                            })
                          }
                        />
                        {label}
                      </label>
                    ))}
                  </div>
                </div>
              </div>

              <div
                id="pos-rules"
                style={{ display: isHospitality ? 'none' : undefined }}
                className="scroll-mt-16 bg-card border border-border rounded-xl shadow-card"
              >
                <div className="px-4 py-3 border-b border-border flex items-center gap-2">
                  <ShieldCheck size={16} className="text-primary" />
                  <span className="text-sm font-semibold">POS Rules</span>
                </div>
                <div className="p-5 grid grid-cols-1 gap-3">
                  <label className="flex items-center justify-between rounded-xl border border-border bg-muted/30 px-4 py-3">
                    <span>
                      <span className="block text-sm font-medium">Allow Offline Sales</span>
                      <span className="block text-xs text-muted-foreground">
                        Cashiers can keep selling without internet.
                      </span>
                    </span>
                    <input
                      type="checkbox"
                      checked={form.allowOfflineSales}
                      onChange={(e) => setForm({ ...form, allowOfflineSales: e.target.checked })}
                    />
                  </label>
                  <label className="flex items-center justify-between rounded-xl border border-border bg-muted/30 px-4 py-3">
                    <span>
                      <span className="block text-sm font-medium">Allow Negative Stock</span>
                      <span className="block text-xs text-muted-foreground">
                        Keep disabled for strict stock control.
                      </span>
                    </span>
                    <input
                      type="checkbox"
                      checked={form.allowNegativeStock ?? false}
                      onChange={(e) => setForm({ ...form, allowNegativeStock: e.target.checked })}
                    />
                  </label>
                  <label className="flex items-center justify-between rounded-xl border border-border bg-muted/30 px-4 py-3">
                    <span>
                      <span className="block text-sm font-medium">Allow Selling Below Cost</span>
                      <span className="block text-xs text-muted-foreground">
                        Use only for clearance or manager-approved sales.
                      </span>
                    </span>
                    <input
                      type="checkbox"
                      checked={form.allowSellingBelowCost ?? false}
                      onChange={(e) =>
                        setForm({ ...form, allowSellingBelowCost: e.target.checked })
                      }
                    />
                  </label>
                  <label className="flex items-center justify-between rounded-xl border border-border bg-muted/30 px-4 py-3">
                    <span>
                      <span className="block text-sm font-medium">Cashier Discounts</span>
                      <span className="block text-xs text-muted-foreground">
                        Cashiers can apply order and line discounts.
                      </span>
                    </span>
                    <input
                      type="checkbox"
                      checked={form.allowCashierDiscounts ?? true}
                      onChange={(e) =>
                        setForm({ ...form, allowCashierDiscounts: e.target.checked })
                      }
                    />
                  </label>
                  <label className="flex items-center justify-between rounded-xl border border-border bg-muted/30 px-4 py-3">
                    <span>
                      <span className="block text-sm font-medium">
                        Manager Approval for Refunds
                      </span>
                      <span className="block text-xs text-muted-foreground">
                        Refunds will require elevated permission.
                      </span>
                    </span>
                    <input
                      type="checkbox"
                      checked={form.requireManagerForRefunds}
                      onChange={(e) =>
                        setForm({ ...form, requireManagerForRefunds: e.target.checked })
                      }
                    />
                  </label>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
              <div
                id="branches"
                className="scroll-mt-16 bg-card border border-border rounded-xl shadow-card"
              >
                <div className="px-4 py-3 border-b border-border flex items-center gap-2">
                  <Settings size={16} className="text-primary" />
                  <span className="text-sm font-semibold">Branches</span>
                </div>
                <div className="p-5 grid grid-cols-1 gap-4">
                  <TextListArea
                    label="Branches / Locations"
                    value={form.branches ?? []}
                    onChange={(branches) => setForm({ ...form, branches })}
                  />
                  <p className="rounded-lg border border-border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
                    Enter one branch or location per line.
                  </p>
                </div>
              </div>

              <div
                id="appearance"
                className="scroll-mt-16 bg-card border border-border rounded-xl shadow-card"
              >
                <div className="px-4 py-3 border-b border-border flex items-center gap-2">
                  <Palette size={16} className="text-primary" />
                  <span className="text-sm font-semibold">Appearance & Connection Recovery</span>
                </div>
                <div className="p-5 grid grid-cols-1 gap-4">
                  <div className="grid grid-cols-[80px_1fr] gap-3">
                    <input
                      type="color"
                      value={form.themeColor ?? '#19b8a6'}
                      onChange={(e) => setForm({ ...form, themeColor: e.target.value })}
                      className="h-10 w-full rounded-lg border border-border bg-background p-1"
                    />
                    <label className="space-y-1">
                      <span className="text-xs text-muted-foreground">Theme Hex Code</span>
                      <input
                        value={form.themeColor ?? '#19b8a6'}
                        onChange={(e) => setForm({ ...form, themeColor: e.target.value })}
                        className="w-full px-3 py-2 rounded-lg border border-border bg-background font-tabular"
                        placeholder="#19b8a6"
                      />
                    </label>
                  </div>
                  <label className="space-y-1">
                    <span className="text-xs text-muted-foreground">Appearance</span>
                    <NiceSelect
                      value={form.themeMode ?? 'light'}
                      onChange={(themeMode) =>
                        setForm({
                          ...form,
                          themeMode: themeMode as BusinessSettings['themeMode'],
                        })
                      }
                      options={[
                        { value: 'light', label: 'Light mode' },
                        { value: 'dark', label: 'Dark mode' },
                      ]}
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-xs text-muted-foreground">Font</span>
                    <NiceSelect
                      value={form.fontFamily ?? 'Inter'}
                      onChange={(fontFamily) => setForm({ ...form, fontFamily })}
                      options={[
                        'Inter',
                        'Roboto',
                        'Open Sans',
                        'Lato',
                        'Montserrat',
                        'Poppins',
                        'Nunito',
                        'Source Sans 3',
                        'Work Sans',
                        'System UI',
                      ].map((font) => ({ value: font, label: font }))}
                    />
                  </label>
                  <div className="rounded-xl border border-border bg-muted/30 px-4 py-3">
                    <div className="flex items-center gap-2">
                      <Wifi size={15} className="text-primary" />
                      <span className="text-sm font-semibold">Updates Waiting</span>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {pendingSyncCount} update{pendingSyncCount === 1 ? '' : 's'} waiting to be
                      sent. Updates are sent automatically when the service is available.
                    </p>
                  </div>
                </div>
              </div>
            </div>

            <div className="px-5 py-4 border-t border-border flex items-center justify-between">
              <p className="text-xs text-muted-foreground">
                {pendingSyncCount} update{pendingSyncCount === 1 ? '' : 's'} waiting to be sent.
              </p>
              <button
                onClick={save}
                className="flex items-center gap-2 px-4 py-2 rounded-lg bg-primary text-white text-sm font-semibold"
              >
                <Save size={14} />
                {saved ? 'Saved' : 'Save Settings'}
              </button>
            </div>
          </div>
        </PermissionGate>
      )}
    </AppLayout>
  );
}

function WorkstationPrinterCard() {
  const [printerReady, setPrinterReady] = useState(false);
  const [startingPrinter, setStartingPrinter] = useState(false);

  const checkPrinter = async () => {
    setStartingPrinter(true);
    try {
      const response = await fetch('http://127.0.0.1:4318/health');
      const result = (await response.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
      } | null;
      if (!response.ok || !result?.ok)
        throw new Error(result?.error || 'Printer helper is not installed or running.');
      setPrinterReady(true);
      toast.success('Receipt printer is ready.');
    } catch {
      toast.error('Printer helper is not running on this computer. Install it, then try again.');
    } finally {
      setStartingPrinter(false);
    }
  };

  return (
    <div className="mx-auto max-w-6xl px-3 pt-4 sm:px-6">
      <div
        id="workstation"
        className="overflow-hidden rounded-xl border border-border bg-card shadow-card"
      >
        <div className="flex items-center gap-2 border-b border-border px-4 py-3">
          <Printer size={16} className="shrink-0 text-primary" />
          <div>
            <span className="text-sm font-semibold">This computer</span>
            <p className="text-xs text-muted-foreground">
              Printer setup for this user and workstation.
            </p>
          </div>
        </div>
        <div className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
          <p className="max-w-2xl text-xs leading-5 text-muted-foreground">
            Install the helper once on this computer. It stays available across TOVAPOS website
            updates.
          </p>
          <div className="flex flex-col gap-2 sm:flex-row sm:shrink-0">
            <a
              href="/api/print-helper/windows"
              download
              className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-white transition hover:bg-primary/90"
            >
              <Printer size={14} /> Install helper
            </a>
            <button
              type="button"
              onClick={checkPrinter}
              disabled={startingPrinter}
              className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg bg-secondary px-4 py-2 text-sm font-semibold text-secondary-foreground transition hover:bg-muted disabled:opacity-60"
            >
              {startingPrinter ? (
                <Loader2 size={14} className="animate-spin" />
              ) : (
                <CheckCircle2 size={14} />
              )}
              {startingPrinter ? 'Testing...' : printerReady ? 'Printer ready' : 'Test printer'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function CustomerDisplayCard() {
  const [token, setToken] = useState('');
  const [devices, setDevices] = useState<CustomerDisplayDevice[]>([]);
  const [selectedPath, setSelectedPath] = useState('');
  const [status, setStatus] = useState('Not connected');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setToken(window.localStorage.getItem('tovapos.customerDisplay.token') || '');
  }, []);

  const scan = async () => {
    setBusy(true);
    try {
      const result = await getCustomerDisplayDevices();
      setDevices(result.devices);
      const candidate = result.devices.find((device) => device.isCandidate);
      if (candidate) {
        setSelectedPath(candidate.path);
        setStatus(`Found supported USB display on ${candidate.path}`);
      } else {
        setStatus('No supported USB display found. Check the connector and cable.');
      }
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Display connector is not running.');
    } finally {
      setBusy(false);
    }
  };

  const pair = async () => {
    setBusy(true);
    try {
      saveCustomerDisplayToken(token);
      const result = await pairCustomerDisplay(selectedPath || undefined);
      saveCustomerDisplayPath(result.device.path);
      setSelectedPath(result.device.path);
      setStatus(`Paired with ${result.device.path} at ${result.baudRate} baud.`);
      toast.success('Customer display paired successfully.');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Unable to pair the customer display.');
    } finally {
      setBusy(false);
    }
  };

  const test = async () => {
    setBusy(true);
    try {
      saveCustomerDisplayToken(token);
      await updateCustomerDisplay(['TOVAPOS DISPLAY', 'TEST SUCCESS'], selectedPath || undefined);
      setStatus('Test message sent. Confirm it is visible on the display.');
      toast.success('Test message sent to the customer display.');
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'Unable to write to the customer display.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-6xl px-3 pt-4 sm:px-6">
      <div className="overflow-hidden rounded-xl border border-border bg-card shadow-card">
        <div className="flex items-center gap-2 border-b border-border px-4 py-3">
          <MonitorSmartphone size={16} className="shrink-0 text-primary" />
          <div>
            <span className="text-sm font-semibold">Customer display</span>
            <p className="text-xs text-muted-foreground">Automatic USB/VFD setup for this checkout computer.</p>
          </div>
        </div>
        <div className="space-y-3 p-4 sm:p-5">
          <p className="text-xs leading-5 text-muted-foreground">
            The connector identifies the CECON display by USB identity, so a different COM number will not break setup. Run the local customer-display connector on this computer first.
          </p>
          <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
            <input
              value={token}
              onChange={(event) => setToken(event.target.value)}
              placeholder="Paste the connector pairing token"
              className="min-h-10 rounded-lg border border-border bg-background px-3 text-sm outline-none focus:border-primary"
              type="password"
              autoComplete="off"
            />
            <button type="button" onClick={scan} disabled={busy} className="min-h-10 rounded-lg bg-secondary px-4 text-sm font-semibold text-secondary-foreground disabled:opacity-60">
              {busy ? 'Working…' : 'Scan USB displays'}
            </button>
          </div>
          {devices.length > 0 && (
            <select value={selectedPath} onChange={(event) => setSelectedPath(event.target.value)} className="min-h-10 w-full rounded-lg border border-border bg-background px-3 text-sm">
              {devices.map((device) => <option key={device.path} value={device.path}>{device.path} · {device.vendorId || 'unknown'}:{device.productId || 'unknown'}{device.isCandidate ? ' · supported' : ''}</option>)}
            </select>
          )}
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={pair} disabled={busy || !token} className="min-h-10 rounded-lg bg-primary px-4 text-sm font-semibold text-white disabled:opacity-60">Pair selected display</button>
            <button type="button" onClick={test} disabled={busy || !token} className="min-h-10 rounded-lg bg-secondary px-4 text-sm font-semibold text-secondary-foreground disabled:opacity-60">Send test message</button>
          </div>
          <p className="text-xs text-muted-foreground" role="status">{status}</p>
        </div>
      </div>
    </div>
  );
}

function AccountSecurityCard() {
  const { currentUser, upsertUser } = usePosStore();
  const [profileName, setProfileName] = useState(currentUser?.name ?? '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    setProfileName(currentUser?.name ?? '');
  }, [currentUser?.name]);

  const saveProfile = async (event: React.FormEvent) => {
    event.preventDefault();
    const name = profileName.trim();
    if (!currentUser || !name) {
      toast.error('Your display name is required.');
      return;
    }
    try {
      await upsertUser({ ...currentUser, name });
      toast.success('Profile updated successfully.');
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : 'Unable to update profile.');
    }
  };

  const changePassword = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    setMessage('');
    if (newPassword !== confirmPassword) {
      setError('New passwords do not match');
      return;
    }
    setSubmitting(true);
    try {
      const response = await fetch('/api/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const payload = (await response.json().catch(() => null)) as {
        message?: string;
        error?: string;
      } | null;
      if (!response.ok) throw new Error(payload?.error ?? 'Unable to change password');
      setMessage(payload?.message ?? 'Password changed successfully');
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to change password');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto max-w-6xl px-6 pt-6">
      <div className="rounded-xl border border-border bg-card shadow-card">
        <div className="flex items-center gap-2 border-b border-border px-4 py-3">
          <KeyRound size={16} className="text-primary" />
          <span className="text-sm font-semibold">Account & Security</span>
        </div>
        <div className="p-5">
          <form onSubmit={saveProfile} className="mb-6 space-y-3 border-b border-border pb-6">
            <div>
              <p className="text-sm font-semibold">Profile</p>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">
                Update the name shown beside Logout and throughout the app.
              </p>
            </div>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
              <label className="min-w-0 flex-1 space-y-1">
                <span className="text-xs text-muted-foreground">Your display name</span>
                <input
                  value={profileName}
                  onChange={(event) => setProfileName(event.target.value)}
                  className="w-full rounded-lg border border-border bg-background px-3 py-2"
                  autoComplete="name"
                />
              </label>
              <button
                type="submit"
                className="inline-flex h-10 items-center justify-center rounded-md bg-primary px-4 text-sm font-semibold text-white"
              >
                Save Profile
              </button>
            </div>
          </form>
          <form onSubmit={changePassword} className="space-y-3">
            <div>
              <p className="text-sm font-semibold">Change Password</p>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">
                Changing your password signs your account out on other devices.
              </p>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="space-y-1">
                <span className="text-xs text-muted-foreground">Current Password</span>
                <div className="relative">
                  <input
                    required

                    type={showCurrentPassword ? 'text' : 'password'}
                    value={currentPassword}
                    onChange={(event) => setCurrentPassword(event.target.value)}
                    autoComplete="current-password"
                    className="w-full rounded-lg border border-border bg-background px-3 py-2 pr-10"
                  />
                  <button
                    type="button"
                    onClick={() => setShowCurrentPassword(!showCurrentPassword)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground"
                    aria-label={
                      showCurrentPassword ? 'Hide Current password' : 'Show Current password'
                    }
                  >
                    {showCurrentPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </label>
              <label className="space-y-1">
                <span className="text-xs text-muted-foreground">New Password</span>
                <div className="relative">
                  <input
                    required
                    minLength={10}
                    type={showNewPassword ? 'text' : 'password'}
                    value={newPassword}
                    onChange={(event) => setNewPassword(event.target.value)}
                    autoComplete="new-password"
                    className="w-full rounded-lg border border-border bg-background px-3 py-2 pr-10"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword(!showNewPassword)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground"
                    aria-label={showNewPassword ? 'Hide New password' : 'Show New password'}
                  >
                    {showNewPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </label>
              <label className="space-y-1">
                <span className="text-xs text-muted-foreground">Confirm New Password</span>
                <div className="relative">
                  <input
                    required
                    minLength={10}
                    type={showConfirmPassword ? 'text' : 'password'}
                    value={confirmPassword}
                    onChange={(event) => setConfirmPassword(event.target.value)}
                    autoComplete="new-password"
                    className="w-full rounded-lg border border-border bg-background px-3 py-2 pr-10"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground"
                    aria-label={
                      showConfirmPassword
                        ? 'Hide Confirm new password'
                        : 'Show Confirm new password'
                    }
                  >
                    {showConfirmPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </label>
            </div>
            <p className="text-[11px] leading-5 text-muted-foreground">
              Use at least 10 characters with uppercase and lowercase letters, a number, and a
              symbol.
            </p>
            {error && <p className="text-sm text-danger">{error}</p>}
            {message && <p className="text-sm text-success">{message}</p>}
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex h-10 items-center justify-center gap-2 rounded-md bg-primary px-4 text-sm font-semibold text-white disabled:opacity-60"
            >
              {submitting && <Loader2 size={15} className="animate-spin" />}
              Change Password
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}

function TextListArea({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string[];
  onChange: (next: string[]) => void;
}) {
  return (
    <label className="space-y-1">
      <span className="text-xs text-muted-foreground">{label}</span>
      <textarea
        value={value.join('\n')}
        onChange={(e) => onChange(e.target.value.split('\n').filter(Boolean))}
        className="min-h-24 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm"
      />
    </label>
  );
}
