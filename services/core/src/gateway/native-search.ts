/**
 * ------------------------------------------------------------------
 *  Title    |  Native web search in the Gateway
 *  Ref      |  design note: native web search · docs/search.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Let a turn ask the provider to search for itself, on the
 *           |  person's own key: Anthropic's web_search and web_fetch
 *           |  server tools, Gemini's Google Search grounding, OpenAI's
 *           |  web search, OpenRouter's web plugin. A model with none of
 *           |  these gets none (`nativeSearchOf` is the one place that
 *           |  says which model can).
 *  How      |  Anthropic: the tool versions are web_search_20260209 and
 *           |  web_fetch_20260209 for recent Claude models and
 *           |  web_search_20250305 / web_fetch_20250910 for older ones.
 *           |  The AI SDK pinned here knows only the 2025 names, so the
 *           |  tools go out under them and the request body is renamed
 *           |  as it is sent (`rewriteAnthropicBody`); the 2026 pair is
 *           |  sent with allowed_callers ["direct"], so no code runs on
 *           |  the provider's side and the stream keeps the shape the SDK
 *           |  reads (TODO(phase-5): dynamic filtering once the SDK pin
 *           |  reads the code-execution blocks it adds; it is also not
 *           |  eligible for zero data retention). A turn that stops with
 *           |  pause_turn is sent again with the paused message, up to
 *           |  MAX_CONTINUATIONS times, never with an added "continue".
 *           |  Every search the model made is passed on as a
 *           |  `server_tool` chunk (its query, the pages returned) and
 *           |  the pages as `source` chunks, so the conductor can show
 *           |  them and keep them in the trace. The searches are billed
 *           |  per use on the key: they are priced into the call's cost
 *           |  (`finishFields`) and counted in `serverTools`.
 *  Note     |  Prices read from each provider's docs on 2026-11-26:
 *           |  Anthropic $10 per 1,000 searches (a failed search is not
 *           |  billed; web fetch has no charge beyond tokens), Gemini 3
 *           |  $14 per 1,000 queries and Gemini 2.x $35 per 1,000
 *           |  grounded prompts, OpenAI $10 per 1,000 calls. Free
 *           |  allowances are not subtracted: the figure is the list
 *           |  price. OpenRouter bills the plugin inside its own cost.
 *           |  A page's text is data from a stranger; this file never
 *           |  reads it, it only reports title and address.
 * ------------------------------------------------------------------
 */

import { anthropic } from '@ai-sdk/anthropic';
import { google } from '@ai-sdk/google';
import { openai } from '@ai-sdk/openai';
import type { ModelConfig } from '@nvx/contracts';
import type { ProviderEndpoints } from './providers';
import type { ServerToolsRequest, StreamChunk } from './types';
import { type CallUsage, priceOf } from './usage';

export type NativeProvider = 'anthropic' | 'google' | 'openai' | 'openrouter';

export interface NativeSupport {
  provider: NativeProvider;
  /** The tool versions this model takes, as the provider names them on the wire. */
  tools: { search: string; fetch: string | null };
  /** USD per use; 0 when the provider folds it into its own cost (OpenRouter). */
  perUseUsd: number;
  /** What a use is: Gemini 2.x bills once per grounded prompt, the others once per search. */
  billing: 'per_search' | 'per_request' | 'in_cost';
  /** The model takes Ancile's own tools in the same request (Gemini 2.x does not). */
  mixesWithTools: boolean;
}

export const ANTHROPIC_PER_SEARCH_USD = 0.01;
export const GEMINI_3_PER_QUERY_USD = 0.014;
export const GEMINI_2_PER_PROMPT_USD = 0.035;
export const OPENAI_PER_CALL_USD = 0.01;
/** How many times a paused turn is sent on before it is left as it is. */
export const MAX_CONTINUATIONS = 3;

/** Claude models that take the 2026 pair (dynamic filtering era); older ones keep the 2025 names. */
const RECENT_CLAUDE = /claude-(fable|mythos|opus-5|opus-4-[678]|sonnet-5|sonnet-4-6|haiku-5)/;
/** Claude models that have no web search at all. */
const NO_SEARCH_CLAUDE = /claude-(2|3-opus|3-haiku-2)/;

