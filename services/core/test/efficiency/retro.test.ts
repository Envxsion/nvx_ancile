/**
 * RF1c: the weekly "What I'd change". The evidence threshold, what is left out, the weekly cap, accept then Undo,
 * the tier behaviour, a worse result rolled back and remembered, and private notebooks staying out of it.
 * No model is asked anywhere: the pass is rules over rows, and the appliers are fakes.
 */
import { RETRO_RULES } from '@nvx/contracts';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { type Applier, propose, Retro, type RetroEvidence, type Tier } from '../../src/efficiency/retro';
import { efficiencyRoutes } from '../../src/efficiency/routes';
import type { AnswerRow } from '../../src/efficiency/value-map';
import { MemorySettings } from '../../src/settings';

const DAY = 86_400_000;
const T0 = Date.parse('2026-11-09T03:00:00Z');

const row = (over: Partial<AnswerRow> = {}): AnswerRow => ({
  model_id: 'a/flash',
  effort: null,
  ms: 3000,
  cost_usd: 0.1,
  input_tokens: 80_000,
  output_tokens: 1_000,
  cached_tokens: 4_000,
  cache_reported: true,
  notebook_id: 'nb1',
  kept: true,
  excluded: false,
  private: false,
  at: new Date(T0 - 5 * DAY).toISOString(),
  ...over,
});
const many = (n: number, over: Partial<AnswerRow> = {}) => Array.from({ length: n }, () => row(over));

const ev = (answers: AnswerRow[], over: Partial<RetroEvidence> = {}): RetroEvidence => ({
  answers,
  background: [],
  backgroundDays: 28,
  prefs: { plannedCompaction: false, budgetOn: false },
  nameOf: (id) => id.split('/')[1] ?? id,
  ...over,
});

describe('the rules', () => {
  it('says nothing under 10 tasks, and suggests summarising early from 10 long, poorly cached ones', () => {
    expect(propose(ev(many(9)))).toEqual([]);
    const out = propose(ev(many(10)));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ kind: 'summarise_early', can_apply: true, spends_more: false });
    expect(out[0]?.evidence.tasks).toBe(10);
    expect(out[0]?.evidence.line).toMatch(/80k.*5%/);
    expect(out[0]?.evidence.saves_usd_week).toBeGreaterThan(0);
  });

  it('leaves out test notebooks, live tests, Flow lab trials and private notebooks', () => {
    expect(propose(ev(many(10, { excluded: true })))).toEqual([]);
    expect(propose(ev(many(10, { private: true })))).toEqual([]);
    // 6 counted and 6 left out make 12 rows but only 6 tasks of evidence.
    expect(propose(ev([...many(6), ...many(6, { excluded: true })]))).toEqual([]);
  });

  it('is quiet when the setting is already on, or the cache is working', () => {
    expect(propose(ev(many(10), { prefs: { plannedCompaction: true, budgetOn: false } }))).toEqual([]);
    expect(propose(ev(many(10, { cached_tokens: 72_000 })))).toEqual([]);
  });

  it('suggests Budget from background spend, with the numbers', () => {
    const out = propose(
      ev([], {
        background: [
          { purpose: 'factcheck', usd: 4, calls: 30 },
          { purpose: 'memory', usd: 2, calls: 20 },
        ],
      }),
    );
    expect(out).toHaveLength(1);
    expect(out[0]?.kind).toBe('cheaper_background');
    expect(out[0]?.evidence.tasks).toBe(50);
    // $6 over 4 weeks is $1.50 a week; half of it, up to.
    expect(out[0]?.evidence.saves_usd_week).toBeCloseTo(0.75, 2);
    expect(propose(ev([], { background: [{ purpose: 'memory', usd: 0.2, calls: 50 }] }))).toEqual([]);
    expect(propose(ev([], { background: [{ purpose: 'memory', usd: 9, calls: 5 }] }))).toEqual([]);
  });

  it('gives advice only for a model that is often corrected where another is not, and says if it costs more', () => {
    const answers = [
      ...many(12, {
        model_id: 'a/flash',
        input_tokens: 2_000,
        kept: false,
        cost_usd: 0.02,
        cached_tokens: 1_900,
      }),
      ...many(12, {
        model_id: 'b/opus',
        input_tokens: 2_000,
        kept: true,
        cost_usd: 0.3,
        cached_tokens: 1_900,
      }),
    ];
    const out = propose(ev(answers, { prefs: { plannedCompaction: true, budgetOn: true } }));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ kind: 'drop_model', can_apply: false, spends_more: true });
    expect(out[0]?.evidence.line).toMatch(/0%.*100%/);
  });
});

