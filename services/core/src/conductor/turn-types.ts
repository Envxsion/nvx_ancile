/**
 * ------------------------------------------------------------------
 *  Title    |  The conductor: what a chat turn is given and what it
 *           |  keeps
 *  Ref      |  LF1 · moved out of pipeline.ts unchanged · DESIGN.md
 *           |  §1.3
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Name the turn’s input, its checkpoint (everything
 *           |  another worker needs to carry on), the dependencies the
 *           |  conductor takes, and the record an answered turn leaves.
 *  How      |  Types, plus the two small functions that make a
 *           |  checkpoint and time a step. pipeline.ts re-exports every
 *           |  name here, so importers did not change.
 *  Note     |  The checkpoint is saved with the run: a field added here
 *           |  must be optional, so an older checkpoint still reads.
 * ------------------------------------------------------------------
 */

import type {
  AnswerEffort,
  AnswerRoute,
  CompactionProvenance,
  EngineContextReport,
  EpochReason,
  ModelConfig,
  ModelDefaults,
  Part,
  Recovered,
  SourcesMode,
  SteeredNote,
  UsageCall,
} from '@nvx/contracts';
import type { JobSwitches } from '../automations/settings';
import type { TurnEfficiency } from '../efficiency/hooks';
import type { StuckState } from '../efficiency/stuck';
import type { EventBus } from '../events/bus';
import type { FlowState } from '../flows/execute';
import type { FlowReplay, FlowsService, RouteAgain } from '../flows/turn';
import type { Gateway } from '../gateway/gateway';
import type { ModelRegistry } from '../gateway/registry';
import type { LocalModelOptions, ModelMessage } from '../gateway/types';
import type { SourceTurn } from '../knowledge/source-tools';
import type { TurnLinks } from '../links/service';
import type { MemoryService } from '../memory/service';
import type { ReplayInput } from '../obs/replay';
import type { Gate } from '../permissions/gate';
import type { PermissionStore } from '../permissions/store';
import type { FoldBackoff } from '../saver/backoff';
import type { SaverMode } from '../saver/fold';
import type { ScopeResolver } from '../scopes';
import type { CompactionStateHook } from '../taskstate/service';
import type { BranchStore } from '../threads/branches';
import type { ThreadRepo } from '../threads/repo';
import type { ToolDemand } from '../tools/demand';
import type { ToolArtifactStore } from '../tools/offload';
import type { ToolRegistry } from '../tools/registry';
import type { EpochStore } from './epoch';
import type { LoopState } from './loopguard';
import type { Grounding, RetrievalLimits, Retriever } from './retrieval';
import type { SteerBus } from './steer';
import type { projectFolderOf, TaskWorkHooks } from './turnHooks';
import type { WebTurn } from './web-sources';

export interface TurnInput {
  threadId: string;
  workspaceId: string;
  notebookId: string | null;
  userMessageId: string;
  assistantMessageId: string;
  explicitModel: string | null;
  /**
   * Where explicitModel came from. A model chosen for this message (@model,
   * "just the next message", regenerate with another model) answers instead
   * of any flow; a thread's model only answers when no flow does.
   */
  modelFrom?: 'message' | 'thread' | null;
  /** The thread's model could not answer, so it was passed over (provenance.route). */
  threadModelUnready?: string;
  taskClass: string;
  /** Sources the user @-mentioned: retrieval looks only at these. */
  sourceIds?: string[];
  /** A repository the user @-mentioned: git tools on this turn act on it. */
  repoId?: string;
  /** A re-run (Phase 5 replay): tools are answered from this record, never run. */
  replay?: ReplayInput;
  /** Parts the answer starts with (a re-run keeps the steps before its start). */
  seedParts?: Part[];
  /** Flows (Phase 5b): answer through this flow (`@flow` on the message). */
  flowId?: string;
  /** Flows: repeat a recorded answer's route (regenerate, same route). */
  flowReplay?: FlowReplay;
  /** Flows: answer through this flow version (route again). */
  routeAgain?: RouteAgain;
  /** Extra instructions for this answer only, after the system prompt. */
  instructions?: string;
  /** The caller's own record for this answer, kept in its provenance. */
  provenanceExtra?: Record<string, unknown>;
  /** Started by an automation: tool calls are decided as unattended (base.cedar). */
  automation?: boolean;
  /** QF15f: the person typed the message this turn answers. Anything else (Beam, Insights, a flow test, an automation) leaves it out, so no decision or goal is taken in their name. */
  typedByPerson?: boolean;
}

