/**
 * ------------------------------------------------------------------
 *  Title    |  GitHub Copilot's own quota report (parser)
 *  Ref      |  docs/engines.md (Engines, part 3) · EH1c · docs.github.com
 *           |  Copilot SDK: usage and billing (read 9 Nov 2026)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Read what Copilot's SDK says about the plan's premium
 *           |  requests (`account.getQuota`): the one thing a native
 *           |  Copilot adapter would add over ACP besides a cost
 *           |  multiplier per call.
 *  How      |  A pure parser of the documented reply: quotaSnapshots
 *           |  keyed by quota type (premium_interactions, chat,
 *           |  completions), each with entitlementRequests (-1 for
 *           |  unlimited), usedRequests, remainingPercentage and
 *           |  resetDate. Unlimited and unreadable windows give no
 *           |  reading, never a guess.
 *  Note     |  TODO(phase-5): EH1 drive it: the SDK speaks to the
 *           |  Copilot CLI over a transport its public pages do not
 *           |  describe, so Copilot keeps running over ACP until the
 *           |  SDK is pinned and its protocol recorded. Nothing here
 *           |  starts a tool, reads a sign-in or calls an endpoint.
 * ------------------------------------------------------------------
 */

import type { QuotaReading } from '@nvx/contracts';
import { isoOf } from '../fabric/plan-readings';
import { quotaStateOf } from '../fabric/quota';

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** The quota types that measure the plan (premium requests first); the rest are not the plan's limit. */
const PLAN_QUOTAS = ['premium_interactions'] as const;

/** Copilot's `account.getQuota` reply as the plan's readings (a monthly window of premium requests). */
export function copilotQuotaReadings(reply: unknown, now: number): QuotaReading[] {
  const snaps = isObj(reply) && isObj(reply.quotaSnapshots) ? reply.quotaSnapshots : {};
  const out: QuotaReading[] = [];
  for (const key of PLAN_QUOTAS) {
    const s = snaps[key];
    if (!isObj(s)) continue;
    const entitled = num(s.entitlementRequests);
    if (entitled === -1) continue; // unlimited: nothing to measure
    const usedN = num(s.usedRequests);
    const remaining = num(s.remainingPercentage);
    const used =
      remaining !== null
        ? Math.max(0, 1 - remaining / 100)
        : usedN !== null && entitled
          ? usedN / entitled
          : null;
    if (used === null) continue;
    const resetsAt = isoOf(s.resetDate);
    const stale = !!resetsAt && Date.parse(resetsAt) <= now;
    out.push({
      id: `copilot.${key}`,
      window: 'month',
      label: 'premium requests',
      used,
      ...(usedN !== null && { used_amount: usedN }),
      ...(entitled !== null && entitled > 0 && { limit_amount: entitled }),
      unit: 'requests',
      resets_at: resetsAt,
      state: quotaStateOf({ used, from: 'vendor_report', stale, vendorOut: used >= 1 && !stale }),
      from: 'vendor_report',
      read_at: new Date(now).toISOString(),
      stale,
      may_be_lower: false,
    });
  }
  return out;
}
