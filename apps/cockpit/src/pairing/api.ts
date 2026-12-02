/**
 * ------------------------------------------------------------------
 *  Title    |  Pairing: what the screens read and do
 *  Ref      |  docs/permissions.md (Owner actions) · packages/contracts
 *           |  /src/session.ts · services/core/src/http/pairing.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The browsers waiting to be paired (for the question a
 *           |  connected window asks) and the browsers that are paired
 *           |  (for Settings, This computer, Paired browsers), and the
 *           |  three things you can do: pair one, decline one, remove
 *           |  one.
 *  How      |  Two queries. The waiting list is stale when Core says a
 *           |  browser asked (the notice's id starts with
 *           |  PAIR_ASK_NOTICE_PREFIX; lib/events.ts), so nothing asks
 *           |  on a timer at rest. While a question is open it is
 *           |  re-read every 3 s, so it goes away when another window
 *           |  answers it or it ends.
 * ------------------------------------------------------------------
 */

import { PairedBrowser, PairingRequest } from '@nvx/contracts/session';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { ApiCallError, api } from '../lib/api';
import { queryClient } from '../lib/query';
import { notify } from '../state/notify';

export const pairingKeys = {
  asks: ['pairing', 'asks'] as const,
  browsers: ['pairing', 'browsers'] as const,
};

const refresh = () => queryClient.invalidateQueries({ queryKey: ['pairing'] });

/** The browsers waiting for someone to pair them. */
export const usePairingAsks = (enabled = true) =>
  useQuery({
    enabled,
    queryKey: pairingKeys.asks,
    queryFn: () =>
      api.get('/session/pairings', z.object({ items: z.array(PairingRequest) })).then((r) => r.items),
    // A question on screen is kept honest; with none, Core says when there is one.
    refetchInterval: (q) => (q.state.data?.length ? 3_000 : false),
    retry: false,
  });

/** The browsers that are paired, newest first. */
export const usePairedBrowsers = () =>
  useQuery({
    queryKey: pairingKeys.browsers,
    queryFn: () =>
      api.get('/session/paired', z.object({ items: z.array(PairedBrowser) })).then((r) => r.items),
  });

export async function pairBrowser(id: string): Promise<void> {
  await api.post(`/session/pairings/${encodeURIComponent(id)}/confirm`, {});
  await refresh();
}

export async function declineBrowser(id: string): Promise<void> {
  await api.post(`/session/pairings/${encodeURIComponent(id)}/decline`, {});
  await refresh();
}

/** Take a browser off the list. `signed_out` is true when it was the one asking. */
export async function removeBrowser(id: string): Promise<{ signed_out: boolean }> {
  const out = await api.del<{ removed: boolean; signed_out: boolean }>(
    `/session/paired/${encodeURIComponent(id)}`,
  );
  await refresh();
  return { signed_out: out.signed_out };
}

/** Say what went wrong, in Core's own words when it gave them. */
export function failedTo(what: string, error: unknown): void {
  notify({
    level: 'error',
    title: error instanceof ApiCallError ? error.body.error.title : `${what} did not reach NVX Ancile`,
    body:
      error instanceof ApiCallError
        ? error.body.error.hint
        : 'Check that NVX Ancile is running, then try again.',
  });
}
