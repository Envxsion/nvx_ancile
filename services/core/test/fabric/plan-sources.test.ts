/**
 * PV2a: plans as payment sources. An engine that bills a plan takes the plan's terms (interactive only, its
 * limit on requests at once) and its readings (the maker's report, else NVX Ancile's count); a plan you
 * have not confirmed is off; work nobody watches leaves an interactive-only plan out with a seam; a plan's
 * allowance and sign-out go on the bus as numbers. Offline only: no engine, tool or endpoint is touched.
 */
import type { EngineCard, FabricSource, ModelBilling, ModelConfig, PlanEntry } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { Fabric } from '../../src/fabric/fabric';
import { buildPlanCards } from '../../src/fabric/plan-cards';
import { BUILT_IN_PLANS } from '../../src/fabric/plan-list';
import { codexReadings, codexSnapshots, PlanReports } from '../../src/fabric/plan-readings';
import { MemorySpend } from '../../src/fabric/spend';
import { PlanBook } from '../../src/fabric/verdicts';
import { MemorySettings } from '../../src/settings';
import { deepseekCard, mk, NOW, world } from './world';

const card = (id: string, name: string, over: Partial<EngineCard> = {}): EngineCard => ({
  ...deepseekCard,
  id,
  name,
  maker: name,
  model_id: `acp/${id}`,
  terms: { verdict: 'conditions', words: null, source_url: null, accepted: false },
  ...over,
});

const plan = (id: string): PlanEntry => {
  const p = BUILT_IN_PLANS.find((x) => x.id === id);
  if (!p) throw new Error(id);
  return p;
};

async function plansWorld(confirm: string[] = [], reports = new PlanReports()) {
  const book = new PlanBook({ settings: new MemorySettings() });
  await book.load();
  for (const id of confirm) await book.confirm(id, plan(id).checked_on);
  const told: { topic: string; payload: unknown }[] = [];
  const w = await world({
    engineList: [
      {
        card: card('kimi', 'Kimi Code', { usage: { turns_5h: 12, turns_7d: 40 } }),
        billing: { kind: 'plan', payer: 'moonshot' },
      },
      { card: card('codex', 'Codex'), billing: { kind: 'plan', payer: 'openai' } },
      { card: card('gemini', 'Gemini CLI'), billing: { kind: 'key', payer: 'google' } },
    ],
    plans: {
      byEngine: (id) => book.byEngine(id),
      confirmed: (id) => book.confirmed(id),
      reports: (id, now) => reports.get(id, now),
    },
    publishPlan: async (e) => void told.push(e),
  });
  const snap = await w.fabric.snapshot();
  const by = new Map(snap.sources.map((s) => [s.id, s]));
  return { ...w, book, by, told, snap };
}

