/**
 * ------------------------------------------------------------------
 *  Title    |  Free models: queries and words (free/api.ts)
 *  Ref      |  FR1 · spec FR1 · contracts/free.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What the Free models list reads (every free offer with
 *           |  its limits, window, data terms, dates and status) and
 *           |  writes (check now, the daily check on or off, "I have
 *           |  looked" at a paused offer), and the words for them.
 *  How      |  React Query on GET /free/offers. Nothing polls: a
 *           |  change puts Core's answer straight into the cache.
 *           |  The words are plain functions of the contract's
 *           |  values, so the panel, the gallery and the tests say
 *           |  the same thing.
 *  Note     |  Dates are British and short ("22 Nov"); times are 12
 *           |  hour ("11:30 am"). Nothing here decides whether an
 *           |  offer may be used: Core says so (status, `here`).
 * ------------------------------------------------------------------
 */

import type { FreeCatalogueReport, FreeEnd, FreeLimits, FreeOffer, FreeStatus } from '@nvx/contracts';
import { useQuery } from '@tanstack/react-query';
import { clockWords } from '../fabric/api';
import { api } from '../lib/api';
import { queryClient } from '../lib/query';

export const FREE_KEY = ['free', 'offers'] as const;

export function useFree() {
  return useQuery({
    queryKey: FREE_KEY,
    queryFn: () => api.get<FreeCatalogueReport>('/free/offers'),
    staleTime: 60_000,
  });
}

function done(next: FreeCatalogueReport): FreeCatalogueReport {
  queryClient.setQueryData(FREE_KEY, next);
  return next;
}

export const checkFreeNow = async () => done(await api.post<FreeCatalogueReport>('/free/check', {}));
export const setFreeCheck = async (check: boolean) =>
  done(await api.put<FreeCatalogueReport>('/free/settings', { check }));
export const lookAtOffer = async (id: string) => {
  const o = await api.post<FreeOffer>('/free/look', { id });
  await queryClient.invalidateQueries({ queryKey: FREE_KEY });
  return o;
};

export const STATUS_WORDS: Record<FreeStatus, string> = {
  usable: 'Usable',
  unconfirmed: 'Waiting for a second source',
  paused: 'Paused',
  quarantined: 'Quarantined',
  gone: 'No longer listed',
};

/** A date like `2026-12-15` or a full time, as "15 Dec" (and the year when it is not this one). */
export function dayWords(iso: string, now = Date.now()): string {
  const at = Date.parse(iso);
  if (!Number.isFinite(at)) return iso;
  const sameYear = new Date(at).getUTCFullYear() === new Date(now).getUTCFullYear();
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric',
    month: 'short',
    ...(sameYear ? {} : { year: 'numeric' }),
    timeZone: 'UTC',
  }).format(at);
}

const n = (v: number) => v.toLocaleString('en-GB');

/** "20 requests a minute, 50 a day", or null when the provider's page gives no figure. */
export function limitsWords(l: FreeLimits): string | null {
  const rate = (figures: [number | null, string][], unit: string): string[] => {
    const out: string[] = [];
    for (const [v, per] of figures)
      if (v !== null) out.push(`${n(v)}${out.length ? '' : ` ${unit}`} a ${per}`);
    return out;
  };
  const all = [
    ...rate(
      [
        [l.requests_per_minute, 'minute'],
        [l.requests_per_day, 'day'],
        [l.requests_per_month, 'month'],
      ],
      'requests',
    ),
    ...rate(
      [
        [l.tokens_per_minute, 'minute'],
        [l.tokens_per_day, 'day'],
        [l.tokens_per_month, 'month'],
      ],
      'tokens',
    ),
  ];
  return all.length ? all.join(', ') : null;
}

/** When it ends, in words; null when nothing says. */
export function endWords(e: FreeEnd): string | null {
  if (e.kind === 'known' && e.at) return `Ends ${dayWords(e.at)}`;
  if (e.kind === 'expected') return e.note ?? 'Expected to end';
  return null;
}

export function windowWords(tokens: number | null): string | null {
  return tokens === null ? null : `${n(tokens)} token window`;
}

export const checkedWords = (iso: string | null): string =>
  iso ? `Checked ${dayWords(iso)} at ${clockWords(iso)}` : 'Not checked yet';

/** The rows shown at first: usable, paused and quarantined. The rest sit behind "Show the others". */
export const isFront = (o: FreeOffer): boolean =>
  o.status === 'usable' || o.status === 'paused' || o.status === 'quarantined';
