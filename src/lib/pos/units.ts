export const COMMON_UNITS = [
  'unit',
  'pack',
  'carton',
  'kg',
  'g',
  'litre',
  'ml',
  'box',
  'bottle',
] as const;

export type CommonUnit = (typeof COMMON_UNITS)[number];

export function isCommonUnit(value: unknown): value is CommonUnit {
  return typeof value === 'string' && (COMMON_UNITS as readonly string[]).includes(value);
}