export interface QueuedCall {
  callId: string;
  tool: string;
  args: unknown;
  /** Step number for the run's idempotency ledger, fixed when the call is queued. */
  seq: number;
}

export interface TurnCheckpoint {
  v: 1;
  input: TurnInput;
  parts: Part[];
  rounds: number;
  nextSeq: number;
  queue: QueuedCall[];
  waiting: { approvalId: string; callId: string } | null;
  /** The last model round produced no tool calls: the answer is complete. */
  answered: boolean;
  /** LB1: the call that has been failing the same way, and how many times in a row. */
  loop?: LoopState;
  /** LB1: set when that reached the limit; the line the user reads, added once the queue is settled. */
  loopStop?: string;
  /** RF1a: the stuck check's counts for this turn (efficiency/stuck.ts). */
  stuck?: StuckState;
  /** RF1a: the tools this thread started without (lean context) and the tokens that saves per request. */
  lean?: { left_out: string[]; saved_tokens: number } | null;
  answeredBy: string | null;
  chain: string[];
  attempts: { model: string; reason: string; detail: string }[];
  usage: {
    input: number;
    output: number;
    cached: number;
    /** What the answer cost: provider-billed where it said, else list price (Usage.cost_usd). */
    costUsd: number;
    /** Roadmap WY1, all absent on older checkpoints: cache writes, list price, the provider's bill, and each call. */
    written?: number;
    listUsd?: number;
    billedUsd?: number;
    cacheReported?: boolean;
    calls?: UsageCall[];
    /** OpenRouter: who served the last call, and whether it hit the output cap. */
    served?: { provider: string | null; model: string | null; cut_off: boolean };
    /** The turn was stopped before the provider reported usage: these figures are an estimate. */
    estimated?: boolean;
  };
  /** When the turn began (epoch ms), so each call records its start as an offset (Usage.calls). */
  startedAt?: number;
  /** Retries that worked, for the receipt's "Worth knowing" (provenance.recovered). */
  recovered?: Recovered[];
  /** A model round has been asked and has not reported its usage yet (stopped mid-stream = unbilled by us). */
  roundOpen?: { inTokens: number; outChars: number; modelId: string; startedAt: number } | null;
  /** Why the last model round stopped, when it was not a plain end ('length': cut off at the limit). */
  stop?: string | null;
  /** Images in the conversation that the answering model could not be shown (names). */
  imagesNotShown?: string[];
  /** Retrieval ran for this turn (notebook threads only); absent on older checkpoints. */
  retrieved?: boolean;
  /** S1: how sources reach this turn, what looking at them has spent, and the passages it gave. */
  sourceTurn?: SourceTurn;
  grounding?: Grounding | null;
  retrievalError?: { code: string; title: string } | null;
  /** RX1: related work from other conversations, skills and what has been learned, fenced; '' or absent when none. */
  related?: string;
  /** HO1: models further down the chain the request was rebuilt for (a smaller window), and at what size. */
  refit?: { model_id: string; level: string; tokens_before: number; tokens_after: number }[];
  /** Compaction was considered for this turn (DESIGN.md §8.4); absent on older checkpoints. */
  compactionChecked?: boolean;
  compaction?: (CompactionProvenance & { note: string; skipThrough: string }) | null;
  /** RF1c: snapshots of earlier turns this message points back at (efficiency/history.ts); empty when none. */
  recallBlock?: string;
  /** The memory pack last injected (Phase 4); becomes provenance.memory. */
  memory?: MemoryProvenance | null;
  /** TX1b: the memory index of this turn, tokens before and after (for the cache ledger). */
  memoryIndex?: { before_tokens: number; after_tokens: number } | null;
  /** Flows (Phase 5b): the flow answering this turn was resolved (null: plain chat). */
  flowChecked?: boolean;
  flow?: FlowState | null;
  /** How this answer was routed and why (provenance.route). */
  route?: AnswerRoute;
  /** Flows: each flow tool call's fixed step number (idempotent across restarts) and its node. */
  flowToolSeq?: Record<string, number>;
  flowToolNodes?: Record<string, string>;
  /** Recorded calls a re-run has already answered from (indexes into input.replay.calls). */
  replayUsed?: number[];
  /** Engines (docs/engines.md): how a mixed thread's context was fitted (provenance.engine_context). */
  engineContext?: EngineContextReport | null;
  /** Context links read for this turn (provenance.links); absent on older checkpoints. */
  linked?: TurnLinks | null;
  /** EN1: the reasoning effort chosen for this turn (provenance.effort), decided once. */
  effort?: AnswerEffort | null;
  effortChecked?: boolean;
  /** CH7: notes the person added while this answer was being written, and the model round each went into. */
  steered?: SteeredNote[];
  /**
   * When each tool call still to settle was made (epoch ms), so its result
   * records how long the step took (tool_result.duration_ms), across a
   * pause for approval or a restart. Absent on older checkpoints: those
   * results carry no duration.
   */
  stepStarted?: Record<string, number>;
  /** CA2: the prompt epoch this turn answers in, fixed before the first model round. */
  frame?: TurnFrame | null;
  /** CA5: calls that left a provider's cache on purpose (an OpenRouter pin whose upstream was down). Absent when none. */
  cacheResets?: { model_id: string; reason: string; provider: string | null; detail: string }[];
  /**
   * AV1: the last tool this turn ran that is not a read (its name and the hash of its arguments). The same call
   * repeated straight after it, with nothing else changed in between, is answered from its saved result; any
   * other call that ran since makes a repeat a new question (rerunning the tests after an edit is not a retry).
   */
  lastEffect?: { tool: string; hash: string };
  /** NW1: the answer's one numbered list of web sources, and what the model's own search did (web-sources.ts). */
  web?: WebTurn;
}