/**
 * Can this model search by itself, and under which tool names? Null: it cannot, and gets no search tool.
 * A model behind its own address (a proxy, a compatible server) or on a GPU node is never assumed to.
 */
export function nativeSearchOf(
  m: Pick<ModelConfig, 'provider' | 'provider_model' | 'via'> & { base_url?: string | undefined },
): NativeSupport | null {
  if (m.via !== 'direct') return null;
  const id = m.provider_model.toLowerCase();
  switch (m.provider) {
    case 'anthropic': {
      if (m.base_url || !id.startsWith('claude-') || NO_SEARCH_CLAUDE.test(id)) return null;
      const recent = RECENT_CLAUDE.test(id);
      return {
        provider: 'anthropic',
        tools: {
          search: recent ? 'web_search_20260209' : 'web_search_20250305',
          fetch: recent ? 'web_fetch_20260209' : 'web_fetch_20250910',
        },
        perUseUsd: ANTHROPIC_PER_SEARCH_USD,
        billing: 'per_search',
        mixesWithTools: true,
      };
    }
    case 'google': {
      if (!/^gemini-(2|3)/.test(id) || /embedding|image|tts|live|native-audio/.test(id)) return null;
      const three = /^gemini-3/.test(id);
      return {
        provider: 'google',
        tools: { search: 'google_search', fetch: null },
        perUseUsd: three ? GEMINI_3_PER_QUERY_USD : GEMINI_2_PER_PROMPT_USD,
        billing: three ? 'per_search' : 'per_request',
        mixesWithTools: three,
      };
    }
    case 'openai': {
      if (m.base_url || !/^(gpt-4o|gpt-4\.1|gpt-5|o3|o4)/.test(id) || /nano|audio|realtime|image/.test(id))
        return null;
      return {
        provider: 'openai',
        tools: { search: 'web_search', fetch: null },
        perUseUsd: OPENAI_PER_CALL_USD,
        billing: 'per_search',
        mixesWithTools: true,
      };
    }
    // 29 Nov: OpenRouter's web plugin searches once on every request it is on (its docs: server tools are the way
    // to let the model decide), so on a turn of several tool rounds it paid for a search each round, and its cost
    // came only inside the call's cost. OpenRouter models use NVX Ancile's search until then.
    // TODO(phase-5): OpenRouter's server tools, where the model chooses when to search.
    case 'openrouter':
      return null;
    default:
      return null;
  }
}

/** What a number of uses cost on this model's provider, at list price. */
export function searchCostUsd(s: NativeSupport, searches: number): number {
  if (searches <= 0 || s.billing === 'in_cost') return 0;
  const units = s.billing === 'per_request' ? 1 : searches;
  return Math.round(units * s.perUseUsd * 1e6) / 1e6;
}

/* ---- the request on the wire ----------------------------------------------------------------- */

const RENAMES: Record<string, string> = {
  web_search_20250305: 'web_search_20260209',
  web_fetch_20250910: 'web_fetch_20260209',
};

/**
 * The AI SDK sends the 2025 tool names; a recent model is sent the 2026 pair (allowed_callers "direct": the model
 * calls the tool itself, nothing runs in a code sandbox). The body is left alone when it names no such tool.
 */
export function rewriteAnthropicBody(body: string, to: { search: string; fetch: string | null }): string {
  let json: { tools?: Array<Record<string, unknown>> };
  try {
    json = JSON.parse(body) as typeof json;
  } catch {
    return body;
  }
  if (!Array.isArray(json.tools)) return body;
  let changed = false;
  json.tools = json.tools.map((t) => {
    const want =
      t.type === 'web_search_20250305' ? to.search : t.type === 'web_fetch_20250910' ? to.fetch : null;
    if (!want || want === t.type || !RENAMES[String(t.type)]) return t;
    changed = true;
    return { ...t, type: want, allowed_callers: ['direct'] };
  });
  return changed ? JSON.stringify(json) : body;
}

