/**
 * CA7: the cache ledger. Every miss reason is produced on purpose, through the real gateway, with a
 * scripted provider that reports the cache figures each test asks for. Also: the cold cost is the
 * uncached list price, a provider that reports nothing is "not reported" (never zeros), the run and
 * thread a call belongs to are kept, the report adds up, and pruning runs inside the cleanup job with
 * no timer of its own.
 */
import type { CacheReport, ModelConfig } from '@nvx/contracts';
import { ClassifiedError } from '@nvx/resilience';
import postgres from 'postgres';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it, vi } from 'vitest';
import { scheduledJobs } from '../../src/automations/jobs';
import { runWithContext } from '../../src/context';
import { Gateway } from '../../src/gateway/gateway';
import type { ModelClient, ModelMessage, ModelRequest, StreamChunk, ToolDef } from '../../src/gateway/types';
import { priceOf } from '../../src/gateway/usage';
import type { ObsStore } from '../../src/obs/store';
import {
  buildCacheReport,
  CACHE_LEDGER_DAYS,
  type CacheEntry,
  CacheLedger,
  classify,
  fingerprintOf,
  historyChange,
  MemoryCacheLedgerStore,
  PgCacheLedgerStore,
} from '../../src/usage/cache-ledger';
import { MemoryUsageSource } from '../../src/usage/report';
import { usageRoutes } from '../../src/usage/routes';

const model = (id: string, over: Partial<ModelConfig> = {}): ModelConfig => ({
  id,
  provider: 'fake',
  provider_model: id,
  display_name: id,
  via: 'direct',
  family: 'fake',
  context_window: 200_000,
  max_output: 4_000,
  capabilities: ['tools'],
  price: { input_per_mtok: 3, output_per_mtok: 15, cached_per_mtok: 0.3, cache_write_per_mtok: 3.75 },
  enabled: true,
  ...over,
});

const A = model('fake/a');
const B = model('fake/b');

/** What the scripted provider says about the next call: its usage, and anything else on the finish. */
interface Say {
  input?: number;
  hit?: number;
  write?: number;
  reported?: boolean;
  served?: string;
  reset?: boolean;
  billed?: number;
  fail?: boolean;
  /** Wait for this before finishing. */
  gate?: Promise<void>;
}

class Script implements ModelClient {
  readonly queue: Say[] = [];
  async *stream(_m: ModelConfig, _r: ModelRequest): AsyncIterable<StreamChunk> {
    const s = this.queue.shift() ?? {};
    if (s.fail) throw new ClassifiedError('capacity', 'overloaded');
    if (s.gate) await s.gate;
    yield { type: 'text', delta: 'Here is the answer you asked for, in full.' };
    yield {
      type: 'finish',
      finishReason: 'stop',
      usage: {
        inputTokens: s.input ?? 5_000,
        outputTokens: 200,
        cachedTokens: s.hit ?? 0,
        ...(s.write !== undefined && { cacheWriteTokens: s.write }),
        cacheReported: s.reported ?? true,
      },
      ...(s.served !== undefined && { served: { provider: s.served, model: null } }),
      ...(s.billed !== undefined && { costUsd: s.billed }),
      ...(s.reset && { cacheReset: { reason: 'pinned_down', provider: 'x', detail: 'down' } }),
    };
  }
}

const tools: ToolDef[] = [
  { name: 'search', description: 'Search the notes', inputSchema: { type: 'object' } },
];
const scope = { threadId: 'thr_1', branch: 'msg_1', epochId: 'ep_1' };
const history: ModelMessage[] = [
  { role: 'user', content: 'first question' },
  { role: 'assistant', content: 'first answer' },
  { role: 'user', content: 'second question' },
];

const req = (over: Partial<ModelRequest> = {}): ModelRequest => ({
  systemBlocks: ['the rules', 'the snapshot'],
  system: 'the rules\n\nthe snapshot',
  tools,
  messages: history,
  cache: scope,
  meta: { threadId: 'thr_1', notebookId: 'nb_1' },
  ...over,
});

