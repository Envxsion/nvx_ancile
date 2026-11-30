/**
 * ------------------------------------------------------------------
 *  Title    |  Live engine sessions over ACP
 *  Ref      |  docs/engines.md · DESIGN.md §5 · spec EH1a
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Answer a thread's turn with an engine such as DeepSeek
 *           |  Harness: send the message as a run, start the engine's
 *           |  own CLI, stream what it says into the thread, and serve
 *           |  everything it asks of Ancile through the permission
 *           |  gate.
 *  How      |  send() writes the person's message and an empty answer
 *           |  and queues a run of kind `engine`; the run handler
 *           |  (handler()) opens or reuses the thread's session and
 *           |  sends the prompt. Updates become the thread's events:
 *           |  text and reasoning deltas, tool calls and results, a
 *           |  plan note. Every permission request and every file or
 *           |  terminal request is one gate.check on the real
 *           |  arguments, as agent:acp:<id>: allowed runs, denied is
 *           |  refused with the reason, asked becomes an approval the
 *           |  person answers. An engine that asked about something
 *           |  Ancile would have let through unasked still asks the
 *           |  person: its own rule is stricter, so it applies, and
 *           |  the thread says so. "Allow always" options are never
 *           |  chosen: a standing grant is Ancile's to make.
 *           |  Stop, a deadline or a crash end the turn in a plain
 *           |  message and the run's record keeps the outcome. The
 *           |  engine's text is untrusted content.
 *           |  EH1b: a new process loads the thread's earlier session
 *           |  (`session/load`) when the engine declared at initialise
 *           |  that it can, and otherwise gets a digest of the thread.
 *           |  A turn after another model or engine answered is a
 *           |  hand-over: a fresh session is given the recent turns,
 *           |  the notebook's sources by title and the thread's
 *           |  summary, the answer records it (provenance.handover,
 *           |  drawn at the seam) and the task state notes it (HO2's
 *           |  handoff.made). Questions are asked again: the new engine
 *           |  asks as itself, and nothing is carried over.
 *           |  PV2a: an engine that carries a plan keeps to the plan's
 *           |  limit on requests at once: a turn waits its turn in the
 *           |  fabric's SourceQueue (the same one the model client uses)
 *           |  and the thread says "Queued for Kimi Code, 1 ahead"; a
 *           |  Stop leaves the queue at once. A plan whose terms you
 *           |  have not confirmed, or one not allowed, is refused at
 *           |  send, before anything runs.
 *           |  EH1c: an engine with a native adapter (Codex's own
 *           |  app-server, native/codex.ts) is driven through the same
 *           |  face (EngineConnection) and host; every engine's own
 *           |  prompts map to the gate by one table (native/
 *           |  prompt-map.ts). What a native engine ran without asking
 *           |  is checked by the gate as it starts and stops the turn
 *           |  unless allowed; its own token count replaces the
 *           |  estimate; a CLI that changed under it pauses it.
 *           |  EH1d: an ask a native adapter hands over whole ("Ancile
 *           |  decides": Codex) is settled by an allow, never raised as
 *           |  the engine's stricter rule. Every engine over ACP gets
 *           |  the unasked check Codex has: a tool call it reports
 *           |  that it never asked about, and that NVX Ancile did not
 *           |  serve through its files or terminals, is checked by the
 *           |  gate when it finishes, and stops the turn unless the
 *           |  gate would have let it through. Each turn tallies its
 *           |  decisions by rung (asks, settled without a model, by a
 *           |  model, by you) on provenance.engine.decisions; the gate
 *           |  records each with the run, where R1's count reads it.
 *           |  Billing follows what the engine says (Codex's account),
 *           |  its own cost figure is used for a key, and an engine's
 *           |  own model list is put on its card.
 *  Note     |  TODO(phase-5): EH1 session fork and import of an
 *           |  engine's own sessions, behind a capability check.
 *           |  TODO(phase-6): Pro seam.
 * ------------------------------------------------------------------
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import type { RequestPermissionRequest } from '@agentclientprotocol/sdk';
import {
  AncileError,
  acpModelOf,
  type EngineCapabilityRecord,
  type EngineHandover,
  type EngineSummary,
  type ModelBilling,
  type Part,
  type Usage,
} from '@nvx/contracts';
import { ulid } from 'ulid';
import { gateRoot, type MappedTool, mapTool } from '../claudecode/permission-map';
import { currentContext, newTraceId } from '../context';
import type { EventBus } from '../events/bus';
import type { SourceQueue } from '../fabric/queue';
import { openSession } from '../fleet/sessions';
import type { EngineGuardHooks, IdleSession, TurnOrigin } from '../guard/hooks';
import { ownedProcesses } from '../guard/strays';
import { PROXY_ASK_MS } from '../mcp/offer';
import { CodexClient, type CodexClientOptions, EngineVersionChanged } from '../native/codex';
import { CopilotSdkConnection, type CopilotSdkFactory, type CopilotSdkOptions } from '../native/copilot-sdk';
import { promptRule } from '../native/prompt-map';
import { notFound } from '../obs/errors';
import { logFor } from '../obs/logger';
import { type DecisionResult, refusalForModel } from '../permissions/decide';
import type { Gate } from '../permissions/gate';
import { APPROVAL_TTL_MS } from '../permissions/reconcile';
import type { ApprovalRecord, PermissionStore } from '../permissions/store';
import type { RunContext, RunHandler, RunOutcome, RunRecord, RunStore } from '../runs/engine';
import type { RunEventInput, RunEventLog } from '../runs/events';
import { alreadyRunning } from '../runs/store';
import type { RunWorker } from '../runs/worker';
import type { MessageRecord, ThreadRecord, ThreadRepo } from '../threads/repo';
import { workFolderHook } from '../worktrees/hook';
import type { EngineDefinition } from './catalog';
import {
  AcpClient,
  type AcpClientOptions,
  type AcpToolHost,
  EngineAuthRequired,
  type EngineConnection,
  EngineCrashed,
  type McpOfferFor,
  type PermissionAnswer,
  type PermissionHow,
} from './client';
import { engineErrors } from './errors';
import { handoverPrefix, pathTo, planStart } from './handover';
import type { EngineRegistry } from './registry';
import { RpcError } from './rpc';
import { Terminals } from './terminals';

const log = logFor('engine-live');

export const TURN_DEADLINE_MS = 30 * 60_000;
export const STOP_GRACE_MS = 3_000;
export const IDLE_CLOSE_MS = 5 * 60_000;
export { PROXY_ASK_MS };
/** EH1f: how long a running command Ancile has not been asked to run waits before it is acted on as unasked. */
export const START_GRACE_MS = 800;
const READ_LIMIT_BYTES = 2 * 1024 * 1024;
const DIGEST_CHARS = 8_000;

export const acpPrincipal = (engineId: string) => `agent:acp:${engineId}`;

export interface AcpCheckpoint {
  v: 1;
  engineId: string;
  threadId: string;
  workspaceId: string;
  notebookId: string | null;
  userMessageId: string;
  assistantMessageId: string;
  text: string;
  cwd: string;
  /** The engine's own model name, when the person chose one. */
  model: string | null;
  /** A digest of the thread so far, for a session that starts fresh. */
  prefix: string | null;
  /** EH1b: the engine session to load first, when the engine can; the prefix is used only if it cannot. */
  load?: string | null;
  /** EH1b: this turn takes over from another model or engine. */
  handover?: EngineHandover | null;
}

export interface SendEngineRequest {
  engineId: string;
  text: string;
  parent_id?: string | null;
  model?: string | null;
  idempotency_key: string;
}

export interface SendEngineResult {
  run_id: string;
  user_message_id: string;
  assistant_message_id: string;
}

export interface AcpLiveDeps {
  /** LB5: the shadow store's hooks (undo/wire.ts `engine`): a baseline at the turn's start, a checkpoint at each tool's end. */
  undo?: {
    begin(a: { runId: string; folder: string; engineId: string; model?: string | null }): Promise<void>;
    step(a: {
      runId: string;
      folder: string;
      engineId: string;
      call: string;
      tool: string;
      args?: unknown;
    }): Promise<unknown>;
  };
  workspaceId: string;
  userId: string;
  registry: EngineRegistry;
  threads: ThreadRepo;
  runs: RunStore;
  events: RunEventLog;
  worker: Pick<RunWorker, 'kick'>;
  bus?: EventBus;
  permissions: PermissionStore;
  /** A gate whose root is the session's folder (writes outside it are critical). */
  gateFor(root: string): Gate;
  /** The folder an engine works in for this thread (the notebook's project folder, or an empty one). */
  folderFor(thread: ThreadRecord): Promise<string>;
  clientOptions?: AcpClientOptions;
  /** EH1e: what a session is offered from the shared MCP pool (mcp/offer.ts `offerFor`). */
  mcpOffer?: (
    engineId: string,
    threadId: string,
    caps: { http: boolean },
  ) => Promise<McpOfferFor | null | undefined>;
  /** EH1e: the unasked-call check's word on an MCP call (true: Ancile's proxy decides it; false: a server left on). */
  mcpUnasked?: (engineId: string, threadId: string, title: unknown) => boolean | undefined;
  approvalTtlMs?: number;
  turnDeadlineMs?: number;
  /** EH1f: the wait before a running command that NVX Ancile was not asked to run is acted on as unasked. */
  unaskedStartGraceMs?: number;
  /** EH1f: how long a call through the MCP proxy is held for an answer (default five minutes). */
  proxyAskMs?: number;
  stopGraceMs?: number;
  idleCloseMs?: number;
  now?: () => number;
  /**
   * WS2: a read-only terminal tab for a command an engine runs, named for the run. Absent (or null): the
   * command runs as before and no tab is made.
   */
  agentTab?(a: {
    runId: string;
    title: string;
    cwd: string;
    stop: () => void;
  }): import('./terminals').TerminalTap | null;
  /** EH1b: a notebook's sources (id and title), named to an engine that takes over a thread. */
  sourcesFor?(notebookId: string): Promise<{ id: string; title: string }[]>;
  /** EH1b: the thread's finest summary (HO1) of the path up to a message, for an engine that takes over. */
  summaryFor?(threadId: string, headId: string | null): Promise<EngineSummary | null>;
  /** EH1b: note the hand-over on the thread's task state (HO2's `handoff.made`), when it has one. */
  markHandover?(threadId: string, to: string): Promise<void>;
  /**
   * PV2a: the plan's limit on requests at once for an engine (the fabric's slotForEngine), and the queue the
   * model client shares. Absent: no engine waits.
   */
  slots?: {
    slotFor(engineId: string): { source: string; name: string; limit: number } | null;
    queue: SourceQueue;
  };
  /** PV2a: refuse an engine whose plan you have not confirmed, or one not allowed (throws an AncileError). */
  planGate?(engineId: string): void | Promise<void>;
  /** C2: this computer's memory and disk guards: wait or ask before a turn starts, pause at a step when the disk is full. */
  guard?: EngineGuardHooks;
  /** PV2a: the engine said its plan's allowance is used up (the maker's own refusal): the fabric marks it out. */
  onPlanOut?(engineId: string): void;
  /**
   * EH1c: what a native adapter is started with besides the pin (Codex: where its rate-limit reports and account
   * changes go, PV2a's plan reports and the card's sign-in).
   */
  nativeOptions?(engineId: string): Partial<CodexClientOptions> & Pick<CopilotSdkOptions, 'onQuota'>;
  /** EH1d: makes GitHub's Copilot SDK client (tests give a fake of its typed client); absent: the SDK itself. */
  copilotSdk?: CopilotSdkFactory;
  /**
   * EH1f: runtimes an engine's SDK needs, fetched inside NVX Ancile. Present: Copilot goes through its SDK only when
   * its runtime has been fetched, and runs over ACP (with a card line) until then. Absent: the SDK's own lookup.
   */
  runtimes?: {
    has(engine: string): boolean;
    path(engine: string): Promise<string | null>;
    describe(engine: string): Promise<{ size_bytes: number | null } | null>;
  };
  /** EH1f: a thread's engine session is over: its MCP offer is forgotten (mcp/offer.ts `forget`). */
  mcpForget?: (engineId: string, threadId: string) => void;
}

