/**
 * ------------------------------------------------------------------
 *  Title    |  The model fabric: queries and words
 *  Ref      |  roadmap FB1, PS1 · docs/api.md (Model fabric) · contracts fabric.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What Payment sources and the status bar's instrument
 *           |  read: every source, the orders, the meters and the
 *           |  fabric's health; and the words and tones they show.
 *  How      |  React Query on GET /fabric. Nothing polls at rest: a run
 *           |  that ends, a Claude Code report and a model change read
 *           |  it again (lib/events.ts). Saving an order puts Core's
 *           |  answer straight into the cache, so the editor and the
 *           |  bar agree at once.
 *  Note     |  Small on purpose: the status bar imports it, so it sits
 *           |  in the first download. The editor is its own chunk.
 * ------------------------------------------------------------------
 */

import type { FabricSnapshot, PaymentOrder, SavePaymentOrderRequest, SourceMeter } from '@nvx/contracts';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { queryClient } from '../lib/query';

export const FABRIC_KEY = ['fabric'] as const;

export function useFabric(opts: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: FABRIC_KEY,
    queryFn: () => api.get<FabricSnapshot>('/fabric'),
    enabled: opts.enabled ?? true,
    staleTime: 15_000,
  });
}

export async function saveOrder(order: PaymentOrder): Promise<FabricSnapshot> {
  const { family, ...body } = order;
  const next = await api.put<FabricSnapshot>(
    `/fabric/orders/${encodeURIComponent(family)}`,
    body satisfies SavePaymentOrderRequest,
  );
  queryClient.setQueryData(FABRIC_KEY, next);
  return next;
}

export async function clearOrder(family: string): Promise<FabricSnapshot> {
  const next = await api.del<FabricSnapshot>(`/fabric/orders/${encodeURIComponent(family)}`);
  queryClient.setQueryData(FABRIC_KEY, next);
  return next;
}

/** The meter's tone: neutral, then warn near your limit, then fail at it. Never violet, never gold. */
export function meterTone(m: Pick<SourceMeter, 'state'>): 'calm' | 'high' | 'over' {
  return m.state === 'at_limit' ? 'over' : m.state === 'near' ? 'high' : 'calm';
}

/** 12-hour time in this browser's zone: "2:00 pm". */
export function clockWords(iso: string): string {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return iso;
  return new Intl.DateTimeFormat('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true })
    .format(at)
    .replace(/\s?([ap])\.?m\.?/i, (_m, x: string) => ` ${x.toLowerCase()}m`);
}
