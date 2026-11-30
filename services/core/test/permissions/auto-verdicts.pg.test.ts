/**
 * ------------------------------------------------------------------
 *  Title    |  SC7 on Postgres: the run's verdict cache and the rung
 *  Ref      |  migration 0066 · docs/auto-mode.md (The ladder)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The cache kept with the run record survives a restart,
 *           |  is trimmed to its bound (never losing what the run read),
 *           |  drops what no longer holds, and goes with the thread on a
 *           |  purge. Decisions keep their rung and unjudged rungs.
 *  How      |  A throwaway Postgres (CORE_TEST_DATABASE_URL); skipped
 *           |  without one.
 * ------------------------------------------------------------------
 */

import postgres, { type Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { PgVerdictStore, VerdictCache } from '../../src/permissions/auto/verdicts';
import { PgPermissionStore } from '../../src/permissions/store';
import { purgeThreads } from '../../src/threads/purge-plan';
import { uid } from '../support/stores';

const url = inject('pgUrl');
const owner = inject('pgOwner');

describe.skipIf(!url || !owner)('SC7 on Postgres', () => {
  let sql: Sql;
  beforeAll(() => {
    sql = postgres(url as string, { max: 4, onnotice: () => {} });
  });
  afterAll(async () => {
    await sql.end({ timeout: 5 });
  });

  const entry = (key: string, at: number, kind: 'allow' | 'ask' = 'allow') => ({
    key,
    kind,
    rung: 'model' as const,
    action: 'shell.exec',
    what: `shell:node ${key}.js`,
    scopeFp: 's1',
    grantsFp: 'g1',
    at,
  });

  it('a resumed run starts from its cache; an entry under other grants is dropped from the record', async () => {
    const runId = uid('run');
    const store = new PgVerdictStore(sql);
    const one = new VerdictCache({ store });
    await one.set(runId, entry('a', Date.now()));
    await one.noteInput(runId, 'web', 'web.fetch');
    // A restart: a new cache over the same table.
    const two = new VerdictCache({ store });
    expect(await two.get(runId, 'a', { scopeFp: 's1', grantsFp: 'g1' })).toMatchObject({
      kind: 'allow',
      rung: 'model',
    });
    expect([...(await two.inputs(runId))]).toEqual(['web']);
    const three = new VerdictCache({ store });
    expect(await three.get(runId, 'a', { scopeFp: 's1', grantsFp: 'g2' })).toBeNull();
    expect(await store.load(runId, 10)).toHaveLength(1); // only the input is left
  });

  it('keeps at most its bound with the run record, newest kept, the inputs never trimmed', async () => {
    const runId = uid('run');
    const store = new PgVerdictStore(sql);
    const cache = new VerdictCache({ store, maxPerRun: 10 });
    await cache.noteInput(runId, 'tool', 'mcp.notes.search');
    const t0 = Date.now() - 100_000;
    for (let i = 0; i < 64; i++) await cache.set(runId, entry(`k${i}`, t0 + i));
    const rows = await sql<
      { n: number }[]
    >`select count(*)::int as n from core.auto_verdicts where run_id = ${runId}`;
    expect(rows[0]?.n).toBeLessThanOrEqual(10 + 32 + 1);
    const loaded = await store.load(runId, 10);
    expect(loaded.filter((e) => e.kind === 'input')).toHaveLength(1);
    expect(loaded.filter((e) => e.kind !== 'input').map((e) => e.key)).toContain('k63');
    await store.trim(runId, 10);
    const after = await store.load(runId, 100);
    expect(after.filter((e) => e.kind !== 'input')).toHaveLength(10);
    expect(after.some((e) => e.kind === 'input')).toBe(true);
  });

  it('records the rung and the unjudged rungs on a decision, and reads an old row as not recorded', async () => {
    const perms = new PgPermissionStore(sql);
    const runId = uid('run');
    const ownerIds = owner as { userId: string };
    const d = await perms.recordDecision({
      userId: ownerIds.userId,
      principal: 'agent:default',
      action: 'shell.exec',
      resource: 'shell:pnpm test',
      tier: 'gated',
      outcome: 'auto',
      runId,
      traceId: 't',
      rung: 'rules',
      unjudged: [{ rung: 'model', reason: 'network' }],
    });
    expect(d).toMatchObject({ rung: 'rules', unjudged: [{ rung: 'model', reason: 'network' }] });
    // Your answer, recorded without a rung: read from the outcome.
    const answered = await perms.recordDecision({
      userId: ownerIds.userId,
      principal: 'agent:default',
      action: 'shell.exec',
      resource: 'shell:pnpm test',
      tier: 'gated',
      outcome: 'denied',
      runId,
      traceId: 't',
    });
    expect(answered).toMatchObject({ rung: 'person', unjudged: [] });
    // A row written before 0066 (the log is append-only, so it is written as an older Core would).
    const oldId = uid('dec');
    await sql`insert into core.decisions (id, user_id, principal, action, resource, tier, outcome, run_id, trace_id)
      values (${oldId}, ${ownerIds.userId}, 'agent:default', 'fs.read', 'fs:/w/a', 'auto', 'auto', ${runId}, 't')`;
    const [old] = (await perms.decisionsForRun(runId)).filter((x) => x.id === oldId);
    expect(old).toMatchObject({ rung: null, unjudged: [] });
  });

  it('goes with the thread on a purge', async () => {
    const ws = (owner as { workspaceId: string }).workspaceId;
    const threadId = uid('thr');
    const runId = uid('run');
    await sql`insert into core.threads (id, workspace_id, notebook_id, title) values (${threadId}, ${ws}, null, 'T')`;
    await sql`insert into core.runs (id, kind, thread_id, status, trace_id)
      values (${runId}, 'chat_turn', ${threadId}, 'succeeded', 'trace')`;
    await new PgVerdictStore(sql).put(runId, entry('p', Date.now()));
    await sql.begin(async (tx) => purgeThreads(tx as unknown as Sql, [threadId]));
    const left = await sql`select 1 from core.auto_verdicts where run_id = ${runId}`;
    expect(left).toHaveLength(0);
  });
});
