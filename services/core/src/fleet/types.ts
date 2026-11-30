/**
 * ------------------------------------------------------------------
 *  Title    |  The agents board: what it reads
 *  Ref      |  roadmap AB1 · packages/contracts/src/fleet.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Say, in types, where the board's facts come from, so
 *           |  the board itself is plain code over them and a test can
 *           |  give it any day it likes.
 *  How      |  `FleetSources` is read at each request: the run ledger
 *           |  (with the titles and the privacy of each run's place),
 *           |  the approvals that wait, the questions that wait, and
 *           |  the finished worktree runs that wait for a decision.
 *           |  `FleetStore` keeps what each viewer dismissed.
 * ------------------------------------------------------------------
 */

import type { Approval, RunLedgerRow } from '@nvx/contracts';

/** One run as the board sees it: its ledger row and where it was (names the Cockpit already shows). */
export interface FleetRunRow {
  row: RunLedgerRow;
  /** The thread's title; null for a run with no thread. */
  title: string | null;
  notebook_name: string | null;
  /** The notebook is in Recently deleted. */
  notebook_gone: boolean;
  /** The run's scope keeps its data on this computer. Unknown counts as private. */
  private: boolean;
}

/** An engine session that is open with no turn running, as the engine that holds it reports it (fleet/sessions.ts). */
export interface OpenSession {
  /** The ledger's name for the engine: `claude_code`, or `acp:<engine id>`. */
  engine: string;
  thread_id: string;
  /** When it last finished a turn (ms since the epoch); 0 when not known. */
  since: number;
}

/** An open session as the board sees it: where it is (names the Cockpit already shows) and whether that is private. */
export interface FleetSessionRow {
  session: OpenSession;
  title: string | null;
  notebook_id: string | null;
  notebook_name: string | null;
  /** The notebook is in Recently deleted. */
  notebook_gone: boolean;
  /** The session's place keeps its data on this computer. Unknown counts as private. */
  private: boolean;
}

export interface WaitingQuestion {
  id: string;
  run_id: string | null;
  thread_id: string | null;
  ask: string;
  deadline: string | null;
}

export interface PendingMerge {
  worktree_id: string;
  run_id: string;
  branch: string | null;
  /** The run was stopped before it finished; its partial work is kept. */
  interrupted: boolean;
}

export interface FleetSources {
  /**
   * Every run that is not over, whatever its age, and every run that ended within `sinceMs` of now, newest first.
   * `capped` says there were more than `cap`.
   */
  runs(opts: { sinceMs: number; cap: number }): Promise<{ rows: FleetRunRow[]; capped: boolean }>;
  /** These runs, over or not (a dismissal asks what state they are in now). */
  byIds(ids: string[]): Promise<FleetRunRow[]>;
  /** Approvals waiting for an answer, any run. */
  approvals(): Promise<Approval[]>;
  /** Questions a run is paused on, any thread. */
  questions(): Promise<WaitingQuestion[]>;
  /** Finished or interrupted worktree runs whose work is neither merged, kept nor discarded. */
  merges(): Promise<PendingMerge[]>;
  /** Engine sessions open with no turn running, with their threads (a session whose thread is gone is left out). */
  sessions(): Promise<FleetSessionRow[]>;
}

/** What each viewer has dismissed from Ended. A viewer is who asked (the principal's user id). */
export interface FleetStore {
  dismissed(viewer: string, runIds: readonly string[]): Promise<Set<string>>;
  dismiss(viewer: string, runIds: readonly string[]): Promise<void>;
  restore(viewer: string, runIds: readonly string[]): Promise<void>;
}
