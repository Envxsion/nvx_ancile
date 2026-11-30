/**
 * The guard on removing a notebook for good: every table that points at a notebook has a reviewed
 * entry in NOTEBOOK_PURGE_PLAN. Reads the drizzle schema and the migration files, never a database,
 * so a table added later fails here until someone decides what a purge does to it.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { is } from 'drizzle-orm';
import { getTableConfig, PgTable } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import * as schema from '../../src/db/schema';
import { NOTEBOOK_PURGE_PLAN } from '../../src/notebooks/purge-plan';

const MIGRATIONS = fileURLToPath(new URL('../../src/db/migrations/', import.meta.url));
const planned = new Map(NOTEBOOK_PURGE_PLAN.map((e) => [e.table.replace(/^core\./, ''), e]));
/** A plain column that holds a notebook id. */
const REF_COLUMN = /(^|_)notebook_id$/;
const REF_FK = /references\s+core\.notebooks\b/i;
/** Tables keyed by a level and an id, or a scope and its reference, with no foreign key. */
const KEYED = ['scopes', 'scope_shared_history', 'grants', 'image_remote_hosts', 'context_links', 'flows'];

const tables = (Object.values(schema) as unknown[])
  .filter((v) => is(v, PgTable))
  .map((t) => getTableConfig(t as PgTable));

describe('notebook purge plan', () => {
  it('has an entry for every drizzle table with a foreign key to notebooks', () => {
    const missing: string[] = [];
    for (const t of tables) {
      if (t.name === 'notebooks') continue;
      for (const fk of t.foreignKeys) {
        const ref = fk.reference();
        if (getTableConfig(ref.foreignTable).name === 'notebooks' && !planned.has(t.name))
          missing.push(`${t.name} (${ref.columns.map((c) => c.name).join(',')})`);
      }
    }
    expect(missing, 'add each of these to NOTEBOOK_PURGE_PLAN in src/notebooks/purge-plan.ts').toEqual([]);
  });

  it('has an entry for every drizzle table with a plain notebook id column', () => {
    const missing = tables
      .filter((t) => t.name !== 'notebooks' && !planned.has(t.name))
      .filter((t) => t.columns.some((c) => REF_COLUMN.test(c.name)))
      .map((t) => t.name);
    expect(missing, 'add each of these to NOTEBOOK_PURGE_PLAN in src/notebooks/purge-plan.ts').toEqual([]);
  });

  it('has an entry for every migration table that references or stores a notebook id', () => {
    const missing = new Set<string>();
    for (const f of readdirSync(MIGRATIONS).filter((n) => n.endsWith('.sql'))) {
      const sql = readFileSync(`${MIGRATIONS}${f}`, 'utf8');
      for (const m of sql.matchAll(/create table (?:if not exists )?core\.(\w+)\s*\(([\s\S]*?)\n\)\s*;/gi)) {
        const table = m[1] as string;
        const body = m[2] as string;
        if (table === 'notebooks' || planned.has(table)) continue;
        const plain = body.split('\n').some((line) => REF_COLUMN.test(line.trim().split(/\s+/)[0] ?? ''));
        if (REF_FK.test(body) || plain) missing.add(`${table} (${f})`);
      }
      for (const m of sql.matchAll(
        /alter table core\.(\w+)\s+add column(?: if not exists)? (\w+)([^;]*);/gi,
      )) {
        const table = m[1] as string;
        const col = m[2] as string;
        if (table === 'notebooks' || planned.has(table)) continue;
        if (REF_COLUMN.test(col) || REF_FK.test(m[3] as string)) missing.add(`${table}.${col} (${f})`);
      }
    }
    expect([...missing], 'add each of these to NOTEBOOK_PURGE_PLAN in src/notebooks/purge-plan.ts').toEqual(
      [],
    );
  });

  it('also covers the tables keyed by a notebook’s id without a foreign key', () => {
    for (const t of KEYED) expect(planned.has(t), `${t} is in the plan`).toBe(true);
    expect(planned.get('scopes')?.where).toContain("level = 'notebook'");
    expect(planned.get('scope_shared_history')?.where).toContain("level = 'notebook'");
    expect(planned.get('grants')?.where).toContain("scope = 'notebook'");
  });

  it('gives every entry a reason and a known action, lists no table twice, and ends with the notebook', () => {
    expect(NOTEBOOK_PURGE_PLAN.every((e) => e.why.length > 20)).toBe(true);
    expect(NOTEBOOK_PURGE_PLAN.every((e) => ['delete', 'detach', 'keep'].includes(e.action))).toBe(true);
    const names = NOTEBOOK_PURGE_PLAN.map((e) => e.table);
    expect(new Set(names).size).toBe(names.length);
    expect(names.at(-1)).toBe('core.notebooks');
    // What points at the notebook row goes before it (foreign keys).
    const order = (t: string) => names.indexOf(`core.${t}`);
    for (const t of ['notes', 'claude_code_projects', 'notebook_merges', 'notebook_trash', 'threads'])
      expect(order(t), t).toBeLessThan(order('notebooks'));
  });

  it('keeps memory: the file and its index stay, since they are the person’s own writing', () => {
    expect(planned.get('memory_entries')?.action).toBe('keep');
  });

  it('only names tables and columns that exist', () => {
    const byName = new Map(tables.map((t) => [t.name, new Set(t.columns.map((c) => c.name))]));
    const migrated = readdirSync(MIGRATIONS)
      .map((f) => readFileSync(`${MIGRATIONS}${f}`, 'utf8'))
      .join('\n');
    for (const e of NOTEBOOK_PURGE_PLAN) {
      const name = e.table.replace(/^core\./, '');
      const cols = byName.get(name);
      expect(cols ?? migrated.includes(`core.${name}`), `${e.table} exists`).toBeTruthy();
      for (const n of e.nulls ?? []) if (cols) expect(cols.has(n), `${e.table}.${n}`).toBe(true);
    }
  });
});
