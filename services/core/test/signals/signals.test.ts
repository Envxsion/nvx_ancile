/**
 * The signal layer (IL1a): counts only, cold start then evidence, drift, poisoning, privacy,
 * exploration, overrides, the tier reader and its Why line, and reset per model.
 */
import {
  type ModelConfig,
  SIGNAL_DAILY_CAP,
  SIGNAL_EXPLORE_DAILY_CAP,
  SIGNAL_MIN_SAMPLE,
} from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { resolveWant } from '../../src/gateway/tiers';
import { patternLesson } from '../../src/signals/lesson';
import { type NotebookSay, SignalService } from '../../src/signals/service';
import { MemorySignalStore } from '../../src/signals/store';
import { checked, drift, finishedCall, observeApi, receipt } from '../../src/signals/writers';

const mk = (id: string, out: number, family = 'acme'): ModelConfig => ({
  id,
  provider: family,
  provider_model: id.split('/')[1] ?? id,
  display_name: id.split('/')[1] ?? id,
  via: 'direct',
  family,
  context_window: 100_000,
  max_output: 8_000,
  capabilities: [],
  price: { input_per_mtok: out / 4, output_per_mtok: out },
  enabled: true,
  tier: 'fast',
});

const CHEAP = mk('acme/cheap', 1);
const DEAR = mk('acme/dear', 1.5);

const DAY = 86_400_000;

