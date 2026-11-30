/**
 * ------------------------------------------------------------------
 *  Title    |  DI3c: the views, as the registry defines them
 *  Ref      |  K4 · spec DI3 §6.1 · wiring/di3c.ts
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  What a person types reaches the right registered view
 *           |  with parameters its own strict schema accepts; the host
 *           |  stores a surface only for a view and params that exist;
 *           |  the two computer views answer from what Ancile measures.
 *  How      |  The ids, params and phrases of DI3b's views (viewDefs.ts),
 *           |  the real matcher and declFor, the real surface service
 *           |  over the in-memory store. The checker is the injected one
 *           |  until DI3b's data kinds are merged.
 * ------------------------------------------------------------------
 */

import { type KeystoneViewDecl, type LocalModelsView, matchView } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { computerFit, computerResources } from '../../src/keystone/computerViews';
import { declFor } from '../../src/keystone/viewPhrases';
import { SurfaceService } from '../../src/surfaces/ask';
import { MemorySurfaceStore } from '../../src/surfaces/store';
import { viewHostFrom } from '../../src/wiring/di3c';
import { FAKE_DEFS } from './viewDefs';

const NOW = new Date(2026, 10, 24, 14, 0, 0); // Tue 24 Nov 2026
const DECLS = FAKE_DEFS.flatMap((d) => declFor(d) ?? []);
const m = (text: string) => matchView(text, DECLS, NOW);

describe('what people type, against the views as DI3b defines them', () => {
  const cases: [string, string, Record<string, unknown>, string][] = [
    [
      'spend by model this week',
      'usage.spend',
      { by: 'model', days: 7, measure: 'cost' },
      'Spend by model, last 7 days',
    ],
    ['token usage this week', 'usage.spend', { measure: 'tokens', days: 7 }, 'Tokens by model, last 7 days'],
    ['what did this cost', 'usage.spend', { days: 7 }, 'Spend by model, last 7 days'],
    ['how much have I spent this month', 'usage.spend', { days: 30 }, 'Spend by model, last 30 days'],
    ['spend by day last 30 days', 'usage.spend', { by: 'day', days: 30 }, 'Spend by day, last 30 days'],
    ['my runs today', 'runs.recent', { days: 1, failed: false }, 'Recent runs, today'],
    ['failed runs this week', 'runs.recent', { days: 7, failed: true }, 'Failed runs, last 7 days'],
    ['which runs failed', 'runs.recent', { failed: true }, 'Failed runs, last 7 days'],
    ['what happened while I was away', 'runs.recent', { days: 7 }, 'Recent runs, last 7 days'],
    [
      'this week against last',
      'usage.figures',
      { days: 7 },
      'Spend, tokens and answers, last 7 days, against the days before',
    ],
    [
      'spend this week against last week',
      'usage.figures',
      { days: 7 },
      'Spend, tokens and answers, last 7 days, against the days before',
    ],
    ['is caching working', 'cache.savings', { days: 7 }, 'Is caching working, last 7 days'],
    ['what did the last run do', 'runs.timeline', { run: 'latest' }, 'What the latest run did, step by step'],
    ['what is using the disk', 'computer.resources', {}, 'What this computer has and NVX Ancile uses'],
    ['will this model fit', 'computer.fit', {}, 'Which models fit this computer'],
    ['which models fit', 'computer.fit', {}, 'Which models fit this computer'],
  ];
  for (const [text, id, params, label] of cases)
    it(`"${text}" draws ${id} as "${label}"`, () => {
      const got = m(text);
      expect(got, text).toMatchObject({ id, params, label });
      // Whatever the words set is accepted by the view's own strict schema: nothing a registry would refuse.
      const def = FAKE_DEFS.find((d) => d.id === id);
      expect(def?.params.safeParse(got?.params).success, text).toBe(true);
    });

  it('a question that only mentions a view goes to a model', () => {
    for (const text of [
      'what did this cost the sky',
      'why did my spend go up so much last week and what should I change',
      'which runs failed because of the drift notebook',
      'spend',
      'runs',
    ])
      expect(m(text), text).toBeNull();
  });

  it('a view whose params cannot be filled from nothing is not offered', () => {
    const needsOne = {
      ...(FAKE_DEFS[0] as (typeof FAKE_DEFS)[number]),
      id: 'x.needs',
      params: { safeParse: () => ({ success: false as const }) },
    };
    expect(declFor(needsOne)).toBeNull();
  });
});

