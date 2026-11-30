/**
 * ------------------------------------------------------------------
 *  Title    |  Counting queries in a test
 *  Ref      |  EF1 §1 (Reads and writes), §6 · docs/testing.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A route that asks the database one more question for
 *           |  every row it returns (an N+1) is fine in the fixture
 *           |  and slow in a real workspace. This counts what a
 *           |  route asks at two sizes of data and says whether the
 *           |  count grew with the data.
 *  How      |  countingSql() is a Postgres client that notes every
 *           |  statement it sends. growsWithData() is the same rule
 *           |  `pnpm perf` applies to the routes it measures
 *           |  (scripts/perf/queries.mjs GROWTH): a route whose count
 *           |  rises by at least three and by a quarter is growing
 *           |  with the data. The test that plants an N+1 and shows it
 *           |  is caught is test/perf/queryCount.test.ts.
 * ------------------------------------------------------------------
 */

import postgres, { type Sql } from 'postgres';

/** The rule `pnpm perf` uses; keep the two in step (scripts/perf/queries.mjs). */
export const GROWTH = { minMore: 3, minShare: 0.25 } as const;

/** Did the count rise with the data? `small` and `large` are the counts at two sizes of the fixture. */
export function growsWithData(small: number, large: number): boolean {
  const more = large - small;
  return more >= GROWTH.minMore && large >= small * (1 + GROWTH.minShare);
}

export interface CountingSql {
  sql: Sql;
  /** Run `fn`; say how many statements it sent and the most repeated one. */
  measure<T>(
    fn: () => Promise<T>,
  ): Promise<{ value: T; statements: number; repeated: { calls: number; query: string } | null }>;
  end(): Promise<void>;
}

/** A client of the test database that counts every statement it sends. */
export function countingSql(url: string): CountingSql {
  const seen: string[] = [];
  const sql = postgres(url, {
    max: 2,
    onnotice: () => {},
    debug: (_connection, query) => {
      seen.push(String(query).replace(/\s+/g, ' ').trim());
    },
  });
  return {
    sql,
    async measure(fn) {
      seen.length = 0;
      const value = await fn();
      const counts = new Map<string, number>();
      for (const q of seen) counts.set(q, (counts.get(q) ?? 0) + 1);
      const top = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
      return {
        value,
        statements: seen.length,
        repeated: top ? { calls: top[1], query: top[0].slice(0, 160) } : null,
      };
    },
    end: () => sql.end({ timeout: 3 }),
  };
}
