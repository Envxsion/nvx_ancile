/**
 * ------------------------------------------------------------------
 *  Title    |  The conductor: one chat turn
 *  Ref      |  DESIGN.md §1.3, §5.5, §7
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Answer one user message, start to finish: assemble the
 *           |  path, call the model through the gateway (fallback,
 *           |  refusal and mid-stream recovery included), run tools
 *           |  through the permission gate, pause for a person when a
 *           |  tool needs one, then finalise the message and its cost.
 *  How      |  A RunHandler for `chat_turn` runs. Its checkpoint holds
 *           |  everything needed to continue on any worker: the parts
 *           |  produced so far, the tool calls still to settle, the
 *           |  approval it is waiting on. The loop is:
 *           |    settle queued tool calls → (pause if asked) →
 *           |    model round → queue its tool calls → repeat
 *           |  until a round produces no tool calls.
 *           |  Text deltas are batched every 40 ms so a fast model is
 *           |  not one database row per token.
 *           |  In a notebook, retrieval runs once before the first
 *           |  round (retrieval.ts) and the finished answer's citations
 *           |  are checked against what it was given (citations.ts).
 *           |  Memory (memory/service.ts) is injected before every model
 *           |  round for the model about to be called, recorded on the
 *           |  answer as provenance.memory, and learned from after the
 *           |  answer is saved, without holding the turn up. Long
 *           |  branches are compacted before the model round (§8.4).
 * ------------------------------------------------------------------
 */

import { createHash } from 'node:crypto';
import {
  AncileError,
  type AnswerEffort,
  type AnswerRoute,
  type Attempt,
  billedNoteWords,
  type CompactionProvenance,
  CRITICAL_HANDOVER_INSTRUCTION,
  type EngineContextReport,
  type EpochProvenance,
  type EpochReason,
  ID_PREFIX,
  isClaudeCodeModel,
  type Message,
  type ModelConfig,
  type ModelDefaults,
  type Part,
  type Recovered,
  type RetrievalTrace,
  type RunEvent,
  SOURCE_TOOL_NAMES,
  SOURCE_TOOLS,
  type SourcesMode,
  type SteeredNote,
  stepTitle,
  type Usage,
  type UsageCall,
} from '@nvx/contracts';
import { collectRecoveries, type RecoveryInfo } from '@nvx/resilience';
import { ulid } from 'ulid';
import type { JobSwitches } from '../automations/settings';
import { CLAUDE_CODE_PROMPT_TOO_LONG, ccErrors } from '../claudecode/errors';
import { turnContext } from '../context-compiler/turn';
import { commandsRun } from '../efficiency/commands';
import type { TurnEfficiency } from '../efficiency/hooks';
import { toolTokens } from '../efficiency/lean';
import { callFingerprint, type StuckState, wantsRepeat } from '../efficiency/stuck';
import { isLocalModel } from '../engines/local';
import type { EventBus } from '../events/bus';
import { answeredBySeam, billedSaid, continuedSeam, fabricSeam, type SourceNames } from '../fabric/seams';
import { executeFlow, type FlowState, type ModelCallResult, provenanceOf } from '../flows/execute';
import {
  type FlowReplay,
  type FlowsService,
  makeTurnRuntime,
  type RouteAgain,
  withFlow,
} from '../flows/turn';
import { NODE_STILL_STARTING } from '../gateway/compute';
import { sentOfAnswer, sentText, toSdkMessages } from '../gateway/convert';
import { effortLevels } from '../gateway/effort';
import { ChainFailedError, type FailedAttempt, type Gateway } from '../gateway/gateway';
import { servedWindow } from '../gateway/ollama-chat';
import { canChat, type ModelRegistry, type Need, type Route, type RouteOptions } from '../gateway/registry';
import { repairReason } from '../gateway/repairs';
import { NoRouteError } from '../gateway/router';
import type { LocalModelOptions, ModelMessage, ModelRequest, StreamChunk, ToolDef } from '../gateway/types';
import {
  lookNote,
  newSourceTurn,
  resolveSourcesMode,
  type SourceTurn,
  withToolPassages,
} from '../knowledge/source-tools';
import { summariesBlock, type TurnLinks } from '../links/service';
import { toolHash } from '../mcp/fingerprint';
import { MEMORY_INDEX_OVER, MEMORY_INDEX_OVER_MAX } from '../memory/index-pack';
import { approxTokens } from '../memory/inject';
import type { MemoryService } from '../memory/service';
import { logFor } from '../obs/logger';
import { type ReplayInput, replayedResult } from '../obs/replay';
import { scrubToolDeep } from '../obs/scrubResult';
import { approvedFor, hashArgs } from '../permissions/argsHash';
import { refusalForModel } from '../permissions/decide';
import type { Gate } from '../permissions/gate';
import { ALREADY_DONE, APPROVAL_USE_MS, type ApprovalNoteKind, REPEAT_WINDOW_MS } from '../permissions/notes';
import { APPROVAL_TTL_MS } from '../permissions/reconcile';
import { noticeOnce, SECRET_NOTICE } from '../permissions/secretGuard';
import { type ApprovalRecord, type PermissionStore, savedResult } from '../permissions/store';
import { callKey, Occurrences } from '../runs/callKey';
import {
  type RunContext,
  type RunHandler,
  type RunOutcome,
  RunOwnershipLost,
  type RunRecord,
  StepChanged,
  StepUncertain,
} from '../runs/engine';
import type { RunEventInput } from '../runs/events';
import { type EarlierRead, fileReadOf, maybeFold, readOnce, savedOf } from '../saver';
import type { FoldBackoff } from '../saver/backoff';
import type { SaverMode } from '../saver/fold';
import { styleFor } from '../saver/style';
import { allowedSources, type ScopeResolver } from '../scopes';
import { keepsLocal } from '../scopes/combine';
import { webIsOff } from '../search/web-mode';
import { saveHealth } from '../system/saveHealth';
import type { CompactionStateHook } from '../taskstate/service';
import type { BranchStore } from '../threads/branches';
import { contextWatch, prepareTurnContext, reserveFor } from '../threads/compact';
import { ancestorPath } from '../threads/path';
import { asTree, type MessageRecord, type SentForm, type ThreadRepo, textOf } from '../threads/repo';
import {
  connectorLines,
  type DemandConfig,
  FIND_TOOLS,
  indexText,
  isDemandTool,
  LOAD_TOOLS,
  loadedFrom,
  loadedSpecs,
  type ToolDemand,
} from '../tools/demand';
import { DEFAULT_OFFLOAD_CHARS, maybeOffload, type ToolArtifactStore } from '../tools/offload';
import { holdCall, type ToolRegistry, type ToolScope, type ToolSpec } from '../tools/registry';
import { settleHumanNode } from './autoHuman';
import { applyCitations, citationLabel, labelsOfRefs, relabelCitations } from './citations';
import { branchKeyFor, historyFor, pathFor, spliceNotes, systemPrompt, withTurnContext } from './context';
import { inTurnParts, ScrubbingBatcher } from './deltaBatcher';
import {
  bridgeTarget,
  cacheTtlMs,
  contextBlock,
  type EpochRecord,
  type EpochStore,
  epochReason,
  frozenSystem,
  logEpochStart,
  MCP_BRIDGE_NAME,
  MemoryEpochStore,
  newTrack,
  shortSha,
  systemBlocks,
  toolDrift,
  toolsBlock,
  toolsInScope,
  warnToolsChanged,
} from './epoch';
import { explainLinks, searchWithLinks } from './links';
import { type LoopState, noteResult } from './loopguard';
import { nativeWebEvents, webRoundEnd } from './native-web';
import { declaredTools, requestOverhead } from './overhead';
import { PartialSaver } from './partial';
import { noteCall, noteRecovery, recoveryOf, stopOf, usageOut } from './receipt';
import { refitFor, requestTokens } from './refit';
import { emptyNote, type Grounding, queryFor, type RetrievalLimits, type Retriever } from './retrieval';
import type { SteerBus } from './steer';
import { offerSplit } from './tool-offer';
import { approvedLeftUnrun, nodeStopped } from './turn-words';
import {
  flowThreadStart,
  maskAnswerSecrets,
  noteAnswerWork,
  noteToolWork,
  projectFolderLine,
  projectFolderOf,
  type TaskWorkHooks,
} from './turnHooks';
import { numberedWebResult, type WebTurn } from './web-sources';

export { approvedLeftUnrun, nodeStopped, plainLine, titleFrom } from './turn-words';

const log = logFor('conductor');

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

const PRINCIPAL = 'agent:default';

/** What the reply records about its compaction (the note itself lives in the summary). */
/** provenance.route: recorded at the flow check; a turn without Flows answers by model. */
const routeOf = (cp: TurnCheckpoint): AnswerRoute => {
  let r: AnswerRoute = cp.route ?? { kind: 'model', from: cp.input.modelFrom ?? 'default' };
  if (cp.input.threadModelUnready) r = { ...r, thread_model_unready: cp.input.threadModelUnready };
  return r.kind === 'model' && cp.answeredBy ? { ...r, model_id: cp.answeredBy } : r;
};

/** provenance.epoch: which epoch the answer was written in, and why it began. */
const epochOut = (f: TurnFrame): EpochProvenance => ({
  id: f.epochId,
  reason: f.reason,
  started: f.started,
  model_family: f.lane,
  tools_hash: f.toolsHash,
  memory_commit: f.memoryCommit,
  end_context: f.endContext,
});

const compactionOut = ({ note: _n, skipThrough: _s, ...rest }: NonNullable<TurnCheckpoint['compaction']>) =>
  rest satisfies CompactionProvenance;

function argsPreview(args: unknown): unknown {
  const s = JSON.stringify(args ?? {});
  if (s.length <= 2_000) return args;
  return { preview: `${s.slice(0, 2_000)}…`, truncated: true };
}

function resultPreview(result: unknown): string {
  const s = typeof result === 'string' ? result : JSON.stringify(result);
  return s.length > 280 ? `${s.slice(0, 280)}…` : s;
}

/** Keep who served an OpenRouter call, and flag an answer cut off at the endpoint's output cap. */
function noteServed(
  cp: TurnCheckpoint,
  c: { finishReason: string; served?: { provider: string | null; model: string | null } },
) {
  if (!c.served) return;
  cp.usage.served = { ...c.served, cut_off: c.finishReason === 'length' };
}

/**
 * Iterate `source` with every step run inside a recovery collector, so a retry
 * that worked anywhere under the model call is noted. Async iteration resumes in
 * the caller's context, which is why each `next()` is wrapped, not the loop.
 */
async function* watched<T>(source: AsyncIterable<T>, sink: (info: RecoveryInfo) => void): AsyncGenerator<T> {
  const it = source[Symbol.asyncIterator]();
  try {
    for (;;) {
      const step = await collectRecoveries(sink, () => it.next());
      if (step.done) return;
      yield step.value;
    }
  } finally {
    await it.return?.().catch(() => undefined);
  }
}

function appendText(parts: Part[], type: 'text' | 'reasoning', delta: string) {
  const last = parts.at(-1);
  if (last && last.type === type) last.text += delta;
  else parts.push(type === 'text' ? { type: 'text', text: delta } : { type: 'reasoning', text: delta });
}

/**
 * CA1: reasoning exactly as it arrived. A new block starts its own part; what the
 * provider signed (Anthropic's signature, OpenRouter's reasoning_details) is kept
 * on that part and goes back verbatim. `state.fresh` marks that the next piece
 * opens a new part rather than extending the last.
 */
export function appendReasoning(
  parts: Part[],
  c: { delta: string; block?: true; meta?: Record<string, unknown> },
  state: { fresh: boolean },
) {
  if (c.block) state.fresh = true;
  if (!c.delta && !c.meta) return;
  const last = parts.at(-1);
  let target: Extract<Part, { type: 'reasoning' }>;
  if (last?.type === 'reasoning' && !state.fresh) target = last;
  else {
    target = { type: 'reasoning', text: '' };
    parts.push(target);
    state.fresh = false;
  }
  target.text += c.delta;
  if (c.meta) target.provider_meta = { ...target.provider_meta, ...c.meta };
}

/**
 * A turn stopped (or failed) after a model round was asked but before the
 * provider said what it used. The provider bills what it received, so count an
 * estimate rather than nothing: the request's size in, the text so far out, marked
 * as an estimate (usage.estimated) so meters read "about", not exact.
 */
function settleUnreported(
  cp: TurnCheckpoint,
  status: 'complete' | 'stopped' | 'error',
  price?: (m: string) => ModelConfig | undefined,
) {
  const open = cp.roundOpen;
  if (!open) return;
  cp.roundOpen = null;
  // A person's stop sent the request, so its input was billed; a failure that streamed nothing was not.
  if (status !== 'stopped' && open.outChars === 0) return;
  const now = Date.now();
  noteCall(cp.usage, {
    model: price?.(open.modelId),
    modelId: open.modelId,
    usage: { inputTokens: open.inTokens, outputTokens: Math.ceil(open.outChars / 4) },
    startedMs: open.startedAt - (cp.startedAt ?? open.startedAt),
    at: open.startedAt,
    ms: now - open.startedAt,
  });
  cp.usage.estimated = true;
}

/** One short sentence for the seam: the provider's own words when they read as a sentence, else the class in words. */
const CLASS_WORDS: Record<string, string> = {
  transient: 'had a temporary problem',
  capacity: 'was at capacity',
  refusal: 'declined the request',
  context_overflow: 'could not fit the conversation',
  policy: 'was blocked',
  permanent: 'is not available',
  bug: 'failed',
};
export function whyShort(name: string, a: { reason: string; detail: string }): string {
  const one = a.detail.replace(/\s+/g, ' ').trim();
  const sentence = /^[^{}<>]{8,160}$/.test(one) && !/\b(?:https?:|sk-|key)\b/i.test(one) ? one : '';
  if (sentence) return /[.!?]$/.test(sentence) ? sentence : `${sentence}.`;
  return `${name} ${CLASS_WORDS[a.reason] ?? 'could not answer'}.`;
}

