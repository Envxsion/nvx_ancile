/**
 * ------------------------------------------------------------------
 *  Title    |  CA6a: breaks counted in the cache ledger, over Postgres
 *  Ref      |  ROADMAP.md CA6 · usage/cache-ledger.ts (PgCacheLedgerStore.groups)
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  The break found before a send is kept on that call's
 *           |  row and the grouped query counts the ones nothing
 *           |  explained, in the database and not only in memory.
 *           |  Skipped without CORE_TEST_DATABASE_URL.
 * ------------------------------------------------------------------
 */
import type { ModelConfig } from '@nvx/contracts';
import postgres from 'postgres';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { PrefixGuard } from '../../../src/cache/prefix/guard';
import { Gateway } from '../../../src/gateway/gateway';
import type { ModelClient, ModelRequest, StreamChunk } from '../../../src/gateway/types';
import { buildCacheReport, CacheLedger, PgCacheLedgerStore } from '../../../src/usage/cache-ledger';

const A: ModelConfig = {
  id: 'fake/a',
  provider: 'fake',
  provider_model: 'a',
  display_name: 'a',
  via: 'direct',
  family: 'fake',
  context_window: 200_000,
  max_output: 4_000,
  capabilities: ['tools'],
  price: { input_per_mtok: 3, output_per_mtok: 15 },
  enabled: true,
};

class Script implements ModelClient {
  async *stream(): AsyncIterable<StreamChunk> {
    yield { type: 'text', delta: 'The answer, in full.' };
    yield {
      type: 'finish',
      finishReason: 'stop',
      usage: { inputTokens: 5_000, outputTokens: 100, cachedTokens: 0, cacheReported: true },
    };
  }
}

const pgUrl = inject('pgUrl');

describe.skipIf(!pgUrl)('prefix breaks in the cache ledger: Postgres', () => {
  let sql: ReturnType<typeof postgres>;
  const ws = `wsp_ca6a_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  beforeAll(async () => {
    sql = postgres(pgUrl as string, { max: 2, onnotice: () => {} });
    await sql`insert into core.workspaces (id, name, slug) values (${ws}, 'CA6a test', ${ws})`;
  });
  afterAll(async () => {
    await sql`delete from core.cache_ledger where workspace_id = ${ws}`;
    await sql`delete from core.workspaces where id = ${ws}`;
    await sql.end();
  });

  it('keeps the break on the row and counts only the unexplained ones', async () => {
    const store = new PgCacheLedgerStore(sql, ws);
    const ledger = new CacheLedger(store);
    const gw = new Gateway({ client: new Script(), cacheLedger: ledger, prefixGuard: new PrefixGuard() });
    const thread = `thr_ca6a_${Date.now().toString(36)}`;
    const send = async (rules: string, epochId: string) => {
      const r: ModelRequest = {
        systemBlocks: [rules, 'the snapshot'],
        system: `${rules}\n\nthe snapshot`,
        messages: [{ role: 'user', content: 'a question' }],
        cache: { threadId: thread, branch: 'msg_1', epochId },
        meta: { threadId: thread, notebookId: null },
      };
      for await (const _ of gw.stream([A], r, new AbortController().signal, { purpose: 'chat' })) {
        /* drain */
      }
      await ledger.settled();
    };
    await send('rules one', 'ep_1');
    await send('rules two', 'ep_1');
    await send('rules three', 'ep_2');
    const rows = await sql<{ evidence: { prefix_break?: { layer: string; expected: boolean } } }[]>`
      select evidence from core.cache_ledger where workspace_id = ${ws} order by id`;
    expect(rows.map((r) => r.evidence.prefix_break ?? null)).toEqual([
      null,
      expect.objectContaining({ layer: 'system', expected: false }),
      expect.objectContaining({ layer: 'system', expected: true }),
    ]);
    const to = new Date(Date.now() + 60_000);
    const report = buildCacheReport('week', 'UTC', { from: 0, to }, await store.groups(new Date(0), to));
    expect(report.totals.calls).toBe(3);
    expect(report.totals.prefix_breaks).toBe(1);
  });
});
