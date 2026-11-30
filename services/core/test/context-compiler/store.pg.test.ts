/**
 * ------------------------------------------------------------------
 *  Title    |  The receipt store: memory and Postgres, one contract
 *  Ref      |  M11 · migration 0087 · context-compiler/store.ts
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  The same checks on both stores: a part replaces its own
 *           |  earlier write and no other, parts joined by two reads
 *           |  that finish together both survive, and (Postgres) a
 *           |  thread purge removes the thread's receipts.
 *  How      |  Postgres runs only with CORE_TEST_DATABASE_URL
 *           |  (test/support/pg-setup.ts migrates a throwaway
 *           |  database); the in-memory half always runs.
 * ------------------------------------------------------------------
 */

import type { ContextItem, ContextPartWrite } from '@nvx/contracts';
import postgres, { type Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import {
  assembleReceipt,
  MemoryReceiptStore,
  PgReceiptStore,
  type ReceiptStore,
} from '../../src/context-compiler/store';
import { purgeThreads } from '../../src/threads/purge-plan';
import { uid } from '../support/stores';

const item = (id: string, over: Partial<ContextItem> = {}): ContextItem => ({
  id,
  section: 'facts',
  part: 'memory',
  source: 'PROJECTS/pumps.md',
  page: null,
  marker: null,
  score: 0.5,
  state: 'confirmed',
  tokens: 10,
  included: true,
  reason: null,
  form: 'full',
  ...over,
});

const write = (part: ContextPartWrite['part'], items: ContextItem[]): ContextPartWrite => ({
  part,
  items,
  mode: 'balanced',
  mode_reason: 'default',
  window: 32_000,
  room: 6_400,
  budgets: { rules: 0, facts: 100, recent: 0, evidence: 0 },
});

function contract(make: () => Promise<ReceiptStore> | ReceiptStore) {
  it('keeps one receipt per answer, joined from its parts', async () => {
    const store = await make();
    const a = { messageId: uid('msg'), threadId: uid('thr'), traceId: 'trace-a' };
    await store.putPart(
      a,
      write('memory', [item('a#1'), item('a#2', { included: false, reason: 'budget' })]),
    );
    await store.putPart(
      a,
      write('evidence', [item('chk_1', { section: 'evidence', part: 'evidence', marker: 1 })]),
    );
    const row = await store.get(a.messageId);
    expect(row?.trace_id).toBe('trace-a');
    const r = assembleReceipt(row as NonNullable<typeof row>);
    expect(r.counts).toEqual({ included: 2, left_out: 1, by_reason: { budget: 1 } });
    expect(r.items.map((i) => i.id)).toEqual(['a#1', 'chk_1', 'a#2']);
  });

  it('replaces a part’s own earlier write, so a retried read never counts twice', async () => {
    const store = await make();
    const a = { messageId: uid('msg'), threadId: uid('thr'), traceId: 't' };
    await store.putPart(a, write('memory', [item('a#1'), item('a#2')]));
    await store.putPart(a, write('memory', [item('a#1')]));
    const r = assembleReceipt(
      (await store.get(a.messageId)) as NonNullable<Awaited<ReturnType<typeof store.get>>>,
    );
    expect(r.counts.included).toBe(1);
  });

  it('keeps both parts when two reads finish together', async () => {
    const store = await make();
    const a = { messageId: uid('msg'), threadId: uid('thr'), traceId: 't' };
    await Promise.all([
      store.putPart(a, write('memory', [item('a#1')])),
      store.putPart(a, write('ranked', [item('b#1', { part: 'ranked' })])),
    ]);
    const row = await store.get(a.messageId);
    expect(Object.keys(row?.parts ?? {}).sort()).toEqual(['memory', 'ranked']);
  });

  it('has nothing for an answer that was never written', async () => {
    expect(await (await make()).get(uid('msg'))).toBeNull();
  });
}

describe('MemoryReceiptStore', () => {
  contract(() => new MemoryReceiptStore());
});

const url = inject('pgUrl');

describe.skipIf(!url)('PgReceiptStore', () => {
  let sql: Sql;
  beforeAll(() => {
    sql = postgres(url as string, { max: 4, onnotice: () => {} });
  });
  afterAll(async () => {
    await sql.end({ timeout: 5 });
  });

  contract(() => new PgReceiptStore(postgres(url as string, { max: 2, onnotice: () => {} })));

  it('is deleted with its thread, and only its thread’s', async () => {
    const store = new PgReceiptStore(sql);
    const mine = { messageId: uid('msg'), threadId: uid('thr'), traceId: 't' };
    const other = { messageId: uid('msg'), threadId: uid('thr'), traceId: 't' };
    await store.putPart(mine, write('memory', [item('a#1')]));
    await store.putPart(other, write('memory', [item('a#1')]));
    await sql.begin((tx) => purgeThreads(tx as unknown as Sql, [mine.threadId]));
    expect(await store.get(mine.messageId)).toBeNull();
    expect(await store.get(other.messageId)).not.toBeNull();
  });
});
