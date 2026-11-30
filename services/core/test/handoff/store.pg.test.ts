/**
 * ------------------------------------------------------------------
 *  Title    |  CC5: core.handoff_packs on Postgres
 *  Ref      |  migrations/0096_handoff_packs.sql
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The pack store against a real database: a pack round
 *           |  trips as written, another workspace's id is not found,
 *           |  the quiet checkpoint packs are trimmed to the newest
 *           |  few without touching the person's own, and a thread
 *           |  purge clears the thread's packs.
 *  How      |  Runs only with CORE_TEST_DATABASE_URL (test/support/
 *           |  pg-setup.ts migrates a throwaway database).
 * ------------------------------------------------------------------
 */

import type { HandoffPack } from '@nvx/contracts';
import postgres, { type Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { PgHandoffStore } from '../../src/handoff/store';
import { purgeThreads } from '../../src/threads/purge-plan';
import { uid } from '../support/stores';

const url = inject('pgUrl');
const owner = inject('pgOwner');

const pack = (threadId: string, over: Partial<HandoffPack> = {}): HandoffPack => ({
  id: uid('hop'),
  thread_id: threadId,
  notebook_id: null,
  run_id: null,
  written_at: '2026-11-22T03:10:00.000Z',
  trigger: 'person',
  written_by: 'state',
  model_id: null,
  built_from: 'task_state',
  private: false,
  outside_text: false,
  repo: { head: 'a1b2c3d4e5f6', branch: 'main', dirty: false },
  body: {
    goal: 'Ship it',
    decisions: [{ what: 'Cut the beta', why: 'Nobody has run it' }],
    open_questions: ['Who signs off?'],
    left_to_do: [],
    done: [],
    avoid: [],
    next_step: 'Tag it',
    recap: '',
    sources: [{ kind: 'source', id: 'src_1', title: 'Plan' }],
  },
  redacted: 0,
  closed_todos: 0,
  text_hash: 'abc',
  ...over,
});

describe.skipIf(!url || !owner)('core.handoff_packs on Postgres', () => {
  let sql: Sql;
  const ws = (owner as { workspaceId: string } | null)?.workspaceId ?? '';
  beforeAll(() => {
    sql = postgres(url as string, { max: 4, onnotice: () => {} });
  });
  afterAll(async () => {
    await sql.end({ timeout: 5 });
  });

  it('keeps a pack as it was written, newest first, and not for another workspace', async () => {
    const store = new PgHandoffStore(sql);
    const thread = uid('thr');
    const a = pack(thread);
    const b = pack(thread, { written_at: '2026-11-22T04:00:00.000Z' });
    await store.put(a, ws);
    await store.put(b, ws);
    expect(await store.get(a.id, ws)).toEqual(a);
    expect((await store.forThread(thread, ws)).map((p) => p.id)).toEqual([b.id, a.id]);
    expect(await store.get(a.id, 'wsp_someone_else')).toBeNull();
    expect(await store.forThread(thread, 'wsp_someone_else')).toEqual([]);
    expect(await store.remove(a.id, 'wsp_someone_else')).toBe(false);
    expect(await store.remove(a.id, ws)).toBe(true);
    expect(await store.get(a.id, ws)).toBeNull();
  });

  it('trims the quiet checkpoint packs to the newest few and leaves the rest', async () => {
    const store = new PgHandoffStore(sql);
    const thread = uid('thr');
    for (let i = 0; i < 7; i++)
      await store.put(pack(thread, { trigger: 'checkpoint', written_at: `2026-11-22T0${i}:00:00.000Z` }), ws);
    const mine = pack(thread, { trigger: 'person', written_at: '2026-11-21T00:00:00.000Z' });
    await store.put(mine, ws);
    expect(await store.prune(thread, 'checkpoint', 5)).toBe(2);
    const left = await store.forThread(thread, ws);
    expect(left.filter((p) => p.trigger === 'checkpoint')).toHaveLength(5);
    expect(left.some((p) => p.id === mine.id)).toBe(true);
    // The oldest two went.
    expect(left.filter((p) => p.trigger === 'checkpoint').map((p) => p.written_at)).not.toContain(
      '2026-11-22T00:00:00.000Z',
    );
  });

  it('is cleared when the thread is purged, and nothing else is', async () => {
    const store = new PgHandoffStore(sql);
    const thread = uid('thr');
    const mine = pack(thread);
    const other = pack(uid('thr'));
    await store.put(mine, ws);
    await store.put(other, ws);
    await purgeThreads(sql, [thread]);
    expect(await store.get(mine.id, ws)).toBeNull();
    expect(await store.get(other.id, ws)).not.toBeNull();
  });
});
