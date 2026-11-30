/**
 * ------------------------------------------------------------------
 *  Title    |  The agents board: a notification when something needs you
 *  Ref      |  roadmap AB1 · system/desktop.ts (DesktopHost.needsYou)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Tell the desktop that a run now waits for you: a
 *           |  question, a finished worktree run to review and merge,
 *           |  an interruption, a stall. Approvals already have their
 *           |  own notification (the desktop host's), so they are left
 *           |  to it and not told twice.
 *  How      |  Listens for `run.ledger.changed` (a run moved), asks the
 *           |  board what that run is now, and if it is in Needs you
 *           |  hands the desktop the words `noticeFor` builds. A card
 *           |  in a private notebook says only that a run needs you:
 *           |  no title, notebook, tool, question or path. Runs from
 *           |  one request that need you in the same way inside a
 *           |  minute are one notification. No timer, no polling: the
 *           |  bus tells it when a run moved.
 * ------------------------------------------------------------------
 */

import { type FleetCard, noticeFor } from '@nvx/contracts';
import type { MessageBus } from '../events/bus';
import { logFor } from '../obs/logger';
import type { FleetService } from './service';

const log = logFor('fleet');

/** The run moves that can make a run need you (a worktree run is over when it succeeded, failed or was stopped). */
// TODO(phase-5): a stall is on the board but is not announced here: the ledger sends no event when only the stalled mark changes.
const WATCHED: ReadonlySet<string> = new Set([
  'waiting_approval',
  'interrupted',
  'succeeded',
  'failed',
  'cancelled',
]);
/** Runs from one request that need you the same way, inside this long, are one notification. */
const FOLD_MS = 60_000;

export interface NeedsYouDeps {
  bus: Pick<MessageBus, 'listen'>;
  service: Pick<FleetService, 'cardFor'>;
  desktop: { needsYou(n: { id: string; title: string; body: string | null; href: string }): Promise<void> };
  now?: () => number;
}

/** What identifies the thing a card waits for, so it is told once. */
const needId = (c: FleetCard): string =>
  c.need?.kind === 'question' ? c.need.surface_id : c.need?.kind === 'merge' ? c.need.worktree_id : c.run_id;

export function watchNeedsYou(d: NeedsYouDeps): { stop(): void } {
  const now = d.now ?? Date.now;
  const folded = new Map<string, number>();
  const listener = d.bus.listen(
    {
      name: 'fleet.needs-you',
      access: 'service',
      reach: 'this_machine',
      topics: ['run.ledger.changed'],
      // A run's moves in order, none merged away: the one that makes it need you must not be lost.
      merge: 'off',
      maxQueue: 500,
    },
    async (m) => {
      const p = m.payload as { run?: string; status?: string } | null;
      if (!p?.run || !p.status || !WATCHED.has(p.status)) return;
      try {
        const card = await d.service.cardFor(p.run);
        // Approvals and floors are the desktop host's own (approval.requested); everything else that waits is told here.
        if (card?.column !== 'needs_you' || card.state === 'approval' || card.state === 'floor') return;
        if (card.burst) {
          const key = `${card.burst}|${card.state}`;
          const at = folded.get(key);
          if (at !== undefined && now() - at < FOLD_MS) return;
          folded.set(key, now());
          if (folded.size > 200) folded.delete(folded.keys().next().value as string);
        }
        const words = noticeFor(card);
        await d.desktop.needsYou({
          id: `${card.state}:${needId(card)}`,
          ...words,
          href: card.thread_id && !card.notebook_gone ? `/t/${encodeURIComponent(card.thread_id)}` : '/',
        });
      } catch (err) {
        log.warn({ err: (err as Error).message }, 'a needs-you notification failed');
      }
    },
  );
  return { stop: () => listener.unsubscribe() };
}