function rig(tier: Tier = 'balanced', answers: () => AnswerRow[] = () => many(12)) {
  let now = T0;
  const log: string[] = [];
  const state = { value: false };
  const settings = new MemorySettings();
  const appliers: Retro extends never ? never : Record<string, Applier> = {
    summarise_early: {
      apply: async () => {
        log.push('apply');
        state.value = true;
        return { before: false };
      },
      undo: async () => {
        log.push('undo');
        state.value = false;
      },
    },
  };
  const retro = new Retro({
    settings,
    tier: async () => tier,
    appliers,
    now: () => now,
    evidence: async () => ev(answers(), { prefs: { plannedCompaction: state.value, budgetOn: true } }),
  });
  return { retro, log, state, settings, advance: (ms: number) => (now += ms), at: () => now };
}

describe('the pass', () => {
  it('proposes in Balanced, and the proposal waits for an Accept', async () => {
    const r = rig('balanced');
    const v = await r.retro.act({ action: 'run' });
    expect(v.proposals).toHaveLength(1);
    expect(v.proposals[0]).toMatchObject({ state: 'proposed', ask: false });
    expect(r.log).toEqual([]);
  });

  it('asks in Manual: the proposal says it needs your yes, and nothing is applied', async () => {
    const r = rig('manual');
    const v = await r.retro.act({ action: 'run' });
    expect(v.proposals[0]).toMatchObject({ state: 'proposed', ask: true });
    expect(r.log).toEqual([]);
  });

  it('applies a safe change in Auto, with Undo', async () => {
    const r = rig('auto');
    const v = await r.retro.act({ action: 'run' });
    expect(v.proposals[0]?.state).toBe('applied');
    expect(r.log).toEqual(['apply']);
    const id = v.proposals[0]?.id as string;
    const u = await r.retro.act({ action: 'undo', id });
    expect(r.log).toEqual(['apply', 'undo']);
    expect(u.proposals).toEqual([]);
  });

  it('never applies advice or a change that spends more by itself, even in Auto', async () => {
    const answers = [
      ...many(12, { model_id: 'a/flash', input_tokens: 2_000, kept: false, cached_tokens: 1_900 }),
      ...many(12, {
        model_id: 'b/opus',
        input_tokens: 2_000,
        kept: true,
        cost_usd: 0.3,
        cached_tokens: 1_900,
      }),
    ];
    const r = rig('auto', () => answers);
    const v = await r.retro.act({ action: 'run' });
    expect(v.proposals[0]?.state).toBe('proposed');
    await expect(r.retro.act({ action: 'accept', id: v.proposals[0]?.id as string })).rejects.toMatchObject({
      code: 'efficiency.retro_cannot_apply',
    });
  });

  it('accepts, then Undo restores', async () => {
    const r = rig('balanced');
    const id = (await r.retro.act({ action: 'run' })).proposals[0]?.id as string;
    const a = await r.retro.act({ action: 'accept', id });
    expect(a.proposals[0]?.state).toBe('applied');
    expect(r.state.value).toBe(true);
    await r.retro.act({ action: 'undo', id });
    expect(r.state.value).toBe(false);
    // Answering twice is refused, not repeated.
    await expect(r.retro.act({ action: 'accept', id })).rejects.toMatchObject({
      code: 'efficiency.retro_cannot_apply',
    });
  });

  it('runs one pass a week, and a second asks the person to wait', async () => {
    const r = rig('balanced');
    await r.retro.act({ action: 'run' });
    await expect(r.retro.act({ action: 'run' })).rejects.toMatchObject({
      code: 'efficiency.retro_capped',
      status: 429,
    });
    expect((await r.retro.view()).passes_this_week).toBe(RETRO_RULES.passesPerWeek);
    r.advance(8 * DAY);
    await expect(r.retro.act({ action: 'run' })).resolves.toBeDefined();
  });

  it('tick runs the pass only when it is due and the switch is on', async () => {
    const off = new Retro({
      settings: new MemorySettings(),
      tier: async () => 'balanced',
      enabled: async () => false,
      appliers: {},
      evidence: async () => ev(many(12)),
    });
    await off.tick();
    expect((await off.view()).last_pass_at).toBeNull();
    const r = rig();
    await r.retro.tick();
    await r.retro.tick();
    expect((await r.retro.view()).passes_this_week).toBe(1);
  });

  it('puts a suggestion off for a month, then offers it again', async () => {
    const r = rig('balanced');
    const id = (await r.retro.act({ action: 'run' })).proposals[0]?.id as string;
    expect((await r.retro.act({ action: 'dismiss', id })).proposals).toEqual([]);
    r.advance(8 * DAY);
    expect((await r.retro.act({ action: 'run' })).proposals).toEqual([]);
    r.advance(30 * DAY);
    expect((await r.retro.act({ action: 'run' })).proposals).toHaveLength(1);
  });

  it('keeps its state across a restart', async () => {
    const r = rig('balanced');
    await r.retro.act({ action: 'run' });
    const again = new Retro({
      settings: r.settings,
      tier: async () => 'balanced',
      appliers: {},
      evidence: async () => ev([]),
    });
    expect((await again.view()).proposals).toHaveLength(1);
  });
});

