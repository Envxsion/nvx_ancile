/**
 * ------------------------------------------------------------------
 *  Title    |  Native web search for a thread: decision, record, sources
 *  Ref      |  NW1 · design note: native web search
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  The setting decides who searches; a model without a
 *           |  search of its own, a private scope and a refusal from
 *           |  the permission gate each leave the turn on NVX Ancile's
 *           |  search; the decision is made once per run on the real
 *           |  request; every search the provider ran is a step in the
 *           |  run; the pages the answer rests on become citations.
 * ------------------------------------------------------------------
 */

import type { ModelConfig, Part } from '@nvx/contracts';
import { describe, expect, it, vi } from 'vitest';
import {
  NATIVE_MAX_USES,
  nativeWebEvents,
  nativeWebPlanner,
  type RoundHost,
  webRoundEnd,
} from '../../src/conductor/native-web';
import { closeWebSources, type WebHost } from '../../src/conductor/web-sources';
import type { ModelRequest } from '../../src/gateway/types';

const model = (provider: string, provider_model: string): ModelConfig => ({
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
});

function host(
  o: {
    /** The value everywhere. */
    mode?: string;
    /** A value of the thread's own, and of its notebook's. */
    thread?: string;
    notebook?: string;
    private?: boolean | 'throws';
    unbound?: boolean;
    outcome?: 'allow' | 'ask' | 'deny';
  } = {},
): {
  h: () => never;
  check: ReturnType<typeof vi.fn>;
} {
  const check = vi.fn(async () => ({ outcome: o.outcome ?? 'allow' }));
  const own = (v: string | undefined) => (v === undefined ? {} : { 'web.search': v });
  const h = () =>
    ({
      gate: o.unbound ? undefined : { check },
      isPrivate: async () => {
        if (o.private === 'throws') throw new Error('scope store down');
        return o.private === true;
      },
      preferences: {
        get: async (scope: string) => ({
          values: scope.startsWith('thread:')
            ? own(o.thread)
            : scope.startsWith('notebook:')
              ? own(o.notebook)
              : own(o.mode),
        }),
      },
      owner: { userId: 'u1', workspaceId: 'w1' },
    }) as never;
  return { h, check };
}

const req = (extra: Partial<ModelRequest> = {}): ModelRequest => ({
  messages: [{ role: 'user', content: 'What is new in Postgres 18?' }],
  meta: { threadId: 't1', notebookId: 'n1' },
  ...extra,
});

const sonnet = model('anthropic', 'claude-sonnet-5-5');
const ask = (p: ReturnType<typeof nativeWebPlanner>, m = sonnet, r = req(), runId = 'run1') =>
  p.plan({ model: m, req: r, runId, traceId: 'tr1' });

