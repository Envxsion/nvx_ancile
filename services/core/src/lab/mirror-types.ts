/**
 * ------------------------------------------------------------------
 *  Title    |  Lab event mirror: the shapes it keeps
 *  Ref      |  LF1 · moved out of event-mirror.ts unchanged
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Name what the mirror holds for each lab session, what it
 *           |  hands back when a run ends, the answers it remembers
 *           |  sending, and what it is given to start.
 *  How      |  Types and three time limits, nothing that runs.
 *           |  event-mirror.ts re-exports LabTurn, LabOutcome and
 *           |  MirrorDeps for the files that name them.
 *  Note     |  Live is the mirror’s own record of a session; only
 *           |  the mirror and its part reader (mirror-parts.ts) touch
 *           |  it.
 * ------------------------------------------------------------------
 */

import type { Part } from '@nvx/contracts';
import type { EventBus } from '../events/bus';
import type { GuardLedger } from '../guard/ledger';
import type { Gate } from '../permissions/gate';
import type { PermissionStore } from '../permissions/store';
import type { RunEventLog } from '../runs/events';
import type { ToolRegistry } from '../tools/registry';
import type { Engine, EngineEvent } from './engine-client';
import type { LabPasses } from './hosted';
import type { LabPlace } from './permission-map';

export interface LabTurn {
  runId: string;
  traceId: string;
  threadId: string;
  workspaceId: string;
  /** The Ancile message this run is writing. */
  messageId: string;
  sessionId: string;
  place: LabPlace;
}

export interface LabOutcome {
  status: 'complete' | 'error' | 'stopped';
  parts: Part[];
  usage: { input: number; output: number; costUsd: number };
  error: { title: string; hint: string; code?: string } | null;
  /** The engine's id for the prompt this run sent: undo reverts to it. */
  promptMessageId: string | null;
}

export interface PartState {
  kind: 'text' | 'reasoning' | 'tool';
  text: string;
  call?: { callId: string; tool: string; args: unknown };
  result?: { ok: boolean; output: unknown };
}

export interface Live {
  turn: LabTurn;
  roles: Map<string, 'user' | 'assistant'>;
  held: Map<string, EngineEvent[]>; // events for messages whose role is not known yet
  parts: Map<string, PartState>;
  started: boolean;
  promptMessageId: string | null;
  usage: { input: number; output: number; costUsd: number };
  error: { title: string; hint: string; code?: string; aborted: boolean } | null;
  done: ((o: LabOutcome) => void) | null;
  outcome: LabOutcome | null;
  seq: number;
  /** Set when the engine took an answer Core did not send: the run ends with this, whatever else the engine says. */
  tampered: { title: string; hint: string } | null;
}

/** An answer Core sent to the engine, kept so an answer it did not send can be told from its own. */
export interface Sent {
  reply: 'once' | 'reject';
  sessionId: string;
  at: number;
  /** The engine reported this answer back. */
  seen: boolean;
  /** The engine refused Core's answer because it already had one: someone else was first. */
  lost: boolean;
}

/** How long Core remembers what it answered: long enough for the engine's report to arrive, however late. */
export const SENT_KEEP_MS = 10 * 60_000;
/** The engine rejects a session's other requests when one is rejected; those reports follow within moments. */
export const REJECT_CASCADE_MS = 30_000;
/** One notice to the person per session in this long, however many answers come. */
export const ALERT_EVERY_MS = 60_000;

export interface MirrorDeps {
  engine: Engine;
  events: RunEventLog;
  gate: Gate;
  permissions: PermissionStore;
  bus?: EventBus;
  /** Where an answer Core did not send is written down (the guard's ledger). */
  ledger?: Pick<GuardLedger, 'add'>;
  userId: string;
  /** How long a question waits for an answer before it expires (default 24 h). */
  approvalTtlMs?: number;
  /** Core's tools: an "ancile_<tool>" ask is checked as that hosted tool. */
  tools?: Pick<ToolRegistry, 'get'>;
  /** Where an approved hosted-tool ask leaves its one-call pass (lab/mcp-server.ts spends it). */
  passes?: LabPasses;
  /** A run started or finished mirroring: the lab's hosted tools are listed for a different set of threads (lab/mcp-server.ts). */
  onTurns?: () => void;
  /** LB5: a tool the engine ran has finished: the shadow store takes a checkpoint (undo/wire.ts). Never throws. */
  onStep?: (e: {
    runId: string;
    folder: string;
    call: string;
    tool: string;
    input: unknown;
  }) => Promise<unknown>;
}
