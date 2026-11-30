/**
 * ------------------------------------------------------------------
 *  Title    |  The run ledger, without a database
 *  Ref      |  spec RL1 (RL1a) · services/core/src/runs/ledger.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The figures a row is assembled with, and that the worker
 *           |  and the sweeper settle it. The Postgres half is in
 *           |  ledger.pg.test.ts.
 * ------------------------------------------------------------------
 */
import { describe, expect, it } from 'vitest';
import { type RunHandler, type RunRecord, sweep } from '../../src/runs/engine';
import { MemoryRunEventLog } from '../../src/runs/events';
import { assemble, type LedgerFacts, MemoryRunLedger } from '../../src/runs/ledger';
import { MemoryRunStore } from '../../src/runs/store';
import { RunWorker } from '../../src/runs/worker';

const facts = (over: Partial<LedgerFacts> = {}): LedgerFacts => ({
  kind: 'chat_turn',
  answers: [],
  calls: [],
  cache: [],
  toolCalls: 0,
  approvals: 0,
  effectsTotal: null,
  ...over,
});

const usage = (over: Record<string, unknown> = {}) => ({
  input_tokens: 1000,
  output_tokens: 200,
  cached_tokens: 400,
  cache_write_tokens: 50,
  cost_usd: 0.02,
  billing: { kind: 'key', payer: 'anthropic' },
  rates: { input: 3, cached: 0.3, cache_write: 3.75, output: 15 },
  calls: [
    { model_id: 'anthropic/sonnet', cost_usd: 0.01 },
    { model_id: 'anthropic/haiku', cost_usd: 0.01 },
  ],
  ...over,
});
const answer = (u: Record<string, unknown>, at = '2026-11-02T01:00:00.000Z') => ({
  createdAt: at,
  modelId: 'anthropic/sonnet',
  usage: u,
  claudeCode: false,
});