describe('the decision for a turn', () => {
  it('searches natively by default for a model that can, and asks the gate once on the real request', async () => {
    const { h, check } = host();
    const p = nativeWebPlanner(h);
    const out = await ask(p);
    expect(out).toEqual({ web: { search: true, fetch: true, maxUses: NATIVE_MAX_USES } });
    expect(check).toHaveBeenCalledTimes(1);
    expect(check.mock.calls[0]?.[0]).toMatchObject({
      action: 'web.search',
      resource: 'web:search/native',
      toolTier: 'gated',
      eased: true,
      runId: 'run1',
      scope: { threadId: 't1', notebookId: 'n1', workspaceId: 'w1' },
      args: {
        native: true,
        provider: 'anthropic',
        tools: ['web_search_20260209', 'web_fetch_20260209'],
        max_uses: NATIVE_MAX_USES,
      },
    });
    // The next round of the same run is not asked again; another run is.
    expect(await ask(p)).toBeDefined();
    expect(check).toHaveBeenCalledTimes(1);
    await ask(p, sonnet, req(), 'run2');
    expect(check).toHaveBeenCalledTimes(2);
  });

  it.each(['ancile', 'off'])('does nothing when the setting is %s', async (mode) => {
    const { h, check } = host({ mode });
    expect(await ask(nativeWebPlanner(h))).toBeUndefined();
    expect(check).not.toHaveBeenCalled();
  });

  it('a thread’s own value beats its notebook’s, and the notebook’s beats everywhere', async () => {
    // Everywhere says native, the thread says NVX Ancile’s search: nothing searches natively.
    const a = host({ mode: 'native', thread: 'ancile' });
    expect(await ask(nativeWebPlanner(a.h))).toBeUndefined();
    expect(a.check).not.toHaveBeenCalled();
    // Everywhere says Off, the thread says native: the thread wins.
    expect(await ask(nativeWebPlanner(host({ mode: 'off', thread: 'native' }).h))).toBeDefined();
    // The notebook says Off, the thread has none: the notebook wins over everywhere.
    expect(await ask(nativeWebPlanner(host({ mode: 'native', notebook: 'off' }).h))).toBeUndefined();
    // A thread with no value of its own inherits whatever is stored wider, today and after a change.
    expect(await ask(nativeWebPlanner(host({ notebook: 'native', mode: 'ancile' }).h))).toBeDefined();
    expect(await ask(nativeWebPlanner(host({ mode: 'ancile' }).h))).toBeUndefined();
  });

  it('a private scope never searches natively, whatever any level says', async () => {
    for (const o of [{ thread: 'native' }, { notebook: 'native' }, { mode: 'native' }, {}]) {
      const { h, check } = host({ ...o, private: true });
      expect(await ask(nativeWebPlanner(h))).toBeUndefined();
      expect(check).not.toHaveBeenCalled();
    }
  });

  it('skips a document it cannot read, and the others still decide', async () => {
    const h = () =>
      ({
        gate: { check: vi.fn(async () => ({ outcome: 'allow' })) },
        isPrivate: async () => false,
        preferences: {
          get: async (scope: string) => {
            if (scope.startsWith('thread:')) throw new Error('settings down');
            return { values: { 'web.search': 'off' } };
          },
        },
        owner: { userId: 'u1', workspaceId: 'w1' },
      }) as never;
    // The thread’s document could not be read; everywhere says Off, so it is off.
    expect(await ask(nativeWebPlanner(h))).toBeUndefined();
  });

  it('after the model’s own search could not carry on, the rest of the run is left to NVX Ancile’s search', async () => {
    const { h, check } = host();
    const p = nativeWebPlanner(h);
    expect(await ask(p, sonnet, req(), 'run9')).toBeDefined();
    p.fellBack?.('run9');
    expect(await ask(p, sonnet, req(), 'run9')).toBeUndefined();
    // The next run starts afresh, and asks the gate again.
    expect(await ask(p, sonnet, req(), 'run10')).toBeDefined();
    expect(check).toHaveBeenCalledTimes(2);
  });

  it('the NVX Ancile setting never turns into the model’s own search, after a fallback or any other way', async () => {
    const { h, check } = host({ mode: 'ancile' });
    const p = nativeWebPlanner(h);
    expect(await ask(p, sonnet, req(), 'run1')).toBeUndefined();
    p.fellBack?.('run1');
    expect(await ask(p, sonnet, req(), 'run1')).toBeUndefined();
    expect(check).not.toHaveBeenCalled();
  });

  it('gives a model with no search of its own none, and does not ask', async () => {
    const { h, check } = host();
    expect(await ask(nativeWebPlanner(h), model('ollama', 'llama3'))).toBeUndefined();
    expect(check).not.toHaveBeenCalled();
  });

  it('keeps a private scope on NVX Ancile’s search, and any doubt about the scope counts as private', async () => {
    for (const o of [{ private: true }, { private: 'throws' }, { unbound: true }] as const) {
      const { h, check } = host(o);
      expect(await ask(nativeWebPlanner(h))).toBeUndefined();
      expect(check).not.toHaveBeenCalled();
    }
  });

  it.each(['ask', 'deny'] as const)(
    'leaves the turn on NVX Ancile’s search when the gate says %s',
    async (outcome) => {
      const { h } = host({ outcome });
      expect(await ask(nativeWebPlanner(h))).toBeUndefined();
    },
  );

  it('offers Gemini 2.x its search only on a turn with no tools of Ancile’s, and Gemini 3 either way', async () => {
    const { h } = host();
    const p = nativeWebPlanner(h);
    const withTools = req({ tools: [{ name: 'fs_read', description: 'x', inputSchema: {} }] });
    expect(await ask(p, model('google', 'gemini-2.5-flash'), withTools, 'a')).toBeUndefined();
    expect(await ask(p, model('google', 'gemini-2.5-flash'), req(), 'b')).toEqual({
      web: { search: true, fetch: false, maxUses: NATIVE_MAX_USES },
    });
    expect(await ask(p, model('google', 'gemini-3-pro'), withTools, 'c')).toBeDefined();
  });
});

