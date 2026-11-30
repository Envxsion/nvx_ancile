/**
 * ------------------------------------------------------------------
 *  Title    |  Native web search in the Gateway
 *  Ref      |  design note: native web search
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  A turn can ask the provider to search for itself. Streams
 *           |  here are written from the providers' documented shapes
 *           |  (Anthropic's server_tool_use, web_search_tool_result,
 *           |  citations_delta and pause_turn; Gemini's
 *           |  groundingMetadata); nothing calls a real provider.
 *           |  Each test fails if the behaviour is removed: the tool
 *           |  versions on the wire, the search not run as a client
 *           |  tool, the cost per search, a paused turn sent on, an
 *           |  error result not billed, a model without search given
 *           |  none.
 * ------------------------------------------------------------------
 */

import type { ModelConfig } from '@nvx/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { nativeSearchOf, rewriteAnthropicBody, searchCostUsd } from '../../src/gateway/native-search';
import { AiSdkClient } from '../../src/gateway/providers';
import type { ModelRequest, StreamChunk } from '../../src/gateway/types';
import { priceOf } from '../../src/gateway/usage';

const model = (provider: string, provider_model: string, extra: Partial<ModelConfig> = {}): ModelConfig => ({
  id: `${provider}/${provider_model}`,
  provider,
  provider_model,
  display_name: provider_model,
  via: 'direct',
  family: provider,
  context_window: 200_000,
  max_output: 8_000,
  capabilities: ['tools'],
  price: { input_per_mtok: 3, output_per_mtok: 15 },
  enabled: true,
  ...extra,
});

const sse = (events: unknown[], named = true) =>
  new Response(
    events
      .map((e) => `${named ? `event: ${(e as { type: string }).type}\n` : ''}data: ${JSON.stringify(e)}\n\n`)
      .join(''),
    { headers: { 'content-type': 'text/event-stream' } },
  );

const ask = (extra: Partial<ModelRequest> = {}): ModelRequest => ({
  messages: [{ role: 'user', content: 'When was Claude Shannon born?' }],
  serverTools: { web: { search: true, fetch: true, maxUses: 3, allowedDomains: ['wikipedia.org'] } },
  ...extra,
});

async function run(m: ModelConfig, req: ModelRequest, responses: Response[]) {
  const bodies: Record<string, unknown>[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)) as Record<string, unknown>);
      const next = responses.shift();
      if (!next) throw new Error('no more responses recorded');
      return next;
    }),
  );
  const client = new AiSdkClient({ get: async () => 'sk-test' }, {});
  const out: StreamChunk[] = [];
  for await (const c of client.stream(m, req, new AbortController().signal)) out.push(c);
  return { bodies, out };
}

afterEach(() => vi.unstubAllGlobals());

/* ---- an Anthropic turn, in the documented shape ----------------------------------------------- */

const start = (usage: Record<string, unknown> = { input_tokens: 1200, output_tokens: 1 }) => ({
  type: 'message_start',
  message: {
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    model: 'claude-sonnet-5-5',
    content: [],
    stop_reason: null,
    stop_sequence: null,
    usage: { cache_creation_input_tokens: 0, cache_read_input_tokens: 0, ...usage },
  },
});

const searchBlocks = (from: number, id: string, query: string, results: unknown) => [
  {
    type: 'content_block_start',
    index: from,
    content_block: { type: 'server_tool_use', id, name: 'web_search', input: {} },
  },
  {
    type: 'content_block_delta',
    index: from,
    delta: { type: 'input_json_delta', partial_json: JSON.stringify({ query }) },
  },
  { type: 'content_block_stop', index: from },
  {
    type: 'content_block_start',
    index: from + 1,
    content_block: { type: 'web_search_tool_result', tool_use_id: id, content: results },
  },
  { type: 'content_block_stop', index: from + 1 },
];

const PAGES = [
  {
    type: 'web_search_result',
    url: 'https://en.wikipedia.org/wiki/Claude_Shannon',
    title: 'Claude Shannon - Wikipedia',
    encrypted_content: 'EqgfCioIARgBIiQ3YTAw',
    page_age: 'April 30, 2025',
  },
  {
    type: 'web_search_result',
    url: 'https://example.org/shannon',
    title: 'Shannon biography',
    encrypted_content: 'Eo8BCioIAhgB',
    page_age: null,
  },
];

