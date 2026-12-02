/**
 * ------------------------------------------------------------------
 *  Title    |  Sample-data seeder: where it runs and the helpers every
 *           |  step uses
 *  Ref      |  LF1 · moved out of seed.ts unchanged
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Find the install key and the database, open the
 *           |  connection, load the world, and give the steps their id,
 *           |  time, log and API helpers.
 *  How      |  Runs when imported: with no key file or no DATABASE_URL
 *           |  it says so and exits, as the seeder always did before it
 *           |  started. api() waits out a Core that is restarting.
 *  Note     |  The key is read from its file and never printed.
 * ------------------------------------------------------------------
 */

import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import postgres from 'postgres';
import { DEFAULT_WEIGHTS } from '../src/factcheck/score';

import type { Ctx, ModelKey, World } from './seed-world';

export const ROOT = process.env.ANCILE_SEED_ROOT ?? join(process.cwd(), '..', '..');
const API = process.env.ANCILE_SEED_API ?? 'http://127.0.0.1:7700/api/v1';
// Core answers /api/v1 only to its owner (docs/api.md): `pnpm seed` hands over the install key's file, never its value.
const KEY_FILE = process.env.ANCILE_SEED_KEY_FILE ?? join(ROOT, 'data', 'local-api.key');
let ownerKey: string;
try {
  ownerKey = readFileSync(KEY_FILE, 'utf8').trim();
} catch {
  console.error(
    `There is no install key at ${KEY_FILE}. Start the stack with \`pnpm start\` once, then seed.`,
  );
  process.exit(1);
}
const DB = process.env.DATABASE_URL;
if (!DB) {
  console.error('DATABASE_URL is not set. Run this through `pnpm seed`.');
  process.exit(1);
}
export const sql = postgres(DB, { max: 4, onnotice: () => undefined });
export const world = (await import(pathToFileURL(join(ROOT, 'scripts', 'seed', 'world.mjs')).href)) as World;

export const MANIFEST_KEY = 'seed.manifest';
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const PRICE: Record<ModelKey, [number, number]> = {
  sonnet: [3, 15],
  opus: [15, 75],
  haiku: [1, 5],
  gpt: [5, 20],
  gemini: [2.5, 15],
};
export const NAMES: Record<ModelKey, string> = {
  sonnet: 'Claude Sonnet 5.5',
  opus: 'Claude Opus 5.5',
  haiku: 'Claude Haiku 4.5',
  gpt: 'GPT-5.5',
  gemini: 'Gemini 3 Pro',
};
/** Thresholds from config/factcheck.yaml, so seeded verdicts match what Core would decide. */
export const SCORE_CFG = { weights: DEFAULT_WEIGHTS, thresholds: { contradict: 0.6, verified: 0.6 } };

export const sid = (prefix: string) =>
  `${prefix}_SEED${Array.from(randomBytes(22), (b) => CROCKFORD[b % 32]).join('')}`;
export const traceId = () => randomBytes(16).toString('hex');
export const log = (msg: string) => console.log(`  ${msg}`);
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  // In development Core restarts whenever its code changes; wait it out
  // rather than stop halfway (a request that never reached Core is safe to repeat).
  let res: Response | undefined;
  for (let attempt = 0; !res; attempt++) {
    try {
      res = await fetch(API + path, {
        method,
        headers: {
          authorization: `Bearer ${ownerKey}`,
          ...(body instanceof FormData ? {} : { 'content-type': 'application/json' }),
        },
        body: body instanceof FormData ? body : body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (err) {
      if (attempt >= 30) throw err;
      await sleep(1000);
    }
  }
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} answered ${res.status}: ${text.slice(0, 400)}`);
  return (text ? JSON.parse(text) : null) as T;
}

/** A moment `daysAgo` days back at `hour`:00 local time, plus `minutes`. */
export function when(daysAgo: number, hour: number, minutes = 0): Date {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  d.setHours(hour, 0, 0, 0);
  // Never in the future: if that hour has not come yet today, start two hours ago.
  const cap = Date.now() - 2 * 3_600_000;
  if (d.getTime() > cap) d.setTime(cap);
  d.setMinutes(d.getMinutes() + minutes);
  return d;
}

export const tokens = (s: string) => Math.ceil(s.length / 4);

export async function saveManifest(ctx: Ctx): Promise<void> {
  await sql`
    insert into core.settings (key, value, updated_at) values (${MANIFEST_KEY}, ${sql.json(ctx.manifest as never)}, now())
    on conflict (key) do update set value = excluded.value, updated_at = now()`;
}
