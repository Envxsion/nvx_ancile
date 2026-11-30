/**
 * ------------------------------------------------------------------
 *  Title    |  Handoff packs: what a Claude Code turn asks the hook for
 *  Ref      |  ROADMAP.md CC5 · services/core/src/claudecode/live.ts (`deps.handoff`)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A Claude Code turn can carry a run's record (HO2c) or a
 *           |  handoff pack (CC5) as text before the prompt. This turns
 *           |  the request's two optional ids into the one argument the
 *           |  hook takes, so claudecode/live.ts (at its line limit)
 *           |  needs one call and no logic.
 *  How      |  Pure; only the ids that are there are passed on.
 *           |  RP2c: a pack can also be armed for a thread's next
 *           |  turn (Continue in a copy writes one and the person's
 *           |  next message goes with it). It is used by one turn and
 *           |  forgotten; a pack the person chose on the turn itself
 *           |  wins, and the armed one is dropped either way.
 * ------------------------------------------------------------------
 */

export interface HandoffAsk {
  runId?: string;
  packId?: string;
}

/** Thread id to the pack its next Claude Code turn carries (RP2c). Memory only: a restart forgets it. */
const armed = new Map<string, string>();

export const armPack = (threadId: string, packId: string): void => void armed.set(threadId, packId);

/** The pack armed for the thread's next turn, without using it up. */
export const armedPackFor = (threadId: string): string | undefined => armed.get(threadId);

/** Does this turn carry a handoff of any kind? */
export const hasAsk = (
  r: { handoff_run_id?: string; handoff_pack_id?: string },
  threadId?: string,
): boolean => !!(r.handoff_run_id || r.handoff_pack_id || (threadId && armed.has(threadId)));

export const handoffAsk = (
  r: { handoff_run_id?: string; handoff_pack_id?: string },
  threadId?: string,
): HandoffAsk => {
  const mine = threadId ? armed.get(threadId) : undefined;
  if (threadId) armed.delete(threadId);
  const packId = r.handoff_pack_id ?? mine;
  return { ...(r.handoff_run_id && { runId: r.handoff_run_id }), ...(packId && { packId }) };
};
