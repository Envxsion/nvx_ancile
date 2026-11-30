/**
 * ------------------------------------------------------------------
 *  Title    |  DI3b: a model names a view, Core fills it
 *  Ref      |  roadmap DI1, GU3 · spec DI3 §2.1, §2.4, §3.3, §8
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  Through the real conductor, the gate and the registry:
 *           |  a model emits a chart bound to a view and the request
 *           |  bytes hold no row; a spec naming a view that does not
 *           |  exist is answered with the exact problems and the
 *           |  guide; a chart with no data or one number is refused
 *           |  with what to write instead; `peek` gives a digest
 *           |  within budget, and none in a notebook that keeps its
 *           |  data on this computer; what a surface spared is
 *           |  counted. The data routes are the paired browser's
 *           |  alone and answer from the surface's own view.
 * ------------------------------------------------------------------
 */

import {
  estimateTokens,
  type Message,
  type Part,
  type SeriesData,
  SURFACE_VIEW_DEFS,
  type ViewData,
  type ViewResult,
} from '@nvx/contracts';
import { Hono } from 'hono';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { accessFor } from '../../src/http/localAuth';
import { errorHandler } from '../../src/obs/errors';
import { SurfaceService } from '../../src/surfaces/ask';
import { MemorySurfaceStore } from '../../src/surfaces/store';
import { surfaceTool } from '../../src/surfaces/tool';
import { ViewRegistry } from '../../src/surfaces/views/registry';
import { viewRoutes } from '../../src/surfaces/views/routes';
import { ViewService } from '../../src/surfaces/views/service';
import { type Harness, harness } from '../support/harness';

vi.setConfig({ testTimeout: 20_000 });

let h: Harness;
afterEach(async () => h?.close());

const CANARY = 'CANARY-MODEL-9f3a';
const spendDef = SURFACE_VIEW_DEFS.find((v) => v.id === 'usage.spend');
const runsDef = SURFACE_VIEW_DEFS.find((v) => v.id === 'runs.recent');
const figuresDef = SURFACE_VIEW_DEFS.find((v) => v.id === 'usage.figures');
if (!spendDef || !runsDef || !figuresDef) throw new Error('views missing');

const bars = (pts: [string, number][]): SeriesData => ({
  shape: 'series',
  x: { label: 'Model', kind: 'category' },
  y: { label: 'Spend', format: 'currency' },
  series: [{ id: 's', label: 'Spend', points: pts.map(([x, y]) => ({ x, y })) }],
});

const rich = bars([
  [CANARY, 6],
  ['Haiku 4.6', 3],
  ['Qwen3 32B', 1],
  ['Gemini 3 Flash', 0.5],
  ['Other models', 0.2],
]);

class SpyViews extends ViewService {
  savings: { view: string; tokens: number }[] = [];
  override async saved(view: string, tokens: number) {
    this.savings.push({ view, tokens });
  }
}

interface Setup {
  data?: () => ViewData;
  priv?: boolean;
}

async function setup(o: Setup = {}) {
  const store = new MemorySurfaceStore();
  const registry = new ViewRegistry();
  registry.register(spendDef as never, async () => (o.data ? o.data() : rich));
  registry.register(runsDef as never, async () => runsDef?.sample as ViewData);
  registry.register(figuresDef as never, async () => figuresDef?.sample as ViewData);
  const state = { priv: o.priv ?? false };
  const views = new SpyViews({
    registry,
    sql: {} as never,
    workspaceId: 'ws_1',
    keepsLocal: async () => state.priv,
  });
  const svc = new SurfaceService({
    store,
    workspaceId: 'ws_1',
    keepsLocal: async () => state.priv,
    tier: async () => 'balanced',
    tainted: async () => false,
    openApproval: async () => false,
    resume: (id) => h.worker.resume(id),
    views,
  });
  h = await harness({ extraTools: [surfaceTool(svc)] });
  return { store, svc, views, state };
}

