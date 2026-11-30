/**
 * K2a: every source is a provider with a deadline and a budget. A planted slow
 * source misses its deadline and is dropped; every other provider still shows,
 * the fast ones at once. Each Core provider is run with itself made slow.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const net = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { ...real.api, get: net.get, post: net.post } };
});

import { CORE_PROVIDERS, matching, setWebState } from '../src/keystone/providers';
import { eligible, type ProviderReport, runProviders } from '../src/keystone/runner';
import type { KItem, Provider, ProviderCtx } from '../src/keystone/types';
import { queryClient } from '../src/lib/query';

const ctx = (o: Partial<ProviderCtx> = {}): ProviderCtx => ({
  scope: 'all',
  notebookId: 'nb_1',
  privateNotebook: false,
  demo: false,
  notebooks: [{ id: 'nb_1', title: 'Research' }],
  ...o,
});

const row = (key: string): KItem => ({ key, section: 'commands', title: key, icon: 'command' });

/** Core's answers, by path. Every one has something about drift. */
function reply(path: string, body?: unknown): unknown {
  if (path.startsWith('/threads/search'))
    return {
      items: [
        {
          thread_id: 'thr_1',
          message_id: 'msg_1',
          title: 'Drift study',
          snippet: 'the «drift» is',
          score: 1,
        },
      ],
    };
  if (path.startsWith('/bookmarks'))
    return {
      items: [
        {
          id: 'bkm_1',
          thread_id: 'thr_1',
          message_id: 'msg_1',
          title: 'Drift study',
          note: null,
          excerpt: 'drift',
        },
      ],
    };
  if (path.startsWith('/threads?tag='))
    return {
      items: [
        {
          id: 'thr_2',
          title: 'Tagged drift',
          notebook_id: null,
          updated_at: 'x',
          branches: 1,
          tags: ['drift'],
        },
      ],
    };
  if (path === '/tags') return { items: [{ tag: 'drift', count: 2 }] };
  // NK2b: words inside notes.
  if (path.startsWith('/notes/search'))
    return {
      items: [
        { note_id: 'not_1', notebook_id: 'nbk_1', title: 'Drift notes', snippet: 'the drift log', score: 1 },
      ],
    };
  if (path === '/search')
    return {
      hits: [
        {
          kind: 'chunk',
          chunk_id: 'chk_1',
          source_id: 'src_1',
          source_title: 'Drift paper',
          text: 'Drift is measured weekly.',
          heading_path: ['Method'],
          page: 3,
          char_start: 10,
          char_end: 40,
          score: 0.8,
          rerank_score: null,
          ranks: { vector: 1, text: 1 },
          version: 1,
          body,
        },
      ],
      mode: 'text',
      embedder: null,
      ms: 4,
    };
  if (path.endsWith('/sources'))
    return { items: [{ id: 'src_1', title: 'Drift paper', kind: 'file', notebook_id: 'nb_1' }] };
  if (path.endsWith('/notes'))
    return {
      items: [
        {
          id: 'note_1',
          notebook_id: 'nb_1',
          kind: 'human',
          title: 'Drift notes',
          content_md: 'x',
          from_message_id: null,
          pinned: false,
          revision: 1,
          created_at: 'x',
          updated_at: '2026-11-01',
        },
      ],
    };
  if (path.startsWith('/memory/search'))
    return { items: [{ path: 'work.md', key: '3', text: 'Drift is checked on Mondays', score: 1 }] };
  if (path.startsWith('/runs'))
    return {
      rows: [
        {
          run_id: 'run_1',
          kind: 'drift_check',
          notebook_id: 'nb_1',
          thread_id: 'thr_1',
          status: 'succeeded',
          models: ['m'],
          queued_at: '2026-11-01',
          started_at: null,
          ended_at: null,
        },
      ],
    };
  if (path === '/activity')
    return {
      items: [
        {
          id: 'run:1',
          kind: 'run',
          title: 'Drift check',
          detail: null,
          state: 'running',
          thread_id: null,
          thread_title: null,
          updated_at: null,
        },
      ],
      running: 1,
      import: null,
      at: 'x',
    };
  if (path === '/approvals')
    return { items: [{ id: 'apr_1', tool: 'shell', action: 'drift --check', resource: 'x' }] };
  if (path.startsWith('/approvals/records')) return { items: [] };
  if (path === '/automations')
    return {
      items: [
        {
          id: 'auto_1',
          title: 'Drift report',
          description: 'weekly',
          enabled: true,
          schedule_words: 'Mondays',
        },
      ],
    };
  if (path === '/engines')
    return { items: [{ id: 'eng_drift', display_name: 'Drift engine', available: true, reason: null }] };
  if (path === '/flows') return { items: [{ id: 'flw_1', name: 'Drift flow' }] };
  if (path.startsWith('/usage'))
    return {
      totals: { input_tokens: 10, output_tokens: 5, cached_tokens: 0, cost_usd: 0.42, answers: 3 },
      by_model: [
        {
          model_id: 'drift-model',
          cost_usd: 0.4,
          answers: 2,
          input_tokens: 1,
          output_tokens: 1,
          cached_tokens: 0,
          engine: 'gateway',
        },
      ],
    };
  if (path === '/search/query')
    return {
      results: [
        { url: 'https://example.org/drift', title: 'Drift on the web', snippet: '', site: 'example.org' },
      ],
    };
  if (path === '/signals')
    return {
      records: [
        {
          scope: 'global',
          subject_kind: 'model',
          subject: 'acme/drift',
          name: 'Drift model',
          task: 'chat.default',
          task_words: 'everyday questions',
          counts: { passed_check: 30 },
          rate: 0.9,
          sample: 30,
          prior: 0.8,
          state: 'enough',
          latency_ms: null,
          cost_usd: null,
          last_at: null,
          reset: null,
        },
      ],
      min_sample: 20,
      half_life_days: 30,
      daily_cap: 8,
      private_shared: false,
      explored_today: 0,
      explore_cap: 20,
    };
  throw new Error(`no fixture for ${path}`);
}