describe('a change that turns out worse', () => {
  it('is rolled back after 10 tasks, remembered, and never offered again', async () => {
    let rows = many(12);
    const r = rig('auto', () => rows);
    const first = await r.retro.act({ action: 'run' });
    const id = first.proposals[0]?.id as string;
    expect(first.proposals[0]?.state).toBe('applied');
    // A week later, 12 answers since the change cost twice as much.
    r.advance(8 * DAY);
    rows = [...rows, ...many(12, { cost_usd: 0.25, at: new Date(r.at() - DAY).toISOString() })];
    const v = await r.retro.act({ action: 'run' });
    const p = v.proposals.find((x) => x.id === id);
    expect(p?.state).toBe('rolled_back');
    expect(p?.rolled_back_because).toMatch(/cost more per task/);
    expect(r.log).toEqual(['apply', 'undo']);
    expect(v.remembered).toBe(1);
    // And not offered again, even in Auto.
    r.advance(8 * DAY);
    const later = await r.retro.act({ action: 'run' });
    expect(later.proposals.filter((x) => x.state === 'applied')).toEqual([]);
    expect(r.log).toEqual(['apply', 'undo']);
  });

  it('is judged only once enough tasks have run with it', async () => {
    let rows = many(12);
    const r = rig('auto', () => rows);
    await r.retro.act({ action: 'run' });
    r.advance(8 * DAY);
    rows = [...rows, ...many(4, { cost_usd: 0.5, at: new Date(r.at() - DAY).toISOString() })];
    const v = await r.retro.act({ action: 'run' });
    expect(v.proposals[0]?.state).toBe('applied');
    expect(r.log).toEqual(['apply']);
  });

  it('is rolled back when fewer answers are kept', async () => {
    let rows = many(12);
    const r = rig('auto', () => rows);
    await r.retro.act({ action: 'run' });
    r.advance(8 * DAY);
    rows = [...rows, ...many(12, { kept: false, at: new Date(r.at() - DAY).toISOString() })];
    const v = await r.retro.act({ action: 'run' });
    expect(v.proposals[0]?.state).toBe('rolled_back');
    expect(v.proposals[0]?.rolled_back_because).toMatch(/Fewer answers were kept/);
  });
});

describe('the routes', () => {
  function app(retro: Retro, browser: boolean) {
    const a = new Hono();
    a.route(
      '/',
      efficiencyRoutes({
        retro,
        answers: async () => [],
        notebookExists: async () => true,
        browserOnly: () => {
          if (!browser) throw Object.assign(new Error('browser only'), { status: 403 });
        },
      }) as never,
    );
    a.onError((e, c) =>
      c.json({ error: String(e.message) }, ((e as { status?: number }).status ?? 500) as 403 | 500),
    );
    return a;
  }

  it('shows the card, and only the paired browser may answer it', async () => {
    const r = rig('balanced');
    const ok = app(r.retro, true);
    const view = await ok.request('/efficiency/retro');
    expect(view.status).toBe(200);
    const run = await ok.request('/efficiency/retro', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'run' }),
    });
    expect(run.status).toBe(200);
    expect(((await run.json()) as { proposals: unknown[] }).proposals).toHaveLength(1);
    const denied = await app(r.retro, false).request('/efficiency/retro', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'run' }),
    });
    expect(denied.status).toBe(403);
  });
});