/**
 * PV2a: the engine's own words that its plan's allowance is used up for now (a usage or rate limit), as its
 * protocol error carries them. Only the maker's refusal counts; NVX Ancile's own count never says this.
 */
export function isAllowanceOut(e: unknown): boolean {
  const msg = e instanceof Error ? e.message : typeof e === 'string' ? e : '';
  const code = e instanceof RpcError ? e.code : null;
  return (
    code === 429 ||
    /\b(usage|rate)[ -]limit|\bquota\b|limit (reached|exceeded)|too many requests|exceeded your (current )?(usage|quota|plan)|allowance (is )?(used up|exhausted)/i.test(
      msg,
    )
  );
}

/** PV2a: what the thread says when a plan runs out mid-turn. What the engine wrote is kept. */
export function allowanceOutError(name: string): AncileError {
  return new AncileError({
    code: 'plans.allowance_out',
    title: `${name} says its plan has run out for now`,
    hint: 'What it wrote is kept. Continue on another model from the model chip, wait for the plan to reset, or use a key.',
    status: 429,
    retryable: true,
    errorClass: 'capacity',
  });
}

/** PV2a: what the thread says while a turn waits for a plan that allows so many requests at once. */
export function queuedWords(name: string, ahead: number, limit: number): string {
  return `Queued for ${name}, ${ahead} ahead. It allows ${limit === 1 ? 'one request' : `${limit} requests`} at a time.`;
}

interface Waiting {
  live: Live;
  /** EH1d: the engine's call id, so an ask the engine settled elsewhere can be withdrawn. */
  callId: string;
  resolve: (a: { allow: boolean; reason?: string }) => void;
  /** Null for a call through the MCP proxy (EH1f), which carries its own recheck. */
  mapped: MappedTool | null;
  name: string;
  input: Record<string, unknown>;
  runId: string;
  askedAt: number;
  proxied?: { recheck: () => Promise<unknown> };
}

interface Turn {
  cp: AcpCheckpoint;
  runId: string;
  traceId: string;
  parts: Part[];
  /** call id → started at (ms) and the tool's words */
  calls: Map<string, { at: number; tool: string }>;
  emit: (e: RunEventInput) => Promise<unknown>;
  seq: number;
  stopped: boolean;
  settle: ((r: 'stopped' | 'deadline') => void) | null;
  ownRuleNoted: Set<string>;
  /** EH1b: the engine session this turn ran in, saved on the thread so a new process can load it. */
  sessionId?: string | null;
  /** EH1c: the tokens the engine itself reported for this turn (Codex), used instead of Ancile's estimate. */
  reported?: { input: number; output: number; cached: number } | null;
  /** EH1d: the engine's own cost figure for the turn (Codex's account/usage/read), for a key it bills. */
  cost?: { usd: number; estimated: boolean } | null;
  /** EH1d: premium requests the turn cost (Copilot's multiplier per call, summed), and the last multiplier. */
  premium?: { requests: number; multiplier: number | null } | null;
  /** EH1d: the turn's decisions, by rung. */
  tally: DecisionTally;
  /** EH1d: tool calls the engine asked about (ACP), and what NVX Ancile served for it (files, terminals), in order. */
  asked: Set<string>;
  served: { family: 'read' | 'write' | 'bash'; seq: number }[];
  /** EH1d: an ACP tool call's start (in the served order) and the gate's view of it, when it ran unasked. */
  unasked: Map<string, { at: number; family: 'read' | 'write' | 'bash' | 'other'; check: Promise<boolean> }>;
  stoppedUnasked: Set<string>;
  /** EH1d: what each ACP tool call said about itself when it started (its kind, title, input, places). */
  callInfo: Map<string, Record<string, unknown>>;
  /** EH1f: where in the served order each call was announced, so a command served after it can be told from one that was not. */
  callSeq: Map<string, number>;
}

/** EH1d: what decided an engine's asks in one turn. `model`: a decision model was asked (R1's cap counts these). */
export interface DecisionTally {
  asks: number;
  model: number;
  person: number;
  by_rung: Record<string, number>;
  checked_unasked: number;
}

const newTally = (): DecisionTally => ({ asks: 0, model: 0, person: 0, by_rung: {}, checked_unasked: 0 });
const MODEL_RUNGS = new Set(['model', 'larger_model']);

/** EH1d: the family of an ACP tool kind, for matching it with what NVX Ancile served (a read, a write, a command). */
function familyOf(kind: string): 'read' | 'write' | 'bash' | 'other' {
  if (kind === 'read' || kind === 'search') return 'read';
  if (kind === 'edit' || kind === 'delete' || kind === 'move') return 'write';
  if (kind === 'execute') return 'bash';
  return 'other';
}

interface Live {
  threadId: string;
  workspaceId: string;
  notebookId: string | null;
  engineId: string;
  cwd: string;
  client: EngineConnection | null;
  sessionId: string | null;
  turn: Turn | null;
  terminals: Terminals;
  idleTimer: NodeJS.Timeout | null;
  /** C2: when the session last finished a turn (the guard closes the longest idle first when memory is low). */
  idleSince?: number;
  capabilities: EngineCapabilityRecord | null;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v : undefined);

/** The text of a message, for a digest. */
function textOf(m: MessageRecord): string {
  return m.parts
    .flatMap((p) => (p.type === 'text' ? [p.text] : []))
    .join('\n')
    .trim();
}

/** A short digest of the thread up to a message, oldest first, for an engine that has no session yet. */
export function digestOf(
  messages: MessageRecord[],
  headId: string | null,
  limit = DIGEST_CHARS,
): string | null {
  if (!headId) return null;
  const byId = new Map(messages.map((m) => [m.id, m] as const));
  const path: MessageRecord[] = [];
  for (let m = byId.get(headId); m; m = m.parent_id ? byId.get(m.parent_id) : undefined) path.unshift(m);
  const lines: string[] = [];
  let used = 0;
  for (let i = path.length - 1; i >= 0; i--) {
    const m = path[i] as MessageRecord;
    if (m.role !== 'user' && m.role !== 'assistant') continue;
    const t = textOf(m);
    if (!t) continue;
    const line = `${m.role === 'user' ? 'Person' : 'Assistant'}: ${t.length > 1500 ? `${t.slice(0, 1500)} [cut]` : t}`;
    if (used + line.length > limit) break;
    lines.unshift(line);
    used += line.length;
  }
  if (!lines.length) return null;
  return `The conversation so far, for context (it was held in NVX Ancile):\n\n${lines.join('\n\n')}\n\nContinue from here. The message below is the person's newest.`;
}

/** The path an ACP tool call names, from its locations or its raw input. */
function pathOfCall(tc: NonNullable<RequestPermissionRequest['toolCall']>): string | undefined {
  const loc = tc.locations?.[0]?.path;
  if (str(loc)) return loc;
  const raw = isObj(tc.rawInput) ? tc.rawInput : {};
  return str(raw.file_path) ?? str(raw.path) ?? str(raw.filePath) ?? str(raw.notebook_path);
}

function commandOfCall(tc: NonNullable<RequestPermissionRequest['toolCall']>): string {
  const raw = isObj(tc.rawInput) ? tc.rawInput : {};
  const c = raw.command ?? raw.cmd;
  if (Array.isArray(c)) return c.map(String).join(' ');
  return str(c) ?? str(tc.title) ?? '';
}

export class AcpLive {
  private readonly lives = new Map<string, Live>();
  private readonly waiting = new Map<string, Waiting>();
  private readonly sent = new Map<string, SendEngineResult>();
  private readonly now: () => number;
  private readonly sessionsOff = openSession.register(() => this.idleSessions());

  constructor(private readonly deps: AcpLiveDeps) {
    this.now = deps.now ?? Date.now;
    // GH1d: a changed or removed stored key reaches the engine at its next start, so an idle process that holds the
    // old one is closed now (one with a turn running finishes it first).
    deps.registry.onKeyChange?.((engineId) => this.closeIdleOf(engineId));
  }

  /** GH1d: close the idle engine processes of one engine, so the next turn starts it with what is chosen now. */
  closeIdleOf(engineId: string): void {
    for (const l of [...this.lives.values()]) if (l.engineId === engineId && !l.turn) this.closeLive(l);
  }

  private live(thread: Pick<ThreadRecord, 'id' | 'workspace_id' | 'notebook_id'>, engineId: string): Live {
    let l = this.lives.get(thread.id);
    if (l && l.engineId !== engineId) {
      this.closeLive(l);
      l = undefined;
    }
    if (!l) {
      l = {
        threadId: thread.id,
        workspaceId: thread.workspace_id,
        notebookId: thread.notebook_id,
        engineId,
        cwd: '',
        client: null,
        sessionId: null,
        turn: null,
        terminals: new Terminals(`acp:${thread.id}`),
        idleTimer: null,
        capabilities: null,
      };
      this.lives.set(thread.id, l);
    }
    return l;
  }