describe('an engine that bills a plan is a plan source', () => {
  it('stays off until you confirm the plan’s terms', async () => {
    const { by } = await plansWorld();
    expect(by.get('engine.kimi')).toMatchObject({
      plan: 'kimi',
      health: 'off',
      reason: 'Confirm the Kimi Code plan’s terms in Settings › Models › Accounts and plans first.',
    });
  });

  it('once confirmed: ready, interactive only, one request at a time, read by NVX Ancile’s own count', async () => {
    const { by, fabric } = await plansWorld(['kimi']);
    const kimi = by.get('engine.kimi') as FabricSource;
    expect(kimi).toMatchObject({ plan: 'kimi', health: 'ready', use: 'interactive', concurrency: 1 });
    expect(kimi.quotas.map((q) => [q.window, q.from, q.used_amount, q.unit, q.state])).toEqual([
      ['session', 'ancile_count', 12, 'turns', 'unknown'],
      ['week', 'ancile_count', 40, 'turns', 'unknown'],
    ]);
    // The queue's view of the engine.
    expect(fabric.slotForEngine('kimi')).toEqual({ source: 'engine.kimi', name: 'Kimi Code', limit: 1 });
    expect(fabric.interactiveOnly('engine.kimi')?.id).toBe('engine.kimi');
  });

  it('reads the maker’s own report when its tool gave one (Codex app-server), before any count', async () => {
    const reports = new PlanReports();
    reports.set(
      'chatgpt',
      codexReadings(
        codexSnapshots({
          rateLimits: { primary: { usedPercent: 85, resetsAt: NOW / 1000 + 3600, windowDurationMins: 300 } },
        }),
        NOW,
      ),
      NOW,
    );
    const { by, fabric } = await plansWorld(['chatgpt'], reports);
    const codex = by.get('engine.codex') as FabricSource;
    expect(codex).toMatchObject({ plan: 'chatgpt', use: 'any', concurrency: null, health: 'ready' });
    expect(codex.quotas.map((q) => [q.window, q.from, q.used, q.state])).toEqual([
      ['session', 'vendor_report', 0.85, 'approaching'],
    ]);
    // A plan any work may use has no queue.
    expect(fabric.slotForEngine('codex')).toBeNull();
  });

  it('an engine that bills a key carries no plan (Gemini CLI with a Gemini API key)', async () => {
    const { by } = await plansWorld();
    expect(by.get('engine.gemini')).toMatchObject({ health: 'ready', use: 'any' });
    expect(by.get('engine.gemini')?.plan).toBeUndefined();
  });

  it('names Claude’s plan as the claude plan', async () => {
    const { by } = await plansWorld();
    expect(by.get('claude.plan')?.plan).toBe('claude');
  });

  it('tells the bus the numbers once, and again only when they move', async () => {
    const { told, fabric } = await plansWorld(['kimi']);
    const allowance = told.filter((t) => t.topic === 'plan.allowance.changed');
    expect(allowance.map((t) => (t.payload as { plan: string }).plan).sort()).toEqual(['claude', 'kimi']);
    expect(allowance.find((t) => (t.payload as { plan: string }).plan === 'kimi')?.payload).toEqual({
      plan: 'kimi',
      windows: [
        { id: 'ancile.session', used: null, resets_at: null, from: 'ancile_count' },
        { id: 'ancile.week', used: null, resets_at: null, from: 'ancile_count' },
      ],
    });
    await fabric.refresh(true);
    expect(told.filter((t) => t.topic === 'plan.allowance.changed')).toHaveLength(allowance.length);
  });
});

describe('a plan’s engine signs out', () => {
  it('is told once on the bus', async () => {
    const book = new PlanBook({ settings: new MemorySettings() });
    await book.load();
    await book.confirm('kimi', plan('kimi').checked_on);
    const told: { topic: string; payload: unknown }[] = [];
    let state: EngineCard['state'] = 'ready';
    const w = await world({
      engineList: [],
      plans: {
        byEngine: (id) => book.byEngine(id),
        confirmed: (id) => book.confirmed(id),
        reports: () => null,
      },
      publishPlan: async (e) => void told.push(e),
    });
    // A second fabric over the same registry, whose Kimi card can change between reads.
    const f = new Fabric({
      registry: w.registry,
      settings: w.settings,
      spend: new MemorySpend(),
      engines: async () => [
        {
          card: card('kimi', 'Kimi Code', {
            state,
            sign_in: state === 'signed_out' ? 'signed_out' : 'signed_in',
          }),
          billing: { kind: 'plan', payer: 'moonshot' },
        },
      ],
      plans: {
        byEngine: (id) => book.byEngine(id),
        confirmed: (id) => book.confirmed(id),
        reports: () => null,
      },
      publishPlan: async (e) => void told.push(e),
      now: () => NOW,
    });
    await f.refresh(true);
    state = 'signed_out';
    await f.refresh(true);
    await f.refresh(true);
    expect(told.filter((t) => t.topic === 'plan.signed_out').map((t) => t.payload)).toEqual([
      { plan: 'kimi', engine: 'kimi' },
    ]);
  });
});

