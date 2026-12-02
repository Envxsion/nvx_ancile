/**
 * ------------------------------------------------------------------
 *  Title    |  Which lab run a session belongs to
 *  Ref      |  lab/callers.ts · lab/private-calls.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A model call names the engine session it is for. Core
 *           |  needs two answers from that name: does it belong to a lab
 *           |  run Core follows (the lab's key buys only those), and
 *           |  which run and thread is it (so a private notebook's run
 *           |  is answered on this computer only).
 *  How      |  A run's own session is "live" (the mirror's map, shared).
 *           |  A subagent's session is its parent's: kept with the
 *           |  session of the run it descends from, however deep. A
 *           |  session whose run stopped following it is kept for a
 *           |  while with the run and thread it had, for the engine's
 *           |  last small calls (a title can come after the run is done).
 *  Note     |  Subagents are switched off for now (lab/tools-off.ts), so
 *           |  the family is normally empty; it stays right for the day
 *           |  they are back, and for a session the engine reports late.
 * ------------------------------------------------------------------
 */

/** How long a session stays known to the gateway after its run stops following it. */
export const LATE_MS = 15 * 60_000;
/** The most subagent sessions kept in mind. */
const FAMILY_MAX = 2_000;

export interface FollowedRun {
  runId: string;
  threadId: string;
}

export class SessionFamily {
  private readonly family = new Map<string, string>(); // subagent session → the session of the run it descends from
  private readonly lately = new Map<string, { at: number } & FollowedRun>();

  /** `live`: the sessions runs follow now, by engine session id (the mirror's own map, read here, never changed). */
  constructor(private readonly live: ReadonlyMap<string, { turn: FollowedRun }>) {}

  /** The engine says `child` is a subagent of `parent`: it belongs to the run `parent` belongs to, if any. */
  adopt(child: string, parent: string): void {
    if (!this.live.has(parent) && !this.family.has(parent)) return;
    this.family.set(child, this.family.get(parent) ?? parent);
    if (this.family.size > FAMILY_MAX) this.family.delete(this.family.keys().next().value as string);
  }

  /** A run stopped following `sessionId`. */
  ended(sessionId: string, run: FollowedRun, now = Date.now()): void {
    for (const [id, v] of this.lately) if (now - v.at >= LATE_MS) this.lately.delete(id);
    this.lately.set(sessionId, { at: now, runId: run.runId, threadId: run.threadId });
  }

  /** Does a call naming this session (and, for a subagent, its parent) belong to a run Core follows or followed a moment ago? */
  knows(sessionId: string | undefined, parentId?: string, now = Date.now()): boolean {
    const known = (id: string | undefined) =>
      !!id &&
      (this.live.has(id) ||
        this.family.has(id) ||
        now - (this.lately.get(id)?.at ?? Number.NEGATIVE_INFINITY) < LATE_MS);
    return known(sessionId) || known(parentId);
  }

  /**
   * The run and thread a call belongs to, from its session and then its parent. Null for a session `knows` still
   * accepts and can no longer place (a subagent whose run is long gone): lab/private-calls.ts says what is done then.
   */
  turnFor(sessionId: string | undefined, parentId?: string, now = Date.now()): FollowedRun | null {
    for (const id of [sessionId, parentId]) {
      const root = id ? (this.family.get(id) ?? id) : undefined;
      const run = root ? this.live.get(root)?.turn : undefined;
      if (run) return { runId: run.runId, threadId: run.threadId };
      const late = root ? this.lately.get(root) : undefined;
      if (late && now - late.at < LATE_MS) return { runId: late.runId, threadId: late.threadId };
    }
    return null;
  }
}