describe('the view host over the registry', () => {
  const registry = {
    lookup: { list: () => FAKE_DEFS, get: (id: string) => FAKE_DEFS.find((d) => d.id === id) },
  };
  const world = () => {
    const store = new MemorySurfaceStore();
    const service = new SurfaceService({
      store,
      workspaceId: 'ws_1',
      keepsLocal: async (s) => s.notebookId === 'nb_private',
      tier: async () => 'balanced',
      tainted: async () => false,
      openApproval: async () => false,
      resume: async () => true,
    });
    const seen: { call: unknown; ctx: unknown }[] = [];
    const host = viewHostFrom(registry, service, {
      check: (call, ctx) => {
        seen.push({ call, ctx });
        return { ok: true, call: call as never, notes: [] } as never;
      },
    });
    return { store, host, seen };
  };

  it('lists a declaration for each registered view', () => {
    const { host } = world();
    const ids = host.list().map((d: KeystoneViewDecl) => d.id);
    expect(ids).toEqual(FAKE_DEFS.map((d) => d.id));
  });

  it('stores the surface for a view: its kind, the view and its params, from NVX Ancile, in no thread', async () => {
    const { host, store, seen } = world();
    const out = await host.open({
      view: 'usage.spend',
      params: { by: 'model', days: 7, measure: 'cost' },
      scope: { notebookId: 'nb_private', threadId: null },
      private: true,
    });
    expect((out as { surface: unknown } | null)?.surface).toMatchObject({
      kind: 'chart',
      source: 'ancile',
      thread_id: null,
      notebook_id: 'nb_private',
      private: true,
      status: 'shown',
      spec: { view: 'usage.spend', params: { by: 'model', days: 7, measure: 'cost' } },
    });
    expect(store.rows.size).toBe(1);
    expect(seen[0]?.call).toEqual({
      kind: 'chart',
      spec: { view: 'usage.spend', params: { by: 'model', days: 7, measure: 'cost' } },
    });
  });

  it('stores nothing for a view that is not there, params it does not take, or a surface the checker refuses', async () => {
    const { host, store } = world();
    const scope = { notebookId: null, threadId: null };
    expect(await host.open({ view: 'nope.view', params: {}, scope, private: false })).toBeNull();
    expect(
      await host.open({ view: 'usage.spend', params: { by: 'nothing' }, scope, private: false }),
    ).toBeNull();
    expect(
      await host.open({ view: 'usage.spend', params: { colour: 'red' }, scope, private: false }),
    ).toBeNull();
    const refusing = viewHostFrom(
      registry,
      new SurfaceService({
        store,
        workspaceId: 'ws_1',
        keepsLocal: async () => false,
        tier: async () => 'balanced',
        tainted: async () => false,
        openApproval: async () => false,
        resume: async () => true,
      }),
      { check: () => ({ ok: false, problems: [], more: 0 }) as never },
    );
    expect(await refusing.open({ view: 'usage.spend', params: {}, scope, private: false })).toBeNull();
    expect(store.rows.size).toBe(0);
  });
});

describe('the two computer views answer from what NVX Ancile already measures', () => {
  const view = {
    hardware: {
      os: 'windows' as const,
      ram_gb: 32,
      gpu: { name: 'RTX 4080', vram_gb: 16, shared: false },
      disk_free_gb: 412.4,
      disk_where: 'C:',
    },
    items: [
      {
        id: 'big',
        name: 'Big 70B',
        kind: 'chat',
        size_gb: 40,
        installed: false,
        fit: {
          verdict: 'no',
          reasons: ['Needs about 48 GB of memory; this computer has 32 GB.'],
          blocker: 'memory',
        },
      },
      {
        id: 'small',
        name: 'Small 8B',
        kind: 'chat',
        size_gb: 4.7,
        installed: true,
        fit: { verdict: 'good', reasons: ['Fits on your graphics card (RTX 4080, 16 GB).'], blocker: null },
      },
      {
        id: 'mid',
        name: 'Mid 32B',
        kind: 'chat',
        size_gb: 19,
        installed: false,
        fit: { verdict: 'slow', reasons: ['Too big for your graphics card.'], blocker: null },
      },
      {
        id: 'emb',
        name: 'Embedder',
        kind: 'embedder',
        size_gb: 0.1,
        installed: true,
        fit: { verdict: 'good', reasons: [], blocker: null },
      },
    ],
  } as unknown as LocalModelsView;

  it('resources: memory, the card, the free disk and what Core itself holds, as figures in bytes', () => {
    const { shape, items } = computerResources(view, { rss: 300 * 1024 * 1024 });
    expect(shape).toBe('figures');
    expect(items.map((f) => [f.id, f.label, f.format])).toEqual([
      ['memory', 'Memory in this computer', 'bytes'],
      ['gpu', 'Graphics memory (RTX 4080)', 'bytes'],
      ['disk', 'Free disk (C:)', 'bytes'],
      ['core', 'NVX Ancile is using', 'bytes'],
    ]);
    expect(items.map((f) => f.value)).toEqual([
      32 * 1024 ** 3,
      16 * 1024 ** 3,
      412.4 * 1024 ** 3,
      300 * 1024 ** 2,
    ]);
  });

  it('resources: a figure that cannot be read is left out, never guessed', () => {
    const { items } = computerResources(
      { hardware: { os: 'linux', ram_gb: 8, gpu: null, disk_free_gb: null, disk_where: null } },
      { rss: 1024 * 1024 },
    );
    expect(items.map((f) => f.id)).toEqual(['memory', 'core']);
  });
  it('fit: the catalogue’s own verdicts, what is here first, then what runs best; embedders left out', () => {
    const { rows, columns, total } = computerFit(view);
    expect(total).toBe(3);
    expect(rows.map((r) => [r.model, r.fit])).toEqual([
      ['Small 8B', 'Runs well'],
      ['Mid 32B', 'Runs slowly'],
      ['Big 70B', 'Will not fit'],
    ]);
    expect(rows[2]?.why).toBe('Needs about 48 GB of memory; this computer has 32 GB.');
    expect(columns.map((c) => c.id)).toEqual(['model', 'size', 'fit', 'why']);
  });
});