function setup() {
  const script = new Script();
  const store = new MemoryCacheLedgerStore({ nb_1: 'Pump manuals' });
  const ledger = new CacheLedger(store);
  const gateway = new Gateway({ client: script, cacheLedger: ledger, sleep: async () => undefined });
  const call = async (r: ModelRequest, say: Say, chain: ModelConfig[] = [A]) => {
    script.queue.push(say);
    for await (const _ of gateway.stream(chain, r, new AbortController().signal, { purpose: 'chat' })) {
      /* drain */
    }
    await ledger.settled();
    return store.rows.at(-1) as CacheEntry & { id: number };
  };
  return { script, store, ledger, gateway, call };
}

/** A warm first call on the line, so the next one has something to be compared with. */
const warm = { input: 5_000, hit: 0, write: 4_800 };

afterEach(() => {
  vi.useRealTimers();
});

describe('cache ledger: the outcome', () => {
  it('a call that reads what the last one sent is a hit, with no reason', async () => {
    const t = setup();
    await t.call(req(), warm);
    const row = await t.call(req(), { input: 5_400, hit: 4_800 });
    expect(row).toMatchObject({ outcome: 'hit', reason: null, hitTokens: 4_800, missTokens: 600 });
  });

  it('reading less than half of what it could is partial, with its reason', async () => {
    const t = setup();
    await t.call(req(), warm);
    const row = await t.call(req({ systemBlocks: ['the rules', 'a new snapshot'] }), {
      input: 5_000,
      hit: 900,
    });
    expect(row).toMatchObject({ outcome: 'partial', reason: 'snapshot_changed' });
  });

  it('a provider that reports no cache figures is not reported, with null counts, never zeros', async () => {
    const t = setup();
    await t.call(req(), warm);
    const row = await t.call(req(), { reported: false });
    expect(row).toMatchObject({
      outcome: 'not_reported',
      reason: null,
      hitTokens: null,
      writeTokens: null,
      missTokens: null,
      write1hTokens: null,
    });
  });
});

