/**
 * BG1: the free allowance clock and its margin, spend caps (switch, ask, stop; by day and by month),
 * a 402 moving on, the quality band, and a private notebook never routing out. Offline only: spend is
 * a fake receipt list, nothing reaches a provider.
 */
import { AncileError, BudgetStatus, type SpendCap } from '@nvx/contracts';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import type { AppEnv } from '../../src/app';
import { Budget, MemoryCapSpend } from '../../src/fabric/budget';
import { budgetRoutes } from '../../src/fabric/budget-routes';
import { Allowances, Counters, windowOf } from '../../src/free/allowances';
import { errorHandler } from '../../src/obs/errors';
import { MemorySettings } from '../../src/settings';
import { gpt, ids, llama, NOW, sonnetKey, world } from './world';

const iso = (ms: number) => new Date(ms).toISOString();

const cap = (over: Partial<SpendCap> & Pick<SpendCap, 'scope' | 'key'>): SpendCap => ({
  id: over.id ?? `cap_${over.scope}_${over.key}`,
  per: 'day',
  usd: 1,
  at_cap: 'switch',
  ...over,
});

/** A world with caps set and a receipt list; the chain is the OpenAI model first, then Claude. */
async function capped(
  caps: SpendCap[],
  spent: (s: MemoryCapSpend) => void = () => undefined,
  extra: Parameters<typeof world>[0] = {},
) {
  const settings = new MemorySettings();
  const spend = new MemoryCapSpend();
  spent(spend);
  const budget = new Budget({ settings, spend, now: () => NOW });
  await budget.save({ caps });
  const w = await world({
    chain: ['openai/gpt-5.5', 'anthropic/claude-sonnet-5-5'],
    credit: null,
    budget,
    ...extra,
  });
  return { ...w, budget };
}

describe('the free allowance clock', () => {
  it('resets at the provider’s own time and zone, not at UTC midnight', () => {
    // 3:00 am UTC on 7 Nov is 2:00 pm in Sydney; its 9:00 am reset began at 10:00 pm UTC on the 6th.
    const w = windowOf({ tz: 'Australia/Sydney', hour: 9 }, NOW);
    expect(iso(w.start)).toBe('2026-11-06T22:00:00.000Z');
    expect(iso(w.end)).toBe('2026-11-07T22:00:00.000Z');
    // Before that day's reset the window is the one before.
    const early = windowOf({ tz: 'Australia/Sydney', hour: 9 }, Date.parse('2026-11-06T20:00:00Z'));
    expect(iso(early.start)).toBe('2026-11-05T22:00:00.000Z');
    // The default is 00:00 UTC.
    expect(iso(windowOf(undefined, NOW).start)).toBe('2026-11-07T00:00:00.000Z');
    expect(iso(windowOf(undefined, NOW).end)).toBe('2026-11-08T00:00:00.000Z');
  });

  const def = (reset?: { tz: string; hour: number }) => ({
    id: 'free_neurons',
    label: 'Free neurons',
    unit: 'neurons',
    limit: 10_000,
    defaultCeiling: 9_950,
    source: 'test',
    ...(reset && { reset }),
  });

  it('counts from zero after each provider’s reset, and keeps the margin', async () => {
    let now = NOW;
    const counters = new Counters(new MemorySettings(), () => now);
    const a = new Allowances(
      counters,
      [def({ tz: 'Australia/Sydney', hour: 9 }), { ...def(), id: 'utc_neurons' }],
      () => now,
    );
    await a.record('free_neurons', 9_900);
    await a.record('utc_neurons', 9_900);
    // The margin: 50 more fits, 51 does not.
    expect(await a.canSpend('free_neurons', 50)).toBe(true);
    expect(await a.canSpend('free_neurons', 51)).toBe(false);
    // 10:30 pm UTC: Sydney's 9:00 am reset has passed (10:00 pm UTC), UTC's has not.
    now = Date.parse('2026-11-07T22:30:00Z');
    expect(await a.used('free_neurons')).toBe(0);
    expect(await a.used('utc_neurons')).toBe(9_900);
    // Midnight UTC resets the other.
    now = Date.parse('2026-11-08T00:05:00Z');
    expect(await a.used('utc_neurons')).toBe(0);
  });

  it('takes the margin you set, never above the provider’s limit', async () => {
    const a = new Allowances(
      new Counters(new MemorySettings()),
      [def()],
      () => NOW,
      () => ({
        free_neurons: 9_000,
      }),
    );
    expect(a.ceiling('free_neurons')).toBe(9_000);
    const high = new Allowances(
      new Counters(new MemorySettings()),
      [def()],
      () => NOW,
      () => ({
        free_neurons: 99_999,
      }),
    );
    expect(high.ceiling('free_neurons')).toBe(10_000);
  });

  it('reconciles with the provider’s own figure: the higher wins, a lagging report never lowers it', async () => {
    const a = new Allowances(new Counters(new MemorySettings(), () => NOW), [def()], () => NOW);
    await a.record('free_neurons', 4_000);
    expect(await a.reconcile('free_neurons', 3_000)).toBe('ancile_count');
    expect(await a.used('free_neurons')).toBe(4_000);
    // Use elsewhere on the same key shows up in the provider's report.
    expect(await a.reconcile('free_neurons', 6_500)).toBe('provider_report');
    expect(await a.used('free_neurons')).toBe(6_500);
    expect(await a.reconcile('free_neurons', Number.NaN)).toBe('ancile_count');
  });

  it('leaves a source before its free edge, back at the reset, and names the switch', async () => {
    const at = await world({
      chain: ['openai/gpt-5.5', 'anthropic/claude-sonnet-5-5'],
      credit: null,
      allowance: true,
      allowanceFigure: { used: 9_960, ceiling: 9_950, source: 'key.openai' },
    });
    const r = at.registry.route('chat.default');
    expect(ids(r.chain)).toEqual(['anthropic/claude-sonnet-5-5']);
    expect(r.seams[0]).toMatchObject({ cause: 'allowance', from_source: 'key.openai' });
    expect(r.seams[0]?.words).toMatch(/free allowance/);
    // Under the margin: nothing moves.
    const under = await world({
      chain: ['openai/gpt-5.5', 'anthropic/claude-sonnet-5-5'],
      credit: null,
      allowance: true,
      allowanceFigure: { used: 9_000, ceiling: 9_950, source: 'key.openai' },
    });
    expect(ids(under.registry.route('chat.default').chain)[0]).toBe('openai/gpt-5.5');
  });
});