function setup(
  o: {
    notebooks?: Record<string, NotebookSay>;
    live?: boolean;
    random?: () => number;
    start?: number;
    dailyCap?: number;
  } = {},
) {
  let now = o.start ?? Date.UTC(2026, 10, 8, 3);
  const store = new MemorySignalStore();
  const s = new SignalService({
    store,
    flushMs: 0,
    dailyCap: o.dailyCap ?? 1_000,
    now: () => now,
    random: o.random ?? (() => 0.99),
    liveTest: () => o.live === true,
    notebook: async (id) => o.notebooks?.[id] ?? null,
    model: (id) => (id === DEAR.id || id === CHEAP.id ? { name: id, tier: 'fast', outputPerMtok: 1 } : null),
  });
  return {
    s,
    store,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

/** `n` outcomes of one signal (the setup's cap is high unless a test is about the cap). */
async function feed(
  t: ReturnType<typeof setup>,
  signal: 'passed_check' | 'failed_check',
  model: string,
  n: number,
  extra: Partial<Parameters<SignalService['count']>[0]> = {},
) {
  for (let i = 0; i < n; i++)
    t.s.count({ subject_kind: 'model', subject: model, task: 'utility', signal, ...extra });
  await t.s.flush();
}

describe('the signal layer keeps counts, never text', () => {
  it('drops a signal whose subject or task could carry words', async () => {
    const t = setup();
    t.s.count({
      subject_kind: 'model',
      subject: 'Please summarise my divorce papers and email them to Sam',
      task: 'chat.default',
      signal: 'kept',
    });
    t.s.count({
      subject_kind: 'model',
      subject: 'acme/cheap',
      task: 'What is the capital of France?',
      signal: 'kept',
    });
    t.s.count({
      subject_kind: 'model',
      subject: 'acme/cheap',
      task: 'chat.default',
      signal: 'kept',
      // @ts-expect-error a field the contract does not have is refused, not stored
      text: 'the answer itself',
    });
    await t.s.flush();
    expect(t.store.rows.size).toBe(0);
  });

  it('stores only ids, a closed signal word and numbers', async () => {
    const t = setup();
    t.s.count({ subject_kind: 'model', subject: 'acme/cheap', task: 'chat.default', signal: 'kept' });
    await t.s.flush();
    const [row] = [...t.store.rows.values()];
    expect(Object.keys(row ?? {}).sort()).toEqual(
      [
        'day',
        'day_count',
        'n',
        'scope',
        'signal',
        'subject',
        'subject_kind',
        'task',
        'updated_at',
        'value',
      ].sort(),
    );
  });
});

describe('cold start and the minimum sample', () => {
  it('uses the prior until a subject has enough evidence, then the evidence', async () => {
    const t = setup();
    // DEAR has a short excellent record: below the minimum, so the price order (CHEAP first) stands.
    await feed(t, 'passed_check', DEAR.id, SIGNAL_MIN_SAMPLE - 2);
    const want = { tier: 'fast' as const, needs: [] };
    const before = resolveWant(want, [DEAR, CHEAP], { recordCompare: t.s.compareFor('utility') });
    expect(before.chain[0]?.id).toBe(CHEAP.id);
    expect(t.s.recordOf('model', DEAR.id, 'utility').state).toBe('learning');
    // Past the minimum, the record decides within the tier.
    await feed(t, 'passed_check', DEAR.id, 4);
    expect(t.s.recordOf('model', DEAR.id, 'utility').state).toBe('enough');
    const after = resolveWant(want, [DEAR, CHEAP], { recordCompare: t.s.compareFor('utility') });
    expect(after.chain[0]?.id).toBe(DEAR.id);
  });

  it('gives priors from the tier and the price', () => {
    const t = setup();
    expect(t.s.recordOf('model', DEAR.id, 'utility').prior).toBeGreaterThan(0.6);
    expect(t.s.recordOf('tool', 'web_search', 'any').prior).toBe(0.75);
  });
});

describe('the tier reader and the Why line', () => {
  it('picks the better-record model within a tier and the line names the evidence', async () => {
    const t = setup();
    await feed(t, 'passed_check', CHEAP.id, 15);
    await feed(t, 'failed_check', CHEAP.id, 15);
    await feed(t, 'passed_check', DEAR.id, 37);
    await feed(t, 'failed_check', DEAR.id, 3);
    const r = resolveWant({ tier: 'fast', needs: [] }, [CHEAP, DEAR], {
      recordCompare: t.s.compareFor('utility'),
    });
    expect(r.chain.map((m) => m.id)).toEqual([DEAR.id, CHEAP.id]);
    const why = t.s.evidence({ modelId: DEAR.id, task: 'utility', routed: true });
    expect(why?.basis).toBe('evidence');
    expect(why?.line).toBe('Chosen because it passed 93% of checks on small jobs (40 answers).');
  });

  it('never reorders across tiers, nor ahead of a pin', async () => {
    const t = setup();
    await feed(t, 'passed_check', DEAR.id, 30);
    const pinned = resolveWant({ tier: 'fast', needs: [] }, [CHEAP, DEAR], {
      pins: [CHEAP],
      recordCompare: t.s.compareFor('utility'),
    });
    expect(pinned.chain[0]?.id).toBe(CHEAP.id);
  });
});

describe('drift', () => {
  it('resets a model whose window or abilities changed under its id, and says so', async () => {
    const t = setup();
    await feed(t, 'passed_check', DEAR.id, 30);
    drift(t.s)([
      { kind: 'price', model_id: CHEAP.id },
      { kind: 'context', model_id: DEAR.id },
    ]);
    await new Promise((r) => setTimeout(r, 0));
    await t.s.flush();
    const r = t.s.recordOf('model', DEAR.id, 'utility');
    expect(r.sample).toBe(0);
    expect(r.reset?.reason).toBe('drift');
  });
});

describe('poisoning', () => {
  it('counts nothing from a test notebook, a live test or a Flow lab trial', async () => {
    const t = setup({ notebooks: { nb_test: { private: false, shared: false, test: true } } });
    await feed(t, 'failed_check', DEAR.id, 10, { notebook_id: 'nb_test' });
    await feed(t, 'failed_check', DEAR.id, 10, { trial: true });
    expect(t.store.rows.size).toBe(0);
    const live = setup({ live: true });
    await feed(live, 'failed_check', DEAR.id, 10);
    expect(live.store.rows.size).toBe(0);
  });

  it('lets one bad day move a record only so far', async () => {
    const t = setup({ dailyCap: SIGNAL_DAILY_CAP });
    for (let i = 0; i < 50; i++)
      t.s.count({ subject_kind: 'model', subject: DEAR.id, task: 'utility', signal: 'failed_check' });
    await t.s.flush();
    expect(t.s.recordOf('model', DEAR.id, 'utility').counts.failed_check).toBe(SIGNAL_DAILY_CAP);
  });
});

describe('privacy', () => {
  const notebooks = {
    nb_priv: { private: true, shared: false, test: false },
    nb_shared: { private: true, shared: true, test: false },
    nb_open: { private: false, shared: false, test: false },
  };
  const scopesOf = (t: ReturnType<typeof setup>) =>
    [...new Set([...t.store.rows.values()].map((r) => r.scope))].sort();

  it('keeps a private notebook’s signals in its own scope', async () => {
    const t = setup({ notebooks });
    await feed(t, 'passed_check', DEAR.id, 3, { notebook_id: 'nb_priv' });
    expect(scopesOf(t)).toEqual(['nb_priv']);
    expect(t.s.recordOf('model', DEAR.id, 'utility').sample).toBe(0);
  });

  it('shares them when Settings › Private notebooks allows it, and counts other notebooks both ways', async () => {
    const t = setup({ notebooks });
    await feed(t, 'passed_check', DEAR.id, 2, { notebook_id: 'nb_shared' });
    expect(scopesOf(t)).toEqual(['global', 'nb_shared']);
    const u = setup({ notebooks });
    await feed(u, 'passed_check', DEAR.id, 2, { notebook_id: 'nb_open' });
    expect(scopesOf(u)).toEqual(['global', 'nb_open']);
  });

  it('keeps a notebook it cannot read to itself (fails closed)', async () => {
    const t = setup({ notebooks });
    await feed(t, 'passed_check', DEAR.id, 2, { notebook_id: 'nb_unknown' });
    expect(scopesOf(t)).toEqual(['nb_unknown']);
  });
});

describe('exploration', () => {
  const models = Array.from({ length: 4 }, (_, i) => mk(`acme/m${i}`, 1 + i / 10));

  it('holds its share over many turns, within the daily cap', () => {
    let seed = 7;
    const random = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    const t = setup({ random });
    let explored = 0;
    for (let day = 0; day < 20; day++) {
      for (let i = 0; i < 400; i++) {
        const r = resolveWant({ tier: 'fast', needs: [] }, models, {
          explore: (c) => t.s.explore('utility', c, {}),
        });
        if (r.explored) explored++;
      }
      expect(t.s.exploredToday()).toBeLessThanOrEqual(SIGNAL_EXPLORE_DAILY_CAP);
      t.advance(DAY);
    }
    // 3% of 400 a day is 12, under the cap of 20: about 240 over 20 days.
    expect(explored).toBeGreaterThan(150);
    expect(explored).toBeLessThan(330);
  });

  it('never explores a critical turn, a private notebook or a non-routine task', () => {
    const t = setup({ random: () => 0 });
    expect(t.s.explore('utility', models, { critical: true })).toBeNull();
    expect(t.s.explore('utility', models, { private: true })).toBeNull();
    expect(t.s.explore('chat.default', models, {})).toBeNull();
    expect(t.s.explore('utility', models, {})).not.toBeNull();
  });

  it('marks an explored answer in the Why line', () => {
    const t = setup({ random: () => 0 });
    const pick = t.s.explore('utility', models, { traceId: 'trace1' });
    expect(t.s.evidence({ modelId: pick?.id ?? '', task: 'utility', traceId: 'trace1' })?.basis).toBe(
      'exploration',
    );
  });
});

describe('your override', () => {
  it('wins over a better record and is itself a signal', async () => {
    const t = setup();
    await feed(t, 'passed_check', DEAR.id, 30);
    const r = resolveWant({ tier: 'fast', needs: [] }, [CHEAP, DEAR], {
      pins: [CHEAP],
      recordCompare: t.s.compareFor('utility'),
      explore: (c) => t.s.explore('utility', c, {}),
    });
    expect(r.chain[0]?.id).toBe(CHEAP.id);
    const facts = async () => ({ role: 'assistant', model_id: DEAR.id, notebook_id: null, trace_id: 't1' });
    observeApi(
      t.s,
      facts,
    )({
      method: 'POST',
      path: '/messages/msg_1/regenerate',
      status: 202,
      ms: 5,
      body: async () => ({ model: CHEAP.id }),
    });
    await new Promise((res) => setTimeout(res, 5));
    await t.s.flush();
    expect(t.s.recordOf('model', CHEAP.id, 'chat.default').counts.override).toBe(1);
    expect(t.s.recordOf('model', DEAR.id, 'chat.default').counts.regenerated).toBe(1);
    expect(t.s.evidence({ modelId: CHEAP.id, task: 'chat.default', chosen: true })?.basis).toBe('override');
  });
});

describe('reset per model', () => {
  it('clears its record everywhere and remembers when', async () => {
    const t = setup({ notebooks: { nb_open: { private: false, shared: false, test: false } } });
    await feed(t, 'passed_check', DEAR.id, 4, { notebook_id: 'nb_open' });
    await feed(t, 'passed_check', CHEAP.id, 4);
    const out = await t.s.reset('model', DEAR.id);
    expect(out.cleared).toBe(2);
    expect([...t.store.rows.values()].some((r) => r.subject === DEAR.id)).toBe(false);
    expect([...t.store.rows.values()].some((r) => r.subject === CHEAP.id)).toBe(true);
    expect(t.s.recordOf('model', DEAR.id, 'utility').reset?.reason).toBe('person');
  });
});

describe('decay', () => {
  it('halves old evidence over the half-life', async () => {
    const t = setup();
    await feed(t, 'passed_check', DEAR.id, 8);
    t.advance(30 * DAY);
    expect(t.s.recordOf('model', DEAR.id, 'utility').counts.passed_check).toBeCloseTo(4, 1);
  });
});

describe('producers', () => {
  it('counts latency and cost from the gateway, a check for the writer, and decision picks', async () => {
    const t = setup();
    finishedCall(t.s)({
      model: DEAR,
      purpose: 'threads.title',
      notebookId: null,
      runId: null,
      ms: 400,
      costUsd: 0.002,
    });
    checked(t.s)({
      notebookId: null,
      generatorModelId: DEAR.id,
      counts: { verified: 2, partly: 0, contradicted: 1 },
    });
    receipt(t.s)(
      {
        route: 'local_jev',
        provider: 'local',
        model: 'jev-1.14',
        task: 'flow_router',
        input_tokens: 10,
        output_tokens: 1,
        cost_usd: 0,
        cost_basis: 'free',
        allowance: null,
        allowance_used: 0,
        estimated: false,
        at: new Date().toISOString(),
      },
      { traceId: 'tr_ok', notebookId: null },
    );
    receipt(t.s)(
      {
        route: 'local_jev',
        provider: 'local',
        model: 'jev-1.14',
        task: 'flow_router',
        input_tokens: 10,
        output_tokens: 1,
        cost_usd: 0,
        cost_basis: 'free',
        allowance: null,
        allowance_used: 0,
        estimated: false,
        at: new Date().toISOString(),
      },
      { traceId: 'tr_bad', notebookId: null },
    );
    t.s.overturnPicks('tr_bad');
    await t.s.flush();
    expect(t.s.recordOf('model', DEAR.id, 'utility').latency_ms).toBe(400);
    expect(t.s.recordOf('model', DEAR.id, 'chat.default').counts.failed_check).toBe(1);
    const jev = () => t.s.recordOf('decision_model', 'jev-1.14', 'flow_router');
    expect(jev().counts.pick_overturned).toBe(1);
    expect(jev().counts.pick_held_up).toBeUndefined();
    t.advance(11 * 60_000);
    await t.s.flush();
    await t.s.flush();
    expect(jev().counts.pick_held_up).toBe(1);
    expect(jev().rate).toBeCloseTo(0.5, 3);
  });
});

describe('a pattern of corrections (MM1)', () => {
  it('proposes a lesson once per five corrections, through memory, as a proposal only', async () => {
    const seen: { scope: string; corrected: number }[] = [];
    const s = new SignalService({
      store: new MemorySignalStore(),
      flushMs: 0,
      dailyCap: 100,
      // A fixed clock: with the real one, a tick between two corrections decays the count a hair below
      // five and the lesson comes one correction late (a slow machine shows it).
      now: () => Date.UTC(2026, 10, 8, 3),
      onPattern: (p) => seen.push({ scope: p.scope, corrected: p.corrected }),
    });
    for (let i = 0; i < 11; i++)
      s.count({ subject_kind: 'model', subject: 'acme/m', task: 'chat.default', signal: 'corrected' });
    await s.flush();
    expect(seen).toEqual([
      { scope: 'global', corrected: 5 },
      { scope: 'global', corrected: 10 },
    ]);
    const c = patternLesson({ subject: 'acme/m', task: 'chat.default', corrected: 5 }, 'Model M');
    expect(c.provenance).toBe('run_outcome');
    expect(c.targetPath).toBe('MODELS/acme__m.md');
    expect(c.text).toContain('everyday questions');
  });
});