/* ---- what a turn offers ---------------------------------------------------------------------- */

type SdkPart = { type: string; [k: string]: unknown };

const clean = (list: string[] | undefined) => (list?.length ? list : undefined);

function sdkTools(s: NativeSupport, r: ServerToolsRequest): Record<string, unknown> {
  const web = r.web;
  if (!web.search) return {};
  const location = web.userLocation && Object.keys(web.userLocation).length ? web.userLocation : undefined;
  switch (s.provider) {
    case 'anthropic': {
      const domains = {
        ...(clean(web.allowedDomains) && { allowedDomains: clean(web.allowedDomains) }),
        // Anthropic takes one list or the other, never both.
        ...(!clean(web.allowedDomains) &&
          clean(web.blockedDomains) && { blockedDomains: clean(web.blockedDomains) }),
      };
      return {
        web_search: anthropic.tools.webSearch_20250305({
          ...(web.maxUses !== undefined && { maxUses: web.maxUses }),
          ...domains,
          ...(location && { userLocation: { type: 'approximate' as const, ...location } }),
        }),
        ...(web.fetch &&
          s.tools.fetch && {
            web_fetch: anthropic.tools.webFetch_20250910({
              ...(web.maxUses !== undefined && { maxUses: web.maxUses }),
              ...domains,
              citations: { enabled: true },
            }),
          }),
      };
    }
    case 'google':
      return { google_search: google.tools.googleSearch({}) };
    case 'openai':
      return {
        web_search: openai.tools.webSearch({
          ...(clean(web.allowedDomains) && {
            filters: { allowedDomains: clean(web.allowedDomains) as string[] },
          }),
          ...(location && { userLocation: { type: 'approximate' as const, ...location } }),
        }),
      };
    default:
      return {};
  }
}

/** OpenRouter's web plugin rides in the request body; nothing else needs a provider option. */
function sdkOptions(s: NativeSupport, r: ServerToolsRequest): Record<string, Record<string, unknown>> {
  if (s.provider !== 'openrouter' || !r.web.search) return {};
  return {
    openrouter: {
      plugins: [{ id: 'web', ...(r.web.maxUses !== undefined && { max_results: r.web.maxUses }) }],
    },
  };
}

/* ---- one native call -------------------------------------------------------------------------- */

interface Raw {
  type?: string;
  delta?: { type?: string; stop_reason?: string; citation?: Record<string, unknown> };
}

const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const rec = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

type Meta = {
  anthropic?: { usage?: unknown; cacheCreationInputTokens?: number | null };
  google?: { groundingMetadata?: { webSearchQueries?: unknown; groundingChunks?: unknown } | null };
} & Record<string, unknown>;

export class NativeRun {
  /** Searches that returned a result (an error result is not billed). */
  private resultSearches = 0;
  private resultFetches = 0;
  private readonly serverIds = new Set<string>();
  private readonly seen = new Set<string>();
  /** The stop reason of the last message the provider sent (Anthropic: pause_turn asks to be sent on). */
  paused = false;

  constructor(
    readonly support: NativeSupport,
    private readonly request: ServerToolsRequest,
  ) {}

  /** Endpoints whose fetch names the tools the way this model takes them (Anthropic only). */
  endpoints(ep: ProviderEndpoints): ProviderEndpoints {
    if (this.support.provider !== 'anthropic') return ep;
    const inner = ep.fetch ?? ((...a: Parameters<typeof fetch>) => globalThis.fetch(...a));
    const to = this.support.tools;
    const renamed: typeof fetch = (input, init) =>
      inner(
        input,
        init && typeof init.body === 'string' ? { ...init, body: rewriteAnthropicBody(init.body, to) } : init,
      );
    return { ...ep, fetch: renamed };
  }

