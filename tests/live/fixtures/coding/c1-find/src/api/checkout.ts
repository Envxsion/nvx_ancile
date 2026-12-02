import { type Reservation, reserveStock } from '../stock.ts';

export interface CartItem {
  sku: string;
  qty: number;
}

/** Hold the stock for a cart while the person pays. */
export function startCheckout(cart: CartItem[]): { holds: Reservation[]; ready: boolean } {
  const holds = cart.map((item) => reserveStock(item.sku, item.qty));
  return { holds, ready: holds.every((h) => h.ok) };
}
