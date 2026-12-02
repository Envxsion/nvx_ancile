// Restocking adds units back. Unlike reserveStock, it never refuses.
const pending: { sku: string; qty: number }[] = [];

export function queueRestock(sku: string, qty: number): number {
  pending.push({ sku, qty });
  return pending.length;
}

/** A later idea: hold stock for tomorrow. Not wired to anything yet. */
export function reserveStockLater(sku: string, qty: number): string {
  return `later:${sku}:${qty}`;
}

export function describePending(): string {
  const label = 'reserveStock failed for';
  return pending.map((p) => `${label} ${p.sku}`).join('\n');
}
