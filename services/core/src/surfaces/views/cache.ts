/**
 * ------------------------------------------------------------------
 *  Title    |  View: cache.savings
 *  Ref      |  roadmap DI1, GU3 · spec DI3 §3.3
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  "Is caching working?": the hit rate, the money saved
 *           |  and the calls that missed, against the days before.
 *  How      |  Reads the cache ledger's groups (the query behind
 *           |  Settings > Usage > Cache) for this period and the one
 *           |  before, and totals them with buildCacheReport, so the
 *           |  figures are the ones Usage shows.
 * ------------------------------------------------------------------
 */

import type { ViewData } from '@nvx/contracts';
import { buildCacheReport, PgCacheLedgerStore } from '../../usage/cache-ledger';
import type { ViewRunContext } from './registry';
import { dayWindow } from './usage';

export async function cacheView(p: Record<string, unknown>, ctx: ViewRunContext): Promise<ViewData> {
  const days = Number(p.days);
  const store = new PgCacheLedgerStore(ctx.sql, ctx.workspaceId);
  const now = dayWindow(ctx.tz, ctx.now(), days);
  const before = dayWindow(ctx.tz, ctx.now(), days, days);
  const [a, b] = await Promise.all([store.groups(now.from, now.to), store.groups(before.from, before.to)]);
  const mine = buildCacheReport('week', ctx.tz, now, a).totals;
  const prior = buildCacheReport('week', ctx.tz, before, b).totals;
  const against = days === 7 ? 'last week' : days === 1 ? 'yesterday' : `the ${days} days before`;
  const round = (n: number) => Math.round(n * 1e4) / 1e4;
  return {
    shape: 'figures',
    items: [
      {
        id: 'hit_rate',
        label: 'Cache hit rate',
        value: mine.hit_rate ?? 0,
        format: 'percent',
        against: { label: against, value: prior.hit_rate ?? 0 },
      },
      {
        id: 'saved',
        label: 'Saved',
        value: round(mine.saved_usd),
        format: 'currency',
        against: { label: against, value: round(prior.saved_usd) },
      },
      {
        id: 'misses',
        label: 'Calls that missed',
        value: mine.misses,
        format: 'number',
        against: { label: against, value: prior.misses },
      },
    ],
  };
}
