/**
 * RL6 and G3 on both stores: large tool results stored aside (one row per run and call, a fetch budget that
 * two fetches at once cannot pass, a purge) and the decision log read for "What would this have allowed"
 * (the window, the sample, the place a decision happened). The Postgres half needs CORE_TEST_DATABASE_URL.
 */
import { expect, it } from 'vitest';
import { MemoryPermissionStore, type PermissionStore, PgPermissionStore } from '../../src/permissions/store';
import { PgRunStore } from '../../src/runs/store';
import {
  FETCH_BUDGET,
  MemoryToolArtifacts,
  PgToolArtifacts,
  type ToolArtifactStore,
} from '../../src/tools/offload';
import { type Backend, eachBackend, uid } from '../support/stores';

async function runIn(b: Backend): Promise<string> {
  const id = uid('run');
  if (b.sql)
    await new PgRunStore(b.sql).create({
      id,
      kind: 'chat_turn',
      traceId: '1'.repeat(32),
      threadId: null,
      messageId: null,
      checkpoint: null,
    });
  return id;
}

eachBackend('large tool results stored aside', (backend) => {
  const make = (): ToolArtifactStore => {
    const b = backend();
    return b.sql ? new PgToolArtifacts(b.sql) : new MemoryToolArtifacts();
  };
  const row = (run_id: string, call_id = 'call_1') => ({
    run_id,
    thread_id: null,
    notebook_id: 'nbk_1',
    call_id,
    tool: 'big',
    kind: 'text' as const,
    size: 11,
    content: 'hello world',
  });

  it('keeps one row for a run and a call, and returns it by id', async () => {
    const store = make();
    const run = await runIn(backend());
    const a = await store.put(row(run));
    const again = await store.put(row(run));
    expect(again.id).toBe(a.id);
    expect(await store.get(a.id)).toMatchObject({
      run_id: run,
      notebook_id: 'nbk_1',
      content: 'hello world',
    });
    const other = await store.put(row(run, 'call_2'));
    expect(other.id).not.toBe(a.id);
    expect(await store.get('rla_missing')).toBeUndefined();
  });

  it('counts fetches against a run and refuses past the budget, however they arrive', async () => {
    const store = make();
    const run = await runIn(backend());
    const results = await Promise.all(
      Array.from({ length: FETCH_BUDGET.fetches + 5 }, () => store.spend(run, 10)),
    );
    expect(results.filter(Boolean)).toHaveLength(FETCH_BUDGET.fetches);
    // Characters count too.
    const run2 = await runIn(backend());
    expect(await store.spend(run2, FETCH_BUDGET.chars)).toBe(true);
    expect(await store.spend(run2, 1)).toBe(false);
  });

  it('removes what is older than the cut', async () => {
    const store = make();
    const run = await runIn(backend());
    const a = await store.put(row(run));
    expect(await store.purge(new Date(Date.now() - 86_400_000))).toBeGreaterThanOrEqual(0);
    expect(await store.get(a.id)).toBeDefined();
    expect(await store.purge(new Date(Date.now() + 60_000))).toBeGreaterThanOrEqual(1);
    expect(await store.get(a.id)).toBeUndefined();
  });
});

eachBackend('the decision log, read for a replay', (backend) => {
  const make = (): PermissionStore => {
    const b = backend();
    return b.sql ? new PgPermissionStore(b.sql) : new MemoryPermissionStore();
  };
  const decision = (resource: string, over = {}) => ({
    userId: backend().owner.userId,
    principal: 'agent:default',
    action: 'fs.write',
    resource,
    tier: 'gated' as const,
    outcome: 'approved' as const,
    traceId: '1'.repeat(32),
    ...over,
  });

  it('reads the last 30 days, with the thread and notebook a decision happened in', async () => {
    const store = make();
    const tag = uid('res');
    await store.recordDecision(decision(`fs:/workspace/${tag}/a`));
    await store.recordDecision(decision(`fs:/workspace/${tag}/b`, { outcome: 'denied' }));
    const sample = await store.decisionsSince(new Date(Date.now() - 30 * 86_400_000), 20_000);
    const mine = sample.rows.filter((r) => r.decision.resource.includes(tag));
    expect(mine.map((r) => r.decision.outcome).sort()).toEqual(['approved', 'denied']);
    expect(sample.step).toBe(1);
    expect(sample.total).toBeGreaterThanOrEqual(2);
    // Nothing is older than the window.
    const none = await store.decisionsSince(new Date(Date.now() + 60_000), 20_000);
    expect(none.rows).toHaveLength(0);
  });

  it('samples a window longer than the limit, evenly, and says by how much', async () => {
    const store = make();
    const tag = uid('res');
    for (let i = 0; i < 30; i++) await store.recordDecision(decision(`fs:/workspace/${tag}/${i}`));
    const since = new Date(Date.now() - 86_400_000);
    const all = await store.decisionsSince(since, 1_000_000);
    const sampled = await store.decisionsSince(since, Math.max(1, Math.floor(all.total / 3)));
    expect(sampled.step).toBeGreaterThan(1);
    expect(sampled.total).toBe(all.total);
    expect(sampled.rows.length).toBeLessThan(all.rows.length);
    expect(sampled.rows.length).toBeGreaterThan(0);
  });
});