  /* ---- sending ---------------------------------------------------------------------- */

  async send(
    threadId: string,
    req: SendEngineRequest,
    opts: { origin?: TurnOrigin } = {},
  ): Promise<SendEngineResult> {
    const key = `${threadId}:${req.idempotency_key}`;
    const dup = this.sent.get(key);
    if (dup) return dup;
    const thread = await this.deps.threads.getThread(threadId);
    if (!thread) throw notFound('That thread');
    // The engine may start: terms accepted, installed at the pinned version, not signed out.
    const { def } = await this.deps.registry.usable(req.engineId);
    // PV2a: the plan's terms first: confirmed, and allowed in other apps.
    await this.deps.planGate?.(def.id);
    // C2: low memory holds a turn nobody is watching; very low asks first when you started it.
    await this.deps.guard?.admitTurn({ engineId: def.id, threadId: thread.id, origin: opts.origin ?? 'you' });
    const active = (await this.deps.runs.activeForThread(thread.id))[0];
    if (active) throw alreadyRunning(active.id);
    const cwd = await this.deps.folderFor(thread);
    const msgs = await this.deps.threads.messages(thread.id);
    const parentId = req.parent_id === undefined ? (thread.active_head_id ?? null) : req.parent_id;
    if (parentId && !msgs.some((m) => m.id === parentId)) throw notFound('That message');

    const existing = this.lives.get(thread.id);
    const open =
      !!existing?.client?.alive &&
      existing.engineId === def.id &&
      !!existing.sessionId &&
      existing.cwd === cwd;
    const path = pathTo(msgs, parentId);
    const plan = planStart({
      engineId: def.id,
      path,
      open,
      binding: thread.settings.acp_session ?? null,
      cwd,
    });
    let prefix: string | null = null;
    let handover: EngineHandover | null = null;
    if (plan.kind === 'handover' && plan.handover) {
      // Another model answered last: a fresh session, handed the recent turns, the sources and a summary.
      if (existing && !existing.turn) this.closeLive(existing);
      const [sources, summary] = await Promise.all([
        thread.notebook_id && this.deps.sourcesFor
          ? this.deps.sourcesFor(thread.notebook_id).catch(() => [])
          : Promise.resolve([]),
        this.deps.summaryFor ? this.deps.summaryFor(thread.id, parentId).catch(() => null) : null,
      ]);
      const given = handoverPrefix({ fromName: plan.handover.from_name, path, sources, summary });
      prefix = given.text;
      handover = {
        ...plan.handover,
        turns: given.turns,
        sources: given.sources,
        summary: summary?.level ?? null,
        ...(summary?.pack && { pack: summary.pack }),
      };
    } else if (plan.kind !== 'continue') {
      // A session open on another branch of the thread is left: the turn starts afresh on the path it follows.
      if (plan.kind === 'fresh' && open && existing && !existing.turn) this.closeLive(existing);
      // A new process: its own earlier session if it can load one (decided at initialise), else today's digest.
      prefix = digestOf(msgs, parentId);
    }

    const traceId = currentContext()?.traceId ?? newTraceId();
    const userId = `msg_${ulid()}`;
    const assistantId = `msg_${ulid()}`;
    const runId = `run_${ulid()}`;
    await this.deps.threads.insertMessage({
      id: userId,
      thread_id: thread.id,
      parent_id: parentId,
      role: 'user',
      parts: [{ type: 'text', text: req.text }],
      status: 'complete',
      trace_id: traceId,
    });
    await this.deps.threads.insertMessage({
      id: assistantId,
      thread_id: thread.id,
      parent_id: userId,
      role: 'assistant',
      parts: [],
      status: 'pending',
      run_id: runId,
      trace_id: traceId,
      provenance: {
        model_name: def.name,
        engine: { id: def.id, name: def.name, transport: def.native ? 'native' : 'acp' },
        ...(handover && { handover }),
      },
    });
    const checkpoint: AcpCheckpoint = {
      v: 1,
      engineId: def.id,
      threadId: thread.id,
      workspaceId: thread.workspace_id,
      notebookId: thread.notebook_id,
      userMessageId: userId,
      assistantMessageId: assistantId,
      text: req.text,
      cwd,
      model: acpModelOf(req.model) ?? null,
      prefix,
      load: plan.kind === 'load' ? plan.load : null,
      handover,
    };
    try {
      await this.deps.runs.create({
        id: runId,
        kind: 'engine',
        traceId,
        threadId: thread.id,
        messageId: assistantId,
        checkpoint,
      });
    } catch (err) {
      await this.deps.threads.discardMessages([assistantId, userId]);
      throw err;
    }
    await this.deps.threads.patchThread(thread.id, { active_head_id: assistantId });
    // The seam, the way HO2 marks one: the thread's task state says where the work went.
    if (handover) await this.deps.markHandover?.(thread.id, `acp/${def.id}`).catch(() => undefined);
    this.deps.worker.kick();
    const result = { run_id: runId, user_message_id: userId, assistant_message_id: assistantId };
    this.sent.set(key, result);
    if (this.sent.size > 500) this.sent.delete(this.sent.keys().next().value as string);
    log.info({ thread_id: thread.id, run_id: runId, engine: def.id }, 'an engine turn was sent');
    return result;
  }

  /* ---- the run ------------------------------------------------------------------------ */

  handler(): RunHandler {
    return {
      execute: (ctx) => this.execute(ctx),
      cancelled: async (run: RunRecord) => {
        const cp = run.checkpoint as AcpCheckpoint;
        await this.deps.threads.updateMessage(cp.assistantMessageId, { status: 'stopped' });
      },
      failed: async (run: RunRecord, error) => {
        const cp = run.checkpoint as AcpCheckpoint;
        await this.deps.threads.updateMessage(cp.assistantMessageId, {
          status: 'error',
          provenance: { error },
        });
      },
    };
  }

  private async fail(
    cp: AcpCheckpoint,
    def: EngineDefinition | null,
    emit: Turn['emit'],
    err: AncileError,
    parts: Part[] = [],
  ): Promise<RunOutcome> {
    const error = { code: err.code, title: err.title, hint: err.hint };
    await this.deps.threads.updateMessage(cp.assistantMessageId, {
      status: 'error',
      ...(parts.length && { parts }),
      provenance: {
        model_name: def?.name ?? 'Engine',
        engine: {
          id: cp.engineId,
          name: def?.name ?? cp.engineId,
          transport: def?.native ? 'native' : 'acp',
        },
        error,
      },
    });
    await emit({ type: 'error', ...error, attempts: [] });
    return { kind: 'failed', error };
  }

  private async execute(ctx: RunContext): Promise<RunOutcome> {
    const run = ctx.run;
    const cp = structuredClone(run.checkpoint) as AcpCheckpoint;
    const emit = (e: RunEventInput) => ctx.events.append(run.id, e);
    const thread = await this.deps.threads.getThread(cp.threadId);
    if (!thread)
      return {
        kind: 'failed',
        error: {
          code: 'request.not_found',
          title: "That thread doesn't exist",
          hint: 'It may have been deleted.',
        },
      };
    let def: EngineDefinition;
    try {
      def = this.deps.registry.definition(cp.engineId);
    } catch (e) {
      return this.fail(cp, null, emit, e as AncileError);
    }
    // A restart cut the turn off after the prompt may have gone out: say so rather than send it twice.
    if (run.attempt > 0)
      return this.fail(
        cp,
        def,
        emit,
        new AncileError({
          code: 'engine.crashed',
          title: `NVX Ancile restarted while ${def.name} was answering`,
          hint: 'Send the message again to start a new session with it.',
          status: 502,
          errorClass: 'transient',
        }),
      );

    const l = this.live(thread, cp.engineId);
    if (l.turn)
      return {
        kind: 'failed',
        error: {
          code: 'run.already_running',
          title: 'This thread is already answering',
          hint: 'Wait for it, or stop it first.',
        },
      };
    l.cwd = cp.cwd = (await workFolderHook.for(run.id, cp)) ?? cp.cwd; // RP2a
    if (l.idleTimer) clearTimeout(l.idleTimer);
    await this.deps.undo?.begin({ runId: run.id, folder: cp.cwd, engineId: cp.engineId, model: cp.model });

    await this.deps.threads.updateMessage(cp.assistantMessageId, { status: 'streaming', run_id: run.id });
    await emit({
      type: 'model',
      message_id: cp.assistantMessageId,
      model_id: `acp/${def.id}${cp.model ? `:${cp.model}` : ''}`,
      display_name: def.name,
    });

    const turn: Turn = {
      cp,
      runId: run.id,
      traceId: run.traceId,
      parts: [],
      calls: new Map(),
      emit,
      seq: 1_000,
      stopped: false,
      settle: null,
      ownRuleNoted: new Set(),
      tally: newTally(),
      asked: new Set(),
      served: [],
      unasked: new Map(),
      stoppedUnasked: new Set(),
      callInfo: new Map(),
      callSeq: new Map(),
    };
    l.turn = turn;
    let off: (() => void) | null = null;
    let deadline: NodeJS.Timeout | null = null;
    const ended = new Promise<'stopped' | 'deadline'>((r) => {
      turn.settle = r;
    });
    const onAbort = () => {
      turn.stopped = true;
      if (l.client && l.sessionId) l.client.cancel(l.sessionId);
      // The engine answers a cancel with a stop; if it does not, close it.
      setTimeout(() => turn.settle?.('stopped'), this.deps.stopGraceMs ?? STOP_GRACE_MS).unref?.();
    };
    ctx.signal.addEventListener('abort', onAbort);
    let release: (() => void) | null = null;
    try {
      // PV2a: a plan that allows so many requests at once: wait in line, and say so, rather than fail.
      // TODO(phase-5): PV2: a turn in line whose engine signs out meanwhile waits there until you sign in.
      const slot = this.deps.slots?.slotFor(def.id) ?? null;
      if (slot && this.deps.slots) {
        const ahead = this.deps.slots.queue.ahead(slot.source, slot.limit);
        if (ahead > 0)
          await emit({ type: 'activity', phase: null, detail: queuedWords(slot.name, ahead, slot.limit) });
        try {
          release = await this.deps.slots.queue.acquire(slot.source, slot.limit, ctx.signal);
        } catch {
          // Stopped while waiting: nothing was sent.
          return await this.finish(turn, def, 'cancelled');
        }
      }
      let loaded = false;
      try {
        loaded = await this.ensureSession(l, def, cp);
      } catch (e) {
        return await this.fail(cp, def, emit, this.explain(def, e, l));
      }
      const client = l.client as EngineConnection;
      const sessionId = l.sessionId as string;
      turn.sessionId = sessionId;
      off = client.onUpdate((n) => {
        if (n.sessionId === sessionId) void this.onUpdate(turn, n.update, l).catch(() => undefined);
      });
      deadline = setTimeout(() => turn.settle?.('deadline'), this.deps.turnDeadlineMs ?? TURN_DEADLINE_MS);
      deadline.unref?.();
      if (loaded)
        await emit({
          type: 'activity',
          phase: null,
          detail: `${def.name} carried on from its earlier session`,
        });
      else if (cp.handover)
        await emit({
          type: 'activity',
          phase: null,
          detail: `${def.name} took over from ${cp.handover.from_name}. Anything it asks is asked again.`,
        });
      // A loaded session already holds the conversation: the digest is only for a session that starts empty.
      const prompt = cp.prefix && !loaded ? `${cp.prefix}\n\n${cp.text}` : cp.text;
      const done = client.prompt(sessionId, prompt).then(
        (stop) => ({ ok: true as const, stop }),
        (error: unknown) => ({ ok: false as const, error }),
      );
      const gone = client.whenGone().then((c) => ({ ok: false as const, error: c as unknown }));
      const first = await Promise.race([
        done,
        gone,
        ended.then((why) => ({ ok: false as const, error: why })),
      ]);
      if (!first.ok && (first.error === 'stopped' || first.error === 'deadline')) {
        // Ended by Stop or the deadline: the engine did not finish in its grace, so it is closed.
        this.closeLive(l);
        return await this.finish(turn, def, first.error === 'stopped' ? 'cancelled' : 'deadline');
      }
      if (!first.ok) {
        const err = first.error;
        this.closeLive(l);
        if (turn.stopped) return await this.finish(turn, def, 'cancelled');
        return await this.fail(cp, def, emit, this.explain(def, err, l), turn.parts);
      }
      await new Promise((r) => setImmediate(r)); // let the last update land
      return await this.finish(
        turn,
        def,
        first.stop === 'cancelled' || turn.stopped ? 'cancelled' : first.stop,
      );
    } finally {
      release?.();
      if (deadline) clearTimeout(deadline);
      off?.();
      ctx.signal.removeEventListener('abort', onAbort);
      l.turn = null;
      // Questions still open when the turn ends are withdrawn, never left for a later turn.
      await this.withdrawWaiting(l);
      this.closeWhenIdle(l);
    }
  }

