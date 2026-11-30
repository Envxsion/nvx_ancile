/**
 * ------------------------------------------------------------------
 *  Title    |  Finding a memory entry by id after it moved (Postgres)
 *  Ref      |  ROADMAP 0.2.0 M6
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A context pack names entries by `path#key`. When a person
 *           |  moves an entry to another file its id changes, but its key
 *           |  does not: the pack lookup follows the key when exactly one
 *           |  live entry carries it, and leaves the id out otherwise.
 *  How      |  Runs against CORE_TEST_DATABASE_URL (a throwaway server);
 *           |  skipped without it. Paths are unique per run.
 * ------------------------------------------------------------------
 */

import postgres, { type Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { type IndexedEntry, type IndexedFile, PgMemoryIndexSink } from '../../src/memory/index';
import { uid } from '../support/stores';

const base = inject('pgUrl');

const entry = (path: string, key: string, text: string, extra: Partial<IndexedEntry> = {}): IndexedEntry => ({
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
  ...extra,
});
const file = (path: string, entries: IndexedEntry[]): IndexedFile => ({
  path,
  title: path,
  commit: 'abc1234',
  entries,
});

describe.skipIf(!base)('memory_entries lookup by id (postgres)', () => {
  let sql: Sql;
  let sink: PgMemoryIndexSink;
  beforeAll(() => {
    sql = postgres(base as string, { max: 2, onnotice: () => {} });
    sink = new PgMemoryIndexSink(sql);
  });
  afterAll(async () => {
    await sql.end({ timeout: 5 });
  });

  it('finds an entry by its id, and follows its key to the file it was moved to', async () => {
    const run = uid('mv');
    const from = `PROJECTS/${run}-a.md`;
    const to = `PROJECTS/${run}-b.md`;
    const key = `m${run}`.toLowerCase();
    // It was in `from`; now it is in `to`.
    await sink.replace(file(from, []));
    await sink.replace(file(to, [entry(to, key, 'Budget is capped.')]));

    const got = await sink.byIds([`${from}#${key}`, `${to}#${key}`]);
    expect(got).toHaveLength(2);
    // The answer keeps the id that was asked for, so the pack can match it up.
    expect(got.find((r) => r.id === `${from}#${key}`)).toMatchObject({ path: to, text: 'Budget is capped.' });
    expect(got.find((r) => r.id === `${to}#${key}`)).toMatchObject({ path: to });
  });

  it('leaves out an id that is gone, one that is ambiguous, and one that is an earlier belief', async () => {
    const run = uid('amb');
    const gone = `PROJECTS/${run}-gone.md#nothing${run}`.toLowerCase();
    const a = `PROJECTS/${run}-a.md`;
    const b = `PROJECTS/${run}-b.md`;
    const c = `PROJECTS/${run}-c.md`;
    const twin = `h:${run}`.toLowerCase();
    // Two files carry the same derived key: a guess between them would show the wrong words.
    await sink.replace(file(a, [entry(a, twin, 'Same words.')]));
    await sink.replace(file(b, [entry(b, twin, 'Same words.')]));
    // An earlier belief has been replaced; it is not followed.
    const old = `old${run}`.toLowerCase();
    await sink.replace(file(c, [entry(c, old, 'Likes cocoa.', { superseded: true, supersededBy: 'new' })]));

    const got = await sink.byIds([
      gone,
      `PROJECTS/${run}-elsewhere.md#${twin}`,
      `PROJECTS/${run}-x.md#${old}`,
    ]);
    expect(got).toEqual([]);
  });

  it('answers nothing for no ids', async () => {
    expect(await sink.byIds([])).toEqual([]);
  });
});
