/**
 * ------------------------------------------------------------------
 *  Title    |  Tests: the guard's ledger on Postgres
 *  Ref      |  0.2.0 row C2 · migration 0076 (core.guard_events)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Migration 0076 applies; a line round-trips; a kind or
 *           |  a resource outside the lists is refused by the table;
 *           |  a long label is cut, never refused; newest first.
 *  How      |  Skipped without CORE_TEST_DATABASE_URL, like the other
 *           |  Postgres suites.
 * ------------------------------------------------------------------
 */

import postgres, { type Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { PgGuardLedger } from '../../src/guard/ledger';

const url = inject('pgUrl');

describe.skipIf(!url)('the guard ledger on Postgres', () => {
  let sql: Sql;
  beforeAll(() => {
    sql = postgres(url as string, { max: 2, onnotice: () => {} });
  });
  afterAll(async () => {
    await sql.end({ timeout: 5 });
  });

  const settle = () => new Promise((r) => setTimeout(r, 150));

  it('writes lines and reads them back, newest first', async () => {
    const l = new PgGuardLedger(sql);
    l.add({ resource: 'memory', kind: 'level', level: 'low', label: null, count: 2 });
    await settle();
    l.add({ resource: 'memory', kind: 'wait', level: null, label: 'Memory backup', count: 1 });
    await settle();
    const rows = await l.recent(5);
    expect(rows.slice(0, 2).map((r) => [r.kind, r.label, r.level])).toEqual([
      ['wait', 'Memory backup', null],
      ['level', null, 'low'],
    ]);
    expect(rows[0]?.at).toMatch(/^\d{4}-\d\d-\d\dT/);
  });

  it('takes the lab’s two lines (migration 0112)', async () => {
    const l = new PgGuardLedger(sql);
    l.add({ resource: 'lab', kind: 'foreign_answer', level: null, label: 'once: bash', count: 1 });
    l.add({ resource: 'lab', kind: 'unmatched_call', level: null, label: null, count: 1 });
    await settle();
    const rows = await l.recent(2);
    expect(rows.map((r) => [r.resource, r.kind]).sort()).toEqual([
      ['lab', 'foreign_answer'],
      ['lab', 'unmatched_call'],
    ]);
  });

  it('takes the pairing’s three lines (migration 0114)', async () => {
    const l = new PgGuardLedger(sql);
    l.add({ resource: 'session', kind: 'paired', level: null, label: 'Chrome on Windows', count: 1 });
    l.add({ resource: 'session', kind: 'unpaired', level: null, label: 'Chrome on Windows', count: 1 });
    l.add({ resource: 'session', kind: 'old_cookie', level: null, label: null, count: 3 });
    await settle();
    const rows = (await l.recent(10)).filter((r) => r.resource === 'session');
    expect(rows.map((r) => [r.kind, r.label, r.count]).sort()).toEqual([
      ['old_cookie', null, 3],
      ['paired', 'Chrome on Windows', 1],
      ['unpaired', 'Chrome on Windows', 1],
    ]);
  });
  it('cuts a long label instead of refusing the line', async () => {
    const l = new PgGuardLedger(sql);
    l.add({ resource: 'strays', kind: 'stray_stopped', level: null, label: 'x'.repeat(500), count: 1 });
    await settle();
    const [row] = await l.recent(1);
    expect(row?.label?.length).toBe(120);
  });

  it('the table refuses a resource or a kind that is not on its lists', async () => {
    await expect(
      sql`insert into core.guard_events (id, resource, kind) values ('g1', 'network', 'level')`,
    ).rejects.toThrow();
    await expect(
      sql`insert into core.guard_events (id, resource, kind) values ('g2', 'memory', 'panic')`,
    ).rejects.toThrow();
  });
});
