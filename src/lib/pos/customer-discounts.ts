import type { CustomerDiscountRule, InventoryItem } from './types';

export function getConfiguredProductDiscountPercent(
  product: InventoryItem,
  unitPrice: number
): number {
  const value = Math.max(0, Number(product.discountValue) || 0);
  if (!unitPrice || value <= 0 || product.discountType === 'none') return 0;
  if (product.discountType === 'percentage') return Math.min(100, value);
  if (product.discountType === 'fixed') return Math.min(100, (value / unitPrice) * 100);
  return 0;
}

/** Resolve a customer rule to the effective line discount for this sale unit. */
export function resolveCustomerDiscountPercent(
  rule: CustomerDiscountRule | undefined,
  unitPrice: number,
  quantity: number,
  fallbackDiscount = 0
): number {
  const price = Number(unitPrice);
  const qty = Number(quantity);
  const fallback = Math.min(100, Math.max(0, Number(fallbackDiscount) || 0));
  if (!rule?.active || !Number.isFinite(price) || price <= 0 || !Number.isFinite(qty) || qty <= 0) {
    return fallback;
  }

  const value = Number(rule.value);
  if (!Number.isFinite(value) || value < 0) return fallback;
  const customerPercent =
    rule.type === 'percentage'
      ? Math.min(100, value)
      : Math.min(100, Math.max(0, ((price - value) / price) * 100));
  const quantityLimit = Number(rule.maxQuantity);
  const discountedQuantity =
    Number.isFinite(quantityLimit) && quantityLimit > 0 ? Math.min(qty, quantityLimit) : qty;
  const weightedPercent =
    (discountedQuantity * customerPercent + (qty - discountedQuantity) * fallback) / qty;

  return Math.min(100, Math.max(0, weightedPercent));
}

export function getUniqueCustomerByText<T extends { id: string; name: string; phone: string }>(
  customers: T[],
  value: string,
  selectedId?: string
): T | undefined {
  if (selectedId) return customers.find((customer) => customer.id === selectedId);
  const normalizedValue = value.trim().toLocaleLowerCase();
  if (!normalizedValue) return undefined;
  const matches = customers.filter(
    (customer) => customer.name.trim().toLocaleLowerCase() === normalizedValue
  );
  if (matches.length === 1) return matches[0];
  const phone = normalizedValue.replace(/[^\d+]/g, '');
  const phoneMatches = customers.filter(
    (customer) => customer.phone.replace(/[^\d+]/g, '') === phone && phone.length > 0
  );
  return phoneMatches.length === 1 ? phoneMatches[0] : undefined;
}
