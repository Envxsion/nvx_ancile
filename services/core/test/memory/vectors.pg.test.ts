/**
 * ------------------------------------------------------------------
 *  Title    |  Memory vectors kept in Postgres (M7)
 *  Ref      |  ROADMAP 0.2.0 M7
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  An entry's vector is saved once, read back for the model
 *           |  that made it, survives a re-index when the words are the
 *           |  same, and is dropped when they change.
 *  How      |  Runs against CORE_TEST_DATABASE_URL (a throwaway server);
 *           |  skipped without it. Paths are unique per run.
 * ------------------------------------------------------------------
 */

import postgres, { type Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { type IndexedEntry, PgMemoryIndexSink } from '../../src/memory/index';
import { Neighbours } from '../../src/memory/neighbours';
import { uid } from '../support/stores';

const base = inject('pgUrl');

const entry = (path: string, key: string, text: string): IndexedEntry => ({
  path,
  key,
  text,
  section: 'Decisions',
  superseded: false,
  confidence: null,
  src: null,
  at: '2026-10-22',
  supersededBy: null,
  byYou: false,
  editedAt: null,
  occurrence: 0,
  commit: 'abc1234',
});
const file = (path: string, entries: IndexedEntry[]) => ({ path, title: path, commit: 'abc1234', entries });

describe.skipIf(!base)('memory vectors (postgres)', () => {
  let sql: Sql;
  let sink: PgMemoryIndexSink;
  beforeAll(() => {
    sql = postgres(base as string, { max: 2, onnotice: () => {} });
    sink = new PgMemoryIndexSink(sql);
  });
  afterAll(async () => {
    await sql.end({ timeout: 5 });
  });

  it('saves, reads back by model, keeps a vector through a re-index and drops it when the words change', async () => {
    const run = uid('vec');
    const path = `PROJECTS/${run}.md`;
    const t1 = `Prefers dark mode in every editor ${run}`;
    await sink.replace(file(path, [entry(path, 'a', t1)]));
    const store = sink.vectorStore();
    await store.save('m1', [{ text: t1, vec: [0.25, 0.5, 1] }]);
    expect((await store.load([t1], 'm1')).get(t1)).toEqual([0.25, 0.5, 1]);
    expect((await store.load([t1], 'other-model')).size).toBe(0);

    await sink.replace(file(path, [entry(path, 'a', t1), entry(path, 'b', `Deploys on Thursdays ${run}`)]));
    expect((await store.load([t1], 'm1')).get(t1)).toEqual([0.25, 0.5, 1]);

    await sink.replace(file(path, [entry(path, 'a', `${t1} (reworded)`)]));
    expect((await store.load([t1, `${t1} (reworded)`], 'm1')).size).toBe(0);
  });

  it('a restarted Neighbours reads stored vectors instead of embedding again', async () => {
    const run = uid('vec2');
    const path = `PROJECTS/${run}.md`;
    const pool = [`Prefers dark mode in every editor ${run}`, `Deploys go out on Thursdays ${run}`];
    await sink.replace(
      file(
        path,
        pool.map((t, i) => entry(path, `k${i}`, t)),
      ),
    );
    let calls = 0;
    const embed = async (texts: string[]) => {
      calls += texts.length;
      return { model: 'm9', vectors: texts.map((t) => (/dark/i.test(t) ? [1, 0] : [0, 1])) };
    };
    const first = new Neighbours(embed, undefined, undefined, sink.vectorStore());
    await first.nearest('Likes a dark theme in editors', pool, (t) => t);
    const afterFirst = calls;
    const second = new Neighbours(embed, undefined, undefined, sink.vectorStore());
    const out = await second.nearest('Likes a dark theme in editors', pool, (t) => t);
    expect(calls - afterFirst).toBe(1); // only the query
    expect(out[0]?.item).toBe(pool[0]);
  });
});
