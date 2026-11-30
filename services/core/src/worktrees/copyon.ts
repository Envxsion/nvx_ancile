/**
 * ------------------------------------------------------------------
 *  Title    |  Run worktrees: Continue in a copy
 *  Ref      |  RP2c item 4 · handoff/ (CC5)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Claude Code resumes a session by its folder, so a
 *           |  resumed session cannot simply move. When another live
 *           |  run is writing in that folder, the person is offered
 *           |  "Continue in a copy": the old session stops, a handoff
 *           |  pack is written from it, a copy of the project is made
 *           |  on a branch of its own, the thread is pointed at the
 *           |  copy (its next turn is a new session there), and the
 *           |  pack goes with that turn.
 *  How      |  `note` remembers the offer when a bound session is
 *           |  placed in the shared folder. `offersFor` lists the ones
 *           |  still true. `continueInCopy` does the steps in an order
 *           |  where every refusal comes before anything is changed:
 *           |  the pack is written and readied first (a thread that
 *           |  keeps its data here is refused there), then the old
 *           |  run is stopped, then the copy is made and the thread
 *           |  pointed at it. The copy is `reserved_for` the thread: the
 *           |  next run that asks for that folder for that thread
 *           |  takes it over (service.ts `adopt`).
 *  Note     |  The seam line is kept on the copy's card. TODO(phase-5):
 *           |  draw it in the thread between the messages too (needs
 *           |  the thread view, outside this build's files).
 * ------------------------------------------------------------------
 */

import type { WorktreeSharedOffer } from '@nvx/contracts';
import { clockLabel } from '../handoff/text';
import type { WorktreeDeps } from './service';
import { worktreeErrors as E, type WorktreeRecord } from './types';

/** What Continue in a copy needs from the rest of NVX Ancile: the handoff pack builder and Claude Code's folder. */
export interface CopyDeps {
  /** CC5: a pack from the thread so far, written because the person asked. */
  writePack(threadId: string): Promise<{ id: string; written_at: string }>;
  /** CC5: ready the pack for Claude Code (the need-to-know check and the private-thread refusal run here). */
  readyPack(packId: string): Promise<void>;
  /** Point the thread at this folder: its next turn starts a new session there (Claude Code's folder change). */
  pointThreadAt(threadId: string, folder: string): Promise<void>;
  /** Carry the pack on the thread's next turn, once. */
  armPack?(threadId: string, packId: string): void;
}

export interface SharedFolder {
  run_id: string;
  thread_id: string;
  engine: string;
  folder: string;
  slug?: string;
  other_run: string;
  at: number;
}

export const OFFER_WORDS =
  'This session is bound to its folder, and another run is writing in this folder. Continue in a copy, and what either of you writes cannot overwrite the other.';

export interface CopyHost {
  deps: WorktreeDeps;
  copy: CopyDeps | null;
  offers: Map<string, SharedFolder>;
  isLive(runId: string, since: number): Promise<boolean>;
  /** Make a copy of the folder for a thread's next turn (a worktree, or a folder copy without git). */
  reserve(offer: SharedFolder, seam: string): Promise<WorktreeRecord>;
  discardReserved(rec: WorktreeRecord): Promise<void>;
  card(id: string): Promise<import('@nvx/contracts').WorktreeCard>;
}

/** The offers for a run that are still true: the other run is still writing there. */
export async function offersFor(h: CopyHost, runId: string): Promise<WorktreeSharedOffer[]> {
  const o = h.offers.get(runId);
  if (!o) return [];
  if (!(await h.isLive(o.other_run, o.at))) {
    h.offers.delete(runId);
    return [];
  }
  return [
    {
      run_id: o.run_id,
      thread_id: o.thread_id,
      other_run_id: o.other_run,
      engine: o.engine,
      folder: o.folder,
      message: OFFER_WORDS,
    },
  ];
}

/** Until the run is no longer live, or the wait is over. */
async function stopped(h: CopyHost, offer: SharedFolder): Promise<boolean> {
  const until = Date.now() + (h.deps.stopMs ?? 10_000);
  while (await h.isLive(offer.run_id, 0)) {
    if (Date.now() > until) return false;
    await new Promise((r) => setTimeout(r, h.deps.pollMs ?? 250));
  }
  return true;
}

export async function continueInCopy(h: CopyHost, runId: string): Promise<{ id: string; seam: string }> {
  const [offer] = await offersFor(h, runId);
  const held = h.offers.get(runId);
  if (!offer || !held || !h.copy) throw E.nothingToContinue();

  // 1. What can refuse comes first: the pack, and its crossing to Claude Code. Nothing has changed yet.
  const pack = await h.copy.writePack(held.thread_id);
  await h.copy.readyPack(pack.id);

  // 2. The old session stops, with its work kept, so two sessions never write for one thread.
  if (await h.isLive(runId, held.at)) {
    await h.deps.pauseRun?.(runId);
    if (!(await stopped(h, held))) throw E.running();
  }

  // 3. The copy, then the thread's folder.
  const seam = `Continued in a copy · from a handoff written at ${clockLabel(pack.written_at)}`;
  const rec = await h.reserve(held, seam);
  try {
    await h.copy.pointThreadAt(held.thread_id, rec.folder);
  } catch (err) {
    await h.discardReserved(rec).catch(() => undefined);
    throw err;
  }
  h.copy.armPack?.(held.thread_id, pack.id);
  h.offers.delete(runId);
  return { id: rec.id, seam };
}