describe('assembling a ledger row', () => {
  it('adds an answer and the calls that have no answer, and lists each model once, in order', () => {
    const f = assemble(
      facts({
        answers: [answer(usage())],
        calls: [
          {
            modelId: 'anthropic/haiku',
            engine: 'gateway',
            inputTokens: 100,
            outputTokens: 10,
            cachedTokens: 0,
            costUsd: 0.001,
          },
          {
            modelId: 'openai/gpt-5',
            engine: 'gateway',
            inputTokens: 50,
            outputTokens: 5,
            cachedTokens: 0,
            costUsd: 0.002,
          },
        ],
        toolCalls: 3,
        approvals: 1,
      }),
      { backfilled: false },
    );
    expect(f).toMatchObject({
      models: ['anthropic/sonnet', 'anthropic/haiku', 'openai/gpt-5'],
      rounds: 4,
      tool_calls: 3,
      approvals: 1,
      input_tokens: 1150,
      output_tokens: 215,
      cached_tokens: 400,
      cache_write_tokens: 50,
      cost_usd: 0.023,
      plan_usd: null,
      cost_basis: 'reported',
      engine: 'gateway',
      rates_at: '2026-11-02T01:00:00.000Z',
    });
  });

  it('ledger-plan-not-money: a plan run carries tokens and the plan share, never money', () => {
    const f = assemble(
      facts({
        kind: 'claude_code',
        answers: [
          {
            ...answer(usage({ billing: { kind: 'plan', payer: 'max' }, cost_usd: 0.4, calls: undefined })),
            claudeCode: true,
          },
        ],
        calls: [
          {
            modelId: 'claude/haiku',
            engine: 'claude_code',
            inputTokens: 10,
            outputTokens: 1,
            cachedTokens: 0,
            costUsd: 0.01,
          },
        ],
      }),
      { backfilled: false },
    );
    expect(f.cost_basis).toBe('plan');
    expect(f.cost_usd).toBeNull();
    expect(f.plan_usd).toBeCloseTo(0.41, 6);
    expect(f.input_tokens).toBe(1010);
    expect(f.engine).toBe('claude_code');
  });

  it('marks a Claude Code turn on a key, and a stopped answer, as estimated', () => {
    const cc = assemble(facts({ kind: 'claude_code', answers: [{ ...answer(usage()), claudeCode: true }] }), {
      backfilled: false,
    });
    expect(cc.cost_basis).toBe('estimated');
    expect(cc.cost_usd).toBe(0.02);
    const stopped = assemble(facts({ answers: [answer(usage({ estimated: true }))] }), { backfilled: false });
    expect(stopped.cost_basis).toBe('estimated');
  });

  it('counts a local model as no money, and a run on a mix of plan and key as money plus a plan share', () => {
    const local = assemble(
      facts({ answers: [answer(usage({ billing: { kind: 'local', payer: null }, cost_usd: 0 }))] }),
      { backfilled: false },
    );
    expect(local).toMatchObject({ cost_basis: 'local', cost_usd: 0, plan_usd: null, engine: 'local' });
    const mixed = assemble(
      facts({
        answers: [answer(usage({ billing: { kind: 'plan', payer: 'max' }, cost_usd: 0.3 }))],
        calls: [
          {
            modelId: 'openai/gpt-5',
            engine: 'gateway',
            inputTokens: 1,
            outputTokens: 1,
            cachedTokens: 0,
            costUsd: 0.05,
          },
        ],
      }),
      { backfilled: false },
    );
    expect(mixed).toMatchObject({ cost_basis: 'reported', cost_usd: 0.05, plan_usd: 0.3 });
  });

  it('says "not recorded" (null), never 0, for a backfilled run with no sources; a live one really spent nothing', () => {
    const old = assemble(facts(), { backfilled: true });
    expect(old).toMatchObject({
      input_tokens: null,
      output_tokens: null,
      cost_usd: null,
      rounds: null,
      tool_calls: null,
      cost_basis: 'none',
    });
    const live = assemble(facts(), { backfilled: false });
    expect(live).toMatchObject({ input_tokens: 0, cost_usd: 0, cost_basis: 'none' });
  });

  it('rolls the cache ledger up without adding its cost, and says "not reported" when nothing was', () => {
    const f = assemble(
      facts({
        answers: [answer(usage())],
        cache: [
          { hit: 800, miss: 200, write: 0, coldUsd: 0.01, reason: 'ttl_expired', saved: { read_once: 100 } },
          {
            hit: null,
            miss: null,
            write: null,
            coldUsd: 0.02,
            reason: 'ttl_expired',
            saved: { read_once: 50, input_folding: 10 },
          },
          { hit: 0, miss: 500, write: 300, coldUsd: 0.005, reason: 'cold', saved: null },
        ],
      }),
      { backfilled: false },
    );
    expect(f.cost_usd).toBe(0.02);
    expect(f.cache).toEqual({
      hit_tokens: 800,
      miss_tokens: 700,
      write_tokens: 300,
      cost_if_cold_usd: 0.035,
      top_miss_reason: 'ttl_expired',
      saved: { read_once: 150, input_folding: 10 },
    });
    const none = assemble(
      facts({ cache: [{ hit: null, miss: null, write: null, coldUsd: 0.01, reason: null, saved: null }] }),
      { backfilled: false },
    );
    expect(none.cache).toMatchObject({
      hit_tokens: null,
      miss_tokens: null,
      write_tokens: null,
      top_miss_reason: null,
      saved: null,
    });
    expect(assemble(facts(), { backfilled: false }).cache).toBeNull();
  });

  it('reads older answers that lack fields without inventing any', () => {
    const f = assemble(
      facts({ answers: [answer({ input_tokens: 10, output_tokens: 2, cost_usd: 0.001 })] }),
      {
        backfilled: true,
      },
    );
    expect(f).toMatchObject({
      input_tokens: 10,
      cached_tokens: 0,
      cache_write_tokens: 0,
      rounds: 1,
      rates_at: null,
    });
    expect(f.models).toEqual(['anthropic/sonnet']);
  });

  it('is deterministic: the same facts give the same row', () => {
    const one = facts({ answers: [answer(usage())] });
    expect(assemble(one, { backfilled: false })).toEqual(assemble(one, { backfilled: false }));
  });
});