describe('cache ledger: every miss reason, on purpose', () => {
  it('cold: the first call on a line', async () => {
    const t = setup();
    expect((await t.call(req(), { hit: 0 })).reason).toBe('cold');
  });

  it('below_minimum: a prompt shorter than the provider caches (OpenAI, 1024)', async () => {
    const t = setup();
    const o = model('openai/gpt-5', { provider: 'openai', provider_model: 'gpt-5' });
    await t.call(req(), { input: 600 }, [o]);
    const row = await t.call(req(), { input: 700, hit: 0 }, [o]);
    expect(row).toMatchObject({
      reason: 'below_minimum',
      evidence: expect.objectContaining({ min_tokens: 1024 }),
    });
  });

  it('expired: idle longer than the provider keeps its cache, a normal miss', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-01T10:00:00Z'));
    const t = setup();
    await t.call(req(), warm);
    vi.setSystemTime(new Date('2026-11-01T10:06:00Z'));
    const row = await t.call(req(), { hit: 0 });
    expect(row.reason).toBe('expired');
    expect(row.evidence).toMatchObject({ ttl_ms: 300_000 });
    expect(row.evidence.idle_ms as number).toBeGreaterThan(300_000);
  });

  it('expired is not claimed while the cache should still be warm', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-01T10:00:00Z'));
    const t = setup();
    await t.call(req(), warm);
    vi.setSystemTime(new Date('2026-11-01T10:04:00Z'));
    expect((await t.call(req(), { hit: 0 })).reason).toBe('unexplained');
  });

  it('fallback: the first model failed and the next one answered cold', async () => {
    const t = setup();
    await t.call(req(), warm);
    t.script.queue.push({ fail: true });
    const row = await t.call(req(), { hit: 0 }, [A, B]);
    expect(row).toMatchObject({ reason: 'fallback', modelId: 'fake/b', chainIndex: 1 });
  });

  it('model_switched: the thread moved to another model', async () => {
    const t = setup();
    await t.call(req(), warm);
    const row = await t.call(req(), { hit: 0 }, [B]);
    expect(row).toMatchObject({
      reason: 'model_switched',
      evidence: expect.objectContaining({ prev_model: 'fake/a' }),
    });
  });

  it('upstream_changed: OpenRouter served the same model from another provider', async () => {
    const t = setup();
    await t.call(req(), { ...warm, served: 'Anthropic' });
    const row = await t.call(req(), { hit: 0, served: 'Google' });
    expect(row).toMatchObject({ reason: 'upstream_changed', servedProvider: 'Google' });
  });

  it('upstream_changed: the pinned upstream was down and the call left its pin', async () => {
    const t = setup();
    await t.call(req(), warm);
    expect((await t.call(req(), { hit: 0, reset: true })).reason).toBe('upstream_changed');
  });

  it('an upstream that was not reported is not taken as a change', async () => {
    const t = setup();
    await t.call(req(), { ...warm, served: 'Anthropic' });
    expect((await t.call(req(), { hit: 0 })).reason).toBe('unexplained');
  });

  it('tools_changed: a tool description changed', async () => {
    const t = setup();
    await t.call(req(), warm);
    const changed = [{ ...tools[0], description: 'Search the notes and sources' } as ToolDef];
    expect((await t.call(req({ tools: changed }), { hit: 0 })).reason).toBe('tools_changed');
  });

  it('system_changed: the rules changed', async () => {
    const t = setup();
    await t.call(req(), warm);
    expect((await t.call(req({ systemBlocks: ['new rules', 'the snapshot'] }), { hit: 0 })).reason).toBe(
      'system_changed',
    );
  });

  it('snapshot_changed: the frozen snapshot changed under the same rules', async () => {
    const t = setup();
    await t.call(req(), warm);
    expect((await t.call(req({ systemBlocks: ['the rules', 'memory v2'] }), { hit: 0 })).reason).toBe(
      'snapshot_changed',
    );
  });

  it('history_rewritten: an earlier message went out differently', async () => {
    const t = setup();
    await t.call(req(), warm);
    const rewritten = [
      history[0],
      { role: 'assistant', content: 'first answer, edited' },
      history[2],
    ] as ModelMessage[];
    expect((await t.call(req({ messages: rewritten }), { hit: 0 })).reason).toBe('history_rewritten');
  });

  it('window_moved: the oldest turns were dropped', async () => {
    const t = setup();
    await t.call(req(), warm);
    const moved = [...history.slice(2), { role: 'assistant', content: 'second answer' }] as ModelMessage[];
    expect((await t.call(req({ messages: moved }), { hit: 0 })).reason).toBe('window_moved');
  });

  it('concurrent: sent while another call on the same line had not finished', async () => {
    const t = setup();
    await t.call(req(), warm);
    let open!: () => void;
    const gate = new Promise<void>((r) => {
      open = r;
    });
    // The slow one starts first and is held; the second starts while it runs, and misses.
    t.script.queue.push({ gate, hit: 4_800 });
    const slow = (async () => {
      for await (const _ of t.gateway.stream([A], req(), new AbortController().signal, { purpose: 'chat' })) {
        /* drain */
      }
    })();
    await new Promise((r) => setTimeout(r, 5));
    const fast = await t.call(req(), { hit: 0 });
    expect(fast.reason).toBe('concurrent');
    open();
    await slow;
    await t.ledger.settled();
  });

  it('unexplained: nothing in the request or its timing accounts for it', async () => {
    const t = setup();
    await t.call(req(), warm);
    const row = await t.call(req(), { hit: 0 });
    expect(row).toMatchObject({ outcome: 'miss', reason: 'unexplained' });
  });

  it('a new epoch is compared with the last call of the old one, not called cold', async () => {
    const t = setup();
    await t.call(req(), warm);
    const row = await t.call(
      req({
        cache: { ...scope, epochId: 'ep_2' },
        tools: [...tools, { ...tools[0], name: 'read' } as ToolDef],
      }),
      { hit: 0 },
    );
    expect(row).toMatchObject({
      reason: 'tools_changed',
      evidence: expect.objectContaining({ prev_epoch: 'ep_1' }),
    });
  });

  it('calls outside a thread are compared only with earlier calls of the same task', async () => {
    const t = setup();
    const r = {
      system: 'Ancile task: factcheck',
      messages: [{ role: 'user', content: 'claim' }],
    } as ModelRequest;
    await t.call(r, warm);
    // Another task is another prefix: its first call is cold, not "system changed".
    expect((await t.call({ ...r, system: 'Ancile task: other' }, { hit: 0 })).reason).toBe('cold');
    // The first task again, with its own last call to compare with.
    const again = await t.call({ ...r, messages: [{ role: 'user', content: 'another claim' }] }, { hit: 0 });
    expect(again.reason).toBe('history_rewritten');
  });
});