describe('what the run shows', () => {
  const turn = { parts: [] as Part[] };

  it('records each search with its query, and the pages that came back', () => {
    expect(
      nativeWebEvents(
        {
          type: 'server_tool',
          phase: 'start',
          callId: 's1',
          tool: 'web_search',
          query: 'postgres 18 release notes',
        },
        turn,
      ),
    ).toEqual([
      expect.objectContaining({
        type: 'tool.call',
        call_id: 'native-s1',
        tool: 'web_search',
        args_preview: expect.objectContaining({ query: 'postgres 18 release notes' }),
        title: 'Searching the web for “postgres 18 release notes”',
      }),
    ]);
    const [done] = nativeWebEvents(
      {
        type: 'server_tool',
        phase: 'result',
        callId: 's1',
        tool: 'web_search',
        pages: [
          { title: 'PostgreSQL 18 Released', url: 'https://www.postgresql.org/about/news/18', age: null },
          { title: null, url: 'https://lwn.net/postgres-18', age: null },
        ],
      },
      turn,
    );
    expect(done).toMatchObject({ type: 'tool.result', call_id: 'native-s1', ok: true });
    expect((done as { preview: string }).preview).toContain('2 pages: PostgreSQL 18 Released; lwn.net');
  });

  it('records a failed search as failed', () => {
    const [done] = nativeWebEvents(
      {
        type: 'server_tool',
        phase: 'result',
        callId: 's2',
        tool: 'web_search',
        pages: [],
        error: 'max_uses_exceeded',
      },
      turn,
    );
    expect(done).toMatchObject({ type: 'tool.result', ok: false });
    expect((done as { preview: string }).preview).toContain('max_uses_exceeded');
  });

  it('records a page read as a step', () => {
    const [call] = nativeWebEvents(
      { type: 'server_tool', phase: 'start', callId: 'f1', tool: 'web_fetch', url: 'https://example.org/a' },
      turn,
    );
    expect(call).toMatchObject({ tool: 'web_fetch', title: 'Reading https://example.org/a' });
  });
});

