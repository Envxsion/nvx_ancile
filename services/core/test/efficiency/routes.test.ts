/**
 * RF1a's routes: the value map answers and refuses a length it does not know; a notebook's lean context is read,
 * answered (accept, give back, undo) and refused for a notebook that is not here; answering needs the paired
 * browser.
 */
import { LeanContextView, ValueMap } from '@nvx/contracts';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import type { AppEnv } from '../../src/app';
import { emptyLean } from '../../src/efficiency/lean';
import { LeanContext } from '../../src/efficiency/lean-context';
import { efficiencyRoutes } from '../../src/efficiency/routes';
import { MemoryLeanStore } from '../../src/efficiency/store';
import type { AnswerRow } from '../../src/efficiency/value-map';
import { errorHandler } from '../../src/obs/errors';

const answer = (over: Partial<AnswerRow> = {}): AnswerRow => ({
  model_id: 'fake/a',
  effort: null,
  ms: 3_000,
  cost_usd: 0.01,
  input_tokens: 1_000,
  output_tokens: 200,
  cached_tokens: 0,
  cache_reported: true,
  notebook_id: 'nbk_a',
  kept: true,
  excluded: false,
  private: false,
  ...over,
});

async function make(browserOnly?: () => void) {
  const store = new MemoryLeanStore();
  await store.save('nbk_a', { ...emptyLean(), proposed: ['web_search'] });
  const lean = new LeanContext({
    store,
    tools: () => [],
    tierOf: async () => ({ tier: 'balanced', private: false }),
  });
  const app = new Hono<AppEnv>().route(
    '/',
    efficiencyRoutes({
      lean,
      answers: async () => [answer(), answer({ model_id: 'fake/b', input_tokens: 20_000 })],
      nameOf: (id) => (id === 'fake/a' ? 'Model A' : null),
      notebookExists: async (id) => id === 'nbk_a',
      browserOnly: browserOnly ?? (() => undefined),
    }),
  );
  app.onError(errorHandler);
  return { app, store };
}

const post = (app: Hono<AppEnv>, path: string, body: unknown) =>
  app.request(path, {
    method: 'POST',
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  });

describe('/efficiency/value-map', () => {
  it('answers the map for a length, and refuses one it does not know', async () => {
    const { app } = await make();
    const res = await app.request('/efficiency/value-map?length=short');
    expect(res.status).toBe(200);
    const map = ValueMap.parse(await res.json());
    expect(map.dots.map((d) => d.name)).toEqual(['Model A']);
    expect(map.lengths.map((l) => l.length)).toEqual(['short', 'medium']);
    expect((await app.request('/efficiency/value-map?length=huge')).status).toBe(400);
  });
});

describe('/notebooks/:id/lean-context', () => {
  it('reads, accepts, gives back and undoes', async () => {
    const { app, store } = await make();
    const view = LeanContextView.parse(await (await app.request('/notebooks/nbk_a/lean-context')).json());
    expect(view.proposed.map((t) => t.name)).toEqual(['web_search']);
    const accepted = LeanContextView.parse(
      await (await post(app, '/notebooks/nbk_a/lean-context', { action: 'accept' })).json(),
    );
    expect(accepted.pending.map((t) => t.name)).toEqual(['web_search']);
    expect(accepted.can_undo).toBe(true);
    const undone = await post(app, '/notebooks/nbk_a/lean-context', { action: 'undo' });
    expect(undone.status).toBe(200);
    expect((await store.state('nbk_a')).kept).toEqual(['web_search']);
    const twice = await post(app, '/notebooks/nbk_a/lean-context', { action: 'undo' });
    expect(twice.status).toBe(409);
  });

  it('refuses a notebook that is not here, and a body that is not an action', async () => {
    const { app } = await make();
    expect((await app.request('/notebooks/nbk_gone/lean-context')).status).toBe(404);
    expect((await post(app, '/notebooks/nbk_a/lean-context', { action: 'everything' })).status).toBe(400);
  });

  it('needs the paired browser to answer', async () => {
    const { app } = await make(() => {
      throw Object.assign(new Error('Only the paired browser can do that'), { status: 403 });
    });
    expect((await post(app, '/notebooks/nbk_a/lean-context', { action: 'accept' })).status).not.toBe(200);
  });
});