  /** streamText with this call's tools added, and a paused turn sent on. */
  wrap<F extends (args: never) => unknown>(streamText: F): F {
    const run = (args: Record<string, unknown>) => {
      const providerOptions = {
        ...(args.providerOptions as Record<string, Record<string, unknown>> | undefined),
      };
      for (const [k, v] of Object.entries(sdkOptions(this.support, this.request)))
        providerOptions[k] = { ...providerOptions[k], ...v };
      const base = {
        ...args,
        tools: { ...(args.tools as object | undefined), ...sdkTools(this.support, this.request) },
        ...(Object.keys(providerOptions).length > 0 && { providerOptions }),
        // The provider's own stream events say why a turn stopped and which pages were cited.
        ...(this.support.provider === 'anthropic' && { includeRawChunks: true }),
      };
      const call = streamText as unknown as (a: unknown) => {
        fullStream: AsyncIterable<SdkPart>;
        response: Promise<{ messages: unknown[] }>;
      };
      if (this.support.provider !== 'anthropic') return call(base);
      return { fullStream: this.continued(call, base) };
    };
    return run as unknown as F;
  }

  /** The turn's stream, sent on while the provider says pause_turn. Only the last finish is passed on, with the totals. */
  private async *continued(
    call: (a: unknown) => { fullStream: AsyncIterable<SdkPart>; response: Promise<{ messages: unknown[] }> },
    base: Record<string, unknown>,
  ): AsyncIterable<SdkPart> {
    let messages = base.messages as unknown[];
    const total = { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, totalTokens: 0 };
    let written = 0;
    let searchRequests = 0;
    let fetchRequests = 0;
    let lastStep: SdkPart | undefined;
    let lastFinish: SdkPart | undefined;
    for (let round = 0; ; round++) {
      const result = call({ ...base, messages });
      this.paused = false;
      for await (const part of result.fullStream) {
        if (part.type === 'finish') lastFinish = part;
        else if (part.type === 'finish-step') {
          lastStep = part;
          const m = rec(part.providerMetadata).anthropic as Meta['anthropic'];
          written += m?.cacheCreationInputTokens ?? 0;
          const used = rec(rec(m?.usage).server_tool_use);
          searchRequests += typeof used.web_search_requests === 'number' ? used.web_search_requests : 0;
          fetchRequests += typeof used.web_fetch_requests === 'number' ? used.web_fetch_requests : 0;
        } else yield part;
      }
      const u = rec(lastFinish?.totalUsage);
      for (const k of ['inputTokens', 'outputTokens', 'cachedInputTokens', 'totalTokens'] as const)
        total[k] += typeof u[k] === 'number' ? (u[k] as number) : 0;
      if (!this.paused || round >= MAX_CONTINUATIONS) break;
      // The paused message goes back as it is (server_tool_use and its result with the provider's encrypted
      // content); no user message is added, the provider reads the trailing server_tool_use and resumes.
      messages = [...messages, ...((await result.response).messages ?? [])];
    }
    const meta = rec(lastStep?.providerMetadata);
    const a = rec(meta.anthropic);
    yield {
      ...lastStep,
      type: 'finish-step',
      providerMetadata: {
        ...meta,
        anthropic: {
          ...a,
          cacheCreationInputTokens: written,
          usage: {
            ...rec(a.usage),
            server_tool_use: { web_search_requests: searchRequests, web_fetch_requests: fetchRequests },
          },
        },
      },
    } as SdkPart;
    yield { ...lastFinish, type: 'finish', totalUsage: total } as SdkPart;
  }

  /** Does the usual stream handling leave this part alone? A server tool's own parts are not a call to run. */
  owns(part: SdkPart): boolean {
    switch (part.type) {
      case 'tool-input-start':
      case 'tool-input-delta':
      case 'tool-input-end': {
        const id = String(part.id ?? '');
        if (part.providerExecuted === true) this.serverIds.add(id);
        return this.serverIds.has(id);
      }
      case 'tool-call':
      case 'tool-result':
      case 'tool-error':
        return part.providerExecuted === true;
      case 'source':
      case 'raw':
        return true;
      default:
        return false;
    }
  }