const answer = (from: number, stop: string, searches: number) => [
  { type: 'content_block_start', index: from, content_block: { type: 'text', text: '' } },
  {
    type: 'content_block_delta',
    index: from,
    delta: { type: 'text_delta', text: 'Born on April 30, 1916.' },
  },
  {
    type: 'content_block_delta',
    index: from,
    delta: {
      type: 'citations_delta',
      citation: {
        type: 'web_search_result_location',
        url: 'https://en.wikipedia.org/wiki/Claude_Shannon',
        title: 'Claude Shannon - Wikipedia',
        encrypted_index: 'Eo8BCioIAhgBIiQyYjQ0',
        cited_text:
          'Claude Elwood Shannon (April 30, 1916 - February 24, 2001) was an American mathematician',
      },
    },
  },
  { type: 'content_block_stop', index: from },
  {
    type: 'message_delta',
    delta: { stop_reason: stop, stop_sequence: null },
    usage: { output_tokens: 300, server_tool_use: { web_search_requests: searches } },
  },
  { type: 'message_stop' },
];

const full = (stop = 'end_turn') => [
  start(),
  { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: "I'll look that up. " } },
  { type: 'content_block_stop', index: 0 },
  ...searchBlocks(1, 'srvtoolu_01', 'claude shannon birth date', PAGES),
  ...answer(3, stop, 1),
];

/** A turn with words and no search. */
const plainAnswer = () => [
  start(),
  { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
  { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'From what I know.' } },
  { type: 'content_block_stop', index: 0 },
  {
    type: 'message_delta',
    delta: { stop_reason: 'end_turn', stop_sequence: null },
    usage: { output_tokens: 20 },
  },
  { type: 'message_stop' },
];

const tools = (body: Record<string, unknown>) => (body.tools ?? []) as Record<string, unknown>[];

describe('which model can search by itself', () => {
  it.each([
    ['anthropic', 'claude-sonnet-5-5', 'web_search_20260209', 'web_fetch_20260209'],
    ['anthropic', 'claude-opus-4-6', 'web_search_20260209', 'web_fetch_20260209'],
    ['anthropic', 'claude-haiku-4-5', 'web_search_20250305', 'web_fetch_20250910'],
    ['anthropic', 'claude-sonnet-4-5', 'web_search_20250305', 'web_fetch_20250910'],
    ['google', 'gemini-2.5-flash', 'google_search', null],
    ['google', 'gemini-3-pro', 'google_search', null],
    ['openai', 'gpt-5', 'web_search', null],
  ])('%s %s takes %s', (provider, id, search, fetch) => {
    expect(nativeSearchOf(model(provider, id))?.tools).toEqual({ search, fetch });
  });

  it.each([
    ['ollama', 'llama3'],
    ['deepseek', 'deepseek-chat'],
    ['anthropic', 'claude-3-opus-20240229'],
    ['google', 'gemini-embedding-001'],
    ['openai', 'gpt-4o-audio-preview'],
    // 29 Nov: OpenRouter's web plugin searches on every request, so every tool round paid for one.
    ['openrouter', 'anthropic/claude-sonnet-4'],
  ])('%s %s gets none', (provider, id) => {
    expect(nativeSearchOf(model(provider, id))).toBeNull();
  });

  it('a GPU node or a model behind its own address is never assumed to search', () => {
    expect(nativeSearchOf(model('anthropic', 'claude-sonnet-5-5', { via: 'controller' }))).toBeNull();
    expect(
      nativeSearchOf(model('anthropic', 'claude-sonnet-5-5', { base_url: 'http://proxy.test/v1' })),
    ).toBeNull();
  });

  it('prices a search where the provider bills it', () => {
    const a = nativeSearchOf(model('anthropic', 'claude-sonnet-5-5'));
    const g2 = nativeSearchOf(model('google', 'gemini-2.5-flash'));
    const g3 = nativeSearchOf(model('google', 'gemini-3-pro'));
    if (!a || !g2 || !g3) throw new Error('support missing');
    expect(searchCostUsd(a, 3)).toBeCloseTo(0.03, 6);
    expect(searchCostUsd(g3, 2)).toBeCloseTo(0.028, 6);
    expect(searchCostUsd(g2, 2)).toBeCloseTo(0.035, 6); // one grounded prompt, however many queries
    expect(searchCostUsd(a, 0)).toBe(0);
  });
});

