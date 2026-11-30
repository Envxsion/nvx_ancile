/**
 * PV2a: GET /plans, POST /plans/:id/confirm and POST /plans/verdicts/check, over the real fabric, the
 * built-in verdict list and engine cards of the test's own. Confirming is the paired browser's alone (the
 * session list in http/localAuth.ts says so). Offline only: no engine is started and nvx.sh is not asked.
 */
import { type EngineCard, PlanCardList } from '@nvx/contracts';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { planRoutes } from '../../src/fabric/plan-routes';
import { PlanBook } from '../../src/fabric/verdicts';
import { accessFor } from '../../src/http/localAuth';
import { errorHandler } from '../../src/obs/errors';
import { MemorySettings } from '../../src/settings';
import { deepseekCard, world } from './world';

const card = (id: string, name: string, over: Partial<EngineCard> = {}): EngineCard => ({
  ...deepseekCard,
  id,
  name,
  maker: name,
  model_id: `acp/${id}`,
  terms: { verdict: 'conditions', words: null, source_url: null, accepted: false },
  ...over,
});

async function app() {
  const book = new PlanBook({ settings: new MemorySettings() });
  await book.load();
  const accepted: string[] = [];
  const cards = [
    card('kimi', 'Kimi Code', { usage: { turns_5h: 3, turns_7d: 9 } }),
    card('codex', 'Codex', {
      state: 'needs_confirmation',
      terms: { verdict: 'unclear', words: null, source_url: null, accepted: false },
    }),
  ];
  const w = await world({
    engineList: cards.map((c) => ({ card: c, billing: { kind: 'plan', payer: c.id } })),
    plans: {
      byEngine: (id) => book.byEngine(id),
      confirmed: (id) => book.confirmed(id),
      reports: () => null,
    },
  });
  const a = new Hono();
  a.onError(errorHandler);
  a.route(
    '/',
    planRoutes({
      book,
      fabric: w.fabric,
      engines: async () => cards,
      acceptEngineTerms: async (id) => void accepted.push(id),
    }) as unknown as Hono,
  );
  const call = async (method: string, path: string, body?: unknown) => {
    const res = await a.request(path, {
      method,
      headers: { 'content-type': 'application/json' },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    return { status: res.status, body: (await res.json()) as unknown };
  };
  return { call, accepted, book };
}

describe('GET /plans', () => {
  it('lists every plan’s card, and which verdict list is in force', async () => {
    const { call } = await app();
    const r = await call('GET', '/plans');
    expect(r.status).toBe(200);
    const list = PlanCardList.parse(r.body);
    expect(list.items).toHaveLength(9);
    expect(list.verdicts).toMatchObject({ from: 'built_in', seq: 1 });
    expect(list.items.find((c) => c.plan.id === 'kimi')).toMatchObject({
      state: 'connecting',
      confirmed: false,
    });
  });
});

describe('POST /plans/:id/confirm', () => {
  it('connects the plan, and its engine counts from then on', async () => {
    const { call } = await app();
    const r = await call('POST', '/plans/kimi/confirm', { confirm: true, checked_on: '2026-10-25' });
    expect(r.status).toBe(200);
    const kimi = PlanCardList.parse(r.body).items.find((c) => c.plan.id === 'kimi');
    expect(kimi).toMatchObject({
      state: 'connected',
      confirmed: true,
      source: 'engine.kimi',
      line: 'Used through NVX Ancile: 3 turns in 5 hours',
    });
  });

  it('an engine that asks once about an unclear verdict takes the same confirmation', async () => {
    const { call, accepted } = await app();
    await call('POST', '/plans/chatgpt/confirm', { confirm: true, checked_on: '2026-10-25' });
    expect(accepted).toEqual(['codex']);
  });

  it('refuses words that changed meanwhile, and a plan it does not know', async () => {
    const { call } = await app();
    expect(
      (await call('POST', '/plans/kimi/confirm', { confirm: true, checked_on: '2026-01-01' })).status,
    ).toBe(409);
    expect(
      (await call('POST', '/plans/nope/confirm', { confirm: true, checked_on: '2026-10-25' })).status,
    ).toBe(404);
    expect((await call('POST', '/plans/kimi/confirm', { confirm: 'yes' })).status).toBe(400);
  });

  it('is the paired browser’s alone, like a payment order', () => {
    expect(accessFor('POST', '/plans/kimi/confirm')).toBe('session');
    expect(accessFor('POST', '/plans/verdicts/check')).toBe('session');
    expect(accessFor('GET', '/plans')).toBe('any');
  });
});

describe('POST /plans/verdicts/check', () => {
  it('with the placeholder key, keeps the built-in list and says why', async () => {
    const { call } = await app();
    const r = await call('POST', '/plans/verdicts/check');
    expect(PlanCardList.parse(r.body).verdicts).toMatchObject({ from: 'built_in', last_outcome: 'no_key' });
  });
});
