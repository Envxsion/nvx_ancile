/**
 * ------------------------------------------------------------------
 *  Title    |  Usage routes
 *  Ref      |  docs/api.md (Usage) · docs/claude-code.md (Usage)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  What Settings → Usage reads: personal token and cost
 *           |  totals across every engine, and Claude Code's plan
 *           |  limits. GET /usage/history: this person's mix per model
 *           |  and provider over 30 days (docs/openrouter.md).
 *  How      |  GET /usage?range=day|week|month&tz=<IANA zone>
 *           |  (report.ts). GET /claude-code/plan-limits[?refresh=1]
 *           |  answers the latest figures; refresh asks Claude Code,
 *           |  no more than every 20 seconds (claudecode/plan-limits.ts).
 * ------------------------------------------------------------------
 */

import { type CreditStatus, UsageRange } from '@nvx/contracts';
import { Hono } from 'hono';
import type { AppEnv } from '../app';
import type { PlanLimits } from '../claudecode/plan-limits';
import { badRequest } from '../obs/errors';
import { buildCacheReport, type CacheLedgerStore } from './cache-ledger';
import { buildReport, claudeCodeUsage, type UsageSource, usageHistory, validZone, window } from './report';

export function usageRoutes(deps: {
  workspaceId: string;
  source: UsageSource;
  /** CA7: the cache ledger, for GET /usage/cache. Absent: an empty report. */
  cache?: Pick<CacheLedgerStore, 'groups'>;
  limits?: () => PlanLimits | null;
  /** CR1: the plan's monthly API credit this cycle (Ancile's own count); null when it is not set up. */
  credit?: () => Promise<CreditStatus | null>;
  now?: () => number;
}) {
  const r = new Hono<AppEnv>();
  const now = deps.now ?? Date.now;

  r.get('/usage', async (c) => {
    const range = UsageRange.safeParse(c.req.query('range') ?? 'day');
    if (!range.success) throw badRequest('range: day, week or month');
    const asked = c.req.query('tz');
    const tz = asked === undefined ? 'UTC' : validZone(asked);
    if (!tz) throw badRequest('tz: a time zone such as Europe/London');
    const w = window(range.data, tz, now());
    const rows = await deps.source.rows({
      workspaceId: deps.workspaceId,
      tz,
      bucket: w.bucket,
      from: w.from,
      to: w.to,
      provider: c.req.query('provider') || undefined,
    });
    const credit = (await deps.credit?.().catch(() => null)) ?? null;
    return c.json({ ...buildReport(range.data, tz, w, rows), ...(credit && { credit }) });
  });

  // CA7: hit rate, cost saved and the top miss reasons, per notebook and per model.
  r.get('/usage/cache', async (c) => {
    const range = UsageRange.safeParse(c.req.query('range') ?? 'week');
    if (!range.success) throw badRequest('range: day, week or month');
    const asked = c.req.query('tz');
    const tz = asked === undefined ? 'UTC' : validZone(asked);
    if (!tz) throw badRequest('tz: a time zone such as Europe/London');
    const w = window(range.data, tz, now());
    const groups = deps.cache ? await deps.cache.groups(new Date(w.from), new Date(w.to)) : [];
    return c.json(buildCacheReport(range.data, tz, w, groups));
  });

  r.get('/claude-code/usage', async (c) => {
    const asked = c.req.query('tz');
    const tz = asked === undefined ? 'UTC' : validZone(asked);
    if (!tz) throw badRequest('tz: a time zone such as Europe/London');
    return c.json(await claudeCodeUsage(deps.source, deps.workspaceId, tz, now()));
  });

  r.get('/usage/history', async (c) => c.json(await usageHistory(deps.source, deps.workspaceId, now())));

  r.get('/claude-code/plan-limits', async (c) => {
    const limits = deps.limits?.();
    if (!limits)
      return c.json({
        available: null,
        plan: null,
        windows: [],
        updated_at: null,
        source: null,
        can_refresh: false,
      });
    return c.json(await limits.get({ refresh: c.req.query('refresh') === '1' }));
  });

  return r;
}