/** What a turn's request is built from, fixed at its first model round so every round starts alike. */
export interface TurnFrame {
  epochId: string;
  reason: EpochReason;
  /** This turn began the epoch. */
  started: boolean;
  /** The varying context rides at the end of the request (false: the family's switch is off). */
  endContext: boolean;
  lane: string;
  toolsHash: string;
  memoryCommit: string | null;
  /** The context in front of the newest question: the whole block when endContext, else the sources. */
  block: string;
}

/** A step's duration from when it was called; undefined when the start was never recorded. */
export function stepDuration(started: unknown, now: number): number | undefined {
  if (typeof started !== 'number' || !Number.isFinite(started) || !Number.isFinite(now)) return undefined;
  // A clock stepped back between the call and its result is not a negative duration.
  return Math.max(0, Math.round(now - started));
}

/** Engines (docs/engines.md): what a model round is given beyond the conductor's own parts. */
export type EngineContextHook = (a: {
  threadId: string;
  notebookId: string | null;
  messages: import('../threads/repo').MessageRecord[];
  userMessageId: string;
  model: ModelConfig | undefined;
  /** The compaction summary this turn already chose, if any. */
  compaction: { summaryId: string; skipThrough: string; note: string } | null;
  /** Tokens of the system prompt, memory, sources and instructions. */
  fixedTokens: number;
}) => Promise<{
  /** The fitted history for a mixed thread; null: the conductor's own (historyFor). */
  history: ModelMessage[] | null;
  /** With history: the summary and recalled turns, in place of the compaction note. */
  note: string;
  /** The thread's and notebook's instructions and persona, every turn. */
  instructions: string;
  report: EngineContextReport | null;
}>;

/** What an answer records about the memory it was given (contracts MemoryProvenance). */
export interface MemoryProvenance {
  files: { path: string; commit: string; entries: string[]; tokens: number; dropped: number }[];
  tokens: number;
  truncated: number;
}

export function initialCheckpoint(input: TurnInput): TurnCheckpoint {
  return {
    v: 1,
    input,
    parts: input.seedParts ? [...input.seedParts] : [],
    rounds: 0,
    nextSeq: 1,
    queue: [],
    waiting: null,
    answered: false,
    answeredBy: null,
    chain: [],
    attempts: [],
    usage: { input: 0, output: 0, cached: 0, costUsd: 0 },
  };
}