export function chatTurnHandler(deps: ConductorDeps): RunHandler {
  const maxRounds = deps.maxRounds ?? 8;
  const epochs = deps.epochs ?? new MemoryEpochStore();

  async function finalise(
    cp: TurnCheckpoint,
    status: 'complete' | 'stopped' | 'error',
    ctx: { emit: (e: RunEventInput) => Promise<unknown> },
    error?: {
      code: string;
      title: string;
      hint: string;
      options?: { model_id: string; name: string; price?: string }[];
    },
  ) {
    // A note that had not been taken by now did not get in; the Cockpit sends it as a message.
    deps.steer?.end(cp.input.threadId, cp.input.assistantMessageId);
    settleUnreported(cp, status, (id) => deps.registry.get(id));
    const model = cp.answeredBy ? deps.registry.get(cp.answeredBy) : undefined;
    // CA4: what the model was sent of this answer, as text, before citations are tidied.
    // Next turn starts with these bytes. A flow's answer is not built from its parts, so none.
    // HO1: its [n] markers are written as the sources they named ("Title, p. 4"), because the numbers
    // restart each turn and a later model would read a number with nothing to point at.
    // S1: what the model found with the source tools is numbered on from what it was given up front.
    const grounding = withToolPassages(cp.grounding, cp.sourceTurn, cp.input.notebookId);
    const named = new Map([
      ...labelsOfRefs(cp.parts), // NW1: a page from the web is named by its title, as a passage is
      ...(grounding?.trace.hits ?? []).map((h) => [h.marker, citationLabel(h)] as const),
    ]);
    const sentParts = relabelCitations(cp.parts, named);
    const sent =
      status === 'complete' && !cp.flow
        ? sentOfAnswer(sentParts, cp.steered?.length ? spliceNotes(sentParts, cp.steered) : undefined)
        : null;
    // Hold the answer to its sources: invented citation numbers go.
    let retrieval: Record<string, unknown> = {};
    if (grounding?.trace.hits.length && status !== 'error') {
      const checked = applyCitations(cp.parts, grounding.trace, new Map(grounding.spans));
      cp.parts = checked.parts;
      retrieval = { retrieval: checked.trace };
      for (const part of checked.parts)
        if (part.type === 'citation_ref')
          await ctx.emit({ type: 'citation', message_id: cp.input.assistantMessageId, part });
      if (checked.trace.invalid_markers)
        log.info({ invalid: checked.trace.invalid_markers }, 'stripped citations that matched no passage');
    } else if (grounding) retrieval = { retrieval: grounding.trace };
    if (cp.retrievalError) retrieval = { ...retrieval, retrieval_error: cp.retrievalError };
    const links = explainLinks(
      cp.linked ?? null,
      (retrieval.retrieval as RetrievalTrace | undefined) ?? null,
    );
    const usage: Usage = usageOut(cp.usage, {
      model,
      // Who paid, as it is now: a later sign-in change must not rewrite this answer's receipt.
      billing: cp.answeredBy ? (deps.registry.billingFor?.(cp.answeredBy) ?? null) : null,
      ms: cp.startedAt !== undefined ? Date.now() - cp.startedAt : undefined,
      // The rates in force when the answer began (a model can have off-peak prices).
      ...(cp.startedAt !== undefined && { at: cp.startedAt }),
    });
    await deps.repo.updateMessage(cp.input.assistantMessageId, {
      parts: cp.parts,
      status,
      model_id: cp.answeredBy,
      usage: cp.answeredBy ? usage : null,
      provenance: {
        ...cp.input.provenanceExtra,
        chain: cp.chain,
        attempts: cp.attempts,
        ...(cp.recovered?.length && { recovered: cp.recovered }),
        model_name: model?.display_name ?? null,
        ...retrieval,
        ...(cp.memory && { memory: cp.memory }),
        ...(cp.stop === 'length' && { stop: 'length', cut_off: true }),
        ...(cp.imagesNotShown?.length && { images_not_shown: cp.imagesNotShown }),
        ...(cp.input.replay && {
          rerun_of: { run_id: cp.input.replay.fromRunId, from_step: cp.input.replay.fromStep },
        }),
        ...(cp.compaction && { compaction: compactionOut(cp.compaction) }),
        ...(cp.refit?.length && { refit: cp.refit }),
        ...(cp.engineContext && { engine_context: cp.engineContext }),
        ...(links.length && { links }),
        ...(cp.flow && { flow: provenanceOf(cp.flow) }),
        route: routeOf(cp),
        ...(cp.effort && { effort: cp.effort }),
        ...(cp.steered?.length && { steered: cp.steered }),
        ...(cp.frame && { epoch: epochOut(cp.frame) }),
        ...(cp.cacheResets?.length && { cache_resets: cp.cacheResets }),
        // RF1a: what the stuck check did (the Why line), and the tools this thread started without.
        ...((cp.stuck?.notes.length || cp.lean) && {
          efficiency: {
            ...(cp.stuck?.notes.length && { stuck: cp.stuck.notes }),
            ...(cp.lean && { left_out: cp.lean.left_out, saved_tokens: cp.lean.saved_tokens }),
          },
        }),
        ...(error && { error }),
      },
      ...(sent && { sent }),
    });
    await deps.repo.patchThread(cp.input.threadId, {});
    if (cp.answeredBy) await ctx.emit({ type: 'usage', message_id: cp.input.assistantMessageId, usage });
  }

  return {
    async execute(ctx: RunContext): Promise<RunOutcome> {
      const run = ctx.run;
      const cp = structuredClone(run.checkpoint) as TurnCheckpoint;
      const msgId = cp.input.assistantMessageId;
      const cx = turnContext(deps.context, cp.input, run);
      const emit = (e: RunEventInput) => ctx.events.append(run.id, e);
      const deltas = new ScrubbingBatcher(emit, msgId, deps.deltaMs ?? 40);
      // DR1: what has arrived is saved to the message row every few seconds and at each tool step, so a crash keeps it.
      const partial = new PartialSaver({
        parts: () => cp.parts,
        write: (parts, at) =>
          deps.repo.updateMessage(msgId, { parts, provenance: { partial_at: at }, only_streaming: true }),
        ...(deps.partialMs !== undefined && { every: deps.partialMs }),
        onError: (err) => saveHealth.failed(err),
        onRecovered: () => saveHealth.recovered(),
      });
      // CA1: where the next piece of reasoning goes (a new block, or on to the last).
      const reasoningState = { fresh: false };
      // Bookkeeping writes that need not hold up the stream; awaited at the end of each round.
      const pendingWrites: Promise<unknown>[] = [];
      // Roadmap WY1: when the turn began, so each model call records its start as an offset.
      cp.startedAt ??= Date.now();
      const turnStarted = cp.startedAt;
      /** Where retries that worked are noted (provenance.recovered): the model call or a tool. */
      const recorder = (what: Recovered['what'], tool?: string) => (info: RecoveryInfo) => {
        cp.recovered = noteRecovery(
          cp.recovered,
          recoveryOf(
            what,
            what === 'tool'
              ? (tool ?? 'tool')
              : (deps.registry.get(cp.answeredBy ?? '')?.display_name ?? 'model'),
            info,
          ),
        );
      };
      /** Add a finished model call to the answer's usage; returns what it cost. */
      const countCall = (
        model: ModelConfig | undefined,
        modelId: string,
        c: Extract<StreamChunk, { type: 'finish' }>,
        callStarted: number,
      ): number => {
        noteServed(cp, c);
        const now = Date.now();
        const stop = stopOf(c.finishReason);
        return noteCall(cp.usage, {
          model,
          modelId: model?.id ?? modelId,
          usage: c.usage,
          billedUsd: c.costUsd,
          startedMs: callStarted - turnStarted,
          at: callStarted,
          ms: now - callStarted,
          ...(stop && { stop }),
          ...(c.served && { served: { ...c.served, cut_off: c.finishReason === 'length' } }),
          serverTools: c.serverTools,
        });
      };
      // Retrieval, compaction, memory and the model round all read the same
      // history before the first word; nothing in this step changes it.
      let historyRead: ReturnType<typeof deps.repo.messages> | null = null;
      const messages = () => {
        historyRead ??= deps.repo.messages(cp.input.threadId);
        return historyRead;
      };

      // RF1c: did you ask for a retry, a watch or a poll? Then repeating is the task and the stuck check leaves it be.
      let repeatAsked: Promise<boolean> | null = null;
      const asksRepeat = () =>
        (repeatAsked ??= messages()
          .then((all) => {
            const u = all.find((m) => m.id === cp.input.userMessageId);
            const text = (u?.parts ?? []).map((p) => (p.type === 'text' ? p.text : '')).join(' ');
            return wantsRepeat(text);
          })
          .catch(() => false));

      // Reads the first word waits on start now, beside the status write:
      // the history, and (once per turn) the thread and the flow it resolves to.
      void messages().catch(() => undefined);
      const flowLookup =
        deps.flows && !cp.flowChecked
          ? deps.repo.getThread(cp.input.threadId).then(async (thread) => ({
              thread,
              resolved: thread ? await deps.flows?.resolve(thread, cp.input.flowId ?? null) : null,
            }))
          : null;
      flowLookup?.catch(() => undefined);
      await deps.repo.updateMessage(msgId, { status: 'streaming', run_id: run.id });
      // CH7: from here the person may add a note; a flow turn is marked once it is known.
      deps.steer?.begin(cp.input.threadId, msgId, { steerable: !cp.flow });
      // Anything a previous attempt streamed but never checkpointed is
      // discarded; the client redraws from what is actually committed.
      if (cp.parts.length || run.attempt > 0 || cp.waiting) {
        await emit({ type: 'message.snapshot', message_id: msgId, parts: cp.parts });
      }

      // The gate is never told the project folder's path (device-only).
      const gateScope = {
        threadId: cp.input.threadId,
        notebookId: cp.input.notebookId,
        workspaceId: cp.input.workspaceId,
        repoId: cp.input.repoId ?? null,
      };
      const project = await projectFolderOf(deps.projectFolder, cp.input.notebookId, run.id);
      const scope: ToolScope = { ...gateScope, ...(project && { project }) };

      /** Note when a call was made, for its result's duration_ms. */
      const started = (callId: string) => {
        cp.stepStarted = { ...cp.stepStarted, [callId]: Date.now() };
      };

      const settle = async (
        call: QueuedCall,
        result: Extract<Part, { type: 'tool_result' }>,
        guard = true,
        /** What the step shows for itself, when the result's own text is not it (a call answered from a saved result). */
        preview?: string,
      ) => {
        if (guard && !cp.input.replay) await noteToolWork(deps.taskWork, run.id, call, result.ok, log);
        // LB1: the same call failing the same way, again and again, ends the turn out loud.
        if (guard && !cp.input.replay) {
          const text =
            typeof result.result === 'string' ? result.result : JSON.stringify(result.result ?? '');
          const noted = noteResult(
            cp.loop,
            { tool: call.tool, args: call.args, polls: deps.tools.get(call.tool)?.polls === true },
            { ok: result.ok, text, declinedByUser: result.result === 'declined' },
          );
          cp.loop = noted.state;
          if (noted.stop) {
            result = {
              ...result,
              result: `${text}

${noted.stop.forModel}`,
            };
            cp.loopStop = noted.stop.forUser;
            log.warn(
              { run_id: run.id, tool: call.tool, failures: noted.stop.count, call_sig: noted.stop.sig },
              'the same tool call failed repeatedly; the turn is stopped',
            );
          }
          // RF1a: the stuck check. The same kind of failure through different calls gets one redirect;
          // LB1 above stays the backstop for identical calls, and a redirect never stops the turn.
          if (deps.efficiency?.stuck) {
            const spec = deps.tools.get(call.tool);
            const step = await deps.efficiency.stuck
              .step({
                runId: run.id,
                traceId: run.traceId,
                threadId: cp.input.threadId,
                notebookId: cp.input.notebookId,
                modelId: cp.answeredBy ?? cp.chain[0] ?? null,
                state: cp.stuck,
                result: {
                  tool: call.tool,
                  ok: result.ok,
                  text,
                  readOnly: spec?.readOnly === true,
                  polls: spec?.polls === true,
                  declinedByUser: result.result === 'declined' || result.declined_reason !== undefined,
                  // RF1c: identical successful calls and A, B, A, B cycling; unless repeating is the task.
                  callSig: callFingerprint(call.tool, call.args),
                  deliberate: !!cp.input.automation || (await asksRepeat()),
                },
                backstopped: !!noted.stop,
              })
              .catch((err: unknown) => {
                log.warn({ err, run_id: run.id }, 'the stuck check failed; the turn goes on without it');
                return null;
              });
            if (step) {
              cp.stuck = step.state;
              if (step.forModel) {
                const now =
                  typeof result.result === 'string' ? result.result : JSON.stringify(result.result ?? '');
                result = {
                  ...result,
                  result: `${now}

${step.forModel}`,
                };
              }
              if (step.forPerson)
                await emit({
                  type: 'warning',
                  code: step.note?.act === 'told' ? 'efficiency.still_stuck' : 'efficiency.redirect',
                  message: step.forPerson,
                });
            }
          }
        }
        // A re-run answers from the record without running anything: it has no duration of its own.
        const ms = cp.input.replay ? undefined : stepDuration(cp.stepStarted?.[call.callId], Date.now());
        if (cp.stepStarted && call.callId in cp.stepStarted) {
          const { [call.callId]: _done, ...rest } = cp.stepStarted;
          cp.stepStarted = rest;
        }
        cp.parts.push(ms === undefined ? result : { ...result, duration_ms: ms });
        await emit({
          type: 'tool.result',
          call_id: call.callId,
          ok: result.ok && result.declined_reason === undefined,
          preview:
            preview ??
            (result.declined_reason !== undefined
              ? `Declined${result.declined_reason ? `: ${result.declined_reason}` : ''}`
              : resultPreview(result.result)),
          ...(cp.flowToolNodes?.[call.callId] && { node_id: cp.flowToolNodes[call.callId] }),
        });
      };

      /** TX1: the files this turn already read and what each said, oldest first, for read-once. */
      const readsIn = (
        parts: readonly Part[],
        current: string | null,
        from: 'turn' | 'earlier',
      ): EarlierRead[] => {
        const calls = new Map<string, { tool: string; args: unknown; step: number }>();
        const out: EarlierRead[] = [];
        let step = 0;
        for (const p of parts) {
          if (p.type === 'tool_call') calls.set(p.call_id, { tool: p.tool, args: p.args, step: ++step });
          else if (p.type === 'tool_result' && p.ok && p.call_id !== current) {
            const c = calls.get(p.call_id);
            const r = c && fileReadOf(c.tool, c.args, p.result);
            // A read that was itself cut down, or sent as "unchanged", is not one to point at.
            if (c && r && !p.offloaded?.saver && (!p.offloaded || p.offloaded.artifact_id))
              out.push({
                tool: c.tool,
                ...r,
                step: c.step,
                callId: p.call_id,
                artifactId: p.offloaded?.artifact_id ?? null,
                from,
              });
          }
        }
        return out;
      };

      /**
       * TX1: the files read before this call, oldest first. TX1b: the earlier answers of the thread count too,
       * as far back as the context still holds them (the path after a compaction's summary, never a sibling
       * branch), so a read that the summary replaced is read again, not pointed at.
       */
      const earlierReads = async (current: QueuedCall): Promise<EarlierRead[]> => {
        const before: EarlierRead[] = [];
        try {
          const all = await messages();
          const path = pathFor(all, cp.input.userMessageId);
          const skip = cp.compaction?.skipThrough;
          const from = skip ? path.findIndex((m) => m.id === skip) + 1 : 0;
          for (const m of path.slice(from))
            if (m.role === 'assistant') before.push(...readsIn(m.parts, null, 'earlier'));
        } catch {
          // The history could not be read: this turn's own reads still count.
        }
        return [...before, ...readsIn(cp.parts, current.callId, 'turn')];
      };

      /** RL6: what the model is sent in place of a result over the size limit, or undefined to send it whole. */
      const offloadResult = async (call: QueuedCall, result: unknown) => {
        if (!deps.toolResults) return undefined;
        // TX1: with the Saver on, a file read twice is sent once and a noisy result is folded. The full text
        // stays in the same store under a handle. Source tools carry the evidence for citations: never folded.
        const mode: SaverMode = SOURCE_TOOL_NAMES.includes(call.tool)
          ? 'off'
          : ((await deps
              .saverMode?.({ threadId: cp.input.threadId, notebookId: cp.input.notebookId ?? null })
              .catch(() => 'off' as const)) ?? 'off');
        if (mode !== 'off') {
          const same = {
            result,
            mode,
            runId: run.id,
            threadId: cp.input.threadId ?? null,
            notebookId: cp.input.notebookId ?? null,
            callId: call.callId,
            tool: call.tool,
          };
          const once = readOnce(mode, { tool: call.tool, args: call.args, result }, await earlierReads(call));
          if (once)
            return {
              artifact_id: once.artifactId,
              size: once.size,
              summary: once.summary,
              saver: once.saver,
            };
          if (deps.saverBackoff?.isOff(same.threadId, call.tool)) {
            // The model keeps opening this tool's full output, so it is sent whole; the person hears once.
            if (deps.saverBackoff.takeNotice(same.threadId, call.tool))
              await emit({
                type: 'warning',
                code: 'saver.backoff',
                message: `Saver is off for ${call.tool} in this thread: the model kept opening its full output, so it now gets it whole.`,
              });
          } else {
            const folded = await maybeFold(deps.toolResults, same);
            if (folded)
              return {
                artifact_id: folded.artifactId,
                size: folded.size,
                summary: folded.summary,
                saver: folded.saver,
              };
          }
        }
        const limit = (await deps.toolResultLimit?.().catch(() => undefined)) ?? DEFAULT_OFFLOAD_CHARS;
        const o = await maybeOffload(deps.toolResults, {
          result,
          limit,
          runId: run.id,
          threadId: cp.input.threadId ?? null,
          notebookId: cp.input.notebookId ?? null,
          callId: call.callId,
          tool: call.tool,
        });
        return o ? { artifact_id: o.artifactId, size: o.size, summary: o.summary } : undefined;
      };

      /**
       * Run a call that is allowed. Under an approval, what became of it is written on the approval (started,
       * then done or failed, with a small result), so the same call asked again is told from a first try, and
       * the tool gets the approval's idempotency key: a try after a half-run one reuses the first one's.
       */
      // R1: identical calls in this attempt, counted for each step's call key.
      const occurrences = new Occurrences();
      const runTool = async (call: QueuedCall, spec: ToolSpec, under?: ApprovalRecord) => {
        const key = under ? `apr:${under.retry_of ?? under.id}` : `${run.id}:${call.seq}`;
        // R1: the step's call key (run, tool, canonical arguments, occurrence in this attempt): a retry that
        // makes the same call again under another step number never does it twice (runs/callKey.ts).
        const stepCallKey = callKey({
          runId: run.id,
          tool: call.tool,
          args: call.args,
          occurrence: occurrences.next(call.tool, call.args),
        });
        try {
          const stored = await ctx.once(
            call.seq,
            'tool_call',
            { tool: call.tool, args: call.args },
            async () => {
              if (under) await deps.permissions.markRan(under.id, 'started');
              const timeout = AbortSignal.timeout(spec.timeoutMs ?? deps.toolTimeoutMs ?? 60_000);
              const signal = AbortSignal.any([ctx.signal, timeout]);
              const raw = await collectRecoveries(recorder('tool', call.tool), () =>
                spec.execute(call.args, {
                  idempotencyKey: key,
                  signal,
                  scope: SOURCE_TOOL_NAMES.includes(call.tool)
                    ? { ...scope, sources: sourceTurnOf() }
                    : scope,
                  callId: call.callId,
                  runId: run.id,
                }),
              );
              // SC3a: a stored secret, a key shape or a private key in a result is taken out before it enters
              // the context or is saved; the person hears once per run.
              const clean = scrubToolDeep(raw);
              if (clean.hit && noticeOnce(run.id))
                await emit({ type: 'warning', code: 'secret.removed', message: SECRET_NOTICE });
              // SC3a: harm floors count sign-in failures from what came back (permissions/harm.ts).
              deps.gate.observe?.({
                runId: run.id,
                action: spec.action,
                resource: spec.resource(call.args, scope),
                result: clean.value,
              });
              return clean.value;
            },
            // A read can safely run again after a crash; anything else is not
            // repeated without a person (DESIGN.md §5.5). A saved step answers
            // only the call it was saved for.
            // RF1c: so can a call that gives the same result when repeated (spec.idempotent).
            {
              rerunnable: spec.readOnly === true || (spec.idempotent === true && !spec.stateGuard),
              // QF14: a whole-file write runs again only if the file is as it was before the first try.
              ...(spec.stateGuard && {
                guard: spec.stateGuard(call.args, scope),
              }),
              bindInput: true,
              callKey: stepCallKey,
            },
          );
          // NW1: a page has one number in this answer, whichever search found it; set before the result is stored aside.
          const result = numberedWebResult(cp, call.tool, { ok: true, result: stored }).result;
          if (under) await deps.permissions.markRan(under.id, 'done', result);
          if (spec.readOnly !== true)
            cp.lastEffect = { tool: call.tool, hash: hashArgs(call.args, spec.volatileArgs) };
          // RL6: a large result is kept whole for the person and the record, and stored aside for the model.
          const offloaded = await offloadResult(call, result);
          await settle(call, {
            type: 'tool_result',
            call_id: call.callId,
            ok: true,
            result,
            ...(offloaded && { offloaded }),
          });
        } catch (err) {
          if (ctx.signal.aborted) throw err;
          if (err instanceof StepUncertain) {
            log.warn(
              { run_id: run.id, tool: call.tool, seq: call.seq },
              'tool step left unfinished by a restart',
            );
            // TODO(phase-5): offer Run again / Skip in the Cockpit instead of telling the model.
            await settle(call, {
              type: 'tool_result',
              call_id: call.callId,
              ok: false,
              // RF1c: it may or may not have run. Check the state with a read first; ask the person if that cannot tell.
              result: `${err.title}. It may or may not have run, and it was not run again. Check its effect with a read (the file, the listing, the status) and ask for it again only if it did not happen; if you cannot tell, ask the person.`,
            });
            return;
          }
          // The tool ran and failed. (A saved step that belongs to another call never ran anything.)
          if (spec.readOnly !== true && !(err instanceof StepChanged))
            cp.lastEffect = { tool: call.tool, hash: hashArgs(call.args, spec.volatileArgs) };
          if (under && !(err instanceof StepChanged))
            await deps.permissions
              .markRan(under.id, 'failed', { error: (err as Error).message })
              .catch((e: unknown) => log.warn({ err: e }, 'could not note that an approved call failed'));
          await settle(call, {
            type: 'tool_result',
            call_id: call.callId,
            ok: false,
            result: (err as Error).message,
          });
        }
      };

      /**
       * CA3: a call to the mcp_call bridge is the call it names, from here on: the
       * permission check, the approval and the run all see the real tool and its real
       * arguments. The stored call stays as the model made it.
       */
      const bridge = (call: QueuedCall): { call: QueuedCall } | { refused: string } => {
        if (call.tool !== MCP_BRIDGE_NAME) return { call };
        const t = bridgeTarget(call.args);
        if ('error' in t) return { refused: t.error };
        const spec = deps.tools.get(t.name);
        if (!spec) return { refused: `There is no tool called "${t.name}", so nothing was run.` };
        if (spec.source.kind !== 'mcp')
          return {
            refused: `${MCP_BRIDGE_NAME} only reaches tools from connected MCP servers. Call ${t.name} directly.`,
          };
        if (spec.notebookId != null && spec.notebookId !== cp.input.notebookId)
          return { refused: `There is no tool called "${t.name}", so nothing was run.` };
        return { call: { ...call, tool: t.name, args: t.args } };
      };

      /** A tool the epoch declared that is gone now (its server went away): refused, with the reason. */
      const goneReason = async (name: string): Promise<string | null> => {
        const e = cp.frame ? await epochs.get(cp.frame.epochId) : undefined;
        return e && name in e.track.tool_hashes
          ? `The tool "${name}" is not available now: its server has disconnected or been removed, so it was not run. Do not call it again in this conversation; tell the user if you need it.`
          : null;
      };

      /**
       * MC4: the tools this thread has loaded, read from its own load_tools results: the earlier messages on
       * this branch and the parts of the answer being written.
       */
      const loadedNow = async () => {
        const all = await messages();
        const earlier = pathFor(all, cp.input.userMessageId).flatMap((m) => m.parts as never[]);
        return loadedFrom([...earlier, ...(cp.parts as never[])]);
      };

      /**
       * RF1a: the turn is over. An answer still on its way to the stuck check is not wanted; a finished turn teaches
       * lean context what was offered and what was used (a tool loaded or called counts as used).
       */
      const efficiencyEnd = async (finished: boolean) => {
        deps.efficiency?.stuck?.end(run.id);
        deps.toolDemand?.forget(run.id);
        const lean = deps.efficiency?.lean;
        // RF1b: the commands this turn ran are sightings for the project's facts (never fails the turn).
        if (finished && deps.efficiency?.facts && cp.input.notebookId && !cp.flow)
          for (const c of commandsRun(cp.parts))
            await deps.efficiency.facts
              .command({ notebookId: cp.input.notebookId, threadId: cp.input.threadId, ...c })
              .catch((err: unknown) => log.warn({ err }, 'a project fact could not be counted'));
        if (!finished || !lean || !cp.input.notebookId || !cp.frame || cp.flow) return;
        const epoch = await epochs.get(cp.frame.epochId).catch(() => undefined);
        if (!epoch || epoch.model_family.endsWith(':no-tools')) return;
        let offered: string[] = [];
        try {
          offered = (JSON.parse(epoch.tools_json) as ToolDef[]).map((d) => d.name);
        } catch {
          return;
        }
        const used = new Set<string>();
        for (const p of cp.parts)
          if (p.type === 'tool_call') {
            const t = p.tool === MCP_BRIDGE_NAME ? bridgeTarget(p.args) : { name: p.tool };
            if ('name' in t) used.add(t.name);
          }
        for (const l of loadedFrom(cp.parts as never[])) used.add(l.name);
        await lean.foldTurn({
          notebookId: cp.input.notebookId,
          threadId: cp.input.threadId,
          offered,
          used: [...used],
        });
      };

      /** The definitions loaded tools add to the end of the tool list: still there, unchanged, allowed here. */
      const loadedDefs = async (declared: ReadonlySet<string>): Promise<ToolDef[]> => {
        const specs = loadedSpecs(await loadedNow(), (n) => deps.tools.get(n), declared);
        const out: ToolDef[] = [];
        for (const t of specs) {
          if (t.notebookId != null && t.notebookId !== cp.input.notebookId) continue;
          if (deps.toolDemand && !(await deps.toolDemand.visible(t, cp.input.notebookId))) continue;
          out.push(toolsBlock([t], true).defs.find((d) => d.name === t.name) as ToolDef);
        }
        return out;
      };

      /** The index told to the model at the end of the request; empty when every tool is offered. */
      const demandIndexFor = async (onDemand: ToolSpec[], cfg: DemandConfig | undefined): Promise<string> => {
        if (!cfg || !onDemand.length) return '';
        const seen: ToolSpec[] = [];
        for (const t of onDemand)
          if (!deps.toolDemand || (await deps.toolDemand.visible(t, cp.input.notebookId))) seen.push(t);
        return indexText(connectorLines(seen, cfg.index));
      };

      /**
       * A tool the thread loaded that is gone now (removed after it was found), or whose description or schema
       * is not what was loaded: nothing runs, and the model is told what to do. Null when the call may go on.
       */
      const loadedProblem = async (name: string, spec: ToolSpec | undefined): Promise<string | null> => {
        const rec = (await loadedNow()).find((l) => l.name === name);
        if (!rec) return null;
        if (!spec)
          return `The tool "${name}" was removed after you loaded it (its server disconnected or dropped it), so nothing was run. Search again with find_tools to see what is available now.`;
        if (toolHash(spec) !== rec.hash)
          return `The tool "${name}" has changed since you loaded it (its description or arguments are different now), so nothing was run. Call ${LOAD_TOOLS} for it again to get the new version, then try again.`;
        return null;
      };

      /** What the gate is asked about a call, on its real tool and arguments (at the first ask and again before it runs). */
      const gateRequest = (call: QueuedCall, spec: ToolSpec) => ({
        userId: deps.userId,
        principal: PRINCIPAL,
        action: spec.action,
        resource: spec.resource(call.args, scope),
        toolTier: spec.tier,
        destructive: spec.destructive,
        scope: gateScope,
        runId: run.id,
        traceId: run.traceId,
        ...(cp.input.automation && { automation: true }),
        ...(spec.shell && { shell: spec.shell }),
        tool: call.tool,
        args: call.args,
        callId: call.callId,
      });

      /**
       * Act on an answered approval: run the tool, or tell the model it was declined. False when the answer
       * is not for this call (an approval is for the arguments it was given for): nothing was done, and the
       * caller decides and asks again.
       */
      const answer = async (queued: QueuedCall, approval: ApprovalRecord): Promise<boolean> => {
        const b = bridge(queued);
        const call = 'call' in b ? b.call : queued;
        const spec = deps.tools.get(call.tool);
        if (approval.status === 'approved' && spec) {
          if (
            !approvedFor(approval, call.args, {
              volatile: spec.volatileArgs,
              tool: call.tool,
              action: spec.action,
            })
          ) {
            log.warn(
              { run_id: run.id, tool: call.tool, approval_id: approval.id },
              'the call is not the one approved (other arguments, tool or action); it asks again',
            );
            return false;
          }
          // An approval is for one run of one call, and a yes does not keep: one that ran for another step
          // of this run, or sat unused for an hour, is not an answer to this call.
          const decidedAt = approval.decided_at ? Date.parse(approval.decided_at) : Number.NaN;
          const ranElsewhere = approval.ran_status !== null && approval.step_seq !== call.seq;
          const lapsed =
            approval.ran_status === null &&
            Number.isFinite(decidedAt) &&
            (deps.now?.() ?? Date.now()) - decidedAt > APPROVAL_USE_MS;
          if (ranElsewhere || lapsed) {
            log.warn(
              { run_id: run.id, tool: call.tool, approval_id: approval.id, lapsed },
              'the approval is not good for this call any more; it asks again',
            );
            return false;
          }
          // The refusals that can still apply (Core's own API, the scope, a policy or a grant that
          // changed while this waited) are asked again, on the real arguments, before anything runs.
          const refused = await deps.gate.recheck(gateRequest(call, spec));
          if (refused) {
            const why = refusalForModel(refused);
            await settle(call, {
              type: 'tool_result',
              call_id: call.callId,
              ok: false,
              result: why,
              declined_reason: why,
            });
            return true;
          }
          await runTool(call, spec, approval);
          return true;
        }
        const reason =
          approval.status === 'expired'
            ? 'Nobody answered in time'
            : approval.status === 'cancelled'
              ? 'The request was withdrawn'
              : (approval.reason ?? '');
        await settle(call, {
          type: 'tool_result',
          call_id: call.callId,
          ok: false,
          result: 'declined',
          declined_reason: reason,
        });
        return true;
      };

      /** Settle one queued call: done, waiting on a person, or stopped while asking. */
      const handleCall = async (queued: QueuedCall): Promise<'done' | 'waiting' | 'stopped'> => {
        // ---- Phase 5: a re-run never runs a tool; it is answered from the record ----
        if (cp.input.replay) {
          const r = replayedResult(cp.input.replay, cp.replayUsed ?? [], queued);
          if (r.index !== null) cp.replayUsed = [...(cp.replayUsed ?? []), r.index];
          await settle(queued, { type: 'tool_result', call_id: queued.callId, ok: r.ok, result: r.result });
          return 'done';
        }
        // ---- end Phase 5 replay ----
        // MC4: a tool this thread loaded that is gone or has changed since is answered with what to do.
        const reached = queued.tool === MCP_BRIDGE_NAME ? bridgeTarget(queued.args) : { name: queued.tool };
        if ('name' in reached) {
          const issue = await loadedProblem(reached.name, deps.tools.get(reached.name));
          if (issue) {
            await settle(queued, { type: 'tool_result', call_id: queued.callId, ok: false, result: issue });
            return 'done';
          }
        }
        const b = bridge(queued);
        if ('refused' in b) {
          await settle(queued, { type: 'tool_result', call_id: queued.callId, ok: false, result: b.refused });
          return 'done';
        }
        const call = b.call;
        const spec = deps.tools.get(call.tool);
        if (call.tool === LOAD_TOOLS)
          deps.toolDemand?.setLoaded(
            run.id,
            (await loadedNow()).map((l) => l.name),
          );
        // RF1a: find_tools and load_tools also reach the tools this thread started without.
        if ((call.tool === FIND_TOOLS || call.tool === LOAD_TOOLS) && deps.toolDemand) {
          const e = cp.frame ? await epochs.get(cp.frame.epochId) : undefined;
          deps.toolDemand.setLeftOut(run.id, e?.track.left_out ?? []);
        }
        if (!spec) {
          await settle(call, {
            type: 'tool_result',
            call_id: call.callId,
            ok: false,
            result: (await goneReason(call.tool)) ?? `There is no tool called "${call.tool}".`,
          });
          return 'done';
        }
        const decision = await deps.gate.check(gateRequest(call, spec));
        if (decision.outcome === 'allow') {
          if (await holdCall(spec, call, { run: run.id, scope, cp })) return 'waiting'; // DI3: a question that waits
          await runTool(call, spec);
          return 'done';
        }
        if (decision.outcome === 'deny') {
          const why = refusalForModel(decision);
          await settle(call, {
            type: 'tool_result',
            call_id: call.callId,
            ok: false,
            result: why,
            declined_reason: why,
            // SC4: a trim: the step shows "Trimmed before it left" with the kinds (never the text).
            ...(decision.ntk && { need_to_know: decision.ntk }),
          });
          return 'done';
        }
        // AV1: has this exact call (same tool and content) already been approved and run lately? In this turn its
        // saved result answers it and nothing runs again. Otherwise it is asked about as a new question that says
        // so: it ran before, part of it may have run, or it failed. A read is not replayed: it should be fresh.
        const argsHash = hashArgs(call.args, spec.volatileArgs);
        const earlier = spec.readOnly
          ? []
          : (
              await deps.permissions.ranBefore({
                runId: run.id,
                threadId: cp.input.threadId,
                principal: PRINCIPAL,
                tool: call.tool,
                action: spec.action,
                resource: decision.resource,
                argsHash,
                since: new Date((deps.now?.() ?? Date.now()) - REPEAT_WINDOW_MS),
              })
            ).filter((e) => !(e.run_id === run.id && e.step_seq === call.seq));
        // Answered from the saved result only when this call is the last thing that changed anything this turn.
        const justDone = cp.lastEffect?.tool === call.tool && cp.lastEffect.hash === argsHash;
        const saved = justDone
          ? earlier.find((e) => e.run_id === run.id && e.ran_status === 'done' && savedResult(e))
          : undefined;
        if (saved) {
          const kept = savedResult(saved);
          const text = typeof kept?.value === 'string' ? kept.value : JSON.stringify(kept?.value ?? null);
          await deps.permissions.recordDecision({
            userId: deps.userId,
            principal: PRINCIPAL,
            action: spec.action,
            resource: decision.resource,
            tier: decision.tier,
            outcome: 'approved',
            approvalId: saved.id,
            runId: run.id,
            traceId: run.traceId,
          });
          log.info(
            { run_id: run.id, tool: call.tool, approval_id: saved.id },
            'the same approved call came round again; its saved result was returned and nothing ran',
          );
          await settle(
            call,
            { type: 'tool_result', call_id: call.callId, ok: true, result: `${ALREADY_DONE}\n\n${text}` },
            false,
            'Already done. Nothing ran again.',
          );
          return 'done';
        }
        const half = earlier.find((e) => e.ran_status === 'started');
        const failedBefore = earlier.find((e) => e.ran_status === 'failed');
        const note: ApprovalNoteKind | undefined = half
          ? 'partial'
          : failedBefore
            ? 'failed'
            : earlier.length > 0
              ? 'repeat'
              : undefined;
        const retryOf = half ?? failedBefore;
        // Idempotent on (run, call, tool, arguments): a retry after a crash gets the same approval; the same call
        // with other content, or a yes that ran out, is a new question (the store retires the old approval).
        const approval = await deps.permissions.createApproval({
          runId: run.id,
          stepSeq: call.seq,
          threadId: cp.input.threadId,
          callId: call.callId,
          principal: PRINCIPAL,
          tool: call.tool,
          action: spec.action,
          resource: decision.resource,
          args: call.args,
          argsPreview: spec.preview
            ? await spec.preview(call.args, scope).catch(() => argsPreview(call.args))
            : argsPreview(call.args),
          tier: decision.tier,
          suggestions: decision.tier === 'critical' ? [] : decision.suggestions,
          expiresAt: new Date(
            Date.now() +
              ((cp.input.automation ? deps.automationApprovalTtlMs : undefined) ??
                deps.approvalTtlMs ??
                APPROVAL_TTL_MS),
          ).toISOString(),
          argsHash,
          ...(note && { note }),
          ...(retryOf && { retryOf: retryOf.retry_of ?? retryOf.id }),
          // SC34: why a rule asked (taint, need to know, harm intent, a floor), and the kinds of detail found.
          ...(decision.rule && decision.reason && { why: { rule: decision.rule, text: decision.reason } }),
          ...(decision.ntk && { needToKnow: decision.ntk }),
        });
        // Stop was pressed while asking: withdraw the question instead of pausing.
        if (ctx.signal.aborted) {
          await deps.permissions.resolveApproval(approval.id, { status: 'cancelled' });
          return 'stopped';
        }
        // Already answered before a crash: act on that answer instead of asking again.
        if (approval.status !== 'pending') {
          if (!(await answer(call, approval)))
            await settle(call, {
              type: 'tool_result',
              call_id: call.callId,
              ok: false,
              result: 'The approval was not for this call, so nothing was run.',
            });
          return 'done';
        }
        cp.waiting = { approvalId: approval.id, callId: call.callId };
        await emit({
          type: 'approval.required',
          approval_id: approval.id,
          tool: call.tool,
          action: spec.action,
          resource: decision.resource,
          tier: decision.tier,
          call_id: call.callId,
          args_preview: approval.args_preview,
          suggestions: approval.suggestions,
        });
        await deps.bus
          ?.publish({
            type: 'approval.requested',
            approval_id: approval.id,
            run_id: run.id,
            tool: call.tool,
            tier: decision.tier,
          })
          .catch(() => undefined);
        return 'waiting';
      };

      /** The turn's record of looking at sources; a turn from before this existed reads up front only. */
      const sourceTurnOf = (): SourceTurn => {
        if (!cp.sourceTurn) cp.sourceTurn = newSourceTurn('up_front');
        return cp.sourceTurn;
      };

      /** S1: how sources reach this turn, for the model it starts with. */
      const turnMode = async (model: ModelConfig | undefined): Promise<SourcesMode> => {
        const chosen = cp.input.notebookId
          ? await deps.sourcesMode?.(cp.input.notebookId).catch(() => null)
          : null;
        return resolveSourcesMode(chosen, model, model ? deps.registry.tierOf(model) : 'fast');
      };

      /** Once per turn, in a notebook or through links: find the passages this question needs. */
      const retrieve = async (forceUpFront = false) => {
        await retrieveUpFront(forceUpFront);
        // The passages given up front keep their numbers if a tool finds them again; tool passages go on from here.
        const t = cp.sourceTurn;
        if (t) {
          const hits = cp.grounding?.trace.hits ?? [];
          t.base = hits.length;
          t.known = Object.fromEntries(hits.map((h) => [h.chunk_id, h.marker]));
        }
      };

      const retrieveUpFront = async (forceUpFront: boolean) => {
        cp.retrieved = true;
        const notebookId = cp.input.notebookId;
        // Context links, checked against both scopes now (docs/notebooks.md).
        cp.linked = deps.links
          ? await deps.links.forTurn(cp.input.threadId).catch((err: unknown) => {
              log.warn({ err }, 'context links could not be read; answering without them');
              return null;
            })
          : null;
        const linked = cp.linked?.notebooks ?? [];
        // S1: the model looks for itself; nothing is searched for it up front (summaries still go).
        let first: ModelConfig | undefined;
        try {
          first = deps.registry.chain(cp.input.taskClass, cp.input.explicitModel)[0];
        } catch (err) {
          if (!(err instanceof NoRouteError)) throw err;
        }
        const mode = forceUpFront ? 'up_front' : await turnMode(first);
        cp.sourceTurn = newSourceTurn(mode);
        const started = Date.now();
        const all = await messages();
        const questions = historyFor(all, cp.input.userMessageId)
          .filter((m) => m.role === 'user')
          .map((m) => m.content);
        const query = queryFor(questions);
        // RX1: the other stores (memory, other conversations, skills, what has been learned) are asked in every
        // mode, in a notebook or not; the sources only when there is something to search and the model is not to look.
        const others = async () => {
          cp.related = (
            await cx.retrieve({
              query,
              notebookId,
              model: first,
              mentioned: false,
              sources: null,
              signal: ctx.signal,
            })
          ).related;
        };
        if (mode === 'look') return others();
        const retriever = deps.retriever;
        if (!retriever || (!notebookId && !linked.length)) return others();
        // The scope's sources, read now: a source outside it is never searched.
        const scope = notebookId
          ? await deps.scopes?.effective({ notebookId, threadId: cp.input.threadId })
          : undefined;
        const sourceIds = scope ? allowedSources(scope, cp.input.sourceIds) : cp.input.sourceIds;
        // A reader that keeps its data on this computer embeds its query here, never with a hosted model (SR4).
        const readerScope =
          scope ??
          (deps.scopes
            ? await deps.scopes.effective({ threadId: cp.input.threadId }).catch(() => undefined)
            : undefined);
        // A scope that was asked for and could not be read keeps its data here.
        const localOnly = readerScope ? keepsLocal(readerScope) : !!deps.scopes;
        const ownAllowed = !!notebookId && !(scope?.scope.sources && !sourceIds?.length);
        if (!ownAllowed && !linked.length) return others();
        // A notebook with no sources has nothing to search or to say about: skip the
        // search, the "nothing matched" note and the chip (models copied the note into answers).
        if (ownAllowed && !linked.length && notebookId) {
          const n = await deps.notebookSourceCount?.(notebookId).catch(() => null);
          if (n === 0) return others();
        }
        // The notebook's title is only for the answer's wording: read it beside the search.
        const titleRead = notebookId
          ? (deps.notebookTitle?.(notebookId).catch(() => null) ?? Promise.resolve(null))
          : Promise.resolve(null);
        try {
          const limits = await cx.limits(deps.retrievalLimits, first);
          // M11: one source gives at most perSource passages; the compiler fits, orders and numbers them.
          // RX1: the sources are one store of several, each asked within its deadline, fused with the rest.
          const got = await cx.retrieve({
            query,
            notebookId,
            model: first,
            mentioned: !!cp.input.sourceIds?.length,
            signal: ctx.signal,
            sources: {
              limits,
              search: () =>
                searchWithLinks({
                  retriever,
                  workspaceId: cp.input.workspaceId,
                  query,
                  limits,
                  own: ownAllowed && notebookId ? { notebookId, sourceIds } : null,
                  linked,
                  localOnly,
                }),
              meta: { query, notebookId, notebookTitle: (await titleRead) ?? null },
            },
          });
          cp.grounding = got.grounding;
          cp.related = got.related;
          if (got.sourcesError !== undefined) throw got.sourcesError;
        } catch (err) {
          cp.grounding = null;
          cp.retrievalError = {
            code: err instanceof AncileError ? err.code : 'knowledge.failed',
            title: err instanceof AncileError ? err.title : 'The sources could not be searched',
          };
          log.warn({ err }, 'retrieval failed; answering without sources');
        }
        const hits = cp.grounding?.trace.hits ?? [];
        // EV2: what was searched for and what came back, not only how many: the query, where it looked, and each passage's source with its score.
        await emit({
          type: 'retrieval.done',
          chunks: hits.length,
          sources: new Set(hits.map((h) => h.source_id)).size,
          ms: Date.now() - started,
          query: query.slice(0, 300),
          searched: linked.length ? 'links' : cp.input.sourceIds?.length ? 'mentioned' : 'notebook',
          found: hits.slice(0, 24).map((h) => ({
            source_title: h.source_title,
            page: h.page,
            score: Math.round(h.score * 1000) / 1000,
          })),
        });
      };

      /** TX1b: this thread's Saver mode (its own, else its notebook's, else the workspace's); off without the setting. */
      const saverModeNow = async (): Promise<SaverMode> =>
        (await deps
          .saverMode?.({ threadId: cp.input.threadId, notebookId: cp.input.notebookId ?? null })
          .catch(() => 'off' as const)) ?? 'off';

      /** TX1b: the brief-answers rule for this turn's prose; null when Saver is off or the task is evidence. */
      const briefStyle = async () => styleFor(await saverModeNow(), cp.input.taskClass);

      type PackOut = Awaited<ReturnType<NonNullable<ConductorDeps['memory']>['pack']>>;

      /** Memory for the model about to be called; null when there is none or it may not be read. */
      const readPack = async (
        target: ModelConfig | undefined,
        part?: 'pinned' | 'ranked',
      ): Promise<PackOut | null> => {
        if (!deps.memory || !target) return null;
        try {
          const scope = await deps.scopes?.effective({
            notebookId: cp.input.notebookId,
            threadId: cp.input.threadId,
          });
          if (scope && !scope.scope.memory_read) return await cx.kept('memory', scope);
          const all = await messages();
          const query =
            [...historyFor(all, cp.input.userMessageId)].reverse().find((m) => m.role === 'user')?.content ??
            '';
          // TX1b: with Saver on, memory over its budget is offered as an index (memory_open reads a note).
          const mode = await saverModeNow();
          const index =
            mode === 'off' ? undefined : { over: mode === 'max' ? MEMORY_INDEX_OVER_MAX : MEMORY_INDEX_OVER };
          return await deps.memory.pack({
            notebookId: cp.input.notebookId,
            modelId: target.id,
            contextWindow: target.context_window,
            query,
            threadId: cp.input.threadId,
            // M5: a run is the task whose own notes are offered (its task state is keyed the same way).
            taskId: run.id,
            ...(part && { part }),
            ...(index && { index }),
            compile: cx.memory(target, part),
            picked: cx.picked(), // RX1: the lessons the planner chose (absent: by words, as before)
            // Where the scope forbids writing memory, the model is not told that Ancile saves things.
            ...(scope && { memoryWrite: scope.scope.memory_write }),
          });
        } catch (err) {
          log.warn({ err }, 'memory could not be read; answering without it');
          return null;
        }
      };

      /** What the answer records about the memory it was given (provenance.memory). */
      const recordMemory = async (packs: (PackOut | null)[]) => {
        const got = packs.filter((p): p is PackOut => !!p);
        if (!got.length) return;
        const idx = got.find((p) => p.indexed)?.indexed;
        cp.memoryIndex = idx ? { before_tokens: idx.before_tokens, after_tokens: idx.after_tokens } : null;
        const record: MemoryProvenance = {
          files: got.flatMap((p) => p.files),
          tokens: got.reduce((n, p) => n + p.tokens, 0),
          truncated: got.reduce((n, p) => n + p.truncated, 0),
        };
        if (JSON.stringify(record) !== JSON.stringify(cp.memory ?? null)) {
          cp.memory = record;
          await emit({
            type: 'memory.injected',
            files: record.files.map((f) => ({
              path: f.path,
              commit: f.commit,
              entries: f.entries.length,
              tokens: f.tokens,
            })),
            truncated: record.truncated,
          });
        }
      };

      /** The memory pack for the model about to be called, as one block; '' when there is none. */
      const injectMemory = async (target: ModelConfig | undefined): Promise<string> => {
        const pack = await readPack(target);
        await recordMemory([pack]);
        return pack?.text ?? '';
      };

      /** Once per turn: summarise an over-full path, and use any summary that covers it. */
      const compaction = async () => {
        cp.compactionChecked = true;
        if (!deps.branches) return;
        const all = await messages();
        // A flow can answer when no route can (its steps name their own models):
        // an empty route is no reason to fail the turn here.
        let model: ModelConfig | undefined;
        try {
          model = deps.registry.chain(cp.input.taskClass, cp.input.explicitModel)[0];
        } catch (err) {
          if (!(err instanceof NoRouteError)) throw err;
        }
        // HO1: what the request carries besides the turns, counted for real, not guessed at 600 tokens.
        const oh = await requestOverhead({
          promptsDir: deps.promptsDir,
          model,
          specs: declaredTools(deps.tools.list(), {
            notebookId: cp.input.notebookId,
            hasRepos: deps.hasRepos?.() ?? true,
            demand: await deps.toolDemand?.config(),
          }),
          memory: model ? ((await readPack(model))?.tokens ?? 0) : 0,
          instructions: cp.input.instructions,
        });
        const prepared = await prepareTurnContext(
          {
            gateway: deps.gateway,
            registry: deps.registry,
            scopes: deps.scopes,
            promptsDir: deps.promptsDir,
            branches: deps.branches,
            ...(deps.compactionState && { taskState: deps.compactionState }),
          },
          {
            threadId: cp.input.threadId,
            messages: all,
            userMessageId: cp.input.userMessageId,
            runId: run.id,
            model,
            system: oh.system,
            memory: oh.memory,
            tools: oh.tools,
            retrieval: cp.grounding?.block ? approxTokens(cp.grounding.block) : 0,
            signal: ctx.signal,
            watch: contextWatch(deps.switches),
            // RF1b: a private notebook summarises with local models only; planned compaction follows its switch.
            local: deps.scopes
              ? await deps.scopes
                  .effective({ notebookId: cp.input.notebookId, threadId: cp.input.threadId })
                  .then((sc) => keepsLocal(sc))
                  .catch(() => true)
              : false,
            planned: {
              on: deps.efficiency?.plannedCompaction
                ? await deps.efficiency.plannedCompaction().catch(() => true)
                : !!deps.efficiency,
            },
            // RF1c: earlier turns looked up by snapshot (efficiency/history.ts), on its own switch.
            history: {
              on: deps.efficiency?.historyRecall
                ? await deps.efficiency.historyRecall().catch(() => true)
                : !!deps.efficiency,
            },
          },
        );
        if (prepared.provenance?.planned)
          log.info(
            { thread_id: cp.input.threadId, pruned_tokens: prepared.provenance.pruned_tokens },
            'planned compaction',
          );
        cp.compaction =
          prepared.provenance && prepared.skipThrough
            ? { ...prepared.provenance, note: prepared.note, skipThrough: prepared.skipThrough }
            : null;
        // RF1c: earlier turns found again for this message ride with the turn's own context, not the cached note.
        cp.recallBlock = prepared.recall ?? '';
      };

      // ---- Flows (Phase 5b): what a flow needs from this turn ----
      /** One model call for a flow node: streamed, costed, fallbacks recorded. */
      const flowCall = async (
        chain: ModelConfig[],
        req: ModelRequest,
        onDelta: (channel: 'text' | 'reasoning', delta: string) => void,
        opts: { computeWaitMs?: number },
      ): Promise<ModelCallResult> => {
        const out: ModelCallResult = {
          text: '',
          reasoning: '',
          modelId: chain[0]?.id ?? '',
          tokensIn: 0,
          tokensOut: 0,
          costUsd: 0,
        };
        let current: ModelConfig | undefined = chain[0];
        let callStarted = Date.now();
        // A stop mid-call leaves this to be estimated (settleUnreported), as for a plain round.
        const open = {
          inTokens: approxTokens(
            [req.system ?? '', ...req.messages.map((m) => m.content), JSON.stringify(req.tools ?? [])].join(
              ' ',
            ),
          ),
          outChars: 0,
          modelId: chain[0]?.id ?? '',
          startedAt: callStarted,
        };
        cp.roundOpen = open;
        for await (const ev of watched(
          deps.gateway.stream(chain, req, ctx.signal, { ...opts, purpose: 'chat' }),
          recorder('model'),
        )) {
          if (ev.type === 'model') {
            current = deps.registry.get(ev.modelId);
            out.modelId = ev.modelId;
            open.modelId = ev.modelId;
          } else if (ev.type === 'fallback') {
            cp.attempts.push({ model: ev.from, reason: ev.reason, detail: ev.detail });
            await emit({
              type: 'fallback',
              from_model: ev.from,
              to_model: ev.to,
              reason: ev.reason,
              detail: ev.detail,
            });
          } else if (ev.type === 'compute_waiting') {
            await emit({
              type: 'compute.waiting',
              node_id: ev.nodeId ?? ev.modelId,
              eta_s: ev.etaS,
              can_use_cloud: ev.canUseCloud,
              model_id: ev.modelId,
              detail: ev.detail,
            });
          } else if (ev.type === 'chunk') {
            const c = ev.chunk;
            if (c.type === 'text') {
              out.text += c.delta;
              open.outChars += c.delta.length;
              onDelta('text', c.delta);
            } else if (c.type === 'reasoning') {
              out.reasoning += c.delta;
              open.outChars += c.delta.length;
              if (c.delta) onDelta('reasoning', c.delta);
            } else if (c.type === 'tool_call') {
              out.toolCalls = [...(out.toolCalls ?? []), { callId: c.callId, tool: c.tool, args: c.args }];
            } else if (c.type === 'finish') {
              if (cp.roundOpen === open) cp.roundOpen = null;
              const spent = countCall(current, out.modelId, c, callStarted);
              callStarted = Date.now();
              out.tokensIn += c.usage.inputTokens;
              out.tokensOut += c.usage.outputTokens;
              out.costUsd += spent;
            }
          }
        }
        // A stop ends the stream quietly: keep the call open so its cost is estimated, not lost.
        if (cp.roundOpen === open && !ctx.signal.aborted) cp.roundOpen = null;
        return out;
      };

      /** A Tool node: through the permission gate, pausing for a person like any tool call. */
      const flowTool = async (key: string, tool: string, args: unknown, nodeId?: string) => {
        const callId = `flow-${key}`;
        if (nodeId) cp.flowToolNodes = { ...(cp.flowToolNodes ?? {}), [callId]: nodeId };
        const settled = () => {
          const r = cp.parts.find((p) => p.type === 'tool_result' && p.call_id === callId);
          if (r?.type !== 'tool_result') return null;
          const output =
            r.declined_reason !== undefined
              ? `Declined${r.declined_reason ? `: ${r.declined_reason}` : ''}`
              : typeof r.result === 'string'
                ? r.result
                : JSON.stringify(r.result);
          return { status: 'done' as const, value: { ok: r.ok && r.declined_reason === undefined, output } };
        };
        const done = settled();
        if (done) return done;
        if (!cp.parts.some((p) => p.type === 'tool_call' && p.call_id === callId)) {
          cp.parts.push({ type: 'tool_call', call_id: callId, tool, args });
          started(callId);
          await emit({
            type: 'tool.call',
            call_id: callId,
            tool,
            args_preview: argsPreview(args),
            tier: deps.tools.get(tool)?.tier ?? 'gated',
            ...(nodeId && { node_id: nodeId }),
            title: stepTitle(tool, args),
          });
        }
        // The same step number every time this call is reached, so a restart replays it, never repeats it.
        const seq = cp.flowToolSeq?.[callId] ?? cp.nextSeq++;
        cp.flowToolSeq = { ...(cp.flowToolSeq ?? {}), [callId]: seq };
        const call: QueuedCall = { callId, tool, args, seq };
        const r = await handleCall(call);
        if (r === 'waiting') {
          cp.queue.push(call);
          return { status: 'waiting' as const };
        }
        return (
          settled() ?? { status: 'done' as const, value: { ok: false, output: 'The tool was stopped.' } }
        );
      };

      /** A Human node: a question to you, answered from the approval dialog. */
      const flowAsk = async (key: string, question: string, context: string, autoDefault?: string) => {
        const callId = `flow-ask-${key}`;
        // AZ1: in Auto nothing waits for a click: the node gets the safe answer and the flow goes on (autoHuman.ts).
        const settled = await settleHumanNode(deps, {
          threadId: cp.input.threadId,
          notebookId: cp.input.notebookId,
          runId: run.id,
          traceId: run.traceId,
          principal: PRINCIPAL,
          ...(autoDefault !== undefined && { autoDefault }),
        });
        if (settled) return settled;
        const approval = await deps.permissions.createApproval({
          runId: run.id,
          stepSeq: cp.nextSeq++,
          threadId: cp.input.threadId,
          callId,
          principal: PRINCIPAL,
          tool: 'flow.ask',
          action: 'flow.ask',
          resource: question.slice(0, 200),
          args: { question, context },
          argsPreview: { question, context: context.slice(0, 2_000) },
          tier: 'gated',
          suggestions: [],
          expiresAt: new Date(Date.now() + (deps.approvalTtlMs ?? APPROVAL_TTL_MS)).toISOString(),
        });
        if (approval.status === 'pending') {
          cp.waiting = { approvalId: approval.id, callId };
          await emit({
            type: 'approval.required',
            approval_id: approval.id,
            tool: 'flow.ask',
            action: 'flow.ask',
            resource: question.slice(0, 200),
            tier: 'gated',
            call_id: callId,
            args_preview: approval.args_preview,
            suggestions: [],
          });
          await deps.bus
            ?.publish({
              type: 'approval.requested',
              approval_id: approval.id,
              run_id: run.id,
              tool: 'flow.ask',
              tier: 'gated',
            })
            .catch(() => undefined);
          return { status: 'waiting' as const };
        }
        if (approval.status !== 'approved' && approval.status !== 'denied' && !approval.reason?.trim())
          return { status: 'expired' as const };
        const answer = approval.reason?.trim() || (approval.status === 'approved' ? 'Yes, go ahead.' : 'No.');
        return { status: 'done' as const, value: answer };
      };

      const runFlowTurn = async (): Promise<'done' | 'waiting'> => {
        const flows = deps.flows as FlowsService;
        const state = cp.flow as FlowState;
        const thread = await deps.repo.getThread(cp.input.threadId);
        const all = await deps.repo.messages(cp.input.threadId);
        const user = all.find((m) => m.id === cp.input.userMessageId);
        const byId = new Map(asTree(all).map((m) => [m.id, m] as const));
        const depth = ancestorPath(byId, cp.input.userMessageId).length;
        const notebookTitle = cp.input.notebookId
          ? ((await deps.notebookTitle?.(cp.input.notebookId).catch(() => null)) ?? null)
          : null;
        const rt = makeTurnRuntime({
          flows,
          input: {
            text: user ? textOf(user.parts) : '',
            threadId: cp.input.threadId,
            notebookId: cp.input.notebookId,
            notebookTitle,
            workspaceId: cp.input.workspaceId,
            messageId: msgId,
            userMessageId: cp.input.userMessageId,
            hasAttachment: !!user?.parts.some((p) => p.type === 'file' || p.type === 'image'),
            branchDepth: depth,
          },
          signal: ctx.signal,
          messages: () => deps.repo.messages(cp.input.threadId),
          compaction: cp.compaction
            ? { skipThrough: cp.compaction.skipThrough, summary: cp.compaction.note }
            : null,
          groundingBlock: [
            cp.grounding?.block ?? '',
            summariesBlock(cp.linked?.summaries ?? []),
            cp.recallBlock ?? '',
          ]
            .filter(Boolean)
            .join('\n\n'),
          // RX1 step 2: each step's model is given its own slice of what retrieval found (same passages, same numbers).
          groundingFor: async (model) =>
            (await cx.slice(model))?.block(
              summariesBlock(cp.linked?.summaries ?? []),
              cp.recallBlock ?? '',
            ) ?? null,
          ...(cp.input.sourceIds?.length && { mentionedSources: cp.input.sourceIds }),
          memory: injectMemory,
          // QF15d: a step starts as the plain chat does (read only; see turnHooks.ts).
          thread: (model) => flowThreadStart(deps.repo, epochs, all, cp, model),

          // Scopes and context links hold inside a flow too, read again before every step.
          ...(deps.scopes && {
            scope: () =>
              (deps.scopes as ScopeResolver).effective({
                notebookId: cp.input.notebookId,
                threadId: cp.input.threadId,
              }),
          }),
          ...(deps.links && {
            linked: async () =>
              (await (deps.links as NonNullable<typeof deps.links>).forTurn(cp.input.threadId)).notebooks,
          }),
          emit: (e) => emit(e),
          call: flowCall,
          tool: flowTool,
          toolDefs: (names) =>
            deps.tools
              .list()
              .filter((t) => names.includes(t.name))
              .map((t) => ({
                name: t.name,
                description: t.description,
                inputSchema: t.inputSchema as Record<string, unknown>,
              })),
          ask: flowAsk,
          speak: (d) => {
            appendText(cp.parts, 'text', d);
            deltas.push('text.delta', d);
            partial.touch();
          },
          setAnswer: async (answer) => {
            await deltas.flush();
            cp.parts = [
              ...cp.parts.filter((p) => p.type !== 'text' && p.type !== 'reasoning'),
              { type: 'text', text: answer },
            ];
            await emit({ type: 'message.snapshot', message_id: msgId, parts: cp.parts });
          },
          save: () => ctx.checkpoint(cp),
          // A thread's step overrides apply only to the flow they were made for.
          ...(thread?.settings.flow_overrides &&
            thread.settings.flow_overrides_flow === state.flow.id && {
              overrides: thread.settings.flow_overrides,
            }),
        });
        // Who answered is noted even when the turn is stopped or fails part-way: the steps that
        // finished (and their cost) belong on the receipt, not lost with the interrupted one.
        const noteAnswerers = async () => {
          const models = state.steps.map((s) => s.model_id).filter((m): m is string => !!m);
          cp.chain = [...new Set(models)];
          const by = models.at(-1) ?? null;
          if (by && cp.answeredBy !== by) {
            cp.answeredBy = by;
            await emit({
              type: 'model',
              message_id: msgId,
              model_id: by,
              display_name: deps.registry.get(by)?.display_name ?? by,
            });
          }
        };
        let outcome: Awaited<ReturnType<typeof executeFlow>>;
        try {
          outcome = await executeFlow(state, withFlow(rt, state, flows.deps.store, cp.input.threadId));
        } catch (err) {
          await deltas.flush().catch(() => undefined);
          // A call in flight when the turn stopped has no step yet: it still paid.
          if (!cp.answeredBy && cp.roundOpen?.modelId) cp.answeredBy = cp.roundOpen.modelId;
          await noteAnswerers().catch(() => undefined);
          throw err;
        }
        await deltas.flush();
        await noteAnswerers();
        return outcome.kind;
      };
      // ---- end Flows ----

      type EngineOut = Awaited<ReturnType<EngineContextHook>> | null;

      /** Engines: a mixed thread's context fitted for this model, and the thread's instructions. */
      const callEngine = (
        chain: ModelConfig[],
        all: MessageRecord[],
        fixedTokens: number,
      ): Promise<EngineOut> =>
        deps.engineContext
          ? deps
              .engineContext({
                threadId: cp.input.threadId,
                notebookId: cp.input.notebookId,
                messages: all,
                userMessageId: cp.input.userMessageId,
                model: chain[0],
                compaction: cp.compaction
                  ? {
                      summaryId: cp.compaction.summary_id,
                      skipThrough: cp.compaction.skipThrough,
                      note: cp.compaction.note,
                    }
                  : null,
                fixedTokens,
              })
              .catch((err: unknown) => {
                log.warn({ err }, 'engine context could not be assembled; using the plain path');
                return null;
              })
          : Promise.resolve(null);

      /** S2: the sources marked Always include, read within the thread's scope; a failure goes without them. */
      const alwaysOf = async (): Promise<string> =>
        [await sourcesAlways(), projectFolderLine(project, cp.input.threadId)].filter(Boolean).join('\n\n');

      const sourcesAlways = async (): Promise<string> =>
        cp.input.notebookId && deps.alwaysInclude
          ? await deps
              .alwaysInclude({ notebookId: cp.input.notebookId, threadId: cp.input.threadId })
              .catch((err: unknown) => {
                log.warn({ err }, 'always included sources could not be read; going without them');
                return '';
              })
          : '';

      /** This turn's passages and linked summaries, or the note that there were none. */
      const sourcesText = async (): Promise<string> =>
        [
          cp.grounding?.block ||
            (cp.grounding && cp.input.notebookId
              ? emptyNote((await deps.notebookTitle?.(cp.input.notebookId).catch(() => null)) ?? null)
              : ''),
          summariesBlock(cp.linked?.summaries ?? []),
          lookNote(cp.sourceTurn?.mode ?? 'up_front', !!cp.grounding?.block),
        ]
          .filter(Boolean)
          .join('\n\n');

      /** The default effort and thinking for a thread that chose none; null when unread (the model keeps its own). */
      const globalDefaults = async (): Promise<ModelDefaults | null> =>
        deps.modelDefaults
          ? deps.modelDefaults().catch((err: unknown) => {
              log.warn({ err }, 'the default effort and thinking could not be read; the model keeps its own');
              return null;
            })
          : null;

      /** HO2c: is a critical handover waiting for the person? Tools stay off until they confirm. */
      const holdTools = async (): Promise<boolean> => {
        if (!deps.handoverHold) return false;
        try {
          return await deps.handoverHold({
            threadId: cp.input.threadId,
            headId: cp.input.userMessageId,
            runId: run.id,
          });
        } catch (err) {
          log.warn({ err }, 'the handover state could not be read; the turn goes on as usual');
          return false;
        }
      };

      /** HO2b: this thread's task state for the model about to be called; '' when it has none or may not be read. */
      const taskStateText = async (target: ModelConfig | undefined): Promise<string> => {
        const held = await holdTools();
        const restate = held ? CRITICAL_HANDOVER_INSTRUCTION : '';
        const withRestate = (t: string) => (restate ? (t ? `${t}\n\n${restate}` : restate) : t);
        if (!deps.taskState) return withRestate('');
        try {
          const scope = await deps.scopes
            ?.effective({ notebookId: cp.input.notebookId, threadId: cp.input.threadId })
            .catch(() => undefined);
          const text = await deps.taskState({
            threadId: cp.input.threadId,
            headId: cp.input.userMessageId,
            runId: run.id,
            local: target ? isLocalModel(target) : false,
            cloudOk: scope ? !keepsLocal(scope) : true,
          });
          return withRestate(text ?? '');
        } catch (err) {
          log.warn({ err }, 'the task state could not be read; answering without it');
          return withRestate('');
        }
      };

      /**
       * CA2 and CA3, once per turn before the first model round: find the epoch this
       * branch is in (or start one, for a reason on the closed list), and build the
       * context that goes in front of the newest question. What is frozen (system
       * prompt, tools, pinned memory) comes from the epoch; what varies is in the block.
       * Returns the engine's context when it had to be read to freeze the instructions.
       */
      const openFrame = async (
        chain: ModelConfig[],
        all: MessageRecord[],
        specs: ToolSpec[],
        withTools: boolean,
        sentMap: ReadonlyMap<string, SentForm>,
        demandIndex: string,
      ): Promise<EngineOut> => {
        const model0 = chain[0];
        const family = model0?.family ?? 'unknown';
        const endCtx = (await deps.endContext?.(family)) ?? true;
        const lane = `${family}${withTools ? '' : ':no-tools'}${endCtx ? '' : ':legacy'}`;
        const thread = await deps.repo.getThread(cp.input.threadId);
        // The thread's own choice wins, on or off; a thread that never chose follows the default for all threads.
        const own = (thread?.settings as { thinking?: unknown } | undefined)?.thinking;
        const thinking = typeof own === 'boolean' ? own : ((await globalDefaults())?.thinking ?? false);
        // The epoch of the latest answer on this branch.
        let prev: EpochRecord | undefined;
        const path = pathFor(all, cp.input.userMessageId);
        for (let i = path.length - 1; i >= 0 && !prev; i--) {
          const id = sentMap.get((path[i] as MessageRecord).id)?.epoch_id;
          if (id) prev = await epochs.get(id);
        }
        const now = (deps.now ?? Date.now)();
        const sources = await sourcesText();
        // S2: the sources marked Always include, read within the thread's scope; a failure goes without them.
        const always = await alwaysOf();
        // S1: the source tools are declared only where the thread has a source it may read. An epoch keeps what it
        // declared (its tools block must not move); a new epoch decides afresh, so a first source added mid-epoch
        // joins at the next one and the up-front path covers it until then.
        const noSources = (l: ToolSpec[]) => l.filter((t) => !SOURCE_TOOL_NAMES.includes(t.name));
        const liveHas = deps.hasSources
          ? await deps
              .hasSources({ notebookId: cp.input.notebookId, threadId: cp.input.threadId })
              .catch(() => true)
          : true;
        const prevHas = prev ? SOURCE_TOOLS.list in prev.track.tool_hashes : liveHas;
        // RF1a: lean context. A thread's first epoch starts without the tools its notebook leaves out (find_tools
        // still finds them); a later epoch keeps the thread's own list, so its tools block never moves for this.
        let leftOut: string[] = prev?.track.left_out ?? [];
        const firstAnswer = !path.some((m) => m.role === 'assistant' && m.id !== cp.input.assistantMessageId);
        const finder = [deps.tools.get(FIND_TOOLS), deps.tools.get(LOAD_TOOLS)].filter(
          (t): t is ToolSpec => !!t,
        );
        if (
          !prev &&
          firstAnswer &&
          withTools &&
          cp.input.notebookId &&
          deps.efficiency?.lean &&
          finder.length === 2
        )
          leftOut = (
            await deps.efficiency.lean.forNewThread({
              notebookId: cp.input.notebookId,
              threadId: cp.input.threadId,
              specs: specs.filter((t) => !isDemandTool(t)),
            })
          ).leftOut;
        const offered = leftOut.length
          ? [
              ...specs.filter((t) => !leftOut.includes(t.name)),
              ...finder.filter((f) => !specs.some((t) => t.name === f.name)),
            ]
          : specs;
        cp.lean = leftOut.length
          ? {
              left_out: leftOut,
              saved_tokens: specs
                .filter((t) => leftOut.includes(t.name))
                .reduce((n, t) => n + toolTokens(t), 0),
            }
          : null;
        const carried = prevHas ? offered : noSources(offered);
        const toolsNow = toolsBlock(liveHas ? offered : noSources(offered), withTools);
        const compactionId = cp.compaction?.summary_id ?? null;

        let base = '';
        let pinned: PackOut | null = null;
        let ranked: PackOut | null = null;
        let engine: EngineOut = null;
        if (endCtx) {
          [base, pinned, ranked] = await Promise.all([
            systemPrompt({
              promptsDir: deps.promptsDir,
              model: model0,
              tools: withTools,
              dated: false,
              brief: await briefStyle(),
            }),
            readPack(model0, 'pinned'),
            readPack(model0, 'ranked'),
          ]);
          engine = await callEngine(
            chain,
            all,
            approxTokens(
              [base, pinned?.text ?? '', ranked?.text ?? '', sources, cp.input.instructions ?? ''].join('\n'),
            ),
          );
        }
        const fresh = endCtx
          ? frozenSystem({
              base,
              always,
              memory: pinned?.text ?? '',
              instructions: engine?.instructions ?? '',
            })
          : '';
        const reason = epochReason(
          {
            prev,
            lane,
            thinking,
            specs: carried,
            compactionId,
            now,
            ttlMs: cacheTtlMs(model0?.provider ?? ''),
            // Something frozen would read differently if it were frozen now.
            frozenIsStale:
              !!prev && (toolsNow.hash !== prev.tools_hash || (endCtx && fresh !== prev.system_text)),
          },
          withTools,
        );
        if (reason === 'tools_changed' && prev) warnToolsChanged(prev, carried, cp.input.threadId);

        const at = new Date(now).toISOString();
        let epoch: EpochRecord;
        if (reason || !prev) {
          const files = pinned?.files ?? [];
          const snapshot = Object.fromEntries(files.map((f) => [f.path, f.commit]));
          const commit = files.find((f) => f.commit)?.commit;
          epoch = {
            id: `${ID_PREFIX.epoch}_${ulid()}`,
            thread_id: cp.input.threadId,
            reason: reason ?? 'new_thread',
            model_family: lane,
            thinking,
            system_text: fresh,
            tools_json: toolsNow.json,
            tools_hash: toolsNow.hash,
            memory_commit: commit ? shortSha(commit) : null,
            memory_text: pinned?.text ?? '',
            instructions: engine?.instructions ?? '',
            display_name: model0?.display_name ?? '',
            compaction_id: compactionId,
            track: newTrack({
              snapshot,
              sent: snapshot,
              instructions_sent: engine?.instructions ?? '',
              tool_hashes: toolsNow.hashes,
              always_sent: always,
              ...(leftOut.length && { left_out: leftOut }),
            }),
            started_at: at,
            last_used_at: at,
          };
          await epochs.create(epoch);
          logEpochStart(epoch);
        } else epoch = prev;
        const started = epoch !== prev;

        // What the model has not been told yet goes at the end, and is remembered as told.
        const track = structuredClone(epoch.track);
        let memoryUpdate: { text: string; commits: string[] } | null = null;
        let instructionsUpdate = '';
        let alwaysUpdate = '';
        let note = '';
        if (endCtx) {
          if (!started) {
            // S2: the marked sources are not what the epoch froze: tell the model, once, as memory is told.
            if (always !== (track.always_sent ?? '')) {
              alwaysUpdate = always || 'No sources are marked Always include now.';
              track.always_sent = always;
            }
            const cur = Object.fromEntries((pinned?.files ?? []).map((f) => [f.path, f.commit]));
            const changed = Object.keys(cur).filter((k) => track.sent[k] !== cur[k]);
            if (changed.length) {
              memoryUpdate = {
                text: pinned?.text || '(No pinned notes remain.)',
                commits: [...new Set(changed.map((k) => shortSha(cur[k] as string)))],
              };
              track.sent = cur;
            }
            const instructions = engine?.instructions ?? '';
            if (instructions !== track.instructions_sent) {
              instructionsUpdate = instructions || 'No instructions are set now.';
              track.instructions_sent = instructions;
            }
          }
          if (engine?.history) note = engine.note;
          else if (cp.compaction && cp.compaction.summary_id !== track.summary_sent) {
            note = cp.compaction.note;
            track.summary_sent = cp.compaction.summary_id;
          }
        }
        // MC4: the index of on-demand connectors is told once per epoch, and again when it changes.
        let toolIndex = '';
        if (endCtx && withTools && demandIndex) {
          const seen = createHash('sha256').update(demandIndex).digest('hex');
          if (started || track.tools_index_sent !== seen) {
            toolIndex = demandIndex;
            track.tools_index_sent = seen;
          }
        }
        await epochs.patch(epoch.id, { last_used_at: at, track });
        if (endCtx) await recordMemory([pinned, ranked]);
        // HO2b: the task state rides in the end-of-request block with the other things that vary, never in the
        // system prompt, so the cached start of the request and the epochs do not move when it changes.
        const taskText = endCtx ? await cx.task(await taskStateText(model0)) : '';

        const block = endCtx
          ? contextBlock({
              date: at.slice(0, 10),
              memoryUpdate,
              memoryRanked: ranked?.text ?? '',
              instructionsUpdate,
              note,
              ...(taskText && { taskState: taskText }),
              mail: await cx.mail(), // AM1: what other threads left for this one, read once at this turn boundary
              answerInstructions: cp.input.instructions ?? '',
              ...(toolIndex && { toolIndex }),
              bridged: withTools ? toolDrift(epoch, carried).bridged : [],
              sources,
              alwaysUpdate,
              related: cp.related ?? '', // RX1: other conversations, skills and what has been learned
            })
          : [sources, cp.related ?? ''].filter(Boolean).join('\n\n');
        cp.frame = {
          epochId: epoch.id,
          reason: epoch.reason,
          started,
          endContext: endCtx,
          lane,
          toolsHash: epoch.tools_hash,
          memoryCommit: epoch.memory_commit,
          block,
        };
        pendingWrites.push(
          deps.repo
            .updateMessage(msgId, { epoch_id: epoch.id })
            .catch((err) => log.warn({ err }, 'could not record the epoch of this answer')),
        );
        return engine;
      };

      const modelRound = async () => {
        // A later round follows tool calls: read again so nothing is stale.
        if (cp.rounds > 0) historyRead = null;
        const all = await messages();
        let chain: ModelConfig[];
        try {
          // FB1: through the fabric. A private notebook keeps to its own machines; your payment order,
          // your limits and the ladder apply; an all-out choice of wait or ask stops here in your words.
          const keepLocal = deps.scopes
            ? await deps.scopes
                .effective({ notebookId: cp.input.notebookId, threadId: cp.input.threadId })
                .then((sc) => keepsLocal(sc))
                .catch(() => true) // cannot tell: private
            : false;
          const route = fabricRoute(deps.registry, cp.input.taskClass, cp.input.explicitModel, {
            ...turnNeeds(all),
            ...(keepLocal && { local: true }),
            interactive: true,
            // PV2a: an automation's turn is work nobody watches: a plan whose terms allow only interactive use is left out.
            ...(cp.input.automation && { unattended: true }),
          });
          chain = route.chain;
          // Each source change the fabric made is said once in the thread, never silently. The next
          // round's model reads the same task state (HO2), so the run carries on where it was.
          // TODO(phase-5): PS1 asks approvals again after a mid-run source change; Auto mode's run cache
          // (permissions/auto) keeps its verdicts for the run today, and SC7 owns that cache.
          for (const seam of route.seams) {
            const said = cp.parts.some(
              (p) => p.type === 'seam' && p.from_source === seam.from_source && p.cause === seam.cause,
            );
            if (said || !chain[0]) continue;
            // PV2a: plan first; the first time a plan hands over to a source that bills per use, the thread
            // says so once (never again in this thread for that plan), before the billed call is made.
            const billed =
              seam.billed &&
              !billedSaid(cp.parts, seam.from_source) &&
              !all.some((m) => billedSaid(m.parts, seam.from_source))
                ? billedNoteWords(
                    fabricNames(deps.registry).nameOf(seam.from_source),
                    seam.to_source ? fabricNames(deps.registry).nameOf(seam.to_source) : 'a key',
                  )
                : null;
            cp.parts.push(fabricSeam(seam, route.head ?? seam.from_source, chain[0].id, billed));
            await emit({ type: 'message.snapshot', message_id: msgId, parts: cp.parts });
          }
        } catch (err) {
          // The thread's model runs on a GPU node that is stopped (its models are not
          // offered while it is): say that, with Start node, not "No model is ready".
          const asked = cp.input.explicitModel ?? cp.input.threadModelUnready ?? null;
          if (err instanceof NoRouteError && asked?.startsWith('node/')) throw nodeStopped(asked);
          throw err;
        }
        cp.chain = chain.map((m) => m.id);
        // CA3: the tools are one epoch's canonical superset for this notebook, whatever
        // the permissions say; a model without the tools capability is offered none.
        // HO2c: a critical handover waiting for the person offers no tools, whatever the model can do.
        const withTools = !!chain[0]?.capabilities.includes('tools') && !(await holdTools());
        // S1: a model that cannot call tools (a different first model than retrieval assumed) gets its sources up front.
        if (cp.sourceTurn && cp.sourceTurn.mode !== 'up_front' && !withTools) {
          const wasLook = cp.sourceTurn.mode === 'look';
          if (wasLook) await retrieve(true);
          else cp.sourceTurn.mode = 'up_front';
        }
        const inScope = toolsInScope(deps.tools.list(), cp.input.notebookId);
        const demandCfg = withTools ? await deps.toolDemand?.config() : undefined;
        // NW1: Web search is Off for this thread: its web tools are not offered (read once, when the epoch's tools are chosen)
        const webOff = !cp.frame && (await webIsOff(cp.input));
        const offer = offerSplit(inScope, { hasRepos: deps.hasRepos?.() ?? true, demand: demandCfg, webOff });
        const specs = offer.offered;
        // MC4: what the model may find, one line per connector; a private notebook lists only what it may use.
        const demandIndex = await demandIndexFor(offer.split?.onDemand ?? [], demandCfg);
        // CA4: what earlier messages were sent as, and the epochs answers were written in.
        const sentMap = await deps.repo.sentForms(pathFor(all, cp.input.userMessageId).map((m) => m.id));
        if (cp.frame && !(await epochs.get(cp.frame.epochId))) cp.frame = null;
        const opened = cp.frame ? null : await openFrame(chain, all, specs, withTools, sentMap, demandIndex);
        const frame = cp.frame as TurnFrame;
        const epoch = (await epochs.get(frame.epochId)) as EpochRecord;
        const declaredDefs = withTools ? (JSON.parse(epoch.tools_json) as ToolDef[]) : [];
        // MC4: tools this thread loaded join the end of the list; the epoch's block above them is unchanged.
        const tools = withTools
          ? [...declaredDefs, ...(await loadedDefs(new Set(declaredDefs.map((d) => d.name))))]
          : [];
        let system: string;
        let engine: EngineOut;
        if (frame.endContext) {
          system = epoch.system_text;
          engine =
            opened ?? (await callEngine(chain, all, approxTokens(`${epoch.system_text}\n${frame.block}`)));
        } else {
          // The family's switch is off: everything that varies is in the system prompt, as before.
          const [base, memory] = await Promise.all([
            systemPrompt({
              promptsDir: deps.promptsDir,
              model: chain[0],
              tools: withTools,
              brief: await briefStyle(),
            }),
            injectMemory(chain[0]),
          ]);
          engine = await callEngine(
            chain,
            all,
            approxTokens([base, memory, frame.block, cp.input.instructions ?? ''].join('\n')),
          );
          system = [
            base,
            (await alwaysOf()) || undefined,
            memory,
            engine?.instructions,
            engine?.history ? engine.note : cp.compaction?.note,
            cp.input.instructions,
          ]
            .filter(Boolean)
            .join('\n\n');
        }
        if (engine?.report) cp.engineContext = engine.report;
        const splitSystem = frame.endContext ? systemBlocks(epoch) : null;
        const history =
          engine?.history ?? historyFor(all, cp.input.userMessageId, cp.compaction?.skipThrough, sentMap);
        // EN1: reasoning effort rides on the request, never in the prompt, so it is not an
        // epoch reason and the cached start of the request holds when it changes. The thread's
        // own choice wins; otherwise Pro may choose (a notebook default, or auto effort), once;
        // otherwise the default for every thread (Models › Defaults and routing) when the model takes one.
        const threadEffort = (await deps.repo.getThread(cp.input.threadId))?.settings?.effort;
        const effortModels = chain[0] ? effortLevels(chain[0]) : [];
        if (!cp.effortChecked) {
          cp.effortChecked = true;
          if (threadEffort && effortModels.includes(threadEffort)) {
            cp.effort = { level: threadEffort, from: 'thread' };
          } else if (!threadEffort && deps.effortFor && effortModels.length) {
            cp.effort = await deps
              .effortFor({
                threadId: cp.input.threadId,
                notebookId: cp.input.notebookId,
                text: textOf(all.find((m) => m.id === cp.input.userMessageId)?.parts ?? []),
                levels: effortModels,
                signal: ctx.signal,
              })
              .catch((err: unknown) => {
                log.warn({ err }, 'the effort choice failed; the model keeps its default');
                return null;
              });
            if (cp.effort && !effortModels.includes(cp.effort.level)) cp.effort = null;
          }
          // Last: the default for every thread, only where nothing above chose and the model takes an effort.
          if (!threadEffort && !cp.effort && effortModels.length) {
            const level = (await globalDefaults())?.effort;
            if (level && effortModels.includes(level)) cp.effort = { level, from: 'default' };
          }
        }
        const effort = threadEffort ?? cp.effort?.level;
        // CH7: notes added while the model worked are taken now, at the step boundary: every tool
        // call so far is answered, so `part` (the parts before the note) is a clean place to cut.
        // The note stays in that place in every later request, so each request starts with the last.
        for (const n of deps.steer?.take(cp.input.threadId, msgId, cp.rounds) ?? [])
          cp.steered = [
            ...(cp.steered ?? []),
            { id: n.id, text: n.text, round: cp.rounds, part: cp.parts.length, at: n.at },
          ];
        const first = chain[0];
        // Claude Code as a model runs its own loop inside one call: it cannot take a note mid-turn.
        if (first && isClaudeCodeModel(first.id))
          deps.steer?.begin(cp.input.threadId, msgId, { steerable: false, why: 'engine' });
        const local =
          first?.provider === 'ollama' && deps.localModelFor
            ? await deps
                .localModelFor({ modelId: first.id, notebookId: cp.input.notebookId })
                .catch(() => null)
            : null;
        const req: ModelRequest = {
          // What stays the same from turn to turn comes first, so providers' prompt
          // caches (Anthropic, OpenAI, vLLM's prefix cache, Ollama's KV cache) hold
          // across turns: the tools and the system prompt are frozen for the epoch, and
          // everything that varies rides on the question (docs/prompt-caching.md).
          system,
          // CA5: the rules and the snapshot apart, so Anthropic can mark both ends.
          ...(splitSystem && { systemBlocks: splitSystem }),
          // The question comes last before this turn's own work; the work and the notes follow it in order.
          messages: [
            ...withTurnContext(history, frame.block),
            ...spliceNotes(inTurnParts(cp.parts), cp.steered),
          ],
          meta: { threadId: cp.input.threadId, notebookId: cp.input.notebookId },
          // CA5: provider cache keys: the same on every turn of this branch in this epoch.
          cache: {
            threadId: cp.input.threadId,
            branch: branchKeyFor(all, cp.input.userMessageId),
            epochId: frame.epochId,
          },
          ...(tools.length && { tools, toolChoice: 'auto' as const }),
          ...(effort && { effort }),
          ...(local && { local }),
        };
        // TX1: what the Saver kept out of this call, for the cache ledger (bookkeeping, never sent).
        const saved = savedOf(req.messages, cp.memoryIndex);
        if (saved) req.saved = saved;
        // CA4: the newest question as it is sent now, stored as text for the turns that follow.
        if (cp.rounds === 0) {
          const q = req.messages.findLast((m) => m.role === 'user');
          if (q && !q.parts?.some((p) => p.type === 'image' || p.type === 'file')) {
            const text = sentText(toSdkMessages([q], { tools: true }));
            if (text)
              pendingWrites.push(
                deps.repo
                  .updateMessage(cp.input.userMessageId, { sent: text })
                  .catch((err) => log.warn({ err }, 'could not store the question as it was sent')),
              );
          }
        }
        // HO1: the request was built for the first model. A model with a smaller window further down the
        // chain gets the thread at the size its window reads, or is skipped with the reason.
        const fit = async (m: ModelConfig, r: ModelRequest): Promise<ModelRequest | { skip: string }> => {
          const watch = contextWatch(deps.switches);
          const window = servedWindow(m);
          if (!watch.on || !(window > 0) || requestTokens(m, r) + reserveFor(m) <= window) return r;
          const refit =
            engine?.history || !deps.branches
              ? null
              : await refitFor({
                  model: m,
                  req: r,
                  all,
                  threadId: cp.input.threadId,
                  userMessageId: cp.input.userMessageId,
                  sentMap,
                  tail: spliceNotes(inTurnParts(cp.parts), cp.steered),
                  block: frame.block,
                  oldNote: cp.compaction?.note ?? '',
                  endContext: frame.endContext,
                  watch,
                  deps: {
                    gateway: deps.gateway,
                    registry: deps.registry,
                    scopes: deps.scopes,
                    promptsDir: deps.promptsDir,
                    branches: deps.branches,
                    ...(deps.compactionState && { taskState: deps.compactionState }),
                  },
                  signal: ctx.signal,
                }).catch((err: unknown) => {
                  log.warn({ err }, 'the request could not be rebuilt for a model with a smaller window');
                  return null;
                });
          if (refit && refit.tokens_after + reserveFor(m) <= window) {
            cp.refit = [
              ...(cp.refit ?? []),
              {
                model_id: m.id,
                level: refit.level,
                tokens_before: refit.tokens_before,
                tokens_after: refit.tokens_after,
              },
            ];
            log.info({ model: m.id, level: refit.level, after: refit.tokens_after }, 'request refitted');
            return refit.req;
          }
          return {
            skip: `${m.display_name}'s ${Math.max(1, Math.round(window / 1000))}k window cannot hold this thread, so it was skipped.`,
          };
        };
        let current: ModelConfig | undefined;
        const callStarted = Date.now();
        const attemptsBefore = cp.attempts.length;
        // Until the provider reports usage, a stop leaves this to be estimated (settleUnreported).
        cp.roundOpen = {
          inTokens: approxTokens(
            [req.system ?? '', ...req.messages.map((m) => m.content), JSON.stringify(req.tools ?? [])].join(
              ' ',
            ),
          ),
          outChars: 0,
          modelId: chain[0]?.id ?? '',
          startedAt: callStarted,
        };
        cp.stop = null;
        for await (const ev of watched(
          deps.gateway.stream(chain, req, ctx.signal, { purpose: 'chat', fit }),
          recorder('model'),
        )) {
          switch (ev.type) {
            case 'model':
              current = deps.registry.get(ev.modelId);
              if (cp.roundOpen) cp.roundOpen.modelId = ev.modelId;
              if (cp.answeredBy !== ev.modelId) {
                // The model asked for could not start and another answers the whole turn:
                // say so on the message itself, not only in the run's events. (A stream that
                // broke part-way already has its own seam, from the gateway.)
                const failed = cp.attempts.slice(attemptsBefore);
                const last = cp.parts.at(-1);
                const first = failed[0];
                if (first && !(last?.type === 'seam' && last.to_model === ev.modelId)) {
                  const name = deps.registry.get(first.model)?.display_name ?? first.model;
                  // FB1: when the failure moved the answer to another way of paying, the seam names both.
                  cp.parts.push(
                    answeredBySeam(
                      {
                        from: first.model,
                        to: ev.modelId,
                        reason: first.reason,
                        detail: whyShort(name, first),
                      },
                      fabricNames(deps.registry),
                    ),
                  );
                  await emit({ type: 'message.snapshot', message_id: msgId, parts: cp.parts });
                }
                cp.answeredBy = ev.modelId;
                await deltas.flush();
                await emit({
                  type: 'model',
                  message_id: msgId,
                  model_id: ev.modelId,
                  display_name: current?.display_name ?? ev.modelId,
                });
                // Recorded without holding up the first word; awaited before the step ends.
                pendingWrites.push(
                  deps.repo
                    .updateMessage(msgId, { model_id: ev.modelId })
                    .catch((err) => log.warn({ err }, 'could not record which model answered')),
                );
              }
              break;
            case 'fallback':
              cp.attempts.push({ model: ev.from, reason: ev.reason, detail: ev.detail });
              await deltas.flush();
              await emit({
                type: 'fallback',
                from_model: ev.from,
                to_model: ev.to,
                reason: ev.reason,
                detail: ev.detail,
              });
              log.warn({ from: ev.from, to: ev.to, reason: ev.reason }, 'model fell back');
              break;
            case 'seam':
              // FB1: a stream that broke and was carried on by another source says so in words.
              cp.parts.push(continuedSeam(ev, fabricNames(deps.registry)));
              break;
            // ---- Phase 5: the model's GPU node is waking (gateway/compute.ts) ----
            case 'compute_waiting':
              await deltas.flush();
              await emit({
                type: 'compute.waiting',
                node_id: ev.nodeId ?? ev.modelId,
                eta_s: ev.etaS,
                can_use_cloud: ev.canUseCloud,
                model_id: ev.modelId,
                detail: ev.detail,
              });
              break;
            case 'chunk': {
              const c = ev.chunk;
              if (await deltas.early(c)) break; // GEN2: a drawing call has begun
              if (cp.roundOpen && (c.type === 'text' || c.type === 'reasoning'))
                cp.roundOpen.outChars += c.delta.length;
              if (c.type === 'text') {
                appendText(cp.parts, 'text', c.delta);
                deltas.push('text.delta', c.delta);
                partial.touch();
              } else if (c.type === 'reasoning') {
                appendReasoning(cp.parts, c, reasoningState);
                if (c.delta) deltas.push('reasoning.delta', c.delta);
                partial.touch();
              } else if (c.type === 'tool_call') {
                await deltas.flush();
                const seq = cp.nextSeq++;
                cp.parts.push({
                  type: 'tool_call',
                  call_id: c.callId,
                  tool: c.tool,
                  args: c.args,
                  ...(c.meta && { provider_meta: c.meta }),
                });
                cp.queue.push({ callId: c.callId, tool: c.tool, args: c.args, seq });
                started(c.callId);
                await partial.boundary();
                // A bridged call is shown as the tool it reaches.
                const shown = bridge({ callId: c.callId, tool: c.tool, args: c.args, seq });
                const real = 'call' in shown ? shown.call : { tool: c.tool, args: c.args };
                const spec = deps.tools.get(real.tool);
                await emit({
                  type: 'tool.call',
                  call_id: c.callId,
                  tool: real.tool,
                  args_preview: argsPreview(real.args),
                  tier: spec?.tier ?? 'gated',
                  title: stepTitle(real.tool, real.args),
                });
              } else if (c.type === 'server_tool' || c.type === 'source') {
                // NW1: the provider's own searches, shown; a page it cited is marked where the text cites it
                const mark = (t: string) => {
                  appendText(cp.parts, 'text', t);
                  deltas.push('text.delta', t);
                  partial.touch();
                };
                for (const e of nativeWebEvents(c, cp, mark)) await emit(e);
              } else if (c.type === 'repair') {
                // PV4: the adapter fixed the call; the Why panel says so (provenance.recovered, what: 'repair').
                cp.recovered = noteRecovery(cp.recovered, {
                  what: 'repair',
                  name: (deps.registry.get(cp.answeredBy ?? '')?.display_name ?? 'model').slice(0, 120),
                  attempts: c.kind === 'dropped_field' ? 2 : 1,
                  waited_ms: 0,
                  reason: repairReason(c),
                });
              } else if (c.type === 'warning') {
                await deltas.flush();
                await emit({ type: 'warning', code: c.code, message: c.message });
                if (c.code === 'image.not_shown')
                  cp.imagesNotShown = [...new Set([...(cp.imagesNotShown ?? []), c.message])];
              } else if (c.type === 'finish') {
                cp.roundOpen = null;
                cp.stop = c.finishReason === 'length' ? 'length' : null;
                countCall(current, cp.answeredBy ?? '', c, callStarted);
                if (c.cacheReset) {
                  cp.cacheResets = [
                    ...(cp.cacheResets ?? []),
                    { model_id: cp.answeredBy ?? '', ...c.cacheReset },
                  ];
                  log.info(
                    { model: cp.answeredBy, reason: c.cacheReset.reason, provider: c.cacheReset.provider },
                    'cache reset on purpose',
                  );
                }
              }
              break;
            }
          }
        }
        await deltas.flush();
        await maskAnswerSecrets(cp, run.id, msgId, emit);
        await partial.boundary();
        await Promise.all(pendingWrites.splice(0));
        cp.rounds += 1;
        // NW1: when the model's own search could not carry on, NVX Ancile's takes over (a step says so); at the end of
        // the answer the pages it cites are its one numbered list of sources.
        const web = webRoundEnd(cp, {
          runId: run.id,
          planner: deps.gateway.nativeWeb,
          provider: deps.registry.get(cp.answeredBy ?? '')?.provider,
        });
        for (const e of web.events) await emit(e);
        if (web.tail) {
          deltas.push('text.delta', web.tail);
          await deltas.flush();
        }
        if (cp.queue.length === 0) cp.answered = true;
      };

      try {
        // An approval this run was waiting on has been answered.
        if (cp.waiting) {
          const approval = await deps.permissions.getApproval(cp.waiting.approvalId);
          if (approval?.status === 'pending') return { kind: 'pause', reason: 'approval', checkpoint: cp };
          const call = cp.queue.find((q) => q.callId === cp.waiting?.callId);
          cp.waiting = null;
          // No approval on record (lost before it was saved): the call stays
          // queued and asks again below. So does a call whose arguments are not the
          // ones that were approved (an approval is for the call it was given for,
          // and one from before arguments were hashed vouches for nothing): it is
          // decided afresh on its real arguments, and asked about again.
          if (call && approval && (await answer(call, approval))) {
            cp.queue = cp.queue.filter((q) => q !== call);
          }
          await ctx.checkpoint(cp);
        }

        // Retrieval and the compaction check are reads, safe to repeat after a
        // restart, so they share the checkpoint written once the route is known.
        if (!cp.retrieved) await retrieve();

        // ---- Branching (DESIGN.md §8.4): compact past the critical line, then substitute.
        if (!cp.compactionChecked) await compaction();

        // ---- Flows (Phase 5b): a flow answers instead of the single model round ----
        if (deps.flows && !cp.flowChecked) {
          cp.flowChecked = true;
          const { thread, resolved: found } = await (flowLookup ??
            deps.repo.getThread(cp.input.threadId).then(async (thread) => ({
              thread,
              resolved: thread ? await deps.flows?.resolve(thread, cp.input.flowId ?? null) : null,
            })));
          const resolved = found ?? null;
          const chosenForAnswer = !!(cp.input.flowId || cp.input.flowReplay || cp.input.routeAgain);
          // A model chosen for this message answers instead of any flow
          // (DESIGN.md §16.3): the flow is set aside, and the answer says so.
          const messageModel = cp.input.modelFrom === 'message' && !chosenForAnswer;
          cp.flow =
            thread && !messageModel
              ? await deps.flows.startState(thread, {
                  resolved,
                  flowId: cp.input.flowId ?? null,
                  replay: cp.input.flowReplay ?? null,
                  routeAgain: cp.input.routeAgain ?? null,
                })
              : null;
          if (cp.flow) {
            cp.route = {
              kind: 'flow',
              from: chosenForAnswer || !resolved || resolved.from === 'none' ? 'message' : resolved.from,
              flow_id: cp.flow.flow.id,
            };
          } else {
            const set =
              messageModel && resolved?.flow && resolved.from !== 'message' && resolved.from !== 'none'
                ? {
                    flow_id: resolved.flow.id,
                    name: resolved.flow.name,
                    from: resolved.from,
                    because: 'message_model' as const,
                  }
                : resolved?.paused
                  ? { ...resolved.paused, flow_id: resolved.paused.id, because: 'thread_paused' as const }
                  : undefined;
            cp.route = {
              kind: 'model',
              from: cp.input.modelFrom ?? 'default',
              ...(set && {
                skipped_flow: { flow_id: set.flow_id, name: set.name, from: set.from, because: set.because },
              }),
            };
          }
          await ctx.checkpoint(cp);
        }
        if (cp.flow && !cp.answered) {
          const outcome = await runFlowTurn();
          if (outcome === 'waiting') return { kind: 'pause', reason: 'approval', checkpoint: cp };
          cp.answered = true;
          await ctx.checkpoint(cp);
        }
        // ---- end Flows ----
        deps.steer?.begin(cp.input.threadId, msgId, { steerable: !cp.flow });

        /** LB1: a call that kept failing ends the turn here, in words the user reads. */
        const stopForLoop = async () => {
          if (!cp.loopStop) return;
          // Every call the model made needs an answer; the rest are not run.
          for (const rest of cp.queue.splice(0))
            await settle(
              rest,
              {
                type: 'tool_result',
                call_id: rest.callId,
                ok: false,
                result: 'Not run: the turn was stopped because an earlier call kept failing.',
              },
              false,
            );
          appendText(
            cp.parts,
            'text',
            `

${cp.loopStop}`,
          );
          cp.loopStop = undefined;
          cp.answered = true;
        };

        for (;;) {
          while (cp.queue.length) {
            const call = cp.queue[0] as QueuedCall;
            const settled = await handleCall(call);
            if (settled === 'waiting') return { kind: 'pause', reason: 'approval', checkpoint: cp };
            if (settled === 'stopped') break;
            cp.queue.shift();
            await stopForLoop();
            await ctx.checkpoint(cp);
          }
          await stopForLoop(); // a call answered after an approval may have been the one that tripped it
          if (cp.answered || ctx.signal.aborted) break;
          if (cp.rounds >= maxRounds) {
            appendText(
              cp.parts,
              'text',
              `\n\nI stopped after ${maxRounds} rounds of tool calls. Ask me to continue if you want me to keep going.`,
            );
            break;
          }
          await modelRound();
          await ctx.checkpoint(cp);
        }

        if (ctx.signal.aborted) {
          if (ctx.signal.reason instanceof RunOwnershipLost) throw ctx.signal.reason;
          await finalise(cp, 'stopped', { emit });
          await efficiencyEnd(false);
          return { kind: 'cancelled' };
        }
        // HD1: a run that ends with something a person approved still unrun does not end as a success. The yes
        // was for a real call; leaving it unrun without a word is worse than saying so. (A question that was
        // retired for a changed call, or answered no, is not this: it has no yes to keep.)
        const left = (await deps.permissions.approvalsForRun(run.id)).filter(
          (a) =>
            a.status === 'approved' &&
            a.ran_status === null &&
            a.tool !== 'flow.ask' &&
            !(a.call_id ?? '').includes('~') &&
            // A call the gate refused after the yes was answered to the model (not run, and said so).
            !cp.parts.some((p) => p.type === 'tool_result' && p.call_id === a.call_id),
        );
        if (left.length > 0)
          throw approvedLeftUnrun(
            run.id,
            left.map((a) => a.tool),
          );
        await finalise(cp, 'complete', { emit });
        await efficiencyEnd(true);
        // HO2b: the sources the answer cited go into the task state (ids and versions, never passages).
        if (deps.sourcesUsed) {
          const cited = new Map<string, string | null>();
          for (const p of cp.parts)
            if (p.type === 'citation_ref' && !p.url && !cited.has(p.source_id))
              cited.set(p.source_id, p.version != null ? String(p.version) : null);
          if (cited.size)
            await deps
              .sourcesUsed(
                run.id,
                [...cited].map(([id, version]) => ({ id, version })),
              )
              .catch((err: unknown) => log.warn({ err }, 'the task state could not note the sources used'));
        }
        await noteAnswerWork(deps.taskWork, deps.repo, run.id, cp, log);
        // Learn from the turn in the background; it never holds the answer up.
        const memoryScope = await deps.scopes
          ?.effective({ notebookId: cp.input.notebookId, threadId: cp.input.threadId })
          .catch(() => null);
        // Memory is only learned from where the scope allows writing it (a failed read writes nothing).
        if (!deps.scopes || memoryScope?.scope.memory_write)
          void deps.memory?.afterTurn({
            threadId: cp.input.threadId,
            notebookId: cp.input.notebookId,
            userMessageId: cp.input.userMessageId,
            assistantMessageId: cp.input.assistantMessageId,
            runId: run.id,
            parts: cp.parts,
          });
        // ---- Phase 4: after-answer hook (grounded mode fact-check) ----
        if (deps.afterAnswer && cp.answeredBy) {
          await deps
            .afterAnswer({
              messageId: cp.input.assistantMessageId,
              threadId: cp.input.threadId,
              workspaceId: cp.input.workspaceId,
              notebookId: cp.input.notebookId,
              userMessageId: cp.input.userMessageId,
              flowId: cp.flow?.flow.id ?? null,
              modelId: cp.answeredBy,
              ...(cp.input.provenanceExtra && { extra: cp.input.provenanceExtra }),
            })
            .catch((err) => log.warn({ err }, 'the after-answer step failed; the answer is unaffected'));
        }
        // ---- end Phase 4 hook ----
        return { kind: 'done' };
      } catch (err) {
        await deltas.flush().catch(() => undefined);
        // Another worker owns this run now: write nothing more.
        if (err instanceof RunOwnershipLost || ctx.signal.reason instanceof RunOwnershipLost) throw err;
        if (ctx.signal.aborted) {
          await finalise(cp, 'stopped', { emit });
          await efficiencyEnd(false);
          return { kind: 'cancelled' };
        }
        await efficiencyEnd(false);
        const failure = pinnedUnavailable(err, cp, deps.registry) ?? describeFailure(err);
        if (!failure) throw err;
        const { code, title, hint, options } = failure.event;
        await finalise(cp, 'error', { emit }, { code, title, hint, ...(options && { options }) });
        await emit({ type: 'error', ...failure.event });
        return {
          kind: 'failed',
          error: { code: failure.event.code, title: failure.event.title, hint: failure.event.hint },
        };
      }
    },

    async cancelled(run: RunRecord) {
      const cp = run.checkpoint as TurnCheckpoint;
      await deps.permissions.cancelApprovalsForRun(run.id);
      deps.steer?.end(cp.input.threadId, cp.input.assistantMessageId);
      await deps.repo.updateMessage(cp.input.assistantMessageId, { status: 'stopped', parts: cp.parts });
    },

    async failed(run: RunRecord, error) {
      const cp = run.checkpoint as TurnCheckpoint;
      await deps.permissions.cancelApprovalsForRun(run.id);
      deps.steer?.end(cp.input.threadId, cp.input.assistantMessageId);
      // finalise() already wrote this error with its choices (options); keep that fuller record.
      const written = (await deps.repo.getMessage(cp.input.assistantMessageId))?.provenance?.error as
        | { code?: string }
        | undefined;
      await deps.repo.updateMessage(cp.input.assistantMessageId, {
        status: 'error',
        parts: cp.parts,
        provenance: {
          chain: cp.chain,
          attempts: cp.attempts,
          ...(written?.code !== error.code && { error }),
        },
      });
      await deps.repo.patchThread(cp.input.threadId, {});
    },
  };
}