  private explain(def: EngineDefinition, e: unknown, l: Live): AncileError {
    if (e instanceof AncileError) return e;
    if (e instanceof EngineAuthRequired) {
      this.deps.registry.noteSignIn(def.id, 'signed_out');
      return engineErrors.signedOut(def.name);
    }
    if (e instanceof EngineCrashed) return engineErrors.crashed(def.name, e.stderrTail || undefined);
    // EH1c: the program changed under its adapter: pause it with a plain note rather than let it misbehave.
    if (e instanceof EngineVersionChanged) {
      const err = engineErrors.versionChanged(def.name, e.found, e.pin);
      this.deps.registry.pause(def.id, `${err.title}. ${err.hint}`);
      return err;
    }
    // PV2a: the maker's own word that the plan is used up: the turn stops at this point, keeps what it wrote, and
    // the plan's card says it is out. The engine is not paused: nothing unexpected happened.
    // TODO(phase-5): RL1, HO2: a resumable pause here, with one press to go on with the next source or a key.
    if (isAllowanceOut(e)) {
      this.deps.onPlanOut?.(def.id);
      return allowanceOutError(def.name);
    }
    // Anything else is the engine saying something this version of the protocol does not allow: pause it
    // until the person checks again, so a changed engine stops here and not in the next thread.
    const msg =
      e instanceof RpcError ? `${e.code}: ${e.message}` : e instanceof Error ? e.message : String(e);
    void l;
    this.deps.registry.pause(
      def.id,
      `${def.name} sent something NVX Ancile did not expect (${msg.slice(0, 120)}).`,
    );
    return engineErrors.protocol(def.name, msg);
  }

  /**
   * Start the engine and a session for this thread, or reuse the one that is open. Returns true when the engine
   * loaded its own earlier session (EH1b: only where it declared `loadSession` at initialise).
   */
  private async ensureSession(l: Live, def: EngineDefinition, cp: AcpCheckpoint): Promise<boolean> {
    if (l.client?.alive && l.sessionId && l.cwd === cp.cwd) return false;
    this.closeLive(l, false);
    const { cmd, args, env: catalogueEnv, keyEnv, login } = await this.deps.registry.usable(def.id);
    // GH1d: the engine's own process gets the key the person chose for it (none by default), and nothing else does.
    const env = { ...catalogueEnv, ...keyEnv, ...workFolderHook.envFor(cp.cwd) };
    // EH1c: an engine with a native adapter is spoken to in its maker's own protocol, at its pin.
    // EH1d: Copilot through GitHub's own SDK first; over ACP when the SDK cannot start, and the card says so.
    const sdk = def.native === 'copilot' ? await this.copilotFirst(l, def, cp) : null;
    const client: EngineConnection = sdk
      ? sdk
      : def.native === 'codex'
        ? await this.codexOrBridge(l, def, { cmd, args, cwd: cp.cwd, env })
        : await AcpClient.start(
            { cmd, args, cwd: cp.cwd, env },
            this.hostFor(l),
            def.capabilities,
            def.name,
            {
              ...this.deps.clientOptions,
              mcpOffer: this.offerOf(def, l, 'acp'),
              owner: `acp:${l.threadId}`,
            },
          );
    l.client = client;
    l.capabilities = client.capabilities;
    // A native engine says itself whether it is signed in; over ACP an engine that lists methods may need one.
    const own = client.signedIn;
    this.deps.registry.noteSignIn(
      def.id,
      own === true
        ? 'signed_in'
        : own === false
          ? 'signed_out'
          : client.authMethods.length
            ? 'unknown'
            : 'not_needed',
    );
    // EH1c: the maker's own report of the plan's allowance, read once as the session opens (then it is updated).
    if (client instanceof CodexClient) void client.readRateLimits().catch(() => undefined);
    try {
      // A maker that allows only some of its sign-ins: start with the allowed one, so it cannot fall back.
      if (login) await client.authenticate(login.method);
      let loaded = false;
      if (cp.load && client.canLoad) {
        try {
          await client.loadSession(cp.load, cp.cwd);
          l.sessionId = cp.load;
          loaded = true;
        } catch (e) {
          // The earlier session is gone or the engine refused it: a fresh one with the digest instead.
          if (e instanceof EngineAuthRequired || e instanceof EngineCrashed) throw e;
          log.info({ thread_id: l.threadId, engine: def.id }, 'an engine could not load its earlier session');
        }
      }
      if (!loaded) l.sessionId = await client.newSession(cp.cwd, cp.model);
      // EH1d (MD3): an ACP engine's own models, listed with its session, go on its card billed as it bills.
      if (client instanceof AcpClient && client.models.length)
        this.deps.registry.noteModels(
          def.id,
          client.models.map((m) => ({
            id: `acp/${def.id}:${m.id}`,
            name: m.name,
            billing: def.billing,
            default: m.current,
          })),
        );
      if (client.authMethods.length || own === true) this.deps.registry.noteSignIn(def.id, 'signed_in');
      this.deps.registry.resume(def.id);
      return loaded;
    } catch (e) {
      client.close();
      l.client = null;
      throw e;
    }
  }

  /**
   * EH1d: Codex's own app-server; when it will not start (and only then), the codex-acp bridge
   * over ACP if it is on this computer, with a plain note on the card. A version change, a sign-out or a protocol
   * fault is never a reason to fall back: they stop as before.
   */
  private async codexOrBridge(
    l: Live,
    def: EngineDefinition,
    spec: { cmd: string; args: string[]; cwd: string; env: Record<string, string> },
  ): Promise<EngineConnection> {
    try {
      const c = await CodexClient.start(spec, this.hostFor(l), def.capabilities, def.name, {
        ...this.deps.clientOptions,
        ...this.codexOptions(def),
        ...this.deps.nativeOptions?.(def.id),
        mcpOffer: this.offerOf(def, l, 'codex'),
        pin: def.pin,
      });
      this.deps.registry.noteFallback(def.id, null);
      return c;
    } catch (e) {
      const bridge = e instanceof EngineCrashed ? this.deps.registry.fallbackUsable(def.id) : null;
      if (!bridge) throw e;
      log.info({ engine: def.id }, 'the app-server would not start; using the codex-acp bridge');
      const c = await AcpClient.start(
        // GH1d: the bridge is the same engine's own process, so it gets the same chosen key, under the name it declares.
        {
          cmd: bridge.cmd,
          args: bridge.args,
          cwd: spec.cwd,
          env: { ...bridge.env, ...(await this.deps.registry.keyEnv(def.id, bridge.def)) },
        },
        this.hostFor(l),
        bridge.def.capabilities,
        def.name,
        {
          ...this.deps.clientOptions,
          mcpOffer: this.offerOf(def, l, 'acp'),
          owner: `acp:${l.threadId}`,
        },
      );
      this.deps.registry.noteFallback(
        def.id,
        `Running through the codex-acp bridge: ${def.name}'s app server would not start. Its plan's allowance is not shown while it does.`,
      );
      return c;
    }
  }