const resultsOf = async (messageId: string) =>
  ((await h.repo.getMessage(messageId)) as Message).parts.filter(
    (p): p is Extract<Part, { type: 'tool_result' }> => p.type === 'tool_result',
  );
const seq = (...calls: [string, unknown][]) =>
  `/seq ${calls.map(([n, a]) => `${n} ${JSON.stringify(a)}`).join('\n')}`;
const CHART = {
  kind: 'chart',
  spec: { view: 'usage.spend', params: { by: 'model', days: 30 }, lead: 'largest' },
};
const emit = async (c: unknown) => {
  const t = await h.newThread();
  const sent = await h.send(t, seq(['surface_emit', c]));
  await h.settle(sent.run_id);
  const [r] = await resultsOf(sent.assistant_message_id);
  return r?.result as Record<string, unknown> & {
    ok: boolean;
    surface_id?: string;
    problems?: { code: string; message: string }[];
  };
};

describe('a model emits a chart bound to a view', () => {
  it('stores the view and its params, and the request bytes hold no row', async () => {
    const { store } = await setup();
    const out = await emit(CHART);
    expect(out.ok).toBe(true);
    expect(out.block).toMatch(/^```ancile-surface\nsf_[a-z0-9]{16}\n```$/);
    const [kept] = [...store.rows.values()];
    expect(kept).toMatchObject({ kind: 'chart', source: 'model' });
    expect(kept?.spec).toEqual({ view: 'usage.spend', params: { by: 'model', days: 30 }, lead: 'largest' });
    // The data is read when the surface is drawn, never by the model: not in the stored spec, the result or any request.
    expect(JSON.stringify(kept)).not.toContain(CANARY);
    expect(JSON.stringify(out)).not.toContain(CANARY);
    const sent = JSON.stringify(h.provider.calls.map((c) => c.req));
    expect(sent).toContain('usage.spend');
    expect(sent).not.toContain(CANARY);
    expect(sent).not.toContain('Haiku 4.6');
  });

  it('draws it from the surface route, with the sentence Core wrote and the time it is as of', async () => {
    const { svc, views, store } = await setup();
    const out = await emit(CHART);
    const a = new Hono();
    a.route('/', viewRoutes({ views, service: svc }));
    a.onError(errorHandler as never);
    const res = await a.request(`/surfaces/${out.surface_id}/data?tz=Australia/Melbourne`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as ViewResult;
    expect(body.headline).toBe(`${CANARY} is the largest at $6.00, 56% of spend.`);
    expect(body.lead).toBe('largest');
    expect(body.data.shape).toBe('series');
    expect(body.title).toBe('Spend by model, last 30 days');
    expect(store.rows.size).toBe(1);
  });

  it('draws the spec a model writes first (title, chart_type, source, range, group_by, inline data) and says what it read differently', async () => {
    const { store } = await setup();
    const out = await emit({
      kind: 'chart',
      spec: {
        title: 'Spend by model',
        chart_type: 'bar',
        source: 'spend',
        range: 'last 30 days',
        group_by: 'models',
        data: [{ model: 'whatever the model made up', cost: 99 }],
        colors: ['#ff0000'],
      },
    });
    expect(out.ok).toBe(true);
    const [kept] = [...store.rows.values()];
    expect(kept?.spec).toEqual({ view: 'usage.spend', params: { days: 30, by: 'model' }, mark: 'bar' });
    expect(JSON.stringify(kept)).not.toContain('made up');
    expect((out.read_as as string[]).join(' | ')).toMatch(/source read as view.*range read as params\.days/);
  });

  it('draws a table of failed runs from the words a model uses for it', async () => {
    const { store } = await setup();
    const out = await emit({
      kind: 'table',
      spec: {
        view: 'failed runs',
        columns: ['Started', 'Name', 'Error'],
        sort_by: 'Started',
        sort_order: 'desc',
        limit: 10,
      },
    });
    expect(out.ok).toBe(true);
    expect([...store.rows.values()][0]?.spec).toEqual({
      view: 'runs.recent',
      params: { failed: true },
      columns: ['started', 'flow', 'reason'],
      sort: { by: 'started', dir: 'desc' },
    });
  });

  it('counts what the surface spared the model, by view', async () => {
    const { views } = await setup();
    await emit(CHART);
    expect(views.savings).toHaveLength(1);
    expect(views.savings[0]?.view).toBe('usage.spend');
    expect(views.savings[0]?.tokens).toBeGreaterThan(5);
  });
});

describe('a data kind is held to the same checks, with the guide on a first failure', () => {
  it('names a view that does not exist and lists the ones that do, with the chart guide', async () => {
    const { store } = await setup();
    const out = await emit({ kind: 'chart', spec: { view: 'usage.cost' } });
    expect(out.ok).toBe(false);
    expect(out.problems?.map((p) => p.code)).toEqual(['view_unknown']);
    expect(out.problems?.[0]?.message).toContain('usage.spend');
    expect(String(out.guide)).toContain('Views:');
    expect(store.rows.size).toBe(0);
  });

  it('refuses a chart with no data, and one with a single number, saying what to write instead', async () => {
    await setup({ data: () => bars([]) });
    expect((await emit(CHART)).problems?.[0]?.message).toMatch(/no data.*Say so in words/);
    await h.close();
    await setup({ data: () => bars([['One model', 3]]) });
    expect((await emit(CHART)).problems?.[0]?.message).toMatch(/One number is a sentence/);
  });

  it('draws a chart of a few models (a person asked about their own data), but not one whose values are all equal', async () => {
    await setup({
      data: () =>
        bars([
          ['A', 3],
          ['B', 2],
          ['C', 1],
        ]),
    });
    expect((await emit(CHART)).ok).toBe(true);
    await h.close();
    await setup({
      data: () =>
        bars([
          ['A', 2],
          ['B', 2],
          ['C', 2],
          ['D', 2],
          ['E', 2],
        ]),
    });
    expect((await emit(CHART)).problems?.[0]?.message).toMatch(/Every value is the same/);
  });

  it('tells a model a view that cannot be read right now, and keeps nothing', async () => {
    const { store } = await setup({
      data: () => {
        throw new Error('select * from core.secrets');
      },
    });
    const out = await emit(CHART);
    expect(out.ok).toBe(false);
    expect(out.problems?.[0]?.message).toMatch(/could not be read just now/);
    expect(JSON.stringify(out)).not.toContain('core.secrets');
    expect(store.rows.size).toBe(0);
  });
});

describe('the digest a model asks for with peek', () => {
  const PEEK = { kind: 'chart', spec: { ...CHART.spec, peek: true } };

  it('arrives with the result, within 120 tokens, and is figures not rows', async () => {
    await setup();
    const out = await emit(PEEK);
    expect(out.ok).toBe(true);
    const digest = String(out.digest);
    expect(estimateTokens(digest)).toBeLessThanOrEqual(120);
    expect(digest).toMatch(/^5 points; range \$0\.20 to \$6\.00; median \$1\.00\./);
    expect(digest).toContain(`Top: ${CANARY} $6.00`);
    expect(out.digest_refused).toBeUndefined();
  });

  it('is refused in a notebook that keeps its data on this computer, and the surface is still drawn', async () => {
    const { store } = await setup({ priv: true });
    const out = await emit(PEEK);
    expect(out.ok).toBe(true);
    expect(out.digest).toBeUndefined();
    expect(String(out.digest_refused)).toMatch(/keeps its data on this computer/);
    expect([...store.rows.values()][0]).toMatchObject({ kind: 'chart', private: true });
    expect(JSON.stringify(h.provider.calls.map((c) => c.req))).not.toContain(CANARY);
  });

  it('is not given when the model did not ask for it', async () => {
    await setup();
    expect((await emit(CHART)).digest).toBeUndefined();
  });
});

describe('the data routes', () => {
  async function app() {
    const s = await setup();
    const a = new Hono();
    a.route('/', viewRoutes({ views: s.views, service: s.svc }));
    a.onError(errorHandler as never);
    return { a, ...s };
  }

  it('list the views with their ids, shapes, phrases and what they take', async () => {
    const { a } = await app();
    const body = (await (await a.request('/surface-views')).json()) as {
      views: { id: string; shape: string; phrases: string[]; params: string }[];
    };
    expect(body.views.map((v) => v.id).sort()).toEqual(['runs.recent', 'usage.figures', 'usage.spend']);
    const spend = body.views.find((v) => v.id === 'usage.spend');
    expect(spend?.shape).toBe('series');
    expect(spend?.phrases).toContain('spend by model');
    expect(spend?.params).toContain('days: 1-90');
  });

  it('run a view for the Cockpit with no model and no stored surface', async () => {
    const { a, store } = await app();
    const res = await a.request(
      `/surface-views/usage.spend?params=${encodeURIComponent('{"by":"model","days":7}')}&lead=share`,
    );
    const body = (await res.json()) as ViewResult;
    expect(res.status).toBe(200);
    expect(body.title).toBe('Spend by model, last 7 days');
    expect(body.headline).toBe('The top 3 models are 93% of spend.');
    expect(store.rows.size).toBe(0);
    expect(h.provider.calls).toHaveLength(0);
  });

  it('answer plainly when the view is not there, the params are not JSON, or they do not fit', async () => {
    const { a } = await app();
    const nope = await a.request('/surface-views/usage.cost');
    expect(nope.status).toBe(404);
    expect(((await nope.json()) as { error: { code: string } }).error.code).toBe('surface.view_unknown');
    expect((await a.request('/surface-views/usage.spend?params=not-json')).status).toBe(400);
    const bad = await a.request(`/surface-views/usage.spend?params=${encodeURIComponent('{"days":400}')}`);
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: { code: string } }).error.code).toBe('surface.view_params');
    expect((await a.request('/surfaces/sf_0000000000000000/data')).status).toBe(404);
    expect((await a.request('/surfaces/not-an-id/data')).status).toBe(404);
  });

  it('PX4: "how does my usage this week compare with last week?" draws figures on the first call, and the answer says Core wrote the headline', async () => {
    const { store } = await setup();
    // What a model writes first: a comparison, a measure and a finding asked for beside the view.
    const out = await emit({
      kind: 'figures',
      spec: {
        view: 'usage.figures',
        params: { days: 7, compare_to: 'previous_period', metrics: ['cost', 'tokens'] },
        lead: 'change',
      },
    });
    expect(out.ok, JSON.stringify(out.problems)).toBe(true);
    expect([...store.rows.values()][0]?.spec).toEqual({ view: 'usage.figures', params: { days: 7 } });
    expect((out.read_as as string[]).join(' | ')).toMatch(/left out: usage\.figures already sets the period/);
    expect(String(out.what_to_do)).toMatch(
      /Core wrote the headline from the data under it, so do not say you cannot see the numbers/,
    );
  });

  it('are the paired browser alone: a script with the key is refused, the surface routes before them are not changed', () => {
    for (const p of ['/surface-views', '/surface-views/usage.spend', '/surfaces/sf_0123456789abcdef/data'])
      expect(accessFor('GET', p), p).toBe('session');
    expect(accessFor('GET', '/api/v1/surface-views/usage.spend')).toBe('session');
    expect(accessFor('GET', '/surfaces/sf_0123456789abcdef')).toBe('any');
    expect(accessFor('GET', '/surfaces/sf_0123456789abcdef/a2ui')).toBe('any');
  });
});