export interface ConductorDeps {
  repo: ThreadRepo;
  registry: ModelRegistry;
  gateway: Gateway;
  tools: ToolRegistry;
  gate: Gate;
  permissions: PermissionStore;
  bus?: EventBus;
  userId: string;
  promptsDir: string;
  /** Tool rounds per turn before the conductor stops and says so. */
  maxRounds?: number;
  toolTimeoutMs?: number;
  /** RL6: where a large tool result is stored aside. Without it every result is sent whole. */
  toolResults?: ToolArtifactStore;
  /** RL6: characters above which a result is stored aside (Settings → Models); 0 sends results whole. */
  toolResultLimit?: () => Promise<number>;
  /**
   * TX1: the Saver mode for a thread (the thread's own, else its notebook's, else the workspace's). Absent:
   * off. Needs `toolResults`, which holds the full text under each fold's handle.
   */
  saverMode?: (s: { threadId: string; notebookId: string | null }) => Promise<SaverMode>;
  /** TX1: which tools the model keeps opening in full; folding is off for them in that thread. */
  saverBackoff?: FoldBackoff;
  /** Delta batching window; 0 sends every delta (tests). */
  deltaMs?: number;
  /** DR1: how often a streaming answer is saved to its message row (ms). Default 2500. */
  partialMs?: number;
  /** How long a question waits for an answer before it expires (default 24 h). */
  approvalTtlMs?: number;
  /** The same, for a question an automation raised (ANCILE_APPROVAL_TTL_AUTOMATION_S). */
  automationApprovalTtlMs?: number;
  /**
   * AZ1: is this thread in the Auto tier? Then nothing in it waits for a click: a flow's Human node is answered
   * with the safe choice and the run goes on. Absent: no tier is known, and the node asks, as before.
   */
  inAutoTier?: (s: { threadId: string; notebookId: string | null }) => Promise<boolean>;
  /** Finds passages in a notebook's sources; without it, turns are never grounded. */
  retriever?: Retriever;
  /** Passages per turn and per source (config/retrieval.yaml); defaults to 8, at most 4 from one source. */
  retrievalLimits?: RetrievalLimits;
  /** M11: the context compiler (modes, section room, receipts). Absent: the packers run as they always did. */
  context?: import('../context-compiler/service').ContextCompiler;
  notebookTitle?: (id: string) => Promise<string | null>;
  /** How many sources a notebook has (null: unknown). With none, the turn is not searched and no note is added. */
  /** The thread or its notebook has a repository linked (git and GitHub tools are offered). */
  /** Whether any repository is registered; without one the git and GitHub tools cannot work and are not offered. */
  hasRepos?: () => boolean;
  notebookSourceCount?: (id: string) => Promise<number | null>;
  /** Branch names and summaries; without it, turns are never compacted. */
  branches?: BranchStore;
  /** Memory: injected before each model call, learned from after the turn. */
  memory?: Pick<MemoryService, 'pack' | 'afterTurn'>;
  /**
   * Called once an answer has finished (status complete), after it is saved.
   * Phase 4 uses it for grounded mode: the answer is fact-checked. Its errors
   * are logged and never touch the answer.
   */
  afterAnswer?: (a: AnsweredTurn) => Promise<void>;
  /** Flows (Phase 5b): when a flow applies, it answers instead of the single model round. */
  flows?: FlowsService;
  /** Scopes (docs/scopes.md): which sources retrieval reads, and whether memory is read or written. */
  scopes?: ScopeResolver;
  /** Engines (docs/engines.md): fitted context for mixed threads, and NVX Ancile's instructions. */
  engineContext?: EngineContextHook;
  /** Context links (docs/notebooks.md): other notebooks' sources and threads' summaries, scope-checked now. */
  links?: { forTurn(threadId: string): Promise<TurnLinks> };
  /** S1: how a notebook's sources reach the model (null: follows the model). Errors are ignored. */
  sourcesMode?: (notebookId: string) => Promise<SourcesMode | null>;
  /**
   * S2: the sources the notebook marks Always include, as one block (empty when none). It is read within
   * the thread's scope; errors are ignored and the turn goes without.
   */
  alwaysInclude?: (q: { notebookId: string; threadId: string }) => Promise<string>;
  /** QF15b: the notebook's project folder, when usable (notebooks/folder.ts): tools start there. Null: the shared workspace. */
  projectFolder?: Parameters<typeof projectFolderOf>[0];
  /**
   * S1: whether the thread has a source it may read (its notebook's or a linked one's). Asked when an epoch starts;
   * absent or failing: the source tools are offered.
   */
  hasSources?: (q: { notebookId: string | null; threadId: string }) => Promise<boolean>;
  /**
   * EN1: reasoning effort for a turn whose thread sets none (Pro: notebook defaults, auto effort).
   * Asked once per turn and only for a model that takes effort; its errors are logged and ignored.
   */
  effortFor?: (q: EffortQuery) => Promise<AnswerEffort | null>;
  /**
   * The effort and thinking every thread gets when it chose none (Models › Defaults and routing). Read when
   * a turn is sent, never written to a thread. Its errors are logged and the model keeps its own default.
   */
  modelDefaults?: () => Promise<ModelDefaults>;
  /** LM1: keep-alive and context length for a local model in this notebook (Pro). Errors are ignored. */
  localModelFor?: (q: { modelId: string; notebookId: string | null }) => Promise<LocalModelOptions | null>;
  /** CH7 (Pro): notes added while the model works reach it at the next step (conductor/steer.ts). */
  steer?: SteerBus;
  /** The built-in automations' switches (Watch the context window); absent: all on. */
  switches?: JobSwitches;
  /** CA2: where prompt epochs are kept; absent: in memory only (tests). */
  epochs?: EpochStore;
  /**
   * CA2: whether a model family gets what varies (date, memory ranked for the
   * question, notes, this answer's instructions) at the end of the request
   * instead of in the system prompt. Default on; the Flow lab can turn it off
   * for a family whose small models follow end-of-request instructions badly.
   */
  endContext?: (family: string) => boolean | Promise<boolean>;
  /**
   * HO2b: the thread's task state as one bounded block for the end of the request, or null (no state beyond the
   * title, or a model that may not read it). `local` is whether the model runs on this machine; `cloudOk` is
   * false when the thread's scope keeps its data here. Errors are logged and the turn goes without.
   */
  taskState?: (q: {
    threadId: string;
    headId: string;
    runId: string;
    local: boolean;
    cloudOk: boolean;
  }) => Promise<string | null>;
  /**
   * HO2c, critical handover: true from a handover the person asked to confirm until they do. The turn then offers
   * no tools, and its end-of-request block asks the model to restate the goal, open items and next step. Errors
   * are logged and the turn goes on as usual (the gate still decides every call).
   */
  handoverHold?: (q: { threadId: string; headId: string; runId: string }) => Promise<boolean>;
  /** HO2b: the sources an answer cited, for the task state (source ids and versions). Errors are logged. */
  sourcesUsed?: (runId: string, sources: { id: string; version: string | null }[]) => Promise<unknown>;
  /** QF15c: the task state fills as the work happens (taskstate/work.ts), after an answer and when a tool call settles. */
  taskWork?: TaskWorkHooks;
  /** HO2b: a compaction also refreshes the thread's task state (taskstate/service.ts refreshHook). */
  compactionState?: CompactionStateHook;
  /**
   * MC4, TD1: above the person's cap, connector tools are found on demand (tools/demand.ts). Absent: every
   * tool is offered, as before.
   */
  toolDemand?: ToolDemand;
  /**
   * RF1a: the efficiency layer (efficiency/hooks.ts): the stuck check on every settled tool result, and lean
   * context when a thread's first epoch opens and when a turn ends. Absent: none of it runs.
   */
  efficiency?: TurnEfficiency;
  /** The clock epochs read (cold points, the date in the context block); tests move it. */
  now?: () => number;
}

/** EN1: what an effort decision may use. */
export interface EffortQuery {
  threadId: string;
  notebookId: string | null;
  /** The question being answered. */
  text: string;
  /** The levels the first model of the chain takes. */
  levels: readonly ('low' | 'medium' | 'high')[];
  signal: AbortSignal;
}

export interface AnsweredTurn {
  messageId: string;
  threadId: string;
  workspaceId: string;
  notebookId: string | null;
  /** The question it answers. */
  userMessageId?: string;
  /** The flow that answered, if one did. */
  flowId?: string | null;
  /** The model that answered (the first in its chain). */
  modelId?: string | null;
  /** What the caller who started the turn recorded for it (StartTurn.provenanceExtra). */
  extra?: Record<string, unknown>;
}