  /**
   * EH1d: Copilot through its maker's SDK: the plan's premium requests and its models (with each one's multiplier)
   * go to the plan reports and the card. Null when the SDK cannot start: Copilot then runs over ACP (its fallback),
   * with a plain note on the card.
   */
  private async copilotFirst(
    l: Live,
    def: EngineDefinition,
    cp: AcpCheckpoint,
  ): Promise<EngineConnection | null> {
    const native = this.deps.nativeOptions?.(def.id) ?? {};
    // EH1f: the runtime is fetched inside NVX Ancile; until it is, Copilot runs over ACP and the card says so.
    let runtimePath: string | null = null;
    const rt = this.deps.runtimes;
    if (rt?.has(def.id)) {
      runtimePath = await rt.path(def.id).catch(() => null);
      if (!runtimePath) {
        const size = (await rt.describe(def.id).catch(() => null))?.size_bytes;
        this.deps.registry.noteFallback(
          def.id,
          `Running over ACP until ${def.name}'s runtime is fetched${size ? ` (about ${Math.round(size / 1_048_576)} MB)` : ''}. Fetch it from this card to see the plan's premium requests.`,
        );
        return null;
      }
    }
    // GH1d: the GitHub token the person chose for Copilot, if any, goes to the SDK's own option, not into a variable.
    const chosenToken = Object.values(await this.deps.registry.keyEnv(def.id))[0];
    try {
      const c = await CopilotSdkConnection.start(
        {
          cwd: cp.cwd,
          env: { ...(def.env ?? {}), ...(runtimePath && { COPILOT_CLI_PATH: runtimePath }) },
          ...(chosenToken && { gitHubToken: chosenToken }),
        },
        this.hostFor(l),
        def.capabilities,
        def.name,
        {
          ...(this.deps.copilotSdk && { factory: this.deps.copilotSdk }),
          mcpOffer: this.offerOf(def, l, 'sdk'),
          ...(native.onQuota && { onQuota: native.onQuota }),
          onModels: (models) =>
            this.deps.registry.noteModels(
              def.id,
              models.map((m, i) => ({
                id: `acp/${def.id}:${m.id}`,
                name: m.name,
                billing: def.billing,
                multiplier: m.multiplier,
                default: i === 0,
              })),
            ),
        },
      );
      this.deps.registry.noteFallback(def.id, null);
      return c;
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      log.info({ engine: def.id, err: why.slice(0, 200) }, 'an engine SDK could not start; using ACP');
      this.deps.registry.noteFallback(
        def.id,
        `Running over ACP: ${def.maker}'s SDK could not start here, so the plan's premium requests are not shown.`,
      );
      return null;
    }
  }

  /**
   * EH1d: what Codex reports for its card through live: its models (each billed as the account is signed in, never
   * a price), its own rules, hooks and sandbox (names and counts), and who pays.
   */
  private codexOptions(def: EngineDefinition): Partial<CodexClientOptions> {
    let billing: ModelBilling = def.billing;
    let models: { model: string; name: string; isDefault: boolean }[] = [];
    const note = () =>
      this.deps.registry.noteModels(
        def.id,
        models.map((m) => ({ id: `acp/${def.id}:${m.model}`, name: m.name, billing, default: m.isDefault })),
      );
    return {
      extras: true,
      onBilling: (b) => {
        billing = b;
        if (models.length) note();
      },
      onModels: (m) => {
        models = m;
        note();
      },
      onGuards: (g) =>
        this.deps.registry.noteGuards(def.id, {
          decides: 'ancile',
          rules: g.rules,
          hooks: g.hooks,
          sandbox: g.sandbox,
          stored_in: g.storedIn,
        }),
    };
  }

  /**
   * EH1f: the MCP offer a session gets (the pool's proxy), and what the engine's card says about it. An engine whose
   * session takes no http servers is offered none; an ACP engine merges the proxy over servers of its own, which
   * NVX Ancile can neither see nor switch off; Codex's own list is switched off and checked; Copilot's SDK session
   * loads none of its own. Only the cases that are not the whole story put a line on the card.
   */
  private offerOf(def: EngineDefinition, l: Live, via: 'acp' | 'sdk' | 'codex') {
    return async (caps: { http: boolean }) => {
      const offer = await this.deps.mcpOffer?.(def.id, l.threadId, caps);
      this.deps.registry.noteMcp(
        def.id,
        via !== 'acp'
          ? null
          : !offer || !caps.http
            ? `${def.name} takes no list of MCP servers from NVX Ancile, so it uses only its own, which NVX Ancile cannot see or switch off.`
            : `${def.name} also runs the MCP servers you set up in it, which NVX Ancile cannot see or switch off.`,
      );
      return offer;
    };
  }

  /** C2: sessions with no turn running, for the guard to close early when memory is low. */
  idleSessions(): IdleSession[] {
    return [...this.lives.values()]
      .filter((l) => !l.turn && l.client?.alive)
      .map((l) => openSession.of(`acp:${l.engineId}`, l.threadId, l.idleSince, () => this.closeLive(l)));
  }

  private closeLive(l: Live, forget = true): void {
    ownedProcesses.endOwner(`acp:${l.threadId}`);
    this.deps.mcpForget?.(l.engineId, l.threadId);
    if (l.idleTimer) clearTimeout(l.idleTimer);
    l.idleTimer = null;
    l.terminals.releaseAll();
    l.client?.close();
    l.client = null;
    l.sessionId = null;
    openSession.closed(l.threadId);
    if (forget) this.lives.delete(l.threadId);
  }

  private closeWhenIdle(l: Live): void {
    if (!l.client?.alive) return;
    l.idleSince = openSession.idle(l.threadId, this.now());
    l.idleTimer = setTimeout(() => this.closeLive(l), this.deps.idleCloseMs ?? IDLE_CLOSE_MS);
    l.idleTimer.unref?.();
  }

