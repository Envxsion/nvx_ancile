/**
 * ------------------------------------------------------------------
 *  Title    |  RP2b: the reach tables on Postgres
 *  Ref      |  migrations/0102_notebook_links.sql
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The links, offers and answers against a real database:
 *           |  a link is unique per notebook and path and widens to
 *           |  read and write but never back, an offer round trips and
 *           |  changes state, two answers in a row are counted per
 *           |  notebook and pattern (a different answer restarts the
 *           |  count), and a notebook purge removes all three.
 *  How      |  Runs only with CORE_TEST_DATABASE_URL (test/support/
 *           |  pg-setup.ts migrates a throwaway database).
 * ------------------------------------------------------------------
 */

import postgres, { type Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { purgeNotebook } from '../../src/notebooks/purge-plan';
import { PgReachStore } from '../../src/reach/store';
import { uid } from '../support/stores';

const url = inject('pgUrl');

describe.skipIf(!url)('reach tables', () => {
  let sql: Sql;
  let store: PgReachStore;
  const nb = uid('nb');

  beforeAll(() => {
    sql = postgres(url as string, { max: 2 });
    store = new PgReachStore(sql);
  });
  afterAll(async () => {
    await sql.end();
  });

  it('a link is one row per notebook and path, and a read link widens to write but never back', async () => {
    const a = await store.putLink({
      notebook_id: nb,
      path: 'C:\\code\\payments-api',
      label: 'payments-api',
      mode: 'read',
      origin: 'message',
    });
    const b = await store.putLink({
      notebook_id: nb,
      path: 'C:\\code\\payments-api',
      label: 'payments-api',
      mode: 'write',
      origin: 'manual',
    });
    expect(b.id).toBe(a.id);
    expect(b.mode).toBe('write');
    const c = await store.putLink({
      notebook_id: nb,
      path: 'C:\\code\\payments-api',
      label: 'payments-api',
      mode: 'read',
      origin: 'drag',
    });
    expect(c.mode).toBe('write');
    expect((await store.links(nb)).length).toBe(1);
    expect((await store.allLinks()).some((l) => l.id === a.id)).toBe(true);
    expect((await store.removeLink('another-notebook', a.id)) === null).toBe(true);
    expect((await store.removeLink(nb, a.id))?.id).toBe(a.id);
  });

  it('an offer round trips and its state changes', async () => {
    const o = await store.putOffer({
      notebook_id: nb,
      thread_id: null,
      path: '/x/y',
      label: 'y',
      mode: 'read',
      origin: 'code',
      reason: 'Your project points at y.',
      how: 'card',
      state: 'offered',
    });
    expect((await store.offer(o.id))?.reason).toBe('Your project points at y.');
    expect((await store.offers(nb, 'offered')).map((x) => x.id)).toContain(o.id);
    await store.setOfferState(o.id, 'linked', 'write');
    expect(await store.offer(o.id)).toMatchObject({ state: 'linked', mode: 'write' });
    expect((await store.offers(nb, 'offered')).map((x) => x.id)).not.toContain(o.id);
  });

  it('answers are counted per notebook and pattern, and another answer restarts the count', async () => {
    expect(await store.bump(nb, 'p', 'yes')).toEqual({ yes: 1, no: 0 });
    expect(await store.bump(nb, 'p', 'yes')).toEqual({ yes: 2, no: 0 });
    expect(await store.bump(nb, 'p', 'no')).toEqual({ yes: 0, no: 1 });
    expect(await store.answers(nb, 'p')).toEqual({ yes: 0, no: 1 });
    expect(await store.answers('another', 'p')).toEqual({ yes: 0, no: 0 });
  });

  it('a notebook purge removes the links, the offers and the answers', async () => {
    const gone = uid('nb');
    await store.putLink({ notebook_id: gone, path: '/a', label: 'a', mode: 'read', origin: 'manual' });
    await store.putOffer({
      notebook_id: gone,
      thread_id: null,
      path: '/a',
      label: 'a',
      mode: 'read',
      origin: 'manual',
      reason: 'r',
      how: 'card',
      state: 'offered',
    });
    await store.bump(gone, 'p', 'yes');
    await sql.begin((tx) => purgeNotebook(tx as unknown as Sql, gone));
    expect(await store.links(gone)).toEqual([]);
    expect(await store.offers(gone)).toEqual([]);
    expect(await store.answers(gone, 'p')).toEqual({ yes: 0, no: 0 });
  });
});
