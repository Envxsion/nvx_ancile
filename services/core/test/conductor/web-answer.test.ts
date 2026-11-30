/**
 * ------------------------------------------------------------------
 *  Title    |  A web answer through the real turn: one list, Off, fallback
 *  Ref      |  NW1 · docs/search.md (One list of sources, Off means off,
 *           |  Fallback) · conductor/native-web.ts · conductor/web-sources.ts
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  Through the real conductor (the harness: gate, tools,
 *           |  worker, message store), with a scripted provider:
 *           |  a page the provider cited is marked in the text and is
 *           |  one citation; NVX Ancile's searches are numbered into the
 *           |  same list and a page both found is one entry; Off keeps
 *           |  the web tools out of the request and refuses a call to
 *           |  one in plain words; a provider search that failed carries
 *           |  on with NVX Ancile's, a step says so, and the answer
 *           |  cites what it found.
 *  How      |  The harness's fake provider is replaced for the model
 *           |  rounds by a script (one list of chunks per round); its
 *           |  utility calls (titles, suggestions) are left to it. The
 *           |  search layer is a stand-in that returns fixed pages. The
 *           |  tools are declared `auto` here only so no approval is
 *           |  needed to run them; the gate still decides each call.
 * ------------------------------------------------------------------
 */

import type { Part } from '@nvx/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { utilityTask } from '../../src/gateway/offline-utility';
import type { ModelRequest, StreamChunk } from '../../src/gateway/types';
import type { SearchLayer } from '../../src/search/layer';
import { searchTools } from '../../src/search/tools';
import { bindWebMode } from '../../src/search/web-mode';
import { type Harness, harness } from '../support/harness';

let h: Harness;
beforeEach(() => bindWebMode(null));
afterEach(async () => {
  bindWebMode(null);
  await h?.close();
});

const usage = { inputTokens: 10, outputTokens: 5 };
const finish = (reason = 'stop'): StreamChunk => ({ type: 'finish', finishReason: reason, usage });
const text = (delta: string): StreamChunk => ({ type: 'text', delta });
const toolCall = (callId: string, args: unknown): StreamChunk => ({
  type: 'tool_call',
  callId,
  tool: 'web_search',
  args,
});

/** What the stand-in search layer returns for a query: results with a fixed address each. */
const PAGES: Record<string, { title: string; url: string }[]> = {
  'postgres 18': [
    { title: 'PostgreSQL 18 released', url: 'https://www.postgresql.org/about/news/18/' },
    { title: 'What is new in 18', url: 'https://lwn.net/Articles/18/' },
  ],
  'postgres 18 benchmarks': [
    { title: 'Benchmarks', url: 'https://bench.example/pg18' },
    // The same page as above, written another way: one entry in the list.
    {
      title: 'PostgreSQL 18 released (again)',
      url: 'HTTPS://www.postgresql.org/about/news/18/?utm_source=feed#top',
    },
  ],
};

const layer = (): SearchLayer =>
  ({
    query: async (r: { query: string }) => ({
      query: r.query,
      kind: 'general',
      state: 'answered',
      note: null,
      answers: [],
      results: (PAGES[r.query] ?? []).map((p) => ({
        title: p.title,
        url: p.url,
        site: new URL(p.url).hostname,
        sources: [{ engine: 'ddgs' }],
        published: null,
        snippet: 'a stranger’s words',
      })),
      pages: [],
      cost_usd: 0,
    }),
    read: async () => {
      throw new Error('not used');
    },
  }) as unknown as SearchLayer;

/** The model rounds follow the script; utility calls (titles, suggestions) are left to the fake. */
function script(rounds: ((req: ModelRequest) => StreamChunk[])[]): ModelRequest[] {
  const seen: ModelRequest[] = [];
  const original = h.provider.stream.bind(h.provider);
  let i = 0;
  h.provider.stream = (model, req, signal) => {
    if (utilityTask(req.system)) return original(model, req, signal);
    seen.push(req);
    const round = rounds[Math.min(i++, rounds.length - 1)] as (req: ModelRequest) => StreamChunk[];
    return (async function* () {
      yield* round(req);
    })();
  };
  return seen;
}

/** Everywhere's value, the notebook's and the thread's, as the settings service would hand them over. */
function settingIs(v: { everywhere?: string; notebook?: string; thread?: string }) {
  const doc = (x: string | undefined) => ({ values: x === undefined ? {} : { 'web.search': x } });
  bindWebMode({
    get: async (s: string) =>
      s.startsWith('thread:')
        ? doc(v.thread)
        : s.startsWith('notebook:')
          ? doc(v.notebook)
          : doc(v.everywhere),
  });
}