/** What a stand-in model must handle for this turn: images it can see, and room for the conversation. */
/** FB1: the fabric's route, or the plain chain for a registry without one (a test's stand-in). */
function fabricRoute(
  reg: ModelRegistry,
  taskClass: string,
  explicit: string | null | undefined,
  opts: RouteOptions,
): Route {
  if (typeof (reg as Partial<ModelRegistry>).route === 'function')
    return reg.route(taskClass, explicit, opts);
  const chain = reg.chain(taskClass, explicit, opts);
  return { chain, head: chain[0]?.id ?? null, seams: [], allOut: null };
}

/** FB1: the payment source of a model and a source's name, or nothing (no fabric, or a test's stand-in). */
function fabricNames(reg: ModelRegistry): SourceNames {
  const r = reg as Partial<ModelRegistry>;
  return {
    sourceOf: (id) => (typeof r.sourceOf === 'function' ? reg.sourceOf(id) : null),
    nameOf: (id) => (typeof r.sourceName === 'function' ? reg.sourceName(id) : id),
  };
}

export function turnNeeds(all: readonly Message[]): { needs?: Need[]; ctxTokens?: number } {
  const hasImage = all.some((m) => m.parts.some((p) => p.type === 'image'));
  const text = all.flatMap((m) => m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : []))).join(' ');
  const ctxTokens = approxTokens(text);
  return { ...(hasImage && { needs: ['vision' as const] }), ...(ctxTokens > 0 && { ctxTokens }) };
}

