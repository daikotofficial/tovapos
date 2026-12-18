export function formatMoney(amount: number, currency = 'NGN'): string {
  const safeAmount = Number.isFinite(amount) ? amount : 0;
  // Older tenant settings may contain another code, but TOVAPOS displays NGN.
  void currency;

  return new Intl.NumberFormat('en-NG', {
    style: 'currency',
    currency: 'NGN',
    minimumFractionDigits: safeAmount % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  })
    .format(safeAmount)
    .replace(/\u00a0/g, ' ');
}

export function getCurrencyInputPrefix(currency = 'NGN'): string {
  void currency;
  return '₦';
}