describe('caps: switch', () => {
  it('leaves a model out once its cap is spent, says why, and counts it for the status bar', async () => {
    const w = await capped([cap({ scope: 'provider', key: 'openai', usd: 1 })], (s) =>
      s.add('provider', 'openai', 1.2, NOW - 1_000),
    );
    const r = w.registry.route('chat.default');
    expect(ids(r.chain)).toEqual(['anthropic/claude-sonnet-5-5']);
    expect(r.seams[0]?.cause).toBe('cap');
    expect(r.seams[0]?.words).toMatch(/spend cap you set/);
    expect(w.fabric.health().switched?.words).toMatch(/spend cap/);
    expect(w.fabric.switches()[0]?.cause).toBe('cap');
  });

  it('leaves the chain alone while the cap is not reached', async () => {
    const w = await capped([cap({ scope: 'model', key: 'openai/gpt-5.5', usd: 5 })], (s) =>
      s.add('model', 'openai/gpt-5.5', 1, NOW - 1_000),
    );
    const r = w.registry.route('chat.default');
    expect(ids(r.chain)[0]).toBe('openai/gpt-5.5');
    expect(w.fabric.health().switched).toBeUndefined();
    expect(w.budget.capMeters()[0]).toMatchObject({ state: 'under', share: 0.2 });
  });

  it('counts a day cap by the day and a month cap by the month', async () => {
    // $3 spent earlier this month, none today.
    const earlier = Date.parse('2026-11-02T10:00:00Z');
    const day = await capped([cap({ scope: 'provider', key: 'openai', per: 'day', usd: 2 })], (s) =>
      s.add('provider', 'openai', 3, earlier),
    );
    expect(ids(day.registry.route('chat.default').chain)[0]).toBe('openai/gpt-5.5');
    const month = await capped([cap({ scope: 'provider', key: 'openai', per: 'month', usd: 2 })], (s) =>
      s.add('provider', 'openai', 3, earlier),
    );
    expect(ids(month.registry.route('chat.default').chain)[0]).toBe('anthropic/claude-sonnet-5-5');
    expect(month.budget.capMeters()[0]?.state).toBe('at');
  });

  it('caps a route (a payment source) as well as a provider and a model', async () => {
    const w = await capped([cap({ scope: 'route', key: 'key.openai', usd: 1 })], (s) =>
      s.add('route', 'key.openai', 2, NOW - 1_000),
    );
    expect(ids(w.registry.route('chat.default').chain)).toEqual(['anthropic/claude-sonnet-5-5']);
  });

  it('counts a finished call at once, before the receipts are read again', async () => {
    const w = await capped([cap({ scope: 'provider', key: 'openai', usd: 1 })]);
    expect(ids(w.registry.route('chat.default').chain)[0]).toBe('openai/gpt-5.5');
    w.budget.noteSpend(gpt, w.fabric.sourceOf(gpt), 1.5);
    expect(ids(w.registry.route('chat.default').chain)[0]).toBe('anthropic/claude-sonnet-5-5');
  });
});