describe('work nobody watches never uses an interactive-only plan', () => {
  /** A registry stand-in with one model billed to the Kimi plan and one to a key. */
  function stubFabric() {
    const kimiModel = mk('moonshot', 'kimi-k2', { family: 'moonshot', display_name: 'Kimi K2 (plan)' });
    const keyModel = mk('openai', 'gpt-5.5', { family: 'openai', display_name: 'GPT-5.5' });
    const billing: Record<string, ModelBilling> = {
      [kimiModel.id]: { kind: 'plan', payer: 'moonshot', source: 'engine.kimi' } as ModelBilling,
      [keyModel.id]: { kind: 'key', payer: 'openai' },
    };
    const all: ModelConfig[] = [kimiModel, keyModel];
    const fabric = new Fabric({
      registry: {
        all: () => all,
        status: () => 'ready',
        billingFor: (id) => billing[id] ?? null,
        listed: () => true,
        readyChat: () => all,
      },
      settings: new MemorySettings(),
      spend: new MemorySpend(),
      engines: async () => [
        { card: card('kimi', 'Kimi Code'), billing: { kind: 'plan', payer: 'moonshot' } },
      ],
      plans: {
        byEngine: (id) => BUILT_IN_PLANS.find((p) => p.through.includes(id)),
        confirmed: () => true,
        reports: () => null,
      },
      now: () => NOW,
    });
    return { fabric, kimiModel, keyModel };
  }

  it('leaves the plan out with a seam that says why, and a turn you watch keeps it', async () => {
    const { fabric, kimiModel, keyModel } = stubFabric();
    await fabric.refresh(true);
    const watched = fabric.order([kimiModel, keyModel], { explicit: null });
    expect(watched.chain.map((m) => m.id)).toEqual([kimiModel.id, keyModel.id]);
    const unattended = fabric.order([kimiModel, keyModel], { explicit: null, unattended: true });
    expect(unattended.chain.map((m) => m.id)).toEqual([keyModel.id]);
    expect(unattended.seams[0]).toMatchObject({
      cause: 'interactive_only',
      from_source: 'engine.kimi',
      to_source: 'key.openai',
      words: 'Kimi Code allows only work you start and watch, so OpenAI key answers this automation.',
    });
  });
});

