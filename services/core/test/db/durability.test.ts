/**
 * DR1: a power cut must not lose a write Core was told had succeeded. The check names each setting that is
 * off and says how to fix it; the options pg0 is started with pin all three on.
 */
import type { Sql } from 'postgres';
import { describe, expect, it } from 'vitest';
import { checkDurability, durabilityRemediation, pinnedPgArgs } from '../../src/db/durability';

const serverWith = (values: Record<string, string>) =>
  (async (_s: TemplateStringsArray, name: string) => [{ v: values[name] ?? 'unknown' }]) as unknown as Sql;

describe('Postgres durability', () => {
  it('passes when all three are on', async () => {
    const d = await checkDurability(
      serverWith({ synchronous_commit: 'on', fsync: 'on', full_page_writes: 'on' }),
    );
    expect(d.ok).toBe(true);
  });

  it('fails and names every setting that is off, with the fix', async () => {
    const d = await checkDurability(
      serverWith({ synchronous_commit: 'off', fsync: 'off', full_page_writes: 'on' }),
    );
    expect(d.ok).toBe(false);
    expect(d.settings.filter((s) => !s.ok).map((s) => s.name)).toEqual(['synchronous_commit', 'fsync']);
    const words = durabilityRemediation(d);
    expect(words).toMatch(/synchronous_commit is off, fsync is off/);
    expect(words).toMatch(/Quit NVX Ancile and start it again/);
    expect(words).toMatch(/pnpm stop then pnpm start/);
    expect(words).toMatch(/fsync = on/);
  });

  it('a value Postgres does not report counts as off, never as on', async () => {
    expect((await checkDurability(serverWith({}))).ok).toBe(false);
  });

  it('pg0 is started with all three pinned on, in the dev runner and the desktop supervisor', async () => {
    expect(pinnedPgArgs()).toEqual([
      '-c',
      'synchronous_commit=on',
      '-c',
      'fsync=on',
      '-c',
      'full_page_writes=on',
    ]);
    const { readFileSync } = await import('node:fs');
    const { fileURLToPath } = await import('node:url');
    const runtime = readFileSync(
      fileURLToPath(new URL('../../../../scripts/runtime.mjs', import.meta.url)),
      'utf8',
    );
    // GH1d: the supervisor builds pg0's start line through pgpass.rs, so the pins live there.
    const desktop = (f: string) =>
      readFileSync(
        fileURLToPath(new URL(`../../../../apps/desktop/src-tauri/src/${f}`, import.meta.url)),
        'utf8',
      );
    expect(desktop('supervisor.rs')).toContain('pgpass::pg0_start_args(');
    const supervisor = desktop('pgpass.rs');
    for (const s of ['synchronous_commit=on', 'fsync=on', 'full_page_writes=on']) {
      expect(runtime).toContain(s);
      expect(supervisor).toContain(s);
    }
  });
});
