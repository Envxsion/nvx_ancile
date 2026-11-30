/**
 * ------------------------------------------------------------------
 *  Title    |  Off-peak scheduling: the rule
 *  Ref      |  RF1c · contracts/retro.ts
 *           |  OFF_PEAK_RULES · automations/runner.ts (extras.offPeak)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Decide whether a scheduled job should wait for a
 *           |  provider's cheaper hours, and until when.
 *  How      |  A pure function. A job waits only when it is one of
 *           |  your own scheduled automations that you marked to wait
 *           |  (`off_peak: true` in its config), is not marked
 *           |  `urgent`, was not started by you (Run now never comes
 *           |  here), a provider with a published rule is in use, and
 *           |  now is inside that rule's peak hours. It never waits
 *           |  more than 12 hours past the time it was due.
 *  Note     |  Only providers that publish their peak hours are
 *           |  covered (contracts OFF_PEAK_RULES). Flow lab trials
 *           |  and batch jobs have no queue of their own to hang this
 *           |  on yet; both are started by you, which never waits.
 *           |  TODO(phase-5): a queue for batch jobs that asks this.
 * ------------------------------------------------------------------
 */

import { OFF_PEAK_MAX_WAIT_MS, type OffPeakRule, offPeakRuleFor, offPeakWaitUntil } from '@nvx/contracts';

export interface OffPeakJob {
  origin: 'builtin' | 'user';
  config: Record<string, unknown>;
  /** When the job was due (ms). */
  dueAt: number;
}

export type OffPeakVerdict =
  | { wait: false }
  | { wait: true; until: number; provider: string; rule: OffPeakRule };

export function offPeakVerdict(q: {
  job: OffPeakJob;
  /** The providers the work will use (ids as in the model registry). */
  providers: readonly string[];
  now: number;
  /** You started it (Run now, a flow trial): never waits. */
  startedByYou?: boolean;
}): OffPeakVerdict {
  const { job } = q;
  if (q.startedByYou || job.origin !== 'user') return { wait: false };
  if (job.config.off_peak !== true || job.config.urgent === true) return { wait: false };
  if (q.now - job.dueAt >= OFF_PEAK_MAX_WAIT_MS) return { wait: false };
  for (const provider of q.providers) {
    const rule = offPeakRuleFor(provider, q.now);
    if (!rule) continue;
    const end = offPeakWaitUntil(rule, q.now);
    if (!end) return { wait: false };
    return { wait: true, until: Math.min(end.getTime(), job.dueAt + OFF_PEAK_MAX_WAIT_MS), provider, rule };
  }
  return { wait: false };
}

/**
 * The runner's `offPeak` extra: the pref (Settings > Models > Spend and limits > Wait for off-peak hours, read at
 * each look; unreadable reads as on), the providers in use (the job's own `off_peak_provider`, else the providers
 * that can answer now), and the rule above. Returns the time the job may run, or null.
 */
export function offPeakHook(deps: {
  enabled: () => Promise<boolean>;
  providers: () => string[];
  now?: () => number;
}): (job: {
  id: string;
  origin: 'builtin' | 'user';
  config: Record<string, unknown>;
  dueAt: number;
}) => Promise<number | null> {
  const now = deps.now ?? Date.now;
  return async (job) => {
    if (job.config.off_peak !== true) return null;
    if (!(await deps.enabled().catch(() => true))) return null;
    const own = typeof job.config.off_peak_provider === 'string' ? [job.config.off_peak_provider] : null;
    const v = offPeakVerdict({
      job: { origin: job.origin, config: job.config, dueAt: job.dueAt },
      providers: own ?? deps.providers(),
      now: now(),
    });
    return v.wait ? v.until : null;
  };
}