describe('the sources of an answer', () => {
  const src = (url: string, cited: boolean, title: string | null = null) =>
    ({ type: 'source', url, title, cited }) as const;
  const text = (t: string): Part => ({ type: 'text', text: t });
  const turn = (parts: Part[] = [text('')]): RoundHost => ({ parts, queue: [], nextSeq: 1 });
  const say = (t: RoundHost, more: string) => {
    const last = t.parts.at(-1);
    if (last?.type === 'text') last.text += more;
  };
  const write = (t: RoundHost) => (m: string) => say(t, m);
  const refs = (t: RoundHost) =>
    t.parts.filter((p): p is Extract<Part, { type: 'citation_ref' }> => p.type === 'citation_ref');
  const answer = (t: RoundHost) => t.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('');

  it('marks a page the provider tied to the text right where it is cited, and lists it once', () => {
    const t = turn([text('Born in 1916.')]);
    nativeWebEvents(src('https://a.example/shannon', true, 'Shannon'), t, write(t));
    say(t, ' Died in 2001.');
    nativeWebEvents(src('https://a.example/shannon', true, 'Shannon'), t, write(t));
    nativeWebEvents(src('https://b.example/obit', true, 'Obituary'), t, write(t));
    // A second citation of the same page straight after the first adds nothing more.
    nativeWebEvents(src('https://b.example/obit', true, 'Obituary'), t, write(t));
    expect(answer(t)).toBe('Born in 1916. [1] Died in 2001. [1][2]');
    const out = webRoundEnd(t, { runId: 'r' });
    expect(out.tail).toBe('');
    expect(refs(t).map((r) => [r.marker, r.source_title, r.url])).toEqual([
      [1, 'Shannon', 'https://a.example/shannon'],
      [2, 'Obituary', 'https://b.example/obit'],
    ]);
  });

  it('shows only a title and an address: the words the provider quoted are not kept', () => {
    const t = turn([text('Yes.')]);
    nativeWebEvents(
      { type: 'source', url: 'https://a.example/x', title: 'X', cited: true, quote: 'secret page text' },
      t,
      write(t),
    );
    webRoundEnd(t, { runId: 'r' });
    expect(refs(t)[0]).toMatchObject({ quote: '', source_title: 'X', url: 'https://a.example/x' });
    expect(JSON.stringify(t.parts)).not.toContain('secret page text');
  });

  it('with no marker in the text, the pages the provider cited close as one line of markers', () => {
    const t = turn([text('Answer.')]);
    nativeWebEvents(src('https://a.example/1', false, 'Result only'), t);
    nativeWebEvents(src('https://b.example/2', true, 'Cited page'), t); // no `write`: nowhere to put it
    const out = webRoundEnd(t, { runId: 'r' });
    expect(out.tail).toBe('\n\n[1]');
    expect(answer(t)).toBe('Answer.\n\n[1]');
    expect(refs(t).map((r) => [r.marker, r.source_title])).toEqual([[1, 'Cited page']]);
  });

  it('falls back to the pages a search returned when it tied none, five at most, and numbers on from earlier citations', () => {
    const earlier: Part = {
      type: 'citation_ref',
      marker: 3,
      chunk_id: 'c',
      source_id: 's',
      char_start: 0,
      char_end: 1,
      quote: 'q',
    };
    const t = turn([earlier, text('Answer.')]);
    for (let i = 1; i <= 7; i++)
      nativeWebEvents(src(`https://www.site${i}.example/p`, false, i === 2 ? null : `Page ${i}`), t);
    nativeWebEvents(src('javascript:alert(1)', true, 'Bad'), t);
    nativeWebEvents(src('ftp://files.example/x', false, 'Not the web'), t);
    const out = webRoundEnd(t, { runId: 'r' });
    expect(out.tail).toBe('\n\n[4][5][6][7][8]');
    expect(refs(t).map((r) => [r.marker, r.source_title])).toEqual([
      [3, undefined],
      [4, 'Page 1'],
      [5, 'site2.example'],
      [6, 'Page 3'],
      [7, 'Page 4'],
      [8, 'Page 5'],
    ]);
  });

  it('is not closed while the answer goes on to call a tool, and is closed once at the end', () => {
    const t = turn([text('Looking.')]);
    nativeWebEvents(src('https://a.example/1', true, 'One'), t);
    t.queue.push({ callId: 'c1', tool: 'fs_read', args: {}, seq: 1 });
    expect(webRoundEnd(t, { runId: 'r' }).tail).toBe('');
    expect(refs(t)).toEqual([]);
    t.queue.length = 0;
    expect(webRoundEnd(t, { runId: 'r' }).tail).toBe('\n\n[1]');
    expect(webRoundEnd(t, { runId: 'r' }).tail).toBe('');
    expect(refs(t)).toHaveLength(1);
  });

  it('leaves an answer that searched nothing alone', () => {
    const t = turn([text('From what I know.')]);
    expect(webRoundEnd(t, { runId: 'r' })).toEqual({ events: [], tail: '' });
    expect(answer(t)).toBe('From what I know.');
  });
});

