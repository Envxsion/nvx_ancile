/**
 * ------------------------------------------------------------------
 *  Title    |  What Auto decided: the morning summary
 *  Ref      |  plan row AZ1 · DESIGN.md §5.11 · notifications/routes.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Auto never asks, so the person needs one calm place to
 *           |  see what it decided for them: what it did, what it
 *           |  declined, what it refused as a hard stop, why, and
 *           |  whether Undo can still put a step back.
 *  How      |  The decision log already holds every one of those (the
 *           |  `az` column, a sentence of why, `undoable`). `summaryOf`
 *           |  folds a stretch of it into counts and lines; `view` reads
 *           |  the last day (or a range) for the screen; `tick` runs
 *           |  hourly and, once a day after the morning hour, sends one
 *           |  notice when there is something to say and stays silent
 *           |  when there is not.
 *  Note     |  Ids, counts and short reasons only: never the arguments
 *           |  of a call. The notice is the only always-visible word AZ1
 *           |  adds; the list sits behind it.
 * ------------------------------------------------------------------
 */

import type { AutoSummary, Decision } from '@nvx/contracts';
import { logFor } from '../obs/logger';
import type { SettingsStore } from '../settings';
import { whatOf } from './auto/zeroTouch';
import type { PermissionStore } from './store';

const log = logFor('auto-summary');

/** The setting that remembers the day the notice was last sent, so a restart never sends it twice. */
export const SUMMARY_SETTING = 'auto.summary';

/** The hour (local time) after which the day's notice may go. */
export const SUMMARY_HOUR = 7;

const DAY_MS = 86_400_000;

/** Fold a stretch of the decision log into counts and lines, newest first. */
export function summaryOf(
  rows: readonly Decision[],
  since: Date,
  until: Date,
  /** The counts as the log has them: the lines are capped, the counts are not. */
  counted?: AutoSummary['counts'],
): AutoSummary {
  const items = rows.flatMap((d) =>
    d.az
      ? [
          {
            id: d.id,
            at: d.at,
            settled: d.az,
            action: d.action,
            what: whatOf(d.resource),
            why: d.note ?? '',
            run_id: d.run_id,
            undoable: d.undoable,
            rule: d.policy_id,
          },
        ]
      : [],
  );
  const count = (s: 'acted' | 'declined' | 'refused') => items.filter((i) => i.settled === s).length;
  return {
    since: since.toISOString(),
    until: until.toISOString(),
    counts: counted ?? { acted: count('acted'), declined: count('declined'), refused: count('refused') },
    items,
  };
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The notice's words: plain, sentence case, no hype. */
export function noticeWords(s: AutoSummary): { title: string; body: string } {
  const { acted, declined, refused } = s.counts;
  const total = acted + declined + refused;
  const parts = [
    acted ? `${acted} done` : '',
    declined ? `${declined} declined` : '',
    refused ? `${refused} refused` : '',
  ].filter(Boolean);
  return {
    title: `Auto settled ${plural(total, 'thing', 'things')} for you`,
    body: `${parts.join(', ')}. Open the list to see why, and to undo what can still be undone.`,
  };
}

export interface SummaryDeps {
  store: Pick<PermissionStore, 'autoDecisions' | 'autoCounts'>;
  settings: Pick<SettingsStore, 'get' | 'set'>;
  notify: (n: { id: string; title: string; body: string }) => void;
  now?: () => Date;
  hour?: number;
}

type Marker = { day: string; at: string };

const dayKey = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export class MorningSummary {
  constructor(private readonly deps: SummaryDeps) {}

  private now() {
    return this.deps.now?.() ?? new Date();
  }

  /** What Auto decided between two times; with none given, the last day. */
  async view(since?: Date, until?: Date): Promise<AutoSummary> {
    const end = until ?? this.now();
    const start = since ?? new Date(end.getTime() - DAY_MS);
    const [rows, counts] = await Promise.all([
      this.deps.store.autoDecisions(start, end),
      this.deps.store.autoCounts(start, end),
    ]);
    return summaryOf(rows, start, end, counts);
  }

  /**
   * Once a day, after the morning hour: one notice, if Auto settled anything since the last one. Nothing settled,
   * nothing said. Returns what it did, for the tests and the log.
   */
  async tick(): Promise<'sent' | 'quiet' | 'early' | 'done'> {
    const now = this.now();
    if (now.getHours() < (this.deps.hour ?? SUMMARY_HOUR)) return 'early';
    const marker = await this.deps.settings.get<Marker>(SUMMARY_SETTING).catch(() => undefined);
    const today = dayKey(now);
    if (marker?.day === today) return 'done';
    const since = marker?.at ? new Date(marker.at) : new Date(now.getTime() - DAY_MS);
    const summary = await this.view(since, now);
    await this.deps.settings.set(SUMMARY_SETTING, { day: today, at: now.toISOString() } satisfies Marker);
    const total = summary.counts.acted + summary.counts.declined + summary.counts.refused;
    if (total === 0) return 'quiet';
    this.deps.notify({ id: `ntf_az1_${today}`, ...noticeWords(summary) });
    log.info({ ...summary.counts }, 'the morning summary of what Auto decided was sent');
    return 'sent';
  }
}