const perMtok = (n: number) => `$${Number(n.toFixed(n < 1 ? 3 : 2))}`;
export const priceWords = (m: ModelConfig) =>
  m.price.input_per_mtok === 0 && m.price.output_per_mtok === 0
    ? 'no per-token price'
    : `${perMtok(m.price.input_per_mtok)} in, ${perMtok(m.price.output_per_mtok)} out per million tokens`;

/**
 * "Same price or cheaper" (DESIGN.md §7.2): a model the person pinned fell back
 * only to models no dearer than it. When it fails and none of those can answer,
 * the turn stops here, naming the dearer models the unpinned route would have used,
 * so the person chooses (the Cockpit shows each as a button) instead of paying more unasked.
 */
function pinnedUnavailable(
  err: unknown,
  cp: TurnCheckpoint,
  registry: ModelRegistry,
): { event: Omit<Extract<RunEvent, { type: 'error' }>, 'seq' | 'at' | 'type'> } | null {
  const pinned = cp.input.explicitModel;
  if (!(err instanceof ChainFailedError) || !pinned || err.attempts[0]?.model !== pinned) return null;
  const tried = new Set(err.attempts.map((a) => a.model));
  let route: ModelConfig[] = [];
  try {
    route = registry.chain(cp.input.taskClass, null);
  } catch {
    return null;
  }
  const was = registry.get(pinned);
  // Cheaper models first, from every ready chat model (not only this class's chain): the ones that
  // were not tried because the fallback list has a cap. Then the dearer ones the default route uses.
  const cheaper = was ? registry.cheaperThan(was, { exclude: tried }) : [];
  const seen = new Set<string>();
  const options = [...cheaper, ...route]
    .filter((m) => !tried.has(m.id) && m.id !== pinned && canChat(m) && !seen.has(m.id) && !!seen.add(m.id))
    .slice(0, 3)
    .map((m) => ({ model_id: m.id, name: m.display_name, price: priceWords(m) }));
  if (!options.length) return null;
  const name = was?.display_name ?? pinned;
  const first = err.attempts[0] as FailedAttempt;
  // Plain words from the class, never the provider's own text: that stays in the attempts below.
  // A GPU node that was still starting is not "at capacity": say what happened and that it may be ready soon.
  const what = first.detail.includes(NODE_STILL_STARTING)
    ? `${name}'s GPU node was still starting when the wait ran out; it may be ready in a few minutes.`
    : `${name} ${CLASS_WORDS[first.errorClass] ?? 'could not answer'}${first.errorClass === 'transient' ? ' and did not answer when asked again' : ''}.`;
  const others = err.attempts.length - 1;
  const cheaperTried = err.attempts.slice(1).some((a) => {
    const m = registry.get(a.model);
    return !!m && !!was && m.price.output_per_mtok <= was.price.output_per_mtok;
  });
  const next =
    others > 0 && cheaperTried
      ? 'The cheaper models tried after it could not answer either.'
      : 'No cheaper model could take over.';
  return {
    event: {
      code: 'model.pinned_unavailable',
      title: `${name} could not answer`,
      hint: `${what} ${next} NVX Ancile will not move a model you chose to a dearer one without asking.`,
      attempts: err.attempts.map((a) => ({
        target: a.model,
        class: a.errorClass,
        ms: 0,
        note: a.detail.slice(0, 300),
      })),
      options,
    },
  };
}