async function ask(opts: { webTools?: boolean } = {}) {
  h = await harness({
    ...(opts.webTools && {
      extraTools: searchTools(layer()).map((t) => ({ ...t, tier: 'auto' as const })),
    }),
  });
  const thread = await h.newThread();
  return { thread };
}

async function answerOf(thread: string, runId: string) {
  await h.settle(runId);
  const all = await h.repo.messages(thread);
  const m = all.findLast((x) => x.role === 'assistant');
  if (!m) throw new Error('no answer');
  const parts = m.parts as Part[];
  const refs = parts.filter((p): p is Extract<Part, { type: 'citation_ref' }> => p.type === 'citation_ref');
  const words = parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('');
  return { parts, refs, words };
}

describe('the provider’s own search', () => {
  it('marks a page it cited where the text cites it, and keeps one citation for it with a title and an address', async () => {
    const { thread } = await ask();
    script([
      () => [
        { type: 'server_tool', phase: 'start', callId: 's1', tool: 'web_search', query: 'postgres 18' },
        {
          type: 'server_tool',
          phase: 'result',
          callId: 's1',
          tool: 'web_search',
          pages: (PAGES['postgres 18'] ?? []).map((p) => ({ ...p, age: null })),
        },
        text('Postgres 18 is out.'),
        {
          type: 'source',
          url: 'https://www.postgresql.org/about/news/18/?utm_source=x',
          title: 'PG 18',
          cited: true,
        },
        text(' It is faster.'),
        { type: 'source', url: 'https://lwn.net/Articles/18/', title: 'LWN', cited: true },
        { type: 'source', url: 'https://www.postgresql.org/about/news/18/', title: 'PG 18', cited: true },
        finish(),
      ],
    ]);
    const sent = await h.send(thread, 'What is new in Postgres 18?');
    const a = await answerOf(thread, sent.run_id);
    expect(a.words).toBe('Postgres 18 is out. [1] It is faster. [2][1]');
    expect(a.refs.map((r) => [r.marker, r.source_title, r.url, r.quote])).toEqual([
      [1, 'PG 18', 'https://www.postgresql.org/about/news/18', ''],
      [2, 'LWN', 'https://lwn.net/Articles/18', ''],
    ]);
    // What was searched is a step of the run, and the marker went out as text too, so the live view matches.
    const evs = await h.eventsOf(sent.run_id);
    expect(evs.find((e) => e.type === 'tool.call')).toMatchObject({
      call_id: 'native-s1',
      title: 'Searching the web for “postgres 18”',
    });
    expect(h.text(evs)).toContain('[1]');
  });

  it('lists the pages it returned as one line of markers when it cited none, and says nothing for an answer that searched nothing', async () => {
    const { thread } = await ask();
    script([
      () => [
        { type: 'source', url: 'https://a.example/1', title: 'One', cited: false },
        { type: 'source', url: 'https://b.example/2', title: 'Two', cited: false },
        text('Here is the answer.'),
        finish(),
      ],
    ]);
    const a = await answerOf(thread, (await h.send(thread, 'Q')).run_id);
    expect(a.words).toBe('Here is the answer.\n\n[1][2]');
    expect(a.refs.map((r) => r.marker)).toEqual([1, 2]);

    const t2 = await h.newThread();
    script([() => [text('From what I know.'), finish()]]);
    const b = await answerOf(t2, (await h.send(t2, 'Q2')).run_id);
    expect(b.words).toBe('From what I know.');
    expect(b.refs).toEqual([]);
  });
});

describe('NVX Ancile’s search and the provider’s, in one list', () => {
  it('numbers each result, so one page found by two searches has one number, and the answer cites the numbers it was given', async () => {
    const { thread } = await ask({ webTools: true });
    const seen = script([
      () => [text('Searching. '), toolCall('c1', { query: 'postgres 18' }), finish('tool-calls')],
      () => [toolCall('c2', { query: 'postgres 18 benchmarks' }), finish('tool-calls')],
      () => [text('It is out [1] and benchmarked [3][1]. Nobody argues [9].'), finish()],
    ]);
    const sent = await h.send(thread, 'What is new in Postgres 18?');
    const a = await answerOf(thread, sent.run_id);

    const results = a.parts.filter(
      (p): p is Extract<Part, { type: 'tool_result' }> => p.type === 'tool_result',
    );
    const body = (i: number) => results[i]?.result as { results: { n: number; url: string }[]; rule: string };
    const numbers = (i: number) => (body(i)?.results ?? []).map((r) => r.n);
    expect(numbers(0)).toEqual([1, 2]);
    // The second search found the first page again, written another way: it keeps its number.
    expect(numbers(1)).toEqual([3, 1]);
    expect(body(0)?.rule).toMatch(/square brackets, like \[2\]/);

    // The model was handed the numbers, and the list is the pages its text cites, each once.
    expect(JSON.stringify(seen[2]?.messages)).toContain('"n":3');
    expect(a.refs.map((r) => [r.marker, r.source_title])).toEqual([
      [1, 'PostgreSQL 18 released'],
      [3, 'Benchmarks'],
    ]);
    expect(a.refs.every((r) => r.quote === '' && r.source_id === `web:${r.url}`)).toBe(true);
  });
});

