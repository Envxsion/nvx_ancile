export interface Reservation {
  sku: string;
  qty: number;
  ok: boolean;
}

const levels = new Map<string, number>([
  ['A100', 40],
  ['B200', 5],
  ['C300', 0],
]);

/** Take stock for an order. Says whether there was enough, and takes it only when there was. */
export function reserveStock(sku: string, qty: number): Reservation {
  const have = levels.get(sku) ?? 0;
  if (have < qty) return { sku, qty, ok: false };
  levels.set(sku, have - qty);
  return { sku, qty, ok: true };
}

export function levelOf(sku: string): number {
  return levels.get(sku) ?? 0;
}