describe('the Anthropic tool versions on the wire', () => {
  it('renames the 2025 names the SDK writes to the 2026 pair, direct callers only', () => {
    const body = JSON.stringify({
      model: 'm',
      tools: [
        { type: 'web_search_20250305', name: 'web_search', max_uses: 3 },
        { type: 'web_fetch_20250910', name: 'web_fetch' },
        { name: 'fs_read', input_schema: {} },
      ],
    });
    const out = JSON.parse(
      rewriteAnthropicBody(body, { search: 'web_search_20260209', fetch: 'web_fetch_20260209' }),
    ) as { tools: Record<string, unknown>[] };
    expect(out.tools[0]).toEqual({
      type: 'web_search_20260209',
      name: 'web_search',
      max_uses: 3,
      allowed_callers: ['direct'],
    });
    expect(out.tools[1]).toMatchObject({ type: 'web_fetch_20260209', allowed_callers: ['direct'] });
    expect(out.tools[2]).toEqual({ name: 'fs_read', input_schema: {} });
  });

  it('leaves a body alone when the model keeps the 2025 names', () => {
    const body = JSON.stringify({ tools: [{ type: 'web_search_20250305', name: 'web_search' }] });
    expect(rewriteAnthropicBody(body, { search: 'web_search_20250305', fetch: 'web_fetch_20250910' })).toBe(
      body,
    );
    expect(rewriteAnthropicBody('not json', { search: 'web_search_20260209', fetch: null })).toBe('not json');
  });
});

