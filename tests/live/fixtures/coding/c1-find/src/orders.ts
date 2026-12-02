import { levelOf, reserveStock } from './stock.ts';

export interface OrderLine {
  sku: string;
  qty: number;
}

export interface Order {
  id: string;
  lines: OrderLine[];
}

/** Place an order: every line must be in stock, or nothing is placed. */
export function placeOrder(order: Order): { placed: boolean; missing: string[] } {
  const missing: string[] = [];
  for (const line of order.lines) {
    if (levelOf(line.sku) < line.qty) missing.push(line.sku);
  }
  if (missing.length) return { placed: false, missing };
  for (const line of order.lines) {
    reserveStock(line.sku, line.qty);
  }
  return { placed: true, missing };
}
