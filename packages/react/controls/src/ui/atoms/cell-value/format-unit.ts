import type { MemberUnit } from '@entifix/core';

/** From a byte up, each a thousand of the last, as `Intl` names them. */
const BYTE_UNITS = [
  'byte',
  'kilobyte',
  'megabyte',
  'gigabyte',
  'terabyte',
] as const;

/**
 * A number in the unit it counts in, as the reader's locale writes it:
 * `12 %` for a rate, `57,8 kB` for a size. `scale` is a fixed scaled
 * member's decimals — a rate stored in basis points is `1250` at scale 2, and
 * reads `12,5 %`. A size climbs to the largest unit that keeps it at least one.
 */
export function formatUnit(
  stored: number,
  unit: MemberUnit,
  locale: string,
  scale = 0,
): string {
  const value = stored / 10 ** scale;
  if (unit === 'percent')
    return new Intl.NumberFormat(locale, {
      style: 'unit',
      unit: 'percent',
      maximumFractionDigits: scale,
    }).format(value);
  let index = 0;
  let amount = value;
  while (Math.abs(amount) >= 1000 && index < BYTE_UNITS.length - 1) {
    amount /= 1000;
    index += 1;
  }
  return new Intl.NumberFormat(locale, {
    style: 'unit',
    unit: BYTE_UNITS[index],
    unitDisplay: 'short',
    maximumFractionDigits: index === 0 ? 0 : 1,
  }).format(amount);
}
