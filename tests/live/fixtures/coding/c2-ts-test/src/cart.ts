export interface Line {
  sku: string;
  unitCents: number;
  qty: number;
}

export function itemCount(lines: Line[]): number {
  return lines.reduce((n, l) => n + l.qty, 0);
}

export function subtotalCents(lines: Line[]): number {
  return lines.reduce((sum, l) => sum + l.unitCents * l.qty, 0);
}

/** 10% off from 10 items, 15% off from 20 items. */
export function discountPercent(items: number): number {
  if (items > 20) return 15;
  if (items >= 10) return 10;
  return 0;
}

export function totalCents(lines: Line[]): number {
  const percent = discountPercent(itemCount(lines));
  return Math.round((subtotalCents(lines) * (100 - percent)) / 100);
}