describe('cache ledger: price', () => {
  it('cost if cold is the same call at the uncached list price', async () => {
    const t = setup();
    const row = await t.call(req(), { input: 10_000, hit: 8_000, write: 1_000 });
    const uncached = (10_000 * 3 + 200 * 15) / 1_000_000;
    expect(row.coldUsd).toBeCloseTo(uncached, 12);
    expect(row.coldUsd).toBeCloseTo(priceOf(A, { inputTokens: 10_000, outputTokens: 200 }), 12);
    const cached = (1_000 * 3 + 8_000 * 0.3 + 1_000 * 3.75 + 200 * 15) / 1_000_000;
    expect(row.costUsd).toBeCloseTo(cached, 12);
    expect(row.priceSource).toBe('list');
  });

  it('what the provider billed is the cost, marked as the provider’s', async () => {
    const t = setup();
    const row = await t.call(req(), { input: 10_000, hit: 0, billed: 0.0123 });
    expect(row).toMatchObject({ costUsd: 0.0123, priceSource: 'provider' });
  });

  it('a call the Saver did not shorten has an empty saved breakdown', async () => {
    const t = setup();
    expect((await t.call(req(), warm)).saved).toBeNull();
  });

  it('TX1: what the Saver kept out of a call is on its row and in the report', async () => {
    const t = setup();
    const saved = { input_folding: 900, read_once: 100, before_tokens: 1_400, after_tokens: 400 };
    const row = await t.call(req({ saved }), warm);
    expect(row.saved).toEqual(saved);
    const to = new Date(Date.now() + 60_000);
    const report = buildCacheReport(
      'week',
      'UTC',
      { from: new Date(Date.now() - 3_600_000), to },
      await t.store.groups(new Date(Date.now() - 3_600_000), to),
    );
    expect(report.totals.saver_saved_tokens).toBe(1_000);
  });
});

describe('cache ledger: run and thread', () => {
  it('a call inside a run carries its run id and thread; one outside a run carries null', async () => {
    const t = setup();
    const inside = await runWithContext({ traceId: 'tr_1', spanId: 'sp_1', runId: 'run_1' }, () =>
      t.call(req(), warm),
    );
    expect(inside).toMatchObject({ runId: 'run_1', threadId: 'thr_1', notebookId: 'nb_1' });
    const outside = await t.call({ messages: [{ role: 'user', content: 'title this' }] }, warm);
    expect(outside).toMatchObject({ runId: null, threadId: null });
  });
});