describe('plan cards: every state', () => {
  const engines = [
    card('kimi', 'Kimi Code'),
    card('qwen', 'Qwen Code', {
      state: 'signed_out',
      sign_in: 'signed_out',
      reason: 'Qwen Code says it is not signed in.',
    }),
    card('copilot', 'GitHub Copilot CLI', {
      state: 'not_installed',
      installed: false,
      reason: 'GitHub Copilot CLI is not installed on this computer.',
    }),
    card('codex', 'Codex'),
    card('cursor', 'Cursor CLI'),
    card('gemini', 'Gemini CLI', {
      state: 'against_terms',
      terms: { verdict: 'against', words: null, source_url: null, accepted: false },
    }),
  ];
  const q = (over: Partial<FabricSource['quotas'][number]>): FabricSource['quotas'][number] => ({
    id: 'x',
    window: 'session',
    label: null,
    used: 0.3,
    resets_at: new Date(NOW + 3_600_000).toISOString(),
    state: 'healthy',
    from: 'vendor_report',
    read_at: new Date(NOW).toISOString(),
    stale: false,
    may_be_lower: false,
    ...over,
  });
  const src = (
    id: string,
    quotas: FabricSource['quotas'],
    health: FabricSource['health'] = 'ready',
  ): FabricSource => ({
    id,
    kind: id === 'claude.plan' ? 'plan' : 'engine',
    name: id,
    families: [],
    billing_class: 'subscription',
    overage: 'unknown',
    runs_on: 'cloud',
    concurrency: null,
    use: 'any',
    health,
    reason: null,
    quotas,
    models: [],
    ready_models: 1,
    payer: null,
    terms: null,
  });
  const plans = (verdicts: Record<string, PlanEntry['verdict']> = {}) =>
    BUILT_IN_PLANS.map((p) =>
      verdicts[p.id] ? { ...p, verdict: verdicts[p.id] as PlanEntry['verdict'] } : p,
    );

  it('says each plan’s state in plain words', () => {
    const cards = buildPlanCards({
      plans: plans({ cursor: 'against' }),
      confirmed: (id) => ['kimi', 'qwen', 'copilot', 'chatgpt'].includes(id),
      sources: [
        src('claude.plan', [q({ used: 1, state: 'exhausted' })]),
        src('engine.kimi', [
          q({
            id: 'ancile.session',
            from: 'ancile_count',
            used: null,
            used_amount: 12,
            state: 'unknown',
            resets_at: null,
          }),
        ]),
        src('engine.codex', [
          q({
            used: 0.9,
            state: 'approaching',
            resets_at: new Date(NOW - 60_000).toISOString(),
            stale: true,
          }),
        ]),
      ],
      engines,
      queues: [{ source: 'engine.kimi', running: 1, waiting: 2, limit: 1 }],
      now: NOW,
      time: (iso) => iso.slice(11, 16),
    });
    const by = new Map(cards.map((c) => [c.plan.id, c]));
    expect(by.get('claude')).toMatchObject({
      state: 'exhausted',
      line: 'Out until 04:00. New turns use the next source in your order.',
      confirmed: true,
    });
    expect(by.get('kimi')).toMatchObject({
      state: 'connected',
      line: 'Used through NVX Ancile: 12 turns in 5 hours',
      queue: { waiting: 2 },
    });
    expect(by.get('qwen')).toMatchObject({
      state: 'signed_out',
      line: 'Signed out of Qwen Code',
      engine: 'qwen',
    });
    expect(by.get('copilot')).toMatchObject({ state: 'needs_tool' });
    expect(by.get('copilot')?.line).toContain('Set up GitHub Copilot CLI in Engines first.');
    expect(by.get('chatgpt')).toMatchObject({ state: 'waiting', line: "Waiting for ChatGPT's next report" });
    expect(by.get('cursor')).toMatchObject({ state: 'not_allowed' });
    expect(by.get('gemini-google')).toMatchObject({ state: 'unclear' });
    expect(by.get('zai')).toMatchObject({ state: 'connecting' });
    expect(by.get('zai')?.peak_words).toBe('Peak hours: weekdays, 2:00 pm to 6:00 pm (UTC+8)');
    expect(by.get('zai')?.published_words).toContain('Pro: 12,000 credits per 5 hours');
    expect(by.get('minimax')).toMatchObject({ state: 'connecting' });
  });

  it('a confirmed plan with no engine here says which tools its maker lists', () => {
    const [zai] = buildPlanCards({
      plans: [plan('zai')],
      confirmed: () => true,
      sources: [],
      engines: [],
      queues: [],
      now: NOW,
      time: (iso) => iso,
    });
    expect(zai).toMatchObject({ state: 'needs_tool', source: null, engine: null });
    expect(zai?.line).toContain('Z.ai’s listed tools');
  });

  it('approaching, and connected with the maker’s figure and its reset', () => {
    const run = (used: number, state: FabricSource['quotas'][number]['state']) =>
      buildPlanCards({
        plans: [plan('chatgpt')],
        confirmed: () => true,
        sources: [src('engine.codex', [q({ used, state })])],
        engines,
        queues: [],
        now: NOW,
        time: (iso) => iso.slice(11, 16),
      })[0];
    expect(run(0.85, 'approaching')).toMatchObject({
      state: 'approaching',
      line: '85% of the 5-hour limit used, resets 04:00',
    });
    expect(run(0.3, 'healthy')).toMatchObject({
      state: 'connected',
      line: '30% of the 5-hour limit used, resets 04:00',
    });
  });
});
