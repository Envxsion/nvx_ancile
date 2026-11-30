/**
 * ------------------------------------------------------------------
 *  Title    |  The composer track: what shows where
 *  Ref      |  design note: calm thread · docs/ux.md (The composer's track)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Everything that used to stack above the composer (a
 *           |  limit, a queued message, a cost note, a sleeping node)
 *           |  is a notice. This file decides, as plain data, which one
 *           |  may stand inline above the message box and which sit
 *           |  as pills in one row, so the box never moves for news.
 *  How      |  A notice says its tier: a blocker (the next turn cannot
 *           |  go until you act) or a pill (ambient; it can wait).
 *           |  arrange() puts the most urgent blocker inline, one at a
 *           |  time; any other blocker waits as the first pill, in the
 *           |  warning tone; pills follow by rank, and past MAX_PILLS
 *           |  the rest sit behind one count chip. Nothing is dropped.
 *           |  arrivals() tells the screen reader about what is new
 *           |  since last time, once.
 *  Note     |  Pure: no React state, so a test can break it. The rank
 *           |  numbers are the one place that orders notices; lower is
 *           |  more urgent, and a blocker's rank is only its place in
 *           |  the queue of blockers.
 * ------------------------------------------------------------------
 */

import type { ReactNode } from 'react';
import type { IconName } from '../ui/Icon';

export type NoticeTier = 'blocker' | 'pill';
/** The pill's edge and icon: a warning is amber, a failure red. Violet is never a status here. */
export type NoticeTone = 'calm' | 'warn' | 'fail';

export interface TrackNotice {
  /** Stable for the notice's life, so it keeps its place and its popover when its words change. */
  id: string;
  tier: NoticeTier;
  rank: number;
  icon: IconName;
  /** A few words: the pill's text, its tooltip and what a screen reader hears when it arrives. */
  label: string;
  tone?: NoticeTone;
  /** More than one of the same thing (queued messages): shown as a small count on the pill. */
  count?: number;
  /** The whole notice, with its buttons: inline for a blocker, in the popover for a pill. */
  body: ReactNode;
}

/** A pill row of this many, then one chip that counts the rest. */
export const MAX_PILLS = 3;

/** Where each notice stands among the others. Lower first. One list, so two notices never tie by accident. */
export const RANK = {
  // Blockers
  modelGone: 10,
  planLimit: 20,
  unavailable: 30,
  startAnyway: 40,
  folderMissing: 50,
  folderTrust: 55,
  ccNotice: 60,
  busy: 70,
  queueHeld: 75,
  approvals: 80,
  planProposed: 85,
  interrupted: 90,
  // Pills
  stalled: 100,
  busyWaiting: 105,
  queuedHeld: 108,
  queued: 110,
  planLine: 115,
  ccInfo: 120,
  fit: 130,
  context: 140,
  nearLimit: 150,
  wake: 160,
  plan: 170,
  switchCost: 180,
  shared: 190,
  topic: 200,
  elsewhere: 210,
  reviewer: 220,
} as const;

export interface Arranged {
  /** The one blocker that stands above the message box now, or null. */
  inline: TrackNotice | null;
  /** The pills in the row, most urgent first (a waiting blocker leads). */
  pills: TrackNotice[];
  /** Pills past MAX_PILLS, behind the count chip. */
  more: TrackNotice[];
}

const byRank = (a: TrackNotice, b: TrackNotice) => a.rank - b.rank || a.id.localeCompare(b.id);

/** A blocker that has to wait its turn is still a thing that needs you: never calmer than a warning. */
const waiting = (n: TrackNotice): TrackNotice => ({ ...n, tone: n.tone === 'fail' ? 'fail' : 'warn' });

export function arrange(items: readonly TrackNotice[], max = MAX_PILLS): Arranged {
  const blockers = items.filter((n) => n.tier === 'blocker').sort(byRank);
  const pills = items.filter((n) => n.tier === 'pill').sort(byRank);
  const [inline = null, ...queued] = blockers;
  const row = [...queued.map(waiting), ...pills];
  return { inline, pills: row.slice(0, max), more: row.slice(max) };
}

/**
 * What to tell a screen reader. `seen` is the ids already told; the result's `seen` is what to remember next.
 * The notice standing inline is left out because its own markup is a live region and says itself when it mounts.
 * An id that went away is forgotten, so the same thing arriving again is news again.
 */
export function arrivals(
  seen: ReadonlySet<string>,
  items: readonly TrackNotice[],
): { fresh: TrackNotice[]; seen: Set<string> } {
  const inline = arrange(items).inline;
  const next = new Set(items.map((n) => n.id));
  const fresh = items.filter((n) => !seen.has(n.id) && n.id !== inline?.id).sort(byRank);
  return { fresh, seen: next };
}

/** The sentence the live region holds for what arrived: the labels, in order. */
export const arrivalWords = (fresh: readonly TrackNotice[]): string =>
  fresh.map((n) => (n.count && n.count > 1 ? `${n.label} (${n.count})` : n.label)).join('. ');