describe('when the model’s own search cannot carry on', () => {
  const ran = (t: RoundHost, query: string, pages: number, error?: string) => {
    nativeWebEvents({ type: 'server_tool', phase: 'start', callId: 's1', tool: 'web_search', query }, t);
    nativeWebEvents(
      {
        type: 'server_tool',
        phase: 'result',
        callId: 's1',
        tool: 'web_search',
        pages: Array.from({ length: pages }, (_, i) => ({
          title: `P${i}`,
          url: `https://x.example/${i}`,
          age: null,
        })),
        ...(error && { error }),
      },
      t,
    );
  };
  const turn = (): RoundHost => ({
    parts: [{ type: 'text', text: 'I could not search.' }],
    queue: [],
    nextSeq: 4,
  });
  const planner = () => ({ fellBack: vi.fn() });

  it('an error: the rest of the run is NVX Ancile’s search, a step says so, and one search is made with the same words', () => {
    const t = turn();
    const p = planner();
    ran(t, 'postgres 18 release', 0, 'unavailable');
    const out = webRoundEnd(t, { runId: 'run1', planner: p });
    expect(p.fellBack).toHaveBeenCalledWith('run1');
    const [note, noteDone, call] = out.events;
    expect(note).toMatchObject({ type: 'tool.call', call_id: 'native-fallback-4' });
    expect((note as { title: string }).title).toBe(
      'The model’s own search could not finish (unavailable). NVX Ancile’s search carries on.',
    );
    expect(noteDone).toMatchObject({ type: 'tool.result', call_id: 'native-fallback-4', ok: true });
    // The search itself is an ordinary call: queued, kept as a part, and shown as a step.
    expect(call).toMatchObject({
      type: 'tool.call',
      tool: 'web_search',
      args_preview: { query: 'postgres 18 release' },
    });
    expect(t.queue).toEqual([
      { callId: 'ancile-web-4', tool: 'web_search', args: { query: 'postgres 18 release' }, seq: 4 },
    ]);
    expect(t.parts.at(-1)).toMatchObject({ type: 'tool_call', call_id: 'ancile-web-4', tool: 'web_search' });
    expect(t.nextSeq).toBe(5);
    // The answer is not over (a call is waiting), so no list is closed yet.
    expect(out.tail).toBe('');
  });

  it('a search that found nothing is carried on the same way', () => {
    const t = turn();
    const p = planner();
    ran(t, 'obscure thing', 0);
    const out = webRoundEnd(t, { runId: 'run1', planner: p });
    expect((out.events[0] as { title: string }).title).toBe(
      'The model’s own search found nothing. NVX Ancile’s search carries on.',
    );
    expect(t.queue).toHaveLength(1);
  });

  it('the limit: with pages already found, later rounds are NVX Ancile’s but no search is made for the model', () => {
    const t = turn();
    const p = planner();
    ran(t, 'first', 3);
    nativeWebEvents(
      {
        type: 'server_tool',
        phase: 'result',
        callId: 's2',
        tool: 'web_search',
        pages: [],
        error: 'max_uses_exceeded',
      },
      t,
    );
    const out = webRoundEnd(t, { runId: 'run1', planner: p, maxUses: 5 });
    expect(p.fellBack).toHaveBeenCalledOnce();
    expect((out.events[0] as { title: string }).title).toBe(
      'The model’s own search reached its limit of 5 searches. NVX Ancile’s search carries on.',
    );
    expect(t.queue).toEqual([]);
  });

  it('is said once, and the search is made once, however many rounds come after', () => {
    const t = turn();
    const p = planner();
    ran(t, 'a', 0, 'unavailable');
    webRoundEnd(t, { runId: 'run1', planner: p });
    t.queue.length = 0;
    ran(t, 'b', 0, 'unavailable');
    const again = webRoundEnd(t, { runId: 'run1', planner: p });
    expect(again.events).toEqual([]);
    expect(t.queue).toEqual([]);
    expect(p.fellBack).toHaveBeenCalledOnce();
  });

  it('does not make a call for Gemini, whose calls carry a signature a made-up one cannot, but still says so', () => {
    const t = turn();
    ran(t, 'a', 0, 'unavailable');
    const out = webRoundEnd(t, { runId: 'run1', planner: planner(), provider: 'google' });
    expect(out.events).toHaveLength(2);
    expect(t.queue).toEqual([]);
  });

  it('does not make a call when the model went on to call a tool of its own', () => {
    const t = turn();
    t.queue.push({ callId: 'c1', tool: 'read_page', args: { url: 'https://x.example' }, seq: 3 });
    ran(t, 'a', 0, 'unavailable');
    webRoundEnd(t, { runId: 'run1', planner: planner() });
    expect(t.queue.map((c) => c.callId)).toEqual(['c1']);
  });

  it('says nothing when the search worked', () => {
    const t = turn();
    const p = planner();
    ran(t, 'fine', 2);
    expect(webRoundEnd(t, { runId: 'run1', planner: p }).events).toEqual([]);
    expect(p.fellBack).not.toHaveBeenCalled();
  });
});

describe('the list of an answer, read as a host', () => {
  it('closeWebSources on a turn with no list adds nothing', () => {
    const t: WebHost = { parts: [{ type: 'text', text: 'Hello.' }] };
    expect(closeWebSources(t)).toBe('');
    expect(t.parts).toHaveLength(1);
  });
});