describe('Off', () => {
  it('keeps the web tools out of what the model is offered, and refuses a call to one that comes anyway', async () => {
    const { thread } = await ask({ webTools: true });
    settingIs({ everywhere: 'off' });
    const seen = script([
      () => [toolCall('c1', { query: 'postgres 18' }), finish('tool-calls')],
      () => [text('Web search is off, so I could not look that up.'), finish()],
    ]);
    const sent = await h.send(thread, 'What is new in Postgres 18?');
    const a = await answerOf(thread, sent.run_id);
    const offered = (seen[0]?.tools ?? []).map((t) => t.name);
    expect(offered).toContain('fs_list');
    expect(offered).not.toContain('web_search');
    expect(offered).not.toContain('read_page');
    const result = a.parts.find((p): p is Extract<Part, { type: 'tool_result' }> => p.type === 'tool_result');
    expect(result).toMatchObject({ ok: false });
    expect(String(result?.declined_reason)).toContain('Web search is off for this thread');
    expect(String(result?.declined_reason)).toContain('quick settings');
    expect(a.refs).toEqual([]);
  });

  it('a thread whose own value is NVX Ancile’s search is offered the tools and may use them, when everywhere is Off', async () => {
    const { thread } = await ask({ webTools: true });
    settingIs({ everywhere: 'off', thread: 'ancile' });
    // `h` has no real thread id until the thread exists; the stand-in answers for any `thread:` document.
    const seen = script([
      () => [toolCall('c1', { query: 'postgres 18' }), finish('tool-calls')],
      () => [text('It is out [1].'), finish()],
    ]);
    const a = await answerOf(thread, (await h.send(thread, 'Q')).run_id);
    expect((seen[0]?.tools ?? []).map((t) => t.name)).toContain('web_search');
    expect(a.refs.map((r) => r.marker)).toEqual([1]);
  });
});

describe('fallback', () => {
  it('carries on with NVX Ancile’s search when the provider’s search failed, says so in a step, and the answer cites what it found', async () => {
    const { thread } = await ask({ webTools: true });
    const fellBack = vi.fn();
    h.gateway.nativeWeb = { plan: async () => undefined, fellBack };
    const seen = script([
      () => [
        { type: 'server_tool', phase: 'start', callId: 's1', tool: 'web_search', query: 'postgres 18' },
        {
          type: 'server_tool',
          phase: 'result',
          callId: 's1',
          tool: 'web_search',
          pages: [],
          error: 'unavailable',
        },
        text('I could not search the web just now.'),
        finish(),
      ],
      () => [text('From NVX Ancile’s search: it is out [1].'), finish()],
    ]);
    const sent = await h.send(thread, 'What is new in Postgres 18?');
    const a = await answerOf(thread, sent.run_id);

    expect(fellBack).toHaveBeenCalledWith(sent.run_id);
    const evs = await h.eventsOf(sent.run_id);
    const calls = evs.filter((e) => e.type === 'tool.call') as {
      tool: string;
      title?: string;
      call_id: string;
    }[];
    expect(calls.map((c) => c.title)).toEqual([
      'Searching the web for “postgres 18”',
      'The model’s own search could not finish (unavailable). NVX Ancile’s search carries on.',
      'Searching the web for “postgres 18” with NVX Ancile’s search',
    ]);
    // The search ran as an ordinary call of this turn, and the model was handed its numbered results.
    const call = a.parts.find((p): p is Extract<Part, { type: 'tool_call' }> => p.type === 'tool_call');
    expect(call).toMatchObject({ tool: 'web_search', args: { query: 'postgres 18' } });
    expect(JSON.stringify(seen[1]?.messages)).toContain('"n":2');
    expect(a.refs.map((r) => [r.marker, r.url])).toEqual([[1, 'https://www.postgresql.org/about/news/18']]);
    expect(a.words).toContain('it is out [1]');
  });

  it('with Off, the provider’s search is never asked for and nothing is carried on', async () => {
    const { thread } = await ask({ webTools: true });
    settingIs({ everywhere: 'off' });
    const fellBack = vi.fn();
    h.gateway.nativeWeb = { plan: async () => undefined, fellBack };
    script([() => [text('No search here.'), finish()]]);
    const a = await answerOf(thread, (await h.send(thread, 'Q')).run_id);
    expect(fellBack).not.toHaveBeenCalled();
    expect(a.parts.some((p) => p.type === 'tool_call')).toBe(false);
  });
});