describe('caps: ask and stop', () => {
  const reached = (s: MemoryCapSpend) => s.add('provider', 'openai', 2, NOW - 1_000);

  it('ask holds the call, waits on you, and spends nothing until you answer', async () => {
    const w = await capped([cap({ scope: 'provider', key: 'openai', at_cap: 'ask' })], reached);
    let err: unknown;
    try {
      w.registry.route('chat.default');
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(AncileError);
    expect((err as AncileError).code).toBe('budget.cap_ask');
    expect((err as AncileError).hint).toMatch(/Nothing was spent/);
    await Promise.resolve();
    expect(w.budget.pendingAsks()).toHaveLength(1);

    // One more turn: the call goes ahead on the same model, and the ask is closed.
    expect(await w.budget.allow('cap_provider_openai', 'turn')).toBe(true);
    await w.fabric.refresh(true);
    expect(ids(w.registry.route('chat.default').chain)[0]).toBe('openai/gpt-5.5');
    expect(w.budget.pendingAsks()).toHaveLength(0);
    expect(w.budget.capMeters()[0]?.allowed_until).not.toBeNull();
  });

  it('an answer for a turn lapses, an answer for the period holds to its reset', async () => {
    let now = NOW;
    const settings = new MemorySettings();
    const spend = new MemoryCapSpend().add('provider', 'openai', 2, NOW - 1_000);
    const budget = new Budget({ settings, spend, now: () => now });
    await budget.save({ caps: [cap({ scope: 'provider', key: 'openai', at_cap: 'ask' })] });
    const w = await world({
      chain: ['openai/gpt-5.5', 'anthropic/claude-sonnet-5-5'],
      credit: null,
      budget,
      now: () => now,
    });
    await budget.allow('cap_provider_openai', 'turn');
    now = NOW + 11 * 60_000;
    await w.fabric.refresh(true);
    expect(() => w.registry.route('chat.default')).toThrow(/spend cap/);
    await budget.allow('cap_provider_openai', 'period');
    now = NOW + 5 * 3_600_000;
    await w.fabric.refresh(true);
    expect(ids(w.registry.route('chat.default').chain)[0]).toBe('openai/gpt-5.5');
  });

  it('keeping the cap closes the ask and the call stays held', async () => {
    const w = await capped([cap({ scope: 'provider', key: 'openai', at_cap: 'ask' })], reached);
    expect(() => w.registry.route('chat.default')).toThrow();
    await Promise.resolve();
    w.budget.dismissAsk('cap_provider_openai');
    expect(w.budget.pendingAsks()).toHaveLength(0);
    expect(() => w.registry.route('chat.default')).toThrow(/spend cap/);
  });

  it('stop ends the call in words and offers no answer', async () => {
    const w = await capped([cap({ scope: 'provider', key: 'openai', at_cap: 'stop' })], reached);
    let err: unknown;
    try {
      w.registry.route('chat.default');
    } catch (e) {
      err = e;
    }
    expect((err as AncileError).code).toBe('budget.cap_stop');
    expect((err as AncileError).hint).toMatch(/raise the cap/);
    expect(w.budget.pendingAsks()).toHaveLength(0);
  });

  it('an ask or stop cap on a model deeper in the chain leaves it out, since a fallback cannot ask', async () => {
    const w = await capped([cap({ scope: 'provider', key: 'anthropic', at_cap: 'stop' })], (s) =>
      s.add('provider', 'anthropic', 2, NOW - 1_000),
    );
    // OpenAI answers first and nothing is held; Claude is simply not a fallback.
    expect(ids(w.registry.route('chat.default').chain)).toEqual(['openai/gpt-5.5']);
  });
});

describe('a 402 and the quality band', () => {
  it('moves on to the next route when credit runs out, and the status bar says so', async () => {
    const w = await capped([]);
    await w.fabric.noteOut(gpt);
    expect(ids(w.registry.route('chat.default').chain)[0]).toBe('anthropic/claude-sonnet-5-5');
    expect(w.fabric.health().switched?.words).toMatch(/no credit left/);
    expect(w.fabric.switches()[0]?.cause).toBe('out_of_credit');
  });

  it('keeps a fallback within one tier of the model it replaces, and says when it is weaker', async () => {
    const w = await capped(
      [cap({ scope: 'provider', key: 'openai', usd: 1 })],
      (s) => s.add('provider', 'openai', 2, NOW - 1_000),
      { chain: ['openai/gpt-5.5', 'anthropic/claude-haiku-5-5', 'anthropic/claude-sonnet-5-5'] },
    );
    await w.registry.setTier('openai/gpt-5.5', 'best');
    await w.registry.setTier('anthropic/claude-haiku-5-5', 'fast');
    await w.registry.setTier('anthropic/claude-sonnet-5-5', 'balanced');
    await w.fabric.refresh(true);
    const r = w.registry.route('chat.default');
    // Haiku is two tiers below GPT: left out of the band. Sonnet is one below and answers, with a note.
    expect(ids(r.chain)).toEqual(['anthropic/claude-sonnet-5-5']);
    expect(r.seams[0]?.words).toMatch(/a step below/);
    expect(w.fabric.switches()[0]?.weaker).toBe(true);
  });

  it('never strands a call: when nothing stays in the band, the weaker model still answers, with the note', async () => {
    const w = await capped([cap({ scope: 'provider', key: 'openai', usd: 1 })], (s) =>
      s.add('provider', 'openai', 2, NOW - 1_000),
    );
    await w.registry.setTier('openai/gpt-5.5', 'best');
    await w.registry.setTier('anthropic/claude-sonnet-5-5', 'tiny');
    await w.fabric.refresh(true);
    const r = w.registry.route('chat.default');
    expect(ids(r.chain)).toEqual(['anthropic/claude-sonnet-5-5']);
    expect(r.seams[0]?.words).toMatch(/a step below/);
  });
});

describe('a private notebook', () => {
  it('never routes out because of a cap: only models on your own machines answer, and no ask is raised', async () => {
    const w = await capped(
      [cap({ scope: 'provider', key: 'openai', at_cap: 'ask' })],
      (s) => s.add('provider', 'openai', 2, NOW - 1_000),
      { chain: ['openai/gpt-5.5', 'ollama/llama3.3:70b', 'anthropic/claude-sonnet-5-5'] },
    );
    const r = w.registry.route('chat.default', null, { local: true });
    expect(ids(r.chain)).toEqual([llama.id]);
    expect(w.budget.pendingAsks()).toHaveLength(0);
    // And a model that is not on this machine is never added to a private chain by a switch.
    expect(ids(r.chain)).not.toContain(sonnetKey.id);
  });
});

describe('/budget', () => {
  async function app() {
    const w = await capped([]);
    const decisionCaps = async () => [{ scope: 'provider' as const, key: 'cloudflare', usd_per_day: 1 }];
    const a = new Hono<AppEnv>();
    a.onError(errorHandler);
    a.route(
      '/',
      budgetRoutes({
        budget: w.budget,
        allowances: new Allowances(new Counters(new MemorySettings(), () => NOW), [], () => NOW),
        decisionCaps,
        refresh: async () => {
          await w.fabric.refresh(true);
        },
        now: () => NOW,
      }),
    );
    const send = (method: string, path: string, body?: unknown) =>
      a.request(path, {
        method,
        headers: { 'content-type': 'application/json' },
        ...(body !== undefined && { body: JSON.stringify(body) }),
      });
    return { ...w, send };
  }

  it('saves caps and applies them to the next call', async () => {
    const { send, registry, spend } = await app();
    expect(spend).toBeDefined();
    const res = await send('PUT', '/budget', {
      caps: [cap({ scope: 'model', key: 'openai/gpt-5.5', usd: 0.5, at_cap: 'stop' })],
    });
    expect(res.status).toBe(200);
    const status = BudgetStatus.parse(await res.json());
    expect(status.caps[0]).toMatchObject({ state: 'under' });
    expect(status.decision_caps).toHaveLength(1);
    expect(ids(registry.route('chat.default').chain)[0]).toBe('openai/gpt-5.5');
  });

  it('refuses a margin above the provider’s limit or for an allowance it does not count, in words', async () => {
    const { send } = await app();
    const res = await send('PUT', '/budget', { margins: { nothing_here: 5 } });
    expect(res.status).toBe(422);
    const body = (await res.json()) as { error: { code: string; hint: string } };
    expect(body.error.code).toBe('budget.cap_invalid');
    expect(body.error.hint).toMatch(/Settings/);
  });

  it('refuses two caps that share an id', async () => {
    const { send } = await app();
    const one = cap({ scope: 'provider', key: 'openai' });
    const res = await send('PUT', '/budget', { caps: [one, one] });
    expect(res.status).toBe(422);
  });

  it('answers an ask only for a cap that exists', async () => {
    const { send } = await app();
    const res = await send('POST', '/budget/allow', { cap_id: 'cap_gone', for: 'turn' });
    expect(res.status).toBe(404);
    const keep = await send('POST', '/budget/allow', { cap_id: 'cap_gone', for: 'keep' });
    expect(keep.status).toBe(200);
  });
});
