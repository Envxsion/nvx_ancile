/**
 * ------------------------------------------------------------------
 *  Title    |  Gateway types
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The provider-neutral shapes every model call goes
 *           |  through. ModelClient is the seam: the AI SDK client in
 *           |  production, FakeProvider in tests and in the offline
 *           |  test model (deterministic streams, injectable failures).
 * ------------------------------------------------------------------
 */

import type {
  CacheSaved,
  Effort,
  ErrorClass,
  ModelConfig,
  Part,
  RepairKind,
  RoutingSettings,
} from '@nvx/contracts';
import type { CallUsage } from './usage';

export interface ModelMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  /** Plain text of the message; what a provider sees when there are no parts. */
  content: string;
  /** Full parts (tool calls, tool results). Providers that support them get them. */
  parts?: Part[];
  /**
   * CA4: this message exactly as it was sent last time, as JSON text of the
   * provider messages it became. Sent as stored, so a later turn starts with
   * the same bytes however parts or rules have changed since; absent on older
   * messages, which are rebuilt from their parts.
   */
  sent?: string;
  /** CA1: the prompt epoch this message was written in, so reasoning is not replayed across one a provider forbids. */
  epochId?: string;
}

/**
 * CA5: who this request belongs to, so a provider's cache key, conversation id
 * and session id are the same on every turn of a branch and never random.
 * `shard` tells apart calls that run side by side on the same branch (Beam
 * members, judges): each gets its own key.
 */
export interface CacheScope {
  threadId: string;
  /** Stable across the turns of one branch, different between branches. */
  branch: string;
  epochId: string;
  shard?: string;
}

/** A tool as the model sees it: name, description, JSON Schema for its input. */
export interface ToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface ModelRequest {
  system?: string;
  /**
   * CA5: `system` in two pieces, the rules and the frozen snapshot, joined by a
   * blank line. Only Anthropic uses them (a marker after each); others get `system`.
   */
  systemBlocks?: [string, string];
  messages: ModelMessage[];
  maxOutputTokens?: number;
  temperature?: number;
  tools?: ToolDef[];
  /** CA3: fixed for the whole thread, so the tool choice never changes the request's start. */
  toolChoice?: 'auto';
  /**
   * Where the call is made from, for clients that act on it (Claude Code as
   * a model gives that thread's notebook tools). Providers never see it.
   */
  meta?: { threadId?: string; notebookId?: string | null };
  /** OpenRouter: a flow step's own routing choice; else the thread's, notebook's or model's applies. */
  routing?: RoutingSettings;
  /** CA5: where the call is made from, for cache keys. Absent: no key is sent. */
  cache?: CacheScope;
  /**
   * TX1: tokens the Saver kept out of this call (folded results, files read once). Bookkeeping for the
   * cache ledger only: providers never see it and it is not part of the cache fingerprint.
   */
  saved?: CacheSaved;
  /**
   * EN1: how hard to think. Sent as a request parameter in the provider's own words (effort.ts)
   * and dropped for a model that takes none. Never in the prompt, so the cached start holds.
   */
  effort?: Effort;
  /**
   * LM1: how a local (Ollama) model is held, when something chose it (Pro: a notebook's
   * keep-alive and context-length preset). Request parameters only, never in the prompt.
   */
  local?: LocalModelOptions;
  /**
   * Ask for a JSON object of this shape, through the provider's own structured-output or JSON mode
   * where it has one (JSON Schema, every property required). A provider without one ignores it,
   * so the prompt must still name every field: a model is never trusted to guess them.
   */
  json?: { schema: Record<string, unknown> };
  /** Web search the provider does for itself (native-search.ts). Decided once per turn by permissions/decide before it is set. */
  serverTools?: ServerToolsRequest;
}

/**
 * Tools the provider runs on its own side, on the person's key (native-search.ts). Only a model that has them
 * is given them; for any other the field is ignored.
 */
export interface ServerToolsRequest {
  web: {
    search: boolean;
    /** Anthropic only: the page-reading tool as well. */
    fetch?: boolean;
    /** At most this many searches in a turn (Anthropic max_uses; OpenRouter max_results). */
    maxUses?: number;
    allowedDomains?: string[];
    blockedDomains?: string[];
    userLocation?: { city?: string; region?: string; country?: string; timezone?: string };
  };
}

