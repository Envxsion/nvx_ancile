/**
 * ------------------------------------------------------------------
 *  Title    |  Reliability counts on Postgres
 *  Ref      |  WB2a · migration 0069_search_layer.sql
 *  ID       |  core tests
 * ------------------------------------------------------------------
 *  Purpose  |  The counts IL1 will read are kept in core.search_reliability
 *           |  and survive a restart: a second Reliability over the same
 *           |  table reads the first one's record.
 *  Note     |  Runs only with CORE_TEST_DATABASE_URL (test/support/
 *           |  pg-setup.ts migrates a fresh database).
 * ------------------------------------------------------------------
 */

import postgres, { type Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { PgReliabilityStore, Reliability } from '../../src/search/reliability';

const url = inject('pgUrl');

describe.skipIf(!url)('search reliability on Postgres', () => {
  let sql: Sql;
  beforeAll(() => {
    sql = postgres(url as string, { max: 2, onnotice: () => {} });
  });
  afterAll(async () => {
    await sql.end({ timeout: 5 });
  });

  it('keeps counts per engine and per site, and a new process reads them back', async () => {
    const a = new Reliability(new PgReliabilityStore(sql));
    for (let i = 0; i < 6; i++)
      await a.record({
        url: 'https://pg.example/a',
        engines: ['crossref'],
        kind: 'academic',
        outcome: 'kept',
        trial: false,
      });
    await a.record({
      url: 'https://pg.example/b',
      engines: ['crossref'],
      kind: 'academic',
      outcome: 'contradicted',
      trial: false,
    });
    const b = new Reliability(new PgReliabilityStore(sql));
    await b.load();
    expect(b.counts('engine:crossref', 'academic').kept).toBeCloseTo(6, 3);
    expect(b.counts('site:pg.example', 'academic').contradicted).toBeCloseTo(1, 3);
    expect(b.engineScore('crossref', 'academic')).toBeGreaterThan(0.4);
    const rows = await sql<
      { subject: string }[]
    >`select subject from core.search_reliability order by subject`;
    // Only an engine and a site: never an address or a query.
    expect(rows.map((r) => r.subject)).toEqual(['engine:crossref', 'site:pg.example']);
  });
});
