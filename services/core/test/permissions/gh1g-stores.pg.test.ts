/**
 * ------------------------------------------------------------------
 *  Title    |  GH1g's three tables on Postgres
 *  Ref      |  migrations/0083_outside_files.sql
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  core.outside_files (files a clone, install or download
 *           |  made), core.mcp_tool_trust (tools you approved a call
 *           |  of) and core.taint_clears (each time you cleared a
 *           |  thread's mark), plus the path source's taint read for a
 *           |  summary's trust, against a real database; and that a
 *           |  thread purge clears the clears.
 *  How      |  Runs only with CORE_TEST_DATABASE_URL (test/support/
 *           |  pg-setup.ts migrates a throwaway database).
 * ------------------------------------------------------------------
 */

import postgres, { type Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { PgTrustStore, ToolTrust } from '../../src/mcp/trust';
import { PgTaintStore, TaintLedger } from '../../src/permissions/taint';
import { pgPathSource } from '../../src/taskstate/pg-context';
import { purgeThreads } from '../../src/threads/purge-plan';
import { testOwnerAction } from '../support/ownerAction';
import { uid } from '../support/stores';

const url = inject('pgUrl');
const owner = inject('pgOwner');

describe.skipIf(!url || !owner)('GH1g tables on Postgres', () => {
  let sql: Sql;
  beforeAll(() => {
    sql = postgres(url as string, { max: 4, onnotice: () => {} });
  });
  afterAll(async () => {
    await sql.end({ timeout: 5 });
  });

  it('keeps the files a clone made, and a new ledger reads them back', async () => {
    const root = `/work/${uid('p')}`;
    const call = {
      action: 'shell.exec',
      resource: `shell:git clone https://example.test/o/lib.git vendor/lib`,
      args: { command: 'git clone https://example.test/o/lib.git vendor/lib' },
    };
    const store = new PgTaintStore(sql);
    await new TaintLedger({ store }).noteCall({ runId: uid('run'), threadId: uid('thr') }, call, root);
    // A different process, later: a fresh ledger over the same table.
    const later = new TaintLedger({ store });
    const reader = { runId: uid('run'), threadId: uid('thr') };
    await later.noteCall(
      reader,
      { action: 'fs.read', resource: `fs:${root}/vendor/lib/README.md`, args: {} },
      root,
    );
    expect(await later.state(reader)).not.toBeNull();
    const [row] = await sql<{ tree: boolean; origin: string }[]>`
      select tree, origin from core.outside_files where path = ${`${root}/vendor/lib`}`;
    expect(row).toEqual({ tree: true, origin: 'git clone' });
  });

  it('keeps a tool you approved a call of, and forgets a server’s tools when its list changes', async () => {
    const store = new PgTrustStore(sql);
    const server = uid('srv').replaceAll('_', '');
    const trust = new ToolTrust(store);
    await trust.add('host', `mcp.${server}.lookup`);
    expect(trust.has('host', server, 'lookup')).toBe(true);
    const back = new ToolTrust(store);
    await back.load();
    expect(back.has('host', server, 'lookup')).toBe(true);
    expect(back.has('claude_code', server, 'lookup')).toBe(false);
    await back.dropServer('host', server);
    const after = new ToolTrust(store);
    await after.load();
    expect(after.has('host', server, 'lookup')).toBe(false);
  });

  it('keeps each clear with its reason, drops the thread’s mark and what its runs carried, and a purge removes the clears', async () => {
    const threadId = uid('thr');
    const runId = uid('run');
    const nextRun = uid('run');
    const store = new PgTaintStore(sql);
    const ledger = new TaintLedger({ store });
    await ledger.note({ runId, threadId }, 'web', 'web.fetch');
    // A later run on the thread inherits the mark: its own row says where from.
    expect(await ledger.state({ runId: nextRun, threadId })).not.toBeNull();
    const was = await ledger.clearThread(threadId, 'I read the page myself', testOwnerAction());
    expect(was?.first_action).toBe('web.fetch');
    const fresh = new TaintLedger({ store });
    expect(await fresh.state({ runId: nextRun, threadId })).toBeNull();
    // The run that read the page itself keeps its own mark.
    expect(await fresh.state({ runId, threadId: null })).not.toBeNull();
    const clears = await fresh.clears(threadId);
    expect(clears).toMatchObject([
      { reason: 'I read the page myself', first_action: 'web.fetch', sources: ['web'] },
    ]);

    await purgeThreads(sql, [threadId]);
    const [left] = await sql<
      { n: number }[]
    >`select count(*)::int as n from core.taint_clears where thread_id = ${threadId}`;
    expect(left?.n).toBe(0);
  });

  it('reads the kinds of outside text a thread or run holds, for a summary’s trust', async () => {
    const threadId = uid('thr');
    const runId = uid('run');
    const paths = pgPathSource(sql);
    expect(await paths.taintSources?.(threadId, runId)).toBeNull();
    await new TaintLedger({ store: new PgTaintStore(sql) }).note({ runId, threadId }, 'tool', 'mcp.x.y');
    expect(await paths.taintSources?.(threadId, uid('run'))).toEqual(['tool']);
    expect(await paths.taintSources?.(uid('thr'), runId)).toEqual(['tool']);
  });
});