/** The paths each provider asks, so it can be made slow. */
const PATHS: Record<string, RegExp> = {
  usage: /^\/usage/,
  messages: /^\/threads\/search/,
  bookmarks: /^\/bookmarks/,
  tagged: /^\/threads\?tag=/,
  tags: /^\/tags$/,
  passages: /^\/search$/,
  'source-list': /\/sources$/,
  notes: /\/notes$/,
  memory: /^\/memory\/search/,
  runs: /^\/runs/,
  activity: /^\/activity$/,
  approvals: /^\/approvals/,
  automations: /^\/automations$/,
  engines: /^\/engines$/,
  flows: /^\/flows$/,
  web: /^\/search\/query/,
  learned: /^\/signals/,
  'note-find': /^\/notes\/search/,
};

/** Answers only to a request in words ("note ...", "add ... to ..."), so it has no row for a plain search. */
const REQUEST_ONLY = new Set(['note-actions']);

beforeEach(() => {
  vi.useFakeTimers();
  queryClient.clear();
  net.get.mockReset();
  net.post.mockReset();
  setWebState('yes');
});
afterEach(() => {
  vi.useRealTimers();
  setWebState('unknown');
});

describe('the runner', () => {
  it('draws what answers at once, drops a slow source at its deadline, and keeps the rest', async () => {
    const fast: Provider = {
      id: 'fast',
      label: 'Fast',
      section: 'commands',
      scopes: ['all'],
      deadlineMs: 500,
      budget: 5,
      search: () => [row('a')],
    };
    const soon: Provider = {
      id: 'soon',
      label: 'Soon',
      section: 'commands',
      scopes: ['all'],
      deadlineMs: 500,
      budget: 5,
      search: () => new Promise((r) => setTimeout(() => r([row('b')]), 100)),
    };
    const slow: Provider = {
      id: 'slow',
      label: 'Slow',
      section: 'commands',
      scopes: ['all'],
      deadlineMs: 300,
      budget: 5,
      search: () => new Promise((r) => setTimeout(() => r([row('late')]), 5_000)),
    };
    const reports: ProviderReport[] = [];
    runProviders([fast, soon, slow], 'query', { scope: 'all', ctx: ctx() }, (r) => reports.push(r));
    // The first useful row, before any time passes.
    expect(reports.find((r) => r.id === 'fast')).toMatchObject({ state: 'done', items: [{ key: 'a' }] });
    await vi.advanceTimersByTimeAsync(120);
    expect(reports.filter((r) => r.state === 'done').map((r) => r.id)).toEqual(['fast', 'soon']);
    await vi.advanceTimersByTimeAsync(200);
    expect(reports.find((r) => r.id === 'slow' && r.state === 'late')).toBeTruthy();
    await vi.advanceTimersByTimeAsync(5_000);
    // Its answer came, and was not used.
    expect(reports.some((r) => r.id === 'slow' && r.state === 'done')).toBe(false);
  });

  it('cuts each answer to the budget, reports a failure quietly, and stop drops what is still out', async () => {
    const big: Provider = {
      id: 'big',
      label: 'Big',
      section: 'commands',
      scopes: ['all'],
      deadlineMs: 500,
      budget: 2,
      search: () => [row('1'), row('2'), row('3')],
    };
    const bad: Provider = {
      id: 'bad',
      label: 'Bad',
      section: 'commands',
      scopes: ['all'],
      deadlineMs: 500,
      budget: 2,
      search: () => Promise.reject(new Error('x')),
    };
    const out: Provider = {
      id: 'out',
      label: 'Out',
      section: 'commands',
      scopes: ['all'],
      deadlineMs: 500,
      budget: 2,
      search: () => new Promise((r) => setTimeout(() => r([row('o')]), 50)),
    };
    const reports: ProviderReport[] = [];
    const stop = runProviders([big, bad, out], 'query', { scope: 'all', ctx: ctx() }, (r) => reports.push(r));
    expect(reports.find((r) => r.id === 'big')?.items).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(reports.find((r) => r.id === 'bad' && r.state === 'failed')).toBeTruthy();
    stop();
    await vi.advanceTimersByTimeAsync(100);
    expect(reports.some((r) => r.id === 'out' && r.state === 'done')).toBe(false);
  });

  it('waits for typing to rest before a search Core runs, and asks nothing while Core is away', async () => {
    const search = vi.fn(async () => [row('m')]);
    const p: Provider = {
      id: 'p',
      label: 'P',
      section: 'messages',
      scopes: ['all'],
      deadlineMs: 500,
      budget: 5,
      quietMs: 180,
      core: true,
      search,
    };
    const reports: ProviderReport[] = [];
    const stop = runProviders([p], 'drift', { scope: 'all', ctx: ctx() }, (r) => reports.push(r));
    stop(); // a key came before it rested
    await vi.advanceTimersByTimeAsync(400);
    expect(search).not.toHaveBeenCalled();
    runProviders([p], 'drift', { scope: 'all', ctx: ctx(), coreAway: true }, (r) => reports.push(r));
    expect(reports.at(-1)).toMatchObject({ id: 'p', state: 'away' });
    expect(search).not.toHaveBeenCalled();
  });

  it('asks a provider only in its scopes and from its fewest characters', () => {
    const p: Provider = {
      id: 'p',
      label: 'P',
      section: 'messages',
      scopes: ['all'],
      deadlineMs: 1,
      budget: 1,
      minChars: 3,
      search: () => [],
    };
    expect(eligible(p, 'dr', 'all')).toBe(false);
    expect(eligible(p, 'dri', 'all')).toBe(true);
    expect(eligible(p, 'drift', 'settings')).toBe(false);
  });
});

