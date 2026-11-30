/**
 * ------------------------------------------------------------------
 *  Title    |  The guard's hooks into engine sessions
 *  Ref      |  0.2.0 row C2 · acp/live.ts · claudecode/live.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The few things an engine layer needs from the guard,
 *           |  as one small interface, so acp/ and claudecode/ import
 *           |  a type and not the guard.
 *  How      |  `admitTurn` runs before an engine turn starts: it
 *           |  returns at once, waits (background work while memory is
 *           |  low), or throws the question "Memory is very low. Start
 *           |  anyway?" for a turn you started. `stepGate` runs at a
 *           |  step boundary and waits while the disk is nearly full.
 *           |  `idleSessions` is how the layer lets the guard close
 *           |  idle sessions early.
 *  Note     |  Every member is optional on the layer's deps and a
 *           |  no-op when absent. None changes how a run decides or
 *           |  calls tools.
 * ------------------------------------------------------------------
 */

export type TurnOrigin = 'you' | 'background';

export interface IdleSession {
  /** A short, content-free label: "Claude Code, thread thr_abc". */
  label: string;
  /** When it last finished a turn (ms). Oldest closes first. */
  idleSince: number;
  /** Closes it early. The next turn resumes it where the engine can. */
  close: () => void;
  /** AB1b: the engine (`claude_code`, `acp:<id>`) and the thread, so the agents board can list it (fleet/sessions.ts). */
  engine?: string;
  thread_id?: string;
}

export interface EngineGuardHooks {
  admitTurn(q: { engineId: string; threadId: string; origin?: TurnOrigin }): Promise<void>;
  stepGate(): Promise<void>;
}