  /** Passes on what a part of the stream means to the conductor, and says whether the usual handling must skip it. */
  *take(part: SdkPart, meta?: Meta): Generator<StreamChunk, boolean> {
    yield* this.chunks(part, meta);
    return this.owns(part);
  }

  /** The conductor's view of a server tool's part: what was searched, the pages that came back, the page cited. */
  chunks(part: SdkPart, meta?: Meta): StreamChunk[] {
    switch (part.type) {
      case 'tool-call': {
        if (part.providerExecuted !== true) return [];
        const tool =
          part.toolName === 'web_fetch' ? 'web_fetch' : part.toolName === 'web_search' ? 'web_search' : null;
        if (!tool) return [];
        const input = rec(typeof part.input === 'string' ? safeJson(part.input) : part.input);
        return [
          {
            type: 'server_tool',
            phase: 'start',
            callId: String(part.toolCallId),
            tool,
            ...(str(input.query) && { query: str(input.query) as string }),
            ...(str(input.url) && { url: str(input.url) as string }),
          },
        ];
      }
      case 'tool-result':
      case 'tool-error':
        return part.providerExecuted === true ? this.result(part) : [];
      case 'source': {
        const url = str(part.url);
        if (part.sourceType !== 'url' || !url || this.seen.has(`r:${url}`)) return [];
        this.seen.add(`r:${url}`);
        return [{ type: 'source', url, title: str(part.title), cited: false }];
      }
      case 'raw':
        return this.rawChunks(part.rawValue as Raw | undefined);
      case 'finish':
        return this.groundingChunks(meta);
      default:
        return [];
    }
  }

  private result(part: SdkPart): StreamChunk[] {
    const callId = String(part.toolCallId);
    // The AI SDK's stream names a result `output`, and a failed one a `tool-error` carrying the provider's error object.
    const failed = part.type === 'tool-error';
    const out = failed ? part.error : (part.output ?? part.result);
    if (part.toolName === 'web_fetch') {
      const r = rec(out);
      if (failed || part.isError === true || r.type === 'web_fetch_tool_result_error')
        return [
          {
            type: 'server_tool',
            phase: 'result',
            callId,
            tool: 'web_fetch',
            pages: [],
            error: str(r.errorCode) ?? 'failed',
          },
        ];
      this.resultFetches++;
      const url = str(r.url);
      const title = str(rec(r.content).title);
      return [
        {
          type: 'server_tool',
          phase: 'result',
          callId,
          tool: 'web_fetch',
          pages: url ? [{ title, url, age: null }] : [],
        },
      ];
    }
    if (part.toolName !== 'web_search') return [];
    // OpenAI: { action: { type: 'search', query }, sources: [{ type: 'url', url }] }
    if (!Array.isArray(out)) {
      const r = rec(out);
      if (failed || part.isError === true || r.type === 'web_search_tool_result_error')
        return [
          {
            type: 'server_tool',
            phase: 'result',
            callId,
            tool: 'web_search',
            pages: [],
            error: str(r.errorCode) ?? 'failed',
          },
        ];
      const action = rec(r.action);
      const sources = Array.isArray(r.sources) ? r.sources.map(rec) : [];
      if (action.type === 'search') this.resultSearches++;
      return [
        ...(str(action.query)
          ? [
              {
                type: 'server_tool',
                phase: 'start',
                callId,
                tool: 'web_search',
                query: str(action.query) as string,
              } as const,
            ]
          : []),
        {
          type: 'server_tool',
          phase: 'result',
          callId,
          tool: 'web_search',
          pages: sources.flatMap((s) =>
            str(s.url) ? [{ title: null, url: str(s.url) as string, age: null }] : [],
          ),
        },
      ];
    }
    this.resultSearches++;
    return [
      {
        type: 'server_tool',
        phase: 'result',
        callId,
        tool: 'web_search',
        pages: out.flatMap((p) => {
          const r = rec(p);
          return str(r.url) ? [{ title: str(r.title), url: str(r.url) as string, age: str(r.pageAge) }] : [];
        }),
      },
    ];
  }

