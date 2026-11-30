/**
 * ------------------------------------------------------------------
 *  Title    |  SC3b and SC4 on Postgres
 *  Ref      |  migrations/0072_taint_labels.sql · SC34.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The stores behind taint, labels, the need-to-know log
 *           |  and a run's purpose, against a real database: a resumed
 *           |  run reads its taint back and sources add up; a label
 *           |  change is recorded; a mark is kept once; the log keeps
 *           |  kinds and never text; a thread purge removes them.
 *  How      |  Runs only with CORE_TEST_DATABASE_URL (test/support/
 *           |  pg-setup.ts migrates a throwaway database).
 * ------------------------------------------------------------------
 */

import postgres, { type Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { PgTaintStore, TaintLedger } from '../../src/permissions/taint';
import { Labels, PgLabelStore } from '../../src/safety/labels';
import { PgNeedToKnowLog, PgPurposeStore } from '../../src/safety/needToKnow';
import { PgScopeStore } from '../../src/scopes/store';
import { purgeThreads } from '../../src/threads/purge-plan';
import { uid } from '../support/stores';

const url = inject('pgUrl');
const owner = inject('pgOwner');

describe.skipIf(!url || !owner)('SC3b and SC4 on Postgres', () => {
  let sql: Sql;
  beforeAll(() => {
    sql = postgres(url as string, { max: 4, onnotice: () => {} });
  });
  afterAll(async () => {
    await sql.end({ timeout: 5 });
  });

  it('a run’s taint is kept with its record: read back after a restart, sources add up, the first stays first', async () => {
    const runId = uid('run');
    const threadId = uid('thr');
    const store = new PgTaintStore(sql);
    await new TaintLedger({ store }).note({ runId, threadId }, 'web', 'web.fetch');
    await new TaintLedger({ store }).note({ runId, threadId }, 'mail', 'email.read');
    const back = await new TaintLedger({ store }).state({ runId, threadId });
    expect(back?.first_action).toBe('web.fetch');
    expect(back?.sources.sort()).toEqual(['mail', 'web']);
    // The thread's next run inherits it, with its own row.
    const next = uid('run');
    await new TaintLedger({ store }).state({ runId: next, threadId });
    expect((await store.get('run', next))?.carried_from).toBe(`thread:${threadId}`);
  });

  it('a notebook’s label: a change is recorded, the options kept; a mark is kept once', async () => {
    const nb = uid('nb');
    await sql`insert into core.notebooks (id, workspace_id, title, slug, memory_path)
      values (${nb}, ${owner?.workspaceId as string}, 'Invoices', ${nb}, ${`PROJECTS/${nb}.md`})`;
    const scopes = new PgScopeStore(sql);
    const store = new PgLabelStore(sql);
    const labels = new Labels({
      store,
      isPrivate: (id) => scopes.isPrivate(id),
      threadNotebook: (id) => scopes.threadNotebook(id),
    });
    expect((await labels.notebook(nb)).label).toBe('normal');
    await labels.apply(nb, { sensitive: true, larger_check: true }, { was: false, now: false });
    await scopes.setPrivate(nb, true);
    await labels.apply(nb, undefined, { was: false, now: true });
    const view = await labels.notebook(nb);
    expect(view.label).toBe('private');
    expect(view.settings).toEqual({ check_own_text: false, larger_check: true });
    expect(view.changes.map((c) => `${c.from}>${c.to}`)).toEqual(['sensitive>private', 'normal>sensitive']);
    const t = uid('thr');
    await store.mark(t, 'sensitive', nb, 'a summary of a linked thread');
    await store.mark(t, 'sensitive', null, 'again');
    expect(await store.markOf(t)).toBe('sensitive');
  });

  it('the need-to-know log keeps kinds and verdicts; a run’s purpose is kept; a thread purge removes them', async () => {
    const runId = uid('run');
    const threadId = uid('thr');
    const log = new PgNeedToKnowLog(sql);
    await log.record({
      run_id: runId,
      thread_id: threadId,
      notebook_id: null,
      boundary: 'outside',
      verdict: 'trim',
      rung: 'model',
      kinds: ['identifiers', 'names'],
      purpose_given: true,
    });
    expect(await log.forRun(runId)).toMatchObject([{ verdict: 'trim', kinds: ['identifiers', 'names'] }]);
    const purposes = new PgPurposeStore(sql);
    await purposes.set(runId, 'Tell the supplier');
    await purposes.set(runId, 'Tell the supplier it is paid');
    expect(await purposes.get(runId)).toBe('Tell the supplier it is paid');
    await new TaintLedger({ store: new PgTaintStore(sql) }).note({ runId, threadId }, 'web', 'web.fetch');
    await new PgLabelStore(sql).mark(threadId, 'sensitive', null, 'x');
    await sql.begin((tx) => purgeThreads(tx as unknown as Sql, [threadId]));
    expect(await log.forRun(runId)).toEqual([]);
    const [taint] = await sql`select 1 from core.run_taint where kind = 'thread' and ref_id = ${threadId}`;
    expect(taint).toBeUndefined();
    expect(await new PgLabelStore(sql).markOf(threadId)).toBeNull();
  });

  it('an approval keeps why a rule asked and the kinds found', async () => {
    const [r] = await sql<{ n: number }[]>`
      select count(*)::int as n from information_schema.columns
      where table_schema = 'core' and table_name = 'approvals' and column_name in ('why', 'need_to_know')`;
    expect(r?.n).toBe(2);
  });
});
