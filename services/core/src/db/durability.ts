/**
 * ------------------------------------------------------------------
 *  Title    |  Postgres writes are durable
 *  Ref      |  0.2.0 row DR1
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A power cut must not lose a write Core was told had
 *           |  succeeded. That needs synchronous_commit, fsync and
 *           |  full_page_writes to be on. They are on by default;
 *           |  this proves they still are, and says how to fix it
 *           |  when they are not.
 *  How      |  checkDurability(sql) reads the three settings with
 *           |  current_setting(). pinnedPgArgs() is the list of -c
 *           |  options the dev runner and the desktop app pass to pg0
 *           |  when they start Ancile's own Postgres. The boot suite
 *           |  (test/boot/durability.boot.test.ts) fails with
 *           |  durabilityRemediation() when one is off.
 *  Note     |  Never turns durability down, and only reads: it does
 *           |  not change settings on a server it did not start.
 * ------------------------------------------------------------------
 */

import { DURABILITY_SETTINGS, type Durability } from '@nvx/contracts/recovery';
import type { Sql } from 'postgres';

/** What each setting must read for a write to survive a power cut. */
const WANT: Record<(typeof DURABILITY_SETTINGS)[number], string> = {
  synchronous_commit: 'on',
  fsync: 'on',
  full_page_writes: 'on',
};

export async function checkDurability(sql: Sql): Promise<Durability> {
  const settings: Durability['settings'] = [];
  for (const name of DURABILITY_SETTINGS) {
    const [row] = await sql<{ v: string }[]>`select current_setting(${name}) as v`;
    const value = row?.v ?? 'unknown';
    settings.push({ name, value, ok: value === WANT[name] });
  }
  return { ok: settings.every((s) => s.ok), settings };
}

/** The -c options pg0 is started with, so Ancile's own Postgres is pinned to durable writes. */
export function pinnedPgArgs(): string[] {
  return DURABILITY_SETTINGS.flatMap((name) => ['-c', `${name}=${WANT[name]}`]);
}

/** The words for a failed boot check. */
export function durabilityRemediation(d: Durability): string {
  const off = d.settings.filter((s) => !s.ok).map((s) => `${s.name} is ${s.value}`);
  return `Postgres is not set for durable writes (${off.join(', ')}), so a power cut could lose saved work. Quit NVX Ancile and start it again (in development, pnpm stop then pnpm start, as pnpm start keeps a running database): it starts its own database with these on. On your own server, set ${DURABILITY_SETTINGS.map((n) => `${n} = ${WANT[n]}`).join(', ')} in postgresql.conf and reload it.`;
}