describe('cache ledger: the evidence, as pure functions', () => {
  it('history: appended, moved or rewritten', () => {
    expect(historyChange(['a', 'b'], ['a', 'b', 'c'])).toBe('same');
    expect(historyChange(['a', 'b', 'c'], ['b', 'c', 'd'])).toBe('moved');
    expect(historyChange(['a', 'b', 'c'], ['a', 'x', 'c'])).toBe('rewritten');
    // Nothing shared is not "moved": that cannot be told from a rewrite.
    expect(historyChange(['a', 'b'], ['x', 'y'])).toBe('rewritten');
  });

  it('a field the provider never sees does not count as a change', () => {
    const withPart = (ms: number): ModelRequest =>
      req({
        messages: [
          {
            role: 'assistant',
            content: '',
            parts: [{ type: 'text', text: 'done', duration_ms: ms } as never],
          },
        ],
      });
    expect(fingerprintOf(A, withPart(10))).toEqual(fingerprintOf(A, withPart(99)));
  });

  it('a row with no fingerprint (a purged thread) is never forced into a layer', () => {
    const call = {
      line: 'l',
      startedAt: 1_000,
      finishedAt: 2_000,
      threadId: null,
      notebookId: null,
      epochId: null,
      purpose: 'chat',
      runId: null,
      traceId: null,
      model: A,
      servedProvider: null,
      chainIndex: 0,
      usage: { inputTokens: 5_000, outputTokens: 1, cachedTokens: 0, cacheReported: true },
      overlapped: false,
      fingerprint: fingerprintOf(A, req()),
    };
    const v = classify(call, {
      id: 1,
      finishedAt: 900,
      modelId: A.id,
      servedProvider: null,
      epochId: null,
      inputTokens: 5_000,
      fingerprint: null,
    });
    expect(v.reason).toBe('unexplained');
  });
});

describe('cache ledger: the report', () => {
  it('hit rate and saving per notebook and model, and the top reasons', async () => {
    const t = setup();
    await t.call(req(), warm);
    await t.call(req(), { input: 5_400, hit: 4_800 });
    await t.call(req({ systemBlocks: ['new rules', 'the snapshot'] }), { hit: 0 });
    await t.call(req(), { reported: false });
    const groups = await t.store.groups(new Date(0), new Date(Date.now() + 60_000));
    const r = buildCacheReport('week', 'UTC', { from: 0, to: Date.now() + 60_000 }, groups);
    expect(r.totals.calls).toBe(4);
    expect(r.totals.reported_calls).toBe(3);
    expect(r.totals.hit_rate).toBeCloseTo(4_800 / 15_400, 6);
    expect(r.totals.saved_usd).toBeCloseTo(r.totals.cost_if_cold_usd - r.totals.cost_usd, 6);
    expect(r.by_notebook[0]).toMatchObject({ notebook_id: 'nb_1', title: 'Pump manuals', calls: 4 });
    expect(r.by_model[0]).toMatchObject({ model_id: 'fake/a' });
    expect(r.top_reasons.map((x) => [x.reason, x.calls]).sort()).toEqual([
      ['cold', 1],
      ['system_changed', 1],
    ]);
  });

  it('GET /usage/cache answers the report, and an empty one with no ledger', async () => {
    const t = setup();
    await t.call(req(), warm);
    const app = usageRoutes({
      workspaceId: 'wsp_1',
      source: new MemoryUsageSource({ messages: () => [], workspaceOf: () => null, runKind: () => null }),
      cache: t.store,
    });
    const res = await app.request('/usage/cache?range=day&tz=UTC');
    expect(res.status).toBe(200);
    const body = (await res.json()) as CacheReport;
    expect(body.totals.calls).toBe(1);
    expect(body.top_reasons).toEqual([expect.objectContaining({ reason: 'cold' })]);
    const none = usageRoutes({
      workspaceId: 'wsp_1',
      source: new MemoryUsageSource({ messages: () => [], workspaceOf: () => null, runKind: () => null }),
    });
    expect(((await (await none.request('/usage/cache')).json()) as CacheReport).totals.calls).toBe(0);
  });
});

