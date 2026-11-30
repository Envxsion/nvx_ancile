/**
 * FR1b: a mark on an offer is saved with the offer (core.free_offers) and survives a restart, so a Core that
 * comes back does not walk into an offer that stopped answering. Real Postgres; the check reads recorded answers.
 */
import postgres, { type Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { FreeReader } from '../../src/free/reader';
import { PgFreeStore } from '../../src/free/store';
import { freeWorld } from './world';

const base = inject('pgUrl');
const LLAMA = 'openrouter/meta-llama/llama-3.3-70b-instruct:free';
const model = { provider: 'openrouter', provider_model: 'meta-llama/llama-3.3-70b-instruct:free' } as const;
const zero = { input_per_mtok: 0, output_per_mtok: 0 };

describe.skipIf(!base)('a mark on a free offer (postgres)', () => {
  let sql: Sql;
  beforeAll(() => {
    sql = postgres(base as string, { max: 2, onnotice: () => {} });
  });
  afterAll(async () => {
    await sql.end({ timeout: 5 });
  });

  it('is saved with the offer and read by a reader that starts afterwards', async () => {
    await sql`delete from core.free_offers`;
    const w = await freeWorld({ store: new PgFreeStore(sql) });
    await w.check();
    const reader = new FreeReader(w.catalogue, w.clock.now);
    await reader.refresh();
    expect(reader.verdict({ ...model, price: zero }, { private: false }, false)?.ok).toBe(true);

    reader.mark(LLAMA, 'gone', {
      detail: 'The provider answered 404 during a request: the model was not found.',
    });
    await reader.saved();

    // A new reader over the same table, as after a restart.
    const later = new FreeReader(w.catalogue, w.clock.now);
    await later.refresh();
    const v = later.verdict({ ...model, price: zero }, { private: false }, false);
    expect(v?.ok).toBe(false);
    expect(v?.offer?.marked?.why).toBe('gone');
    const row = (await sql`select data from core.free_offers where id = ${LLAMA}`)[0] as {
      data: { marked?: { why: string } };
    };
    expect(row.data.marked?.why).toBe('gone');

    // The provider's own list still names it: the next check lets it back.
    w.clock.advance(61 * 60_000);
    expect(await w.catalogue.checkIfDue()).toBe(true);
    await later.refresh();
    expect(later.verdict({ ...model, price: zero }, { private: false }, false)?.ok).toBe(true);
    await sql`delete from core.free_offers`;
  });
});
