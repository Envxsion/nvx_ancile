/**
 * HD1: the nonce store, from both backends. One writer takes a nonce; a repeat sees the answer, or that
 * the first is still being handled; a released nonce can be taken again; rows a day old are pruned when
 * the next one is written.
 */
import { beforeEach, expect, it } from 'vitest';
import { MemoryNonceStore, type NonceStore, PgNonceStore } from '../../src/http/nonce';
import { eachBackend, uid } from '../support/stores';

eachBackend('nonce store', (backend) => {
  let store: NonceStore;
  let sql: ReturnType<typeof backend>['sql'];

  beforeEach(() => {
    const b = backend();
    sql = b.sql;
    store = b.sql ? new PgNonceStore(b.sql) : new MemoryNonceStore();
  });

  const answer = { status: 202, contentType: 'application/json', body: '{"run_id":"run_1"}' };

  it('gives a nonce to the first taker only, and hands its answer to every repeat', async () => {
    const key = uid('nonce');
    expect(await store.claim(key, '/threads/t/messages')).toEqual({ state: 'new' });
    // Written, not answered: being handled (or cut off).
    expect(await store.claim(key, '/threads/t/messages')).toEqual({ state: 'pending' });
    await store.finish(key, answer);
    expect(await store.claim(key, '/threads/t/messages')).toEqual({ state: 'done', answer });
    expect(await store.claim(key, '/threads/t/messages')).toEqual({ state: 'done', answer });
  });

  it('lets a released nonce be taken again', async () => {
    const key = uid('nonce');
    expect((await store.claim(key, '/x')).state).toBe('new');
    await store.release(key);
    expect((await store.claim(key, '/x')).state).toBe('new');
  });

  it('lets only one of many simultaneous takers win', async () => {
    const key = uid('nonce');
    const states = await Promise.all(Array.from({ length: 8 }, () => store.claim(key, '/x')));
    expect(states.filter((s) => s.state === 'new')).toHaveLength(1);
    expect(states.filter((s) => s.state === 'pending')).toHaveLength(7);
  });

  it('forgets a nonce a day after it was made, when the next one is written', async () => {
    const old = uid('nonce');
    await store.claim(old, '/x');
    await store.finish(old, answer);
    if (sql)
      await sql`update core.request_nonces set created_at = now() - interval '25 hours' where key = ${old}`;
    else (store as MemoryNonceStore).now = () => Date.now() + 25 * 60 * 60_000;
    // Writing another nonce is what prunes; the old one is then free to be taken again.
    await store.claim(uid('nonce'), '/x');
    for (let i = 0; i < 20 && sql; i++) {
      const [r] = await sql`select 1 from core.request_nonces where key = ${old}`;
      if (!r) break;
      await new Promise((r2) => setTimeout(r2, 25));
    }
    expect((await store.claim(old, '/x')).state).toBe('new');
  });
});
