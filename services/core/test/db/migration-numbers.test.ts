/**
 * The pairing's ledger migration (IK1): its number, and that it only widens the guard's ledger.
 *
 * Release holds migrations up to 0112, and Auto mode takes 0113 when it merges, so the migration that lets
 * core.guard_events keep pairing lines (resource `session`; kinds `paired`, `unpaired`, `old_cookie`) is 0114.
 * Two migrations with one number would be applied in an order nobody chose, so no number may repeat.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const DIR = join(import.meta.dirname, '../../src/db/migrations');
const files = readdirSync(DIR)
  .filter((f) => /^\d{4}_.+\.sql$/.test(f))
  .sort();
const sql = (name: string) => readFileSync(join(DIR, name), 'utf8');
/** The values one `check (col in (...))` allows. */
const allowed = (text: string, col: 'resource' | 'kind') =>
  [...(new RegExp(`check \\(${col} in \\(([^)]*)\\)\\)`).exec(text)?.[1] ?? '').matchAll(/'([a-z_]+)'/g)].map(
    (m) => m[1] as string,
  );

describe('the migrations are numbered once each', () => {
  it('no number is used by two files', () => {
    const numbers = files.map((f) => f.slice(0, 4));
    expect(numbers.filter((n, i) => numbers.indexOf(n) !== i)).toEqual([]);
  });

  it('no file starts with a byte-order mark, which Postgres reads as a syntax error on a fresh database', () => {
    const marked = files.filter((f) => readFileSync(join(DIR, f))[0] === 0xef);
    expect(marked).toEqual([]);
  });

  it('the pairing’s ledger migration is 0114, the only one of its name, and leaves 0113 to Auto mode', () => {
    expect(files.filter((f) => f.includes('guard_session_events'))).toEqual([
      '0114_guard_session_events.sql',
    ]);
    expect(files).not.toContain('0113_guard_session_events.sql');
    // It comes after the migration it builds on.
    expect(files.indexOf('0114_guard_session_events.sql')).toBeGreaterThan(
      files.indexOf('0112_guard_lab_events.sql'),
    );
  });
});

describe('0114 only widens the guard’s ledger', () => {
  // Read inside each test, so a missing or renamed file fails the test that names it, not the whole file.
  const labSql = () => sql('0112_guard_lab_events.sql');
  const sessionSql = () => sql('0114_guard_session_events.sql');

  it('keeps every resource and every kind the ledger took before, and adds the session ones', () => {
    for (const col of ['resource', 'kind'] as const)
      for (const value of allowed(labSql(), col))
        expect(allowed(sessionSql(), col), `${col} ${value}`).toContain(value);
    expect(allowed(sessionSql(), 'resource')).toContain('session');
    for (const kind of ['paired', 'unpaired', 'old_cookie'])
      expect(allowed(sessionSql(), 'kind')).toContain(kind);
  });

  it('touches nothing but those two checks', () => {
    const statements = sessionSql()
      .split('\n')
      .filter((l) => !l.trim().startsWith('--'))
      .join('\n')
      .split(';')
      .map((s) => s.trim().replace(/\s+/g, ' '))
      .filter(Boolean);
    expect(statements.map((s) => s.split(' ').slice(0, 4).join(' '))).toEqual([
      'alter table core.guard_events drop',
      'alter table core.guard_events add',
      'alter table core.guard_events drop',
      'alter table core.guard_events add',
    ]);
    expect(sessionSql()).not.toMatch(/\b(delete|truncate|drop table|drop column|update)\b/i);
  });
});