/**
 * NW1: decides, for one model of one turn, whether the provider may search the web for it (conductor/native-web.ts).
 * Undefined: no. The answer is the request's `serverTools`.
 */
export interface NativeWebPlanner {
  plan(a: {
    model: ModelConfig;
    req: ModelRequest;
    runId: string | null;
    traceId: string;
  }): Promise<ServerToolsRequest | undefined>;
  /**
   * The model's own search could not carry on in this run (it errored, hit its limit or found nothing): the
   * rest of the run is left to NVX Ancile's search, so the next round sends no search of the provider's.
   */
  fellBack?(runKey: string): void;
}

export interface LocalModelOptions {
  /** Ollama's keep_alive: a duration such as "30m", or -1 for until unloaded. */
  keepAlive?: string | number;
  /** The context length (num_ctx) to load the model with. */
  numCtx?: number;
  /** How many layers go to the GPU (Ollama's num_gpu): 0 keeps the model on the CPU. Absent: Ollama decides. */
  numGpu?: number;
}

export type StreamChunk =
  | { type: 'text'; delta: string }
  /**
   * `block`: a new reasoning block begins. `meta`: what the provider signed or
   * wants back (CA1), in the shape of ReasoningPart.provider_meta; may arrive
   * with an empty delta.
   */
  | { type: 'reasoning'; delta: string; block?: true; meta?: Record<string, unknown> }
  | { type: 'tool_call'; callId: string; tool: string; args: unknown; meta?: Record<string, unknown> }
  /**
   * GEN2: a call to a tool that draws something has begun and its arguments are still arriving
   * (earlyToolCalls.ts). Costs nothing: it is read from the stream already open. The `tool_call` with the same
   * id follows.
   */
  | { type: 'tool_start'; callId: string; tool: string }
  /** GEN2: the call's arguments so far (a prefix of the JSON text), throttled; each replaces the one before. */
  | { type: 'tool_args'; callId: string; tool: string; partial: string }
  /**
   * A tool the provider ran for the model: what it searched for or read, and the pages that came back. Nothing
   * for Ancile to run; it is only reported, so the trace shows everything the model looked up.
   */
  | ({ type: 'server_tool'; callId: string; tool: 'web_search' | 'web_fetch' } & (
      | { phase: 'start'; query?: string; url?: string }
      | {
          phase: 'result';
          pages: { title: string | null; url: string; age: string | null }[];
          error?: string;
        }
    ))
  /** A page the answer rests on: `cited` when the provider tied the answer's words to it, else a page the search returned. */
  | { type: 'source'; url: string; title: string | null; cited: boolean; quote?: string }
  /** Something the person should know about this answer (a local model cut the prompt). */
  | { type: 'warning'; code: string; message: string }
  /** PV4: the adapter fixed something so the call could go through (repairs.ts). Shown in the Why panel. */
  | { type: 'repair'; kind: RepairKind; subject: string }
  | {
      type: 'finish';
      finishReason: string;
      /** Every prompt token in inputTokens, cache reads and writes included (gateway/usage.ts). */
      usage: CallUsage;
      /** OpenRouter: the provider (and model) that actually answered. */
      served?: { provider: string | null; model: string | null };
      /** What the provider billed, when it says (OpenRouter's usage.cost); else Ancile prices it. */
      costUsd?: number;
      /** CA5: the call left its cache pin on purpose (OpenRouter's pinned provider was down); recorded in provenance. */
      cacheReset?: { reason: string; provider: string | null; detail: string };
      /** Searches and page reads the provider did for this call; `usd` is already in `costUsd`. */
      serverTools?: { searches: number; fetches: number; usd: number };
    };

export interface ModelClient {
  stream(model: ModelConfig, req: ModelRequest, signal: AbortSignal): AsyncIterable<StreamChunk>;
}

export type GatewayEvent =
  | { type: 'model'; modelId: string }
  | { type: 'chunk'; modelId: string; chunk: StreamChunk }
  | { type: 'fallback'; from: string; to: string; reason: ErrorClass; detail: string }
  | { type: 'seam'; from: string; to: string; reason: string }
  /** The model's GPU node is waking; the gateway waits and asks again (compute.ts). */
  | {
      type: 'compute_waiting';
      modelId: string;
      nodeId: string | null;
      etaS: number | null;
      canUseCloud: boolean;
      detail: string;
    };