  /** What the thread shows for a call the engine ran: the usual tool vocabulary. */
  private async onUpdate(
    turn: Turn,
    u: Record<string, unknown> & { sessionUpdate?: string },
    l?: Live,
  ): Promise<void> {
    const { cp, emit } = turn;
    switch (u.sessionUpdate) {
      case 'agent_message_chunk': {
        const c = isObj(u.content) ? u.content : {};
        if (c.type !== 'text' || typeof c.text !== 'string' || !c.text) return;
        const last = turn.parts[turn.parts.length - 1];
        if (last?.type === 'text') last.text += c.text;
        else turn.parts.push({ type: 'text', text: c.text });
        await emit({ type: 'text.delta', message_id: cp.assistantMessageId, delta: c.text });
        return;
      }
      case 'agent_thought_chunk': {
        const c = isObj(u.content) ? u.content : {};
        if (c.type !== 'text' || typeof c.text !== 'string' || !c.text) return;
        const last = turn.parts[turn.parts.length - 1];
        if (last?.type === 'reasoning') last.text += c.text;
        else turn.parts.push({ type: 'reasoning', text: c.text });
        await emit({ type: 'reasoning.delta', message_id: cp.assistantMessageId, delta: c.text });
        return;
      }
      case 'tool_call': {
        const id = str(u.toolCallId);
        if (!id || turn.calls.has(id)) return;
        const tool = str(u.title) ?? str(u.name) ?? 'Tool';
        turn.calls.set(id, { at: this.now(), tool });
        // EH1d: over ACP, a call the engine did not ask about is checked by the gate (acted on when it finishes). A
        // pending call is about to be asked about, so it is watched only once it runs.
        if (l && !l.client?.checksUnasked) {
          turn.callInfo.set(id, u);
          turn.callSeq.set(id, turn.seq++);
          if (str(u.status) !== 'pending') this.watchUnasked(l, turn, id);
        }
        const args = u.rawInput ?? {};
        turn.parts.push({ type: 'tool_call', call_id: id, tool, args });
        await emit({
          type: 'tool.call',
          call_id: id,
          tool,
          args_preview: args,
          tier: 'gated',
          title: tool,
        });
        return;
      }
      case 'tool_call_update': {
        const id = str(u.toolCallId);
        const status = str(u.status);
        if (id && l && !l.client?.checksUnasked && Array.isArray(u.content)) {
          const known = turn.callInfo.get(id);
          if (known) known.content = u.content;
        }
        if (id && l && !l.client?.checksUnasked && status === 'in_progress') this.watchUnasked(l, turn, id);
        if (!id || (status !== 'completed' && status !== 'failed')) return;
        if (l && !l.client?.checksUnasked) this.actUnasked(l, turn, id);
        const call = turn.calls.get(id);
        if (!call || turn.parts.some((p) => p.type === 'tool_result' && p.call_id === id)) return;
        const content = Array.isArray(u.content) ? u.content : [];
        const said = content
          .flatMap((c) =>
            isObj(c) && isObj(c.content) && typeof c.content.text === 'string' ? [c.content.text] : [],
          )
          .join('\n');
        const result = said || u.rawOutput || '';
        const ok = status === 'completed';
        turn.parts.push({
          type: 'tool_result',
          call_id: id,
          ok,
          result,
          duration_ms: Math.max(0, this.now() - call.at),
        });
        await emit({
          type: 'tool.result',
          call_id: id,
          ok,
          preview: (typeof result === 'string' ? result : JSON.stringify(result)).slice(0, 2_000),
        });
        const args = {
          runId: turn.runId,
          folder: l?.cwd ?? cp.cwd,
          engineId: cp.engineId,
          call: id,
          tool: call.tool,
        };
        await this.deps.undo?.step({ ...args, args: u.rawInput }).catch(() => undefined);
        return;
      }
      case 'ancile_usage': {
        // EH1c: a native adapter's own token count for this turn (Codex's thread/tokenUsage/updated).
        const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);
        const add = u.accumulate === true && turn.reported;
        turn.reported = add
          ? {
              input: (turn.reported?.input ?? 0) + n(u.input_tokens),
              output: (turn.reported?.output ?? 0) + n(u.output_tokens),
              cached: (turn.reported?.cached ?? 0) + n(u.cached_tokens),
            }
          : { input: n(u.input_tokens), output: n(u.output_tokens), cached: n(u.cached_tokens) };
        // EH1d: Copilot's cost multiplier per call: premium requests, summed for the receipt.
        if (typeof u.multiplier === 'number' && Number.isFinite(u.multiplier) && u.multiplier >= 0)
          turn.premium = {
            requests: (turn.premium?.requests ?? 0) + u.multiplier,
            multiplier: u.multiplier,
          };
        return;
      }
      case 'ancile_cost': {
        // EH1d: the engine's own cost figure for the turn (Codex's account/usage/read).
        if (typeof u.cost_usd === 'number' && Number.isFinite(u.cost_usd) && u.cost_usd >= 0)
          turn.cost = { usd: u.cost_usd, estimated: u.estimated !== false };
        return;
      }
      case 'ancile_activity': {
        // EH1d: a plain line from the adapter (Codex retrying, its own reviewer answered).
        const detail = str(u.detail);
        if (detail) await emit({ type: 'activity', phase: null, detail: detail.slice(0, 300) });
        return;
      }
      case 'plan': {
        const entries = Array.isArray(u.entries) ? u.entries.length : 0;
        await emit({
          type: 'activity',
          phase: null,
          detail: `${entries} step${entries === 1 ? '' : 's'} in its plan`,
        });
        return;
      }
      default:
        // Commands, modes, session info and anything newer: nothing for the thread. Never an error.
        return;
    }
  }

  /** Write the answer, its receipt and the end of the run. */
  private async finish(turn: Turn, def: EngineDefinition, how: string): Promise<RunOutcome> {
    const { cp, emit } = turn;
    const status = how === 'cancelled' ? 'stopped' : how === 'deadline' ? 'error' : 'complete';
    const chars = turn.parts.reduce((n, p) => n + (p.type === 'text' ? p.text.length : 0), 0);
    // EH1d: who pays as the engine itself says (Codex signed in with an API key bills that key), else the catalogue's.
    const billing: ModelBilling = this.lives.get(cp.threadId)?.client?.billing ?? def.billing;
    const r = def.capabilities.reports_usage ? (turn.reported ?? null) : null;
    // A key is billed money: the engine's own cost figure when it gave one. A plan has none (never shown as $0 money).
    const keyCost = billing.kind === 'key' && turn.cost ? turn.cost : null;
    const usage: Usage = r
      ? {
          // EH1c: the engine's own count (Codex reports its tokens); a plan is billed, so no cost here.
          input_tokens: r.input,
          output_tokens: r.output,
          cached_tokens: r.cached,
          cost_usd: keyCost?.usd ?? 0,
          estimated: keyCost ? keyCost.estimated : false,
          billing,
        }
      : {
          input_tokens: Math.ceil((cp.text.length + (cp.prefix?.length ?? 0)) / 4),
          output_tokens: Math.ceil(chars / 4),
          cached_tokens: 0,
          cost_usd: 0,
          // The engine reports no usage (reports_usage is false): this is Ancile's count, marked as one.
          estimated: true,
          billing,
        };
    const failure =
      how === 'deadline'
        ? new AncileError({
            code: 'engine.crashed',
            title: `${def.name} did not finish in time`,
            hint: 'It was stopped. What it had written is kept. Send the message again to carry on.',
            status: 504,
            errorClass: 'transient',
          })
        : null;
    const warning =
      how === 'max_tokens'
        ? `${def.name} stopped because it reached its own length limit.`
        : how === 'refusal'
          ? `${def.name} declined to answer.`
          : how === 'max_turn_requests'
            ? `${def.name} stopped at its own limit on steps in one turn.`
            : null;
    await this.deps.threads.updateMessage(cp.assistantMessageId, {
      parts: turn.parts,
      status,
      model_id: `acp/${def.id}${cp.model ? `:${cp.model}` : ''}`,
      usage,
      provenance: {
        model_name: def.name,
        engine: {
          id: def.id,
          name: def.name,
          transport: def.native ? 'native' : 'acp',
          version: def.pin,
          ledger: `acp:${def.id}`,
          billing: billing.kind,
          // EH1d: what decided the engine's asks this turn (R1's cap reads the gate's records; this is the receipt's).
          decisions: { ...turn.tally, without_model: turn.tally.asks - turn.tally.model },
          ...(turn.premium && {
            premium_requests: Math.round(turn.premium.requests * 100) / 100,
            multiplier: turn.premium.multiplier,
          }),
        },
        ...(warning && { stop_note: warning }),
        ...(failure && { error: { code: failure.code, title: failure.title, hint: failure.hint } }),
      },
    });
    await this.deps.threads.patchThread(cp.threadId, {
      active_head_id: cp.assistantMessageId,
      // EH1b: the session that wrote this answer, so the next process can load it while the thread ends here.
      ...(turn.sessionId && {
        settings: {
          acp_session: {
            engine_id: def.id,
            session_id: turn.sessionId,
            cwd: cp.cwd,
            last_message_id: cp.assistantMessageId,
          },
        },
      }),
    });
    if (warning) await emit({ type: 'warning', code: `engine.${how}`, message: warning });
    await emit({ type: 'usage', message_id: cp.assistantMessageId, usage });
    if (how === 'cancelled') return { kind: 'cancelled' };
    if (failure) {
      await emit({
        type: 'error',
        code: failure.code,
        title: failure.title,
        hint: failure.hint,
        attempts: [],
      });
      return { kind: 'failed', error: { code: failure.code, title: failure.title, hint: failure.hint } };
    }
    return { kind: 'done' };
  }

  /* ---- Stop everything ---------------------------------------------------------------- */

  /** Stop Everything: ask every open engine turn to stop, and close any that does not. Returns how many were going. */
  async interruptAll(): Promise<number> {
    let n = 0;
    for (const l of [...this.lives.values()]) {
      if (!l.turn) continue;
      n++;
      l.turn.stopped = true;
      if (l.client && l.sessionId) l.client.cancel(l.sessionId);
      l.terminals.releaseAll();
      const t = l.turn;
      setTimeout(() => t.settle?.('stopped'), this.deps.stopGraceMs ?? STOP_GRACE_MS).unref?.();
    }
    return n;
  }

  /** Close every engine process (Core is stopping). */
  stop(): void {
    this.sessionsOff();
    for (const l of [...this.lives.values()]) this.closeLive(l);
  }

  /** How many engine processes are open (for the status bar and tests). */
  openCount(): number {
    return [...this.lives.values()].filter((l) => l.client?.alive).length;
  }

  /** The capability record a thread's engine is running with (declared, then narrowed). */
  capabilitiesOf(threadId: string): EngineCapabilityRecord | null {
    return this.lives.get(threadId)?.capabilities ?? null;
  }

  /* ---- what the engine asks of Ancile --------------------------------------------------- */

  private hostFor(l: Live): AcpToolHost {
    return {
      permission: (req, how) => this.permission(l, req, how),
      checkUnasked: (req) => this.checkUnasked(l, req),
      withdraw: (req) => this.withdraw(l, req.toolCallId),
      noteUnasked: async (req) => {
        const t = l.turn;
        if (!t) return;
        const name = this.deps.registry.definition(l.engineId).name;
        log.info(
          { thread_id: l.threadId, engine: l.engineId },
          'an engine ran something unasked; the turn was stopped',
        );
        await t.emit({
          type: 'warning',
          code: 'engine.ran_unasked',
          message: `${name} ran "${req.title.slice(0, 120)}" without asking, and NVX Ancile would have asked or refused. The turn was stopped.`,
        });
      },
      readTextFile: async (r) => {
        await this.authorise(l, 'Read', { file_path: r.path });
        this.served(l, 'read');
        return { content: await this.readText(l, r.path, r.line ?? null, r.limit ?? null) };
      },
      writeTextFile: async (r) => {
        await this.authorise(l, 'Write', { file_path: r.path, content: r.content });
        this.served(l, 'write');
        const abs = this.abs(l, r.path);
        await mkdir(dirname(abs), { recursive: true });
        await writeFile(abs, r.content, 'utf8');
        return {};
      },
      createTerminal: async (r) => {
        const full = [r.command, ...(r.args ?? [])].join(' ');
        await this.authorise(l, 'Bash', { command: full });
        this.served(l, 'bash');
        const cwd = r.cwd ? this.abs(l, r.cwd) : l.cwd;
        let stopNow: () => void = () => undefined;
        const tab = l.turn
          ? (this.deps.agentTab?.({
              runId: l.turn.runId,
              title: `${this.deps.registry.definition(l.engineId).name}, run ${l.turn.runId.slice(-4)}`,
              cwd,
              stop: () => stopNow(),
            }) ?? null)
          : null;
        const id = l.terminals.create({
          tap: tab ?? undefined,
          command: r.command,
          args: r.args ?? [],
          cwd,
          env: r.env ?? [],
          ...(r.outputByteLimit != null && { outputByteLimit: r.outputByteLimit }),
        });
        stopNow = () => l.terminals.kill(id);
        return { terminalId: id };
      },
      terminalOutput: async (r) => l.terminals.output(r.terminalId),
      waitForTerminalExit: async (r) => l.terminals.wait(r.terminalId),
      killTerminal: async (r) => {
        l.terminals.kill(r.terminalId);
        return {};
      },
      releaseTerminal: async (r) => {
        l.terminals.release(r.terminalId);
        return {};
      },
    };
  }

  private abs(l: Live, p: string): string {
    return /^([a-zA-Z]:[\\/]|[\\/])/.test(p) ? p : `${l.cwd.replace(/[\\/]+$/, '')}/${p}`;
  }

  private async readText(l: Live, p: string, line: number | null, limit: number | null): Promise<string> {
    const buf = await readFile(this.abs(l, p));
    if (buf.length > READ_LIMIT_BYTES)
      throw new RpcError(
        -32603,
        'That file is larger than 2 MB, which NVX Ancile will not hand to an engine in one read.',
      );
    const text = buf.toString('utf8');
    if (line == null && limit == null) return text;
    const lines = text.split('\n');
    const from = Math.max(0, (line ?? 1) - 1);
    return lines.slice(from, limit == null ? undefined : from + limit).join('\n');
  }

  private gateRequest(
    l: Live,
    name: string,
    input: Record<string, unknown>,
    mapped: MappedTool,
    callId: string,
  ) {
    const t = l.turn;
    return {
      userId: this.deps.userId,
      principal: acpPrincipal(l.engineId),
      action: mapped.action,
      resource: mapped.resource,
      toolTier: mapped.tier,
      destructive: mapped.destructive,
      scope: { threadId: l.threadId, notebookId: l.notebookId, workspaceId: l.workspaceId },
      runId: t?.runId ?? null,
      traceId: t?.traceId ?? newTraceId(),
      tool: name,
      args: input,
      callId,
    };
  }

  /**
   * One request from the engine, decided by the gate on its real arguments. Resolves when it may run; throws a
   * refusal the engine reads as the answer. `engineAsked` is true for a permission request the engine made
   * itself: its rule is stricter than Ancile's when Ancile would have let the call through unasked.
   */
  private async authorise(
    l: Live,
    name: string,
    input: Record<string, unknown>,
    opts: { engineAsked?: boolean; mapped?: MappedTool; callId?: string } = {},
  ): Promise<void> {
    const t = l.turn;
    if (!t) throw new RpcError(-32000, 'There is no turn in progress, so NVX Ancile did not do that.');
    const mapped =
      opts.mapped ??
      mapTool(name, input, { cwd: l.cwd, notebookId: l.notebookId, workspaceId: l.workspaceId });
    const callId = opts.callId ?? `${l.engineId}_${ulid()}`;
    const gate = this.deps.gateFor(gateRoot(l.cwd));
    const decision: DecisionResult = await gate.check(this.gateRequest(l, name, input, mapped, callId));
    // The engine's own rule asked: whatever allowed it here (no-ask policy, a grant, or Auto mode's ladder, `review`),
    // it is raised once with the person, never answered silently (SC9).
    const stricter = decision.outcome === 'allow' && opts.engineAsked === true;
    this.tally(t, decision, stricter);
    if (decision.outcome === 'deny') throw new RpcError(-32000, refusalForModel(decision));
    if (decision.outcome === 'allow' && !stricter) return;
    if (stricter && !t.ownRuleNoted.has(callId)) {
      t.ownRuleNoted.add(callId);
      await t.emit({
        type: 'warning',
        code: 'engine.own_rule',
        message: `${this.deps.registry.definition(l.engineId).name} asks before this, whatever NVX Ancile allows. Its rule is stricter, so it applies.`,
      });
    }
    const tier = decision.outcome === 'ask' ? decision.tier : mapped.tier === 'auto' ? 'gated' : mapped.tier;
    const a = await this.raiseCard(l, t, {
      callId,
      name,
      input,
      action: mapped.action,
      resource: decision.resource,
      tier,
      decision,
      mapped,
    });
    if (!a.allow) throw new RpcError(-32000, a.reason ?? 'The person declined this.');
    // The yes is in: everything that can still say no is asked again on the real arguments.
    const denied = await gate.recheck(this.gateRequest(l, name, input, mapped, callId));
    if (denied) throw new RpcError(-32000, refusalForModel(denied));
  }

  /**
   * The one approval card for an engine's call, from either door: an engine's own ask (`permission`) or a call it
   * made to the proxy (`askProxied`). Creates the approval, tells the run and the bus, and resolves with the
   * person's answer. EH1f: one card and one decision whichever door the call came through.
   */
  private async raiseCard(
    l: Live,
    t: Turn,
    p: {
      callId: string;
      name: string;
      input: Record<string, unknown>;
      action: string;
      resource: string;
      tier: 'gated' | 'critical';
      decision: DecisionResult;
      mapped: MappedTool | null;
      recheck?: () => Promise<unknown>;
      /** A call through the proxy: how long to hold it, and the engine dropping the request. */
      hold?: { timeoutMs: number; signal?: AbortSignal };
    },
  ): Promise<{ allow: boolean; reason?: string }> {
    const { decision } = p;
    const suggestions =
      decision.outcome === 'ask' && decision.tier !== 'critical' ? decision.suggestions : [];
    const ttl = p.hold
      ? Math.min(p.hold.timeoutMs, this.deps.approvalTtlMs ?? APPROVAL_TTL_MS)
      : (this.deps.approvalTtlMs ?? APPROVAL_TTL_MS);
    const approval = await this.deps.permissions.createApproval({
      runId: t.runId,
      stepSeq: t.seq++,
      threadId: l.threadId,
      callId: p.callId,
      principal: acpPrincipal(l.engineId),
      tool: p.name,
      action: p.action,
      resource: p.resource,
      args: p.input,
      argsPreview: p.input,
      tier: p.tier,
      suggestions,
      expiresAt: new Date(this.now() + ttl).toISOString(),
      // SC34: why a rule asked, and the need-to-know kinds, for the card.
      ...(decision.outcome === 'ask' &&
        decision.rule &&
        decision.reason && { why: { rule: decision.rule, text: decision.reason } }),
      ...(decision.outcome === 'ask' && decision.ntk && { needToKnow: decision.ntk }),
    });
    const answer = new Promise<{ allow: boolean; reason?: string }>((resolve) => {
      this.waiting.set(approval.id, {
        live: l,
        callId: p.callId,
        resolve,
        mapped: p.mapped,
        name: p.name,
        input: p.input,
        runId: t.runId,
        askedAt: this.now(),
        ...(p.recheck && { proxied: { recheck: p.recheck } }),
      });
    });
    await t.emit({
      type: 'approval.required',
      approval_id: approval.id,
      tool: p.name,
      action: p.action,
      resource: p.resource,
      tier: p.tier,
      call_id: p.callId,
      args_preview: approval.args_preview,
      suggestions: approval.suggestions,
    });
    await this.deps.bus
      ?.publish({
        type: 'approval.requested',
        approval_id: approval.id,
        run_id: t.runId,
        tool: p.name,
        tier: p.tier,
      })
      .catch(() => undefined);
    if (!p.hold) return answer;
    // A proxied call is held open, not for ever: a timeout or the engine dropping it withdraws the card and refuses it.
    const { timeoutMs, signal } = p.hold;
    const giveUp = (status: 'expired' | 'cancelled', reason: string) => {
      const w = this.waiting.get(approval.id);
      if (!w) return;
      this.waiting.delete(approval.id);
      w.resolve({ allow: false, reason });
      void this.deps.permissions.resolveApproval(approval.id, { status }).catch(() => false);
      void this.deps.events
        .append(w.runId, { type: 'approval.resolved', approval_id: approval.id, decision: status })
        .catch(() => undefined);
      void this.deps.bus
        ?.publish({ type: 'approval.resolved', approval_id: approval.id })
        .catch(() => undefined);
    };
    const timer = setTimeout(() => giveUp('expired', 'Nobody answered in time'), timeoutMs);
    timer.unref?.();
    const onAbort = () => giveUp('cancelled', 'The engine stopped waiting for this');
    if (signal?.aborted) onAbort();
    else signal?.addEventListener('abort', onAbort, { once: true });
    try {
      return await answer;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }

  /**
   * EH1f: a call an engine made through the MCP proxy that the gate said "ask" about. The same card any other ask
   * raises, held until it is answered (or `timeoutMs` passes, or the engine drops the request); the answer is
   * `allow: false` with a plain reason for a no. `recheck` asks everything that can still say no, once more, on the
   * real arguments, after a yes. The proxy's own `gate.check` is the one decision on the ledger.
   */
  async askProxied(
    threadId: string,
    ask: {
      engine: string;
      name: string;
      input: Record<string, unknown>;
      action: string;
      decision: DecisionResult;
      recheck: () => Promise<{ reason?: string } | null>;
      timeoutMs?: number;
      signal?: AbortSignal;
    },
  ): Promise<{ allow: boolean; reason?: string }> {
    const l = this.lives.get(threadId);
    const t = l?.turn;
    if (!l || !t || l.engineId !== ask.engine)
      return { allow: false, reason: 'There is no turn in progress, so there is nobody to ask.' };
    if (ask.decision.outcome !== 'ask') return { allow: false, reason: 'The gate did not ask about this.' };
    this.tally(t, ask.decision, false);
    const a = await this.raiseCard(l, t, {
      callId: `${l.engineId}_${ulid()}`,
      name: ask.name,
      input: ask.input,
      action: ask.action,
      resource: ask.decision.resource,
      tier: ask.decision.tier,
      decision: ask.decision,
      mapped: null,
      recheck: ask.recheck,
      hold: {
        timeoutMs: ask.timeoutMs ?? this.deps.proxyAskMs ?? PROXY_ASK_MS,
        ...(ask.signal && { signal: ask.signal }),
      },
    });
    if (!a.allow) return a;
    const denied = await ask.recheck();
    return denied ? { allow: false, reason: denied.reason ?? 'NVX Ancile said no' } : { allow: true };
  }

  /** The tool, its real arguments and the gate's mapping for an engine's call of a kind, by the prompt table's tool. */
  private callOf(
    l: Live,
    kind: string,
    tool: string | null,
    tc: Pick<NonNullable<RequestPermissionRequest['toolCall']>, 'title' | 'rawInput' | 'locations'>,
  ): { name: string; input: Record<string, unknown>; mapped: MappedTool } {
    const path = pathOfCall(tc as NonNullable<RequestPermissionRequest['toolCall']>);
    const raw = isObj(tc.rawInput) ? tc.rawInput : undefined;
    let name: string;
    let input: Record<string, unknown>;
    switch (tool) {
      case 'Read':
        name = 'Read';
        input = { file_path: path };
        break;
      case 'Grep':
        name = 'Grep';
        input = { path: path ?? l.cwd, pattern: str(raw?.pattern) };
        break;
      case 'Write':
        name = 'Write';
        input = { file_path: path, kind, ...(raw && { raw }) };
        break;
      case 'Bash':
        name = 'Bash';
        input = { command: commandOfCall(tc as NonNullable<RequestPermissionRequest['toolCall']>) };
        break;
      case 'WebFetch':
        name = 'WebFetch';
        input = { url: str(raw?.url) ?? str(tc.title) ?? '' };
        break;
      case 'WebSearch':
        name = 'WebSearch';
        input = { query: str(raw?.query) ?? str(tc.title) ?? '' };
        break;
      case 'Mcp': {
        // EH1d: an MCP tool, in Claude Code's vocabulary (mcp__<server>__<tool>), on its real arguments.
        const server = (str(raw?.server) ?? 'mcp').replace(/[^A-Za-z0-9_-]/g, '_');
        const t = (str(raw?.tool) ?? 'tool').replace(/[^A-Za-z0-9_-]/g, '_');
        name = `mcp__${server}__${t}`;
        input = isObj(raw?.arguments) ? (raw?.arguments as Record<string, unknown>) : {};
        break;
      }
      default:
        name = `${l.engineId}.${kind}`;
        input = { title: tc.title ?? '', ...(raw && { raw }) };
    }
    const ctx = { cwd: l.cwd, notebookId: l.notebookId, workspaceId: l.workspaceId };
    const mapped: MappedTool = tool
      ? mapTool(name, input, ctx)
      : kind === 'think'
        ? { action: 'engine.think', resource: `engine:${l.engineId}`, tier: 'auto', destructive: false }
        : {
            // Switching its mode, something else, or a kind the table does not know: asked, never let through.
            action: `engine.${l.engineId}.${kind}`,
            resource: `engine:${l.engineId}/${str(tc.title) ?? kind}`,
            tier: 'gated',
            destructive: false,
          };
    return { name, input, mapped };
  }

  /**
   * EH1c: something an engine ran without asking (EH1d: what its own rules, hooks or reviewer let through, over ACP
   * too). The gate is asked on the real
   * arguments; true only when it would let the call through unasked. Nothing is approved or granted here.
   */
  private async checkUnasked(
    l: Live,
    req: Parameters<NonNullable<AcpToolHost['checkUnasked']>>[0],
  ): Promise<boolean> {
    const t = l.turn;
    if (!t) return false;
    // EH1e: a call to Ancile's own MCP proxy is decided by the gate there; one to a server the offer left on is refused.
    const viaPool = this.deps.mcpUnasked?.(l.engineId, l.threadId, req.title);
    if (viaPool !== undefined) return viaPool;
    const { name, input, mapped } = this.callOf(l, req.kind, req.tool, {
      title: str(req.title) ?? null,
      rawInput: req.rawInput,
      locations: Array.isArray(req.locations) ? (req.locations as { path: string }[]) : null,
    });
    const decision = await this.deps
      .gateFor(gateRoot(l.cwd))
      .check(this.gateRequest(l, name, input, mapped, req.toolCallId));
    t.tally.checked_unasked++;
    return decision.outcome === 'allow';
  }

  /** EH1d: one engine ask's decision, by rung, on the turn's tally. */
  private tally(t: Turn, d: DecisionResult, raisedAnyway: boolean): void {
    t.tally.asks++;
    const rung = d.rung ?? (d.outcome === 'ask' ? 'policy' : d.outcome === 'deny' ? 'floor' : 'policy');
    t.tally.by_rung[rung] = (t.tally.by_rung[rung] ?? 0) + 1;
    if (MODEL_RUNGS.has(rung)) t.tally.model++;
    if (d.outcome === 'ask' || raisedAnyway) t.tally.person++;
  }

  /** EH1d: NVX Ancile served a read, a write or a command for the engine (through the gate), in this turn. */
  private served(l: Live, family: 'read' | 'write' | 'bash'): void {
    const t = l.turn;
    if (!t) return;
    t.served.push({ family, seq: t.seq++ });
  }

  /**
   * EH1d: an ACP tool call starts. Unless the engine asked about it, the gate's view is worked out now (gate only,
   * nothing approved), so it is ready when the call finishes.
   */
  private watchUnasked(l: Live, t: Turn, id: string): void {
    if (t.asked.has(id) || t.unasked.has(id)) return;
    const u = t.callInfo.get(id) ?? {};
    const kind = str(u.kind) ?? 'other';
    const rule = promptRule('acp', kind);
    const check = this.checkUnasked(l, {
      sessionId: l.sessionId ?? '',
      toolCallId: id,
      kind,
      tool: rule.tool,
      title: u.title,
      rawInput: u.rawInput,
      locations: u.locations,
    }).catch(() => false);
    const family = familyOf(kind);
    t.unasked.set(id, { at: t.seq++, family, check });
    const status = str(u.status);
    // EH1f: a call NVX Ancile will not serve itself (not through its own file or terminal methods, by what the engine
    // declared) is acted on as it starts running, so a command is stopped before it finishes. A call Ancile may serve
    // keeps the finish timing: a read, write or command it serves mid-call is gated already.
    if (status === 'completed' || status === 'failed') {
      this.actUnasked(l, t, id);
      return;
    }
    const serves = this.servesItself(l, t, id, family);
    if (serves === 'no') this.actUnasked(l, t, id);
    else if (serves === 'maybe') {
      // The engine may be about to ask NVX Ancile to run it (terminal/create follows its announcement): a short wait,
      // then it is acted on if Ancile has run nothing for it. A short command that ends first is acted on at its end.
      const timer = setTimeout(
        () => this.actUnasked(l, t, id),
        this.deps.unaskedStartGraceMs ?? START_GRACE_MS,
      );
      timer.unref?.();
    }
  }

  /**
   * EH1f: is this running call one NVX Ancile serves itself, through its own file or terminal methods? Anything but a
   * read, a write or a command is not. A command is served when the engine says Ancile runs commands and the call
   * shows one of Ancile's terminals, or Ancile ran a command after the call was announced; otherwise the engine runs
   * it in its own shell. A read or a write cannot be told apart until it finishes (the engine reads through Ancile
   * mid-call), so those keep the finish timing wherever the engine says Ancile serves files.
   */
  private servesItself(
    l: Live,
    t: Turn,
    id: string,
    family: 'read' | 'write' | 'bash' | 'other',
  ): 'yes' | 'no' | 'maybe' {
    const caps = l.capabilities ?? l.client?.capabilities;
    if (!caps) return 'yes';
    if (family === 'other') return 'no';
    if (family === 'read' || family === 'write') return caps.files_via_ancile ? 'yes' : 'no';
    if (!caps.terminal_via_ancile) return 'no';
    const content = t.callInfo.get(id)?.content;
    const showsOurs =
      Array.isArray(content) &&
      content.some((c) => isObj(c) && c.type === 'terminal' && l.terminals.has(String(c.terminalId ?? '')));
    const announced = t.callSeq.get(id) ?? -1;
    return showsOurs || t.served.some((s) => s.family === 'bash' && s.seq > announced) ? 'yes' : 'maybe';
  }

  /**
   * EH1d: an ACP tool call finished. If the engine never asked about it and NVX Ancile served nothing of its kind
   * while it ran (a read, a write or a command through Ancile is gated already), and the gate would not have let it
   * through unasked, the turn stops and the thread says so.
   */
  private actUnasked(l: Live, t: Turn, id: string): void {
    if (t.asked.has(id) || t.stoppedUnasked.has(id)) return;
    // Pending, then finished, and never asked about: watched now.
    if (!t.unasked.has(id) && t.callInfo.has(id)) this.watchUnasked(l, t, id);
    const w = t.unasked.get(id);
    if (!w) return;
    const covered = w.family !== 'other' && t.served.some((s) => s.family === w.family && s.seq > w.at);
    if (covered) return;
    void w.check.then(async (mayRun) => {
      if (mayRun || t.asked.has(id) || t.stoppedUnasked.has(id) || l.turn !== t) return;
      t.stoppedUnasked.add(id);
      const title = t.calls.get(id)?.tool ?? id;
      await this.hostFor(l).noteUnasked?.({ sessionId: l.sessionId ?? '', toolCallId: id, title });
      t.stopped = true;
      if (l.client && l.sessionId) l.client.cancel(l.sessionId);
      setTimeout(() => t.settle?.('stopped'), this.deps.stopGraceMs ?? STOP_GRACE_MS).unref?.();
    });
  }

  /** EH1d: the engine settled an ask elsewhere: its open approval is withdrawn, as a turn's end does. */
  private async withdraw(l: Live, callId: string): Promise<void> {
    for (const [id, w] of [...this.waiting]) {
      if (w.live !== l || w.callId !== callId) continue;
      this.waiting.delete(id);
      w.resolve({ allow: false, reason: 'The engine withdrew this request.' });
      await this.deps.permissions.resolveApproval(id, { status: 'cancelled' }).catch(() => false);
      await this.deps.events
        .append(w.runId, { type: 'approval.resolved', approval_id: id, decision: 'cancelled' })
        .catch(() => undefined);
      await this.deps.bus?.publish({ type: 'approval.resolved', approval_id: id }).catch(() => undefined);
    }
  }

  /**
   * An ACP permission request: map the tool, let the gate decide, and answer with one of the options the engine gave.
   * EH1d: `how.ancileDecides` (a native adapter that hands every action over: Codex) settles on an allow; otherwise
   * the engine's ask is its own stricter rule (SC9). Only "allow once" is ever chosen, for every engine.
   */
  private async permission(
    l: Live,
    req: RequestPermissionRequest,
    how: PermissionHow = {},
  ): Promise<PermissionAnswer> {
    const tc = req.toolCall;
    const options = req.options ?? [];
    const allowOpt = options.find((o) => o.kind === 'allow_once');
    const rejectOpt =
      options.find((o) => o.kind === 'reject_once') ?? options.find((o) => o.kind === 'reject_always');
    const refuse = (): PermissionAnswer =>
      rejectOpt ? { outcome: 'selected', optionId: rejectOpt.optionId } : { outcome: 'cancelled' };
    if (!l.turn) return { outcome: 'cancelled' };
    // C2: a step boundary: with the disk nearly full the engine waits for this answer.
    await this.deps.guard?.stepGate();
    const kind = tc.kind ?? 'other';
    if (tc.toolCallId) l.turn.asked.add(tc.toolCallId);
    // EH1c: one table for every engine's prompts (native/prompt-map.ts); a kind it does not know asks.
    const tool = how.tool !== undefined ? how.tool : promptRule('acp', kind).tool;
    const { name, input, mapped } = this.callOf(l, kind, tool, tc);
    try {
      await this.authorise(l, name, input, {
        engineAsked: how.ancileDecides !== true,
        mapped,
        callId: tc.toolCallId,
      });
    } catch (e) {
      log.info({ thread_id: l.threadId, engine: l.engineId, kind }, 'an engine request was refused');
      void e;
      return refuse();
    }
    // Never "allow always": a standing grant is Ancile's to make, through the approval's own suggestions.
    return allowOpt ? { outcome: 'selected', optionId: allowOpt.optionId } : refuse();
  }

  /* ---- approvals ---------------------------------------------------------------------------- */

  /** Is this approval one an open engine turn is waiting on? */
  editable(a: ApprovalRecord): boolean {
    const w = this.waiting.get(a.id);
    return a.principal.startsWith('agent:acp:') && !!w && !w.proxied;
  }

  /** A person answered an approval (or it expired): tell the engine. Returns false when it was not ours. */
  async resolved(
    a: ApprovalRecord,
    status: 'approved' | 'denied' | 'expired' | 'cancelled',
    reason?: string | null,
  ): Promise<boolean> {
    const w = this.waiting.get(a.id);
    if (!w) return false;
    this.waiting.delete(a.id);
    if (status === 'approved') w.resolve({ allow: true });
    else
      w.resolve({
        allow: false,
        reason:
          status === 'expired'
            ? 'Nobody answered in time'
            : status === 'cancelled'
              ? 'The request was withdrawn'
              : reason?.trim() || 'The person declined this.',
      });
    return true;
  }

  /** Check edited arguments again before they are approved. */
  async recheck(a: ApprovalRecord, args: unknown) {
    const w = this.waiting.get(a.id);
    if (!w) throw notFound('That approval');
    if (w.proxied) throw notFound('That approval');
    const input = isObj(args) ? args : {};
    const mapped = mapTool(w.name, input, {
      cwd: w.live.cwd,
      notebookId: w.live.notebookId,
      workspaceId: w.live.workspaceId,
    });
    return this.deps
      .gateFor(gateRoot(w.live.cwd))
      .check(this.gateRequest(w.live, w.name, input, mapped, a.call_id ?? ''));
  }

  private async withdrawWaiting(l: Live): Promise<number> {
    let n = 0;
    for (const [id, w] of [...this.waiting]) {
      if (w.live !== l) continue;
      this.waiting.delete(id);
      n++;
      w.resolve({ allow: false, reason: 'The turn ended before this was answered.' });
      await this.deps.permissions.resolveApproval(id, { status: 'cancelled' }).catch(() => false);
      await this.deps.events
        .append(w.runId, { type: 'approval.resolved', approval_id: id, decision: 'cancelled' })
        .catch(() => undefined);
      await this.deps.bus?.publish({ type: 'approval.resolved', approval_id: id }).catch(() => undefined);
    }
    if (n)
      log.info({ thread_id: l.threadId, approvals: n }, 'withdrew approvals an engine turn was waiting on');
    return n;
  }
}