  private rawChunks(raw: Raw | undefined): StreamChunk[] {
    if (!raw) return [];
    if (raw.type === 'message_delta' && raw.delta?.stop_reason)
      this.paused = raw.delta.stop_reason === 'pause_turn';
    if (raw.type !== 'content_block_delta' || raw.delta?.type !== 'citations_delta') return [];
    const c = rec(raw.delta.citation);
    const url = str(c.url);
    if (c.type !== 'web_search_result_location' || !url) return [];
    // Every citation is passed on, each where the text it supports ends, so the answer can mark that place; the
    // list of sources keeps a page once. The words the provider quoted from the page are not passed on: only the
    // page's title and address are shown (the page's text is data from a stranger).
    return [{ type: 'source', url, title: str(c.title), cited: true }];
  }

  /** Gemini reports its queries and pages in the answer's metadata, not as calls: shown the same way. */
  private groundingChunks(meta: Meta | undefined): StreamChunk[] {
    if (this.support.provider !== 'google') return [];
    const g = rec(meta?.google?.groundingMetadata);
    const asked = Array.isArray(g.webSearchQueries) ? (g.webSearchQueries as unknown[]) : [];
    const queries = asked.filter((q): q is string => typeof q === 'string');
    const chunks = Array.isArray(g.groundingChunks) ? (g.groundingChunks as unknown[]) : [];
    const pages = chunks.flatMap((c) => {
      const w = rec(rec(c).web);
      return str(w.uri) ? [{ title: str(w.title), url: str(w.uri) as string, age: null }] : [];
    });
    return queries.flatMap((q, i): StreamChunk[] => [
      { type: 'server_tool', phase: 'start', callId: `google-${i}`, tool: 'web_search', query: q },
      {
        type: 'server_tool',
        phase: 'result',
        callId: `google-${i}`,
        tool: 'web_search',
        pages: i === 0 ? pages : [],
      },
    ]);
  }

  /** How many uses the provider billed for this call. */
  uses(meta: Meta | undefined): { searches: number; fetches: number } {
    if (this.support.provider === 'google') {
      const q = meta?.google?.groundingMetadata?.webSearchQueries;
      return { searches: Array.isArray(q) ? q.length : 0, fetches: 0 };
    }
    const used = rec(rec(meta?.anthropic?.usage).server_tool_use);
    const billed = typeof used.web_search_requests === 'number' ? used.web_search_requests : undefined;
    const fetched = typeof used.web_fetch_requests === 'number' ? used.web_fetch_requests : undefined;
    return { searches: billed ?? this.resultSearches, fetches: fetched ?? this.resultFetches };
  }

  /** The cost of the searches, added to the call's own price, and the count to keep with the answer. */
  finishFields(
    m: ModelConfig,
    usage: CallUsage,
    meta: Meta | undefined,
  ): Pick<Extract<StreamChunk, { type: 'finish' }>, 'costUsd' | 'serverTools'> {
    const { searches, fetches } = this.uses(meta);
    if (searches === 0 && fetches === 0) return {};
    const usd = searchCostUsd(this.support, searches);
    return {
      ...(usd > 0 && { costUsd: priceOf(m, usage) + usd }),
      serverTools: { searches, fetches, usd },
    };
  }
}

function safeJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}

/** The words for a provider that refused its own web search (a 400 naming it): the answer goes on without. */
export const nativeOffWarning = (): Extract<StreamChunk, { type: 'warning' }> => ({
  type: 'warning',
  code: 'search.native_not_enabled',
  message:
    'The model’s own web search is not switched on for this account, so it was not used for this answer, and NVX Ancile’s search is there instead. Switch it on with the provider, or choose NVX Ancile’s search in Settings, Search the web.',
});

/** The run for this call, or null when it asks for no server tool or the model cannot take one. */
export function nativeRunFor(
  m: ModelConfig,
  req: { serverTools?: ServerToolsRequest | undefined },
): NativeRun | null {
  if (!req.serverTools?.web.search) return null;
  const support = nativeSearchOf(m);
  return support ? new NativeRun(support, req.serverTools) : null;
}
