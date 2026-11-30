/**
 * FR1: the free catalogue's store, one suite against memory and against Postgres (migration 0088). What the
 * check saves is what a restart reads back: first seen, the terms the person looked at, a pause.
 */
import type { FreeOffer } from '@nvx/contracts';
import { expect, it } from 'vitest';
import { MemoryFreeStore, PgFreeStore } from '../../src/free/store';
import { eachBackend } from '../support/stores';
import { freeWorld } from './world';

eachBackend('the free catalogue store', (backend) => {
  const make = async () => {
    const b = backend();
    if (b.sql) {
      await b.sql`delete from core.free_offers`;
      return new PgFreeStore(b.sql);
    }
    return new MemoryFreeStore();
  };

  it('keeps every offer a check saw, and reads it back whole', async () => {
    const store = await make();
    const w = await freeWorld({ store });
    await w.check();
    const rows = await store.all();
    expect(rows.length).toBeGreaterThan(10);
    const llama = rows.find((o) => o.id === 'openrouter/meta-llama/llama-3.3-70b-instruct:free');
    expect(llama?.first_seen).toBe('2026-11-22T00:30:00.000Z');
    expect(llama?.limits.requests_per_day).toBe(50);
  });

  it('a restart finds first seen, the paused offer and what the person last looked at', async () => {
    const store = await make();
    const first = await freeWorld({ store });
    await first.check();
    first.tiers = first.tiers.map((t) =>
      t.provider === 'groq' ? { ...t, data_terms: 'may_train' as const } : t,
    );
    first.clock.advance(24 * 3_600_000);
    await first.check();
    // A new process: a new catalogue over the same store, on a later day.
    const second = await freeWorld({ store });
    second.tiers = first.tiers;
    second.clock.t = first.clock.t + 24 * 3_600_000;
    await second.check();
    const paused = second.offer('groq/tier:free-plan') as FreeOffer;
    expect(paused.status).toBe('paused');
    expect(paused.first_seen).toBe('2026-11-22T00:30:00.000Z');
    expect(paused.paused_since).toBe('2026-11-23T00:30:00.000Z');
    expect(paused.looked_terms).toBe('kept_30_days');
  });

  it('puts an offer again without duplicating it, and removes by id', async () => {
    const store = await make();
    const w = await freeWorld({ store });
    await w.check();
    const before = (await store.all()).length;
    w.clock.advance(61_000);
    await w.check();
    expect((await store.all()).length).toBe(before);
    await store.remove(['groq/tier:free-plan']);
    expect((await store.all()).some((o) => o.id === 'groq/tier:free-plan')).toBe(false);
    await store.remove([]);
  });

  it('skips a stored row that no longer fits the contract instead of failing', async () => {
    const b = backend();
    if (!b.sql) return;
    const store = await make();
    await b.sql`
      insert into core.free_offers (id, provider, data)
      values ('old/shape', 'old', ${b.sql.json({ id: 'old/shape', from: 'an older build' } as never)})`;
    expect(await store.all()).toEqual([]);
    await b.sql`delete from core.free_offers`;
  });
});
