/**
 * ------------------------------------------------------------------
 *  Title    |  Statements that are not a route's work
 *  Ref      |  EF1 §6 · docs/testing.md (Efficiency budgets)
 *  ID       |  scripts/perf
 * ------------------------------------------------------------------
 *  Purpose  |  Knowledge's readiness check (Core's health probe runs
 *           |  it every few seconds) is three small statements. When
 *           |  one landed inside the moment a route was being counted,
 *           |  the route looked as if it asked more questions at the
 *           |  larger fixture: a false N+1. They are bookkeeping, and
 *           |  so are the transaction statements around them.
 *  How      |  The filter the statement counter hands to Postgres,
 *           |  tried here as a regular expression on the text
 *           |  pg_stat_statements keeps (constants numbered, `select 1`
 *           |  is `select $1`). Only syntax both engines read alike is
 *           |  in it, which a test of the pattern itself would catch.
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import { HOUSEKEEPING } from '../pg.mjs';

const isHousekeeping = (query) => new RegExp(HOUSEKEEPING, 'i').test(query);

describe('what the counter leaves out', () => {
  it('leaves out transaction statements and a bare select of a constant, as the statement log writes them', () => {
    for (const q of [
      'BEGIN',
      'COMMIT',
      'ROLLBACK',
      'SET search_path TO x',
      'select 1',
      'select $1',
      'select $1;',
    ])
      expect(isHousekeeping(q), q).toBe(true);
  });

  it('leaves out Knowledge’s readiness check, which Core’s health probe runs every few seconds', () => {
    for (const q of [
      'select $1 from information_schema.schemata where schema_name = $2',
      'select $1 from pg_extension where extname = $2',
      'select 1 from pg_extension where extname = $1',
    ])
      expect(isHousekeeping(q), q).toBe(true);
  });

  it('keeps every statement that is work: reads of the app’s tables, and every write', () => {
    for (const q of [
      'select * from core.notes where notebook_id = $1',
      'select $1 from core.notes where id = $2',
      'select value from core.settings where key = $1',
      'select extversion from pg_extension',
      'update core.runs set status = $1',
      'insert into core.logs (a) values ($1)',
      'SELECT count(*) FROM knowledge.sources',
    ])
      expect(isHousekeeping(q), q).toBe(false);
  });
});