const newRun = (id: string) => ({
  id,
  kind: 'agent' as const,
  traceId: 't'.repeat(32),
  threadId: null,
  messageId: null,
  checkpoint: {},
});

const until = async (check: () => boolean, ms = 2_000) => {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 5));
  }
};

function setup(handler: RunHandler) {
  const store = new MemoryRunStore();
  const ledger = new MemoryRunLedger();
  store.ledger = ledger;
  const worker = new RunWorker({
    store,
    events: new MemoryRunEventLog(),
    handlers: { agent: handler },
    pollMs: 10,
    sweepMs: 60_000,
    leaseMs: 1_000,
  });
  return { store, ledger, worker };
}

describe('the ledger follows the run through the worker and the sweeper', () => {
  it('opens a row when the run is made, and settles it once when the run ends', async () => {
    const { store, ledger, worker } = setup({ execute: async () => ({ kind: 'done' }) });
    await store.create(newRun('run_a'));
    expect(ledger.rows.get('run_a')).toMatchObject({ settled: false, moves: ['queued'] });
    await worker.start();
    await until(() => ledger.rows.get('run_a')?.settled === true);
    worker.stop();
    const row = ledger.rows.get('run_a');
    expect(row?.run.status).toBe('succeeded');
    expect(row?.moves).toEqual(['queued', 'running', 'succeeded']);
    expect(row?.figures).not.toBeNull();
    // The bus is told on each change of state, not on every checkpoint.
    expect(ledger.announced.map((a) => a.status)).toEqual(['queued', 'running', 'succeeded']);
  });

  it('settles a failed and a cancelled run with their own status, never as done', async () => {
    const { store, ledger, worker } = setup({
      execute: async (ctx) =>
        ctx.run.id === 'run_f'
          ? { kind: 'failed', error: { code: 'x.y', title: 'It failed', hint: 'Try again.' } }
          : { kind: 'cancelled' },
    });
    await store.create(newRun('run_f'));
    await store.create(newRun('run_c'));
    await worker.start();
    await until(
      () => ledger.rows.get('run_f')?.settled === true && ledger.rows.get('run_c')?.settled === true,
    );
    worker.stop();
    expect(ledger.rows.get('run_f')?.run.status).toBe('failed');
    expect(ledger.rows.get('run_c')?.run.status).toBe('cancelled');
  });

  it('ledger-sweeper-settles: a run whose worker died is settled by the sweeper, not left as done', async () => {
    const store = new MemoryRunStore();
    const ledger = new MemoryRunLedger();
    store.ledger = ledger;
    await store.create(newRun('run_x'));
    await store.claim('dead-worker', 1_000);
    // Four lapses put it back each time; the fifth gives up and fails it.
    let t = Date.now() + 10_000;
    for (let i = 0; i < 5; i++) {
      const res = await sweep(store, new Date(t));
      if (res.failed.length) break;
      await store.claim('dead-worker', 1_000);
      t += 10_000;
    }
    const run = (await store.get('run_x')) as RunRecord;
    expect(run.status).toBe('failed');
    const row = ledger.rows.get('run_x');
    expect(row?.run.status).toBe('failed');
    expect(row?.settled).toBe(true);
  });

  it('a row that is settled does not move again', async () => {
    const { store, ledger } = setup({ execute: async () => ({ kind: 'done' }) });
    const run = await store.create(newRun('run_s'));
    await store.save({ ...run, status: 'cancelled' }, { status: 'queued' });
    const before = ledger.rows.get('run_s')?.moves.length;
    expect(ledger.rows.get('run_s')?.settled).toBe(true);
    await ledger.moved(undefined, { ...run, status: 'succeeded' });
    expect(ledger.rows.get('run_s')?.moves.length).toBe(before);
    expect(ledger.rows.get('run_s')?.run.status).toBe('cancelled');
  });
});