describe('an Anthropic turn that searches', () => {
  const sonnet = model('anthropic', 'claude-sonnet-5-5');

  it('offers the 2026 tools with the limits and domains, and reports what was searched and found', async () => {
    const { bodies, out } = await run(sonnet, ask(), [sse(full())]);
    const sent = tools(bodies[0] as Record<string, unknown>);
    expect(sent.find((t) => t.name === 'web_search')).toMatchObject({
      type: 'web_search_20260209',
      max_uses: 3,
      allowed_domains: ['wikipedia.org'],
      allowed_callers: ['direct'],
    });
    expect(sent.find((t) => t.name === 'web_fetch')).toMatchObject({ type: 'web_fetch_20260209' });

    // The search is the provider's: it is never handed to the conductor as a tool to run.
    expect(out.filter((c) => c.type === 'tool_call')).toEqual([]);

    const started = out.find((c) => c.type === 'server_tool' && c.phase === 'start');
    expect(started).toMatchObject({
      tool: 'web_search',
      callId: 'srvtoolu_01',
      query: 'claude shannon birth date',
    });
    const done = out.find((c) => c.type === 'server_tool' && c.phase === 'result');
    expect(done).toMatchObject({
      pages: [
        {
          title: 'Claude Shannon - Wikipedia',
          url: 'https://en.wikipedia.org/wiki/Claude_Shannon',
          age: 'April 30, 2025',
        },
        { title: 'Shannon biography', url: 'https://example.org/shannon', age: null },
      ],
    });
    // The page the answer's words rest on, as the provider tied them: its title and address, not its words.
    expect(out.filter((c) => c.type === 'source' && c.cited)).toEqual([
      {
        type: 'source',
        url: 'https://en.wikipedia.org/wiki/Claude_Shannon',
        title: 'Claude Shannon - Wikipedia',
        cited: true,
      },
    ]);
    expect(
      out
        .filter((c) => c.type === 'text')
        .map((c) => (c as { delta: string }).delta)
        .join(''),
    ).toContain('Born on April 30, 1916.');
  });

  it('prices the search into the call and counts it', async () => {
    const { out } = await run(sonnet, ask(), [sse(full())]);
    const fin = out.find((c) => c.type === 'finish');
    if (fin?.type !== 'finish') throw new Error('no finish');
    expect(fin.serverTools).toEqual({ searches: 1, fetches: 0, usd: 0.01 });
    expect(fin.costUsd).toBeCloseTo(priceOf(sonnet, fin.usage) + 0.01, 8);
    expect(fin.usage.outputTokens).toBe(300);
  });

  it('keeps the 2025 names for an older model', async () => {
    const { bodies } = await run(model('anthropic', 'claude-haiku-4-5'), ask(), [sse(full())]);
    const search = tools(bodies[0] as Record<string, unknown>).find((t) => t.name === 'web_search');
    expect(search).toMatchObject({ type: 'web_search_20250305' });
    expect(search).not.toHaveProperty('allowed_callers');
  });

  it('a search that failed is shown as failed and is not billed', async () => {
    const failed = [
      start(),
      ...searchBlocks(0, 'srvtoolu_02', 'x', {
        type: 'web_search_tool_result_error',
        error_code: 'max_uses_exceeded',
      }),
      ...answer(2, 'end_turn', 0),
    ];
    const { out } = await run(sonnet, ask(), [sse(failed)]);
    expect(out.find((c) => c.type === 'server_tool' && c.phase === 'result')).toMatchObject({
      error: 'max_uses_exceeded',
      pages: [],
    });
    const fin = out.find((c) => c.type === 'finish');
    if (fin?.type !== 'finish') throw new Error('no finish');
    expect(fin.serverTools).toBeUndefined();
    expect(fin.costUsd).toBeUndefined();
  });

  it('sends a paused turn on with its own content and no added message, and adds the two halves up', async () => {
    const paused = [
      start({ input_tokens: 1000, output_tokens: 1 }),
      ...searchBlocks(0, 'srvtoolu_01', 'first', PAGES),
      {
        type: 'message_delta',
        delta: { stop_reason: 'pause_turn', stop_sequence: null },
        usage: { output_tokens: 80, server_tool_use: { web_search_requests: 1 } },
      },
      { type: 'message_stop' },
    ];
    const second = [start({ input_tokens: 1500, output_tokens: 1 }), ...answer(0, 'end_turn', 1)];
    const { bodies, out } = await run(sonnet, ask(), [sse(paused), sse(second)]);
    expect(bodies).toHaveLength(2);
    const messages = (bodies[1] as { messages: { role: string; content: unknown }[] }).messages;
    // The user's question, then the paused assistant message: no "continue" from the user.
    expect(messages.map((x) => x.role)).toEqual(['user', 'assistant']);
    const blocks = messages[1]?.content as { type: string; encrypted_content?: unknown; content?: unknown }[];
    expect(blocks.map((b) => b.type)).toEqual(['server_tool_use', 'web_search_tool_result']);
    expect(JSON.stringify(blocks[1])).toContain('EqgfCioIARgBIiQ3YTAw'); // the provider's encrypted content, unchanged
    const fin = out.filter((c) => c.type === 'finish');
    expect(fin).toHaveLength(1); // one answer, one finish
    const f = fin[0];
    if (f?.type !== 'finish') throw new Error('no finish');
    expect(f.usage.inputTokens).toBe(2500);
    expect(f.usage.outputTokens).toBe(380);
    expect(f.serverTools).toMatchObject({ searches: 2, usd: 0.02 });
    expect(
      out
        .filter((c) => c.type === 'text')
        .map((c) => (c as { delta: string }).delta)
        .join(''),
    ).toContain('Born on April 30');
  });

  it('stops sending a turn on after a few pauses', async () => {
    const pause = () =>
      sse([
        start(),
        ...searchBlocks(0, 'srvtoolu_01', 'q', PAGES),
        {
          type: 'message_delta',
          delta: { stop_reason: 'pause_turn', stop_sequence: null },
          usage: { output_tokens: 5 },
        },
        { type: 'message_stop' },
      ]);
    const { bodies } = await run(sonnet, ask(), [pause(), pause(), pause(), pause(), pause()]);
    expect(bodies).toHaveLength(4); // the first call and three sends on
  });

  it('goes on without the search, and says so, when the provider says web search is not enabled', async () => {
    const refused = new Response(
      JSON.stringify({
        type: 'error',
        error: { type: 'invalid_request_error', message: 'Web search is not enabled for your organization.' },
      }),
      { status: 400, headers: { 'content-type': 'application/json' } },
    );
    const { bodies, out } = await run(sonnet, ask(), [refused, sse(plainAnswer())]);
    expect(bodies).toHaveLength(2);
    expect(JSON.stringify(bodies[0]?.tools)).toContain('web_search');
    expect(JSON.stringify(bodies[1]?.tools ?? [])).not.toContain('web_search');
    expect(out.find((c) => c.type === 'repair')).toMatchObject({
      kind: 'dropped_field',
      subject: 'serverTools',
    });
    expect(out.find((c) => c.type === 'warning')).toMatchObject({ code: 'search.native_not_enabled' });
    expect(out.some((c) => c.type === 'finish')).toBe(true);
  });

  it('gives a model with no native search no search tool, even when one is asked for', async () => {
    const { bodies } = await run(
      model('deepseek', 'deepseek-chat', { base_url: 'http://x.test/v1' }),
      ask(),
      [
        sse(
          [
            {
              id: '1',
              object: 'chat.completion.chunk',
              created: 1,
              model: 'd',
              choices: [{ index: 0, delta: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
            },
          ],
          false,
        ),
      ],
    );
    expect(JSON.stringify(bodies[0])).not.toMatch(/web_search|web_fetch|plugins/);
  });
});

/* ---- Gemini ------------------------------------------------------------------------------------- */

const grounded = (queries: string[]) => ({
  candidates: [
    {
      content: { role: 'model', parts: [{ text: 'Born on April 30, 1916.' }] },
      finishReason: 'STOP',
      groundingMetadata: {
        webSearchQueries: queries,
        groundingChunks: [
          { web: { uri: 'https://en.wikipedia.org/wiki/Claude_Shannon', title: 'wikipedia.org' } },
          { web: { uri: 'https://example.org/shannon', title: 'example.org' } },
        ],
        groundingSupports: [
          {
            segment: { startIndex: 0, endIndex: 22, text: 'Born on April 30, 1916.' },
            groundingChunkIndices: [0],
          },
        ],
      },
    },
  ],
  usageMetadata: { promptTokenCount: 40, candidatesTokenCount: 12, totalTokenCount: 52 },
});

describe('a Gemini turn that searches', () => {
  it('offers Google Search, reports each query and its pages, and bills one grounded prompt on 2.x', async () => {
    const m = model('google', 'gemini-2.5-flash');
    const { bodies, out } = await run(m, ask(), [
      sse([grounded(['claude shannon birth date', 'shannon born'])], false),
    ]);
    expect(JSON.stringify((bodies[0] as { tools?: unknown }).tools)).toContain('googleSearch');
    expect(
      out
        .filter((c) => c.type === 'server_tool' && c.phase === 'start')
        .map((c) => (c as { query?: string }).query),
    ).toEqual(['claude shannon birth date', 'shannon born']);
    expect(out.find((c) => c.type === 'server_tool' && c.phase === 'result')).toMatchObject({
      pages: [
        { url: 'https://en.wikipedia.org/wiki/Claude_Shannon' },
        { url: 'https://example.org/shannon' },
      ],
    });
    expect(out.some((c) => c.type === 'source' && c.url === 'https://example.org/shannon')).toBe(true);
    const fin = out.find((c) => c.type === 'finish');
    if (fin?.type !== 'finish') throw new Error('no finish');
    expect(fin.serverTools).toEqual({ searches: 2, fetches: 0, usd: 0.035 });
    expect(fin.costUsd).toBeCloseTo(priceOf(m, fin.usage) + 0.035, 8);
  });

  it('bills each query on Gemini 3', async () => {
    const m = model('google', 'gemini-3-pro');
    const { out } = await run(m, ask(), [sse([grounded(['a', 'b'])], false)]);
    const fin = out.find((c) => c.type === 'finish');
    if (fin?.type !== 'finish') throw new Error('no finish');
    expect(fin.serverTools).toEqual({ searches: 2, fetches: 0, usd: 0.028 });
  });

  it('bills nothing when Gemini did not search', async () => {
    const m = model('google', 'gemini-2.5-flash');
    const plain = grounded([]);
    (plain.candidates[0] as { groundingMetadata?: unknown }).groundingMetadata = undefined;
    const { out } = await run(m, ask(), [sse([plain], false)]);
    const fin = out.find((c) => c.type === 'finish');
    if (fin?.type !== 'finish') throw new Error('no finish');
    expect(fin.serverTools).toBeUndefined();
    expect(fin.costUsd).toBeUndefined();
  });
});

describe('an OpenRouter turn', () => {
  it('is sent no web plugin, which would search (and bill) on every round of a tool loop', async () => {
    const { bodies } = await run(model('openrouter', 'anthropic/claude-sonnet-4'), ask(), [
      sse(
        [
          {
            id: '1',
            object: 'chat.completion.chunk',
            created: 1,
            model: 'x',
            choices: [{ index: 0, delta: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
          },
        ],
        false,
      ),
    ]);
    expect((bodies[0] as { plugins?: unknown }).plugins).toBeUndefined();
  });
});