export function describeFailure(
  err: unknown,
): { event: Omit<Extract<RunEvent, { type: 'error' }>, 'seq' | 'at' | 'type'> } | null {
  if (err instanceof NoRouteError) {
    return {
      event: {
        code: 'model.not_configured',
        title: 'No model is ready to answer',
        hint: 'Add a provider key in Settings → Models, or start Ancile with the offline test model.',
        attempts: [],
      },
    };
  }
  if (err instanceof ChainFailedError) {
    const attempts: Attempt[] = err.attempts.map((a) => ({
      target: a.model,
      class: a.errorClass,
      ms: 0,
      note: a.detail.slice(0, 300),
    }));
    const tooLong = err.attempts.find((a) => a.detail.startsWith(CLAUDE_CODE_PROMPT_TOO_LONG));
    if (tooLong && err.attempts.length === 1) {
      const e = ccErrors.promptTooLong(tooLong.detail);
      return { event: { code: e.code, title: e.title, hint: e.hint, attempts } };
    }
    // The last model's trouble, when its provider's adapter named it (no credit, wrong region...).
    const named = err.attempts.at(-1);
    if (named?.code && named.title && named.hint)
      return { event: { code: named.code, title: named.title, hint: named.hint, attempts } };
    const auth = err.attempts.some((a) => /401|403|api key|x-api-key|unauthor/i.test(a.detail));
    return {
      event: {
        code: 'model.chain_exhausted',
        title: 'No model could answer',
        hint: auth
          ? 'A provider rejected its key. Update it in Settings → Models.'
          : 'Each attempt and its reason are listed. Check your keys and Health.',
        attempts,
      },
    };
  }
  if (err instanceof AncileError) {
    return { event: { code: err.code, title: err.title, hint: err.hint, attempts: err.attempts } };
  }
  return null;
}