describe('cache ledger: pruning', () => {
  const obs = { prune: async () => ({ logs: 0, spans: 0 }) } as unknown as ObsStore;
  const retention = { logsDays: 30, spansDays: 30, runEventsDays: 30 };

  it('the cleanup job removes rows older than 90 days and keeps the rest', async () => {
    const t = setup();
    const now = Date.now();
    await t.call(req(), warm);
    const old = { ...(t.store.rows[0] as CacheEntry & { id: number }) };
    t.store.rows.push({ ...old, id: 99, at: new Date(now - (CACHE_LEDGER_DAYS + 1) * 86_400_000) });
    const jobs = scheduledJobs({ obs, memoryDir: '.', retention, cacheLedger: t.ledger } as never);
    const out = await jobs.cleanup?.({}, new AbortController().signal, {} as never);
    expect(out?.detail).toContain('1 cache ledger rows');
    expect(t.store.rows.map((r) => r.id)).toEqual([old.id]);
  });

  it('adds no timer at rest: making the ledger and recording sets none', async () => {
    const interval = vi.spyOn(globalThis, 'setInterval');
    const timeout = vi.spyOn(globalThis, 'setTimeout');
    const ledger = new CacheLedger(new MemoryCacheLedgerStore());
    const gw = new Gateway({ client: new Script(), cacheLedger: ledger });
    for await (const _ of gw.stream([A], req(), new AbortController().signal)) {
      /* drain */
    }
    await ledger.settled();
    expect(interval).not.toHaveBeenCalled();
    expect(timeout).not.toHaveBeenCalled();
    interval.mockRestore();
    timeout.mockRestore();
  });
});

const pgUrl = inject('pgUrl');

describe.skipIf(!pgUrl)('cache ledger: Postgres', () => {
  let sql: ReturnType<typeof postgres>;
  beforeAll(async () => {
    sql = postgres(pgUrl as string, { max: 2, onnotice: () => {} });
    await sql`insert into core.workspaces (id, name, slug) values (${ownWs}, 'Cache ledger test', ${ownWs})`;
  });
  // A workspace of its own, so groups and prune count only this test's rows.
  const ownWs = `wsp_ledger_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const own = {
    threadId: `thr_ledger_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    notebookId: 'nb_1',
  };
  afterAll(async () => {
    await sql`delete from core.cache_ledger where workspace_id = ${ownWs}`;
    await sql`delete from core.workspaces where id = ${ownWs}`;
    await sql.end();
  });

  it('keeps rows, finds the last on a line, groups and prunes', async () => {
    // Other files write ledger rows to the same database: this test reads only its own workspace.
    const mine = (over: Partial<ModelRequest> = {}) => req({ ...over, meta: { ...own } });
    const store = new PgCacheLedgerStore(sql, ownWs);
    const ledger = new CacheLedger(store);
    const script = new Script();
    const gw = new Gateway({ client: script, cacheLedger: ledger });
    const go = async (r: ModelRequest, say: Say) => {
      script.queue.push(say);
      for await (const _ of gw.stream([A], r, new AbortController().signal, { purpose: 'chat' })) {
        /* drain */
      }
      await ledger.settled();
    };
    await go(mine(), warm);
    await go(mine(), { hit: 4_800 });
    // A fresh ledger reads the last row from the database, so a restart is not mistaken for cold.
    const after = new CacheLedger(store);
    const gw2 = new Gateway({ client: script, cacheLedger: after });
    script.queue.push({ hit: 0, reported: true });
    for await (const _ of gw2.stream(
      [A],
      mine({ systemBlocks: ['x', 'the snapshot'] }),
      new AbortController().signal,
      { purpose: 'chat' },
    )) {
      /* drain */
    }
    await after.settled();
    const rows = await sql<{ outcome: string; reason: string | null; run_id: string | null }[]>`
      select outcome, reason, run_id from core.cache_ledger where workspace_id = ${ownWs} order by id`;
    expect(rows.map((r) => [r.outcome, r.reason])).toEqual([
      ['miss', 'cold'],
      ['hit', null],
      ['miss', 'system_changed'],
    ]);
    expect(rows.every((r) => r.run_id === null)).toBe(true);
    const groups = await store.groups(new Date(0), new Date(Date.now() + 60_000));
    expect(groups.reduce((n, g) => n + g.calls, 0)).toBe(3);
    expect(await after.prune(Date.now() + (CACHE_LEDGER_DAYS + 1) * 86_400_000)).toBe(3);
  });
});
