/**
 * ------------------------------------------------------------------
 *  Title    |  Which versions of a source an answer quoted (SR2)
 *  Ref      |  docs/storage.md · docs/notebooks.md (Sources: versions)
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  A version an answer cites is never removed. The version
 *           |  is read from the citation, or for an answer written
 *           |  before it was recorded, from its chunk id. The SQL runs
 *           |  against CORE_TEST_DATABASE_URL (a throwaway server) and
 *           |  is skipped without it.
 * ------------------------------------------------------------------
 */

import postgres, { type Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import {
  type CitedPassage,
  citationsOf,
  citedVersion,
  citingAnswers,
  protectedVersions,
  protectOf,
  versionOfChunkId,
} from '../../src/knowledge/citations';
import { uid } from '../support/stores';

describe('the version a citation quoted', () => {
  it('is in the chunk id of a chunk citation, and nowhere in a summary one', () => {
    expect(versionOfChunkId('src_0123abcd:3:17')).toBe(3);
    expect(versionOfChunkId('src_0123abcd:12:0')).toBe(12);
    expect(versionOfChunkId('ins_src_0123abcd_summary')).toBeNull();
    expect(versionOfChunkId('src_0123abcd:0:1')).toBeNull();
    expect(versionOfChunkId('src_0123abcd:x:1')).toBeNull();
    expect(versionOfChunkId('')).toBeNull();
  });

  it("prefers the citation's own field to the chunk id", () => {
    expect(citedVersion({ version: 2, chunk_id: 'src_ab:5:1' })).toBe(2);
    expect(citedVersion({ chunk_id: 'src_ab:5:1' })).toBe(5);
    expect(citedVersion({ version: null, chunk_id: 'src_ab:5:1' })).toBe(5);
    expect(citedVersion({ chunk_id: 'ins_src_ab_summary' })).toBeNull();
  });
});

describe('what must be kept', () => {
  const c = (source_id: string, version: number | null): CitedPassage => ({
    message_id: 'msg_1',
    thread_id: 'thr_1',
    source_id,
    version,
    chunk_id: 'x',
    text_sha256: null,
    at: '2026-10-22T00:00:00.000Z',
  });

  it('is every cited version of every source, once, in order, and ignores a summary citation', () => {
    expect(protectOf([c('src_a', 3), c('src_a', 1), c('src_a', 3), c('src_b', 2), c('src_b', null)])).toEqual(
      [
        { source_id: 'src_a', versions: [1, 3] },
        { source_id: 'src_b', versions: [2] },
      ],
    );
    expect(protectOf([])).toEqual([]);
  });
});

const base = inject('pgUrl');

describe.skipIf(!base)('reading citations out of answers (postgres)', () => {
  let sql: Sql;
  const run = uid('cit');
  const thread = `thr_${run}`;
  const srcA = `src_${run}a`;
  const srcB = `src_${run}b`;

  async function answer(id: string, parts: unknown[], opts: { deleted?: boolean } = {}) {
    await sql`
      insert into core.messages (id, thread_id, role, parts, status, trace_id, deleted_at)
      values (${id}, ${thread}, 'assistant', ${sql.json(parts as never)}, 'complete', ${'t'.repeat(32)},
              ${opts.deleted ? new Date() : null})`;
  }
  const ref = (source_id: string, chunk_id: string, extra: Record<string, unknown> = {}) => ({
    type: 'citation_ref',
    marker: 1,
    chunk_id,
    source_id,
    char_start: 0,
    char_end: 10,
    quote: 'q',
    ...extra,
  });

  beforeAll(async () => {
    sql = postgres(base as string, { max: 2, onnotice: () => {} });
    const owner = inject('pgOwner') as { workspaceId: string };
    await sql`insert into core.threads (id, workspace_id, title) values (${thread}, ${owner.workspaceId}, 'cites')`;
    await answer(`msg_${run}1`, [
      { type: 'text', text: 'a' },
      ref(srcA, `${srcA}:2:4`, { version: 2, text_sha256: 'h1' }),
    ]);
    // Written before the version was recorded: only the chunk id says which.
    await answer(`msg_${run}2`, [ref(srcA, `${srcA}:1:9`)]);
    // A summary citation has no version.
    await answer(`msg_${run}3`, [ref(srcA, `ins_${srcA}_summary`)]);
    // Another source, and an answer that was deleted (Undo brings it back): still counted.
    await answer(`msg_${run}4`, [ref(srcB, `${srcB}:3:0`, { version: 3 })], { deleted: true });
    await answer(`msg_${run}5`, [{ type: 'text', text: 'no citations here' }]);
  });
  afterAll(async () => {
    await sql`delete from core.messages where thread_id = ${thread}`;
    await sql`delete from core.threads where id = ${thread}`;
    await sql.end({ timeout: 5 });
  });

  it('finds the citations of the sources asked for, trashed answers included', async () => {
    const got = await citationsOf(sql, [srcA]);
    expect(got.map((g) => [g.message_id, g.version]).sort()).toEqual([
      [`msg_${run}1`, 2],
      [`msg_${run}2`, 1],
      [`msg_${run}3`, null],
    ]);
    expect(got.find((g) => g.version === 2)?.text_sha256).toBe('h1');
    expect((await citationsOf(sql, [srcB])).map((g) => g.version)).toEqual([3]);
    expect(await citationsOf(sql, [])).toEqual([]);
  });

  it('works out what must be kept, for chosen sources and for all of them', async () => {
    expect(await protectedVersions(sql, [srcA, srcB])).toEqual(
      expect.arrayContaining([
        { source_id: srcA, versions: [1, 2] },
        { source_id: srcB, versions: [3] },
      ]),
    );
    const all = await protectedVersions(sql);
    expect(all.find((p) => p.source_id === srcA)).toEqual({ source_id: srcA, versions: [1, 2] });
    expect(all.find((p) => p.source_id === srcB)).toEqual({ source_id: srcB, versions: [3] });
  });

  it('lists the answers that cited a version older than the current one', async () => {
    const old = await citingAnswers(sql, srcA, { before: 2 });
    expect(old.map((o) => o.message_id)).toEqual([`msg_${run}2`]);
    expect(await citingAnswers(sql, srcA, { before: 1 })).toEqual([]);
    expect((await citingAnswers(sql, srcA)).length).toBe(3);
  });
});