describe('each Core provider under a planted slow source', () => {
  for (const slow of CORE_PROVIDERS.filter((p) => !REQUEST_ONLY.has(p.id))) {
    it(`${slow.id}: its deadline (${slow.deadlineMs} ms) holds, and the others still show`, async () => {
      const route = (path: string, body?: unknown) =>
        PATHS[slow.id]?.test(path) ? new Promise(() => undefined) : Promise.resolve(reply(path, body));
      net.get.mockImplementation((path: string) => route(path));
      net.post.mockImplementation((path: string, body: unknown) => route(path, body));
      const scope = slow.scopes[0] ?? 'all';
      const peers = CORE_PROVIDERS.filter((p) => p.scopes.includes(scope) && !REQUEST_ONLY.has(p.id));
      const reports: ProviderReport[] = [];
      runProviders(peers, 'drift', { scope, ctx: ctx({ scope }) }, (r) => reports.push(r));
      await vi.advanceTimersByTimeAsync(slow.deadlineMs + (slow.quietMs ?? 0) + 5);
      const last = (id: string) => reports.filter((r) => r.id === id).at(-1);
      expect(last(slow.id)?.state).toBe('late');
      for (const p of peers) {
        if (p.id === slow.id) continue;
        const r = last(p.id);
        expect(r?.state, p.id).toBe('done');
        expect(r?.items.length, `${p.id} has a row`).toBeGreaterThan(0);
        expect(r?.items.length).toBeLessThanOrEqual(p.budget);
      }
    });
  }
});

describe('what the providers send', () => {
  beforeEach(() => {
    net.get.mockImplementation((path: string) => Promise.resolve(reply(path)));
    net.post.mockImplementation((path: string, body: unknown) => Promise.resolve(reply(path, body)));
  });
  const one = (id: string) => CORE_PROVIDERS.find((p) => p.id === id) as Provider;

  it('searches passages by their words in the plain box, by meaning only with ~, and names a private notebook', async () => {
    await one('passages').search('drift', ctx());
    expect(net.post).toHaveBeenLastCalledWith('/search', {
      query: 'drift',
      k: 8,
      mode: 'text',
      rerank: false,
    });
    await one('passages').search('drift', ctx({ scope: 'files' }));
    expect(net.post).toHaveBeenLastCalledWith('/search', expect.objectContaining({ mode: 'hybrid' }));
    await one('passages').search('drift', ctx({ privateNotebook: true }));
    expect(net.post).toHaveBeenLastCalledWith('/search', expect.objectContaining({ notebook_id: 'nb_1' }));
  });

  it('a passage says where it came from and opens there', async () => {
    const [p] = (await one('passages').search('drift', ctx())) as KItem[];
    expect(p).toMatchObject({ title: 'Drift paper', meta: 'Method · page 3', section: 'sources' });
  });

  it('never asks the web from a private notebook, nor before the search layer answers', async () => {
    expect(await one('web').search('drift', ctx({ scope: 'web', privateNotebook: true }))).toEqual([]);
    setWebState('no');
    expect(await one('web').search('drift', ctx({ scope: 'web' }))).toEqual([]);
    expect(net.get).not.toHaveBeenCalledWith(expect.stringMatching(/^\/search\/web/));
  });

  it('matches a list Core serves with Keystone’s own matcher', () => {
    expect(matching('drft', [row('Drift study'), row('Kite plans')]).map((i) => i.key)).toEqual([
      'Drift study',
    ]);
  });
});
