/**
 * ------------------------------------------------------------------
 *  Title    |  After an unclean stop: what was recovered, safe mode
 *  Ref      |  0.2.0 row DR1
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Notice that the last stop was not a clean one, keep what
 *           |  the crash cut off (an answer that was streaming, a
 *           |  draft, a run), list it once for a person, and offer
 *           |  safe mode after two crashes in ten minutes.
 *  How      |  A clean-exit marker file in the data folder: Core
 *           |  writes it on a normal exit, the desktop app writes it
 *           |  when it quits after stopping every service. A missing
 *           |  marker at start is an unclean stop. State (the last
 *           |  unclean starts, dismissed, safe mode) is a small JSON
 *           |  file beside it: it must survive a restore of the
 *           |  database, so it is not in the database.
 *           |  settleInterrupted() marks a message that is still
 *           |  "streaming" while its run is gone as stopped, with
 *           |  provenance.interrupted, keeping the longer of the
 *           |  message's text and the run checkpoint's.
 *           |  recoverySnapshot() builds what GET /system/recovery
 *           |  shows; recoveryRoutes() serves it.
 *  Note     |  Nothing here sends anything anywhere, and no private
 *           |  notebook is treated differently: it is all on this
 *           |  computer. Previews are 120 characters.
 * ------------------------------------------------------------------
 */

import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { type Recovery, SafeModeRequest } from '@nvx/contracts/recovery';
import { Hono } from 'hono';
import type { Sql } from 'postgres';
import type { AppEnv } from '../app';
import { checkDurability } from '../db/durability';
import type { RestoreTester } from '../db/restoreTest';
import { body } from '../http/body';
import { logFor } from '../obs/logger';
import { saveHealth } from './saveHealth';

const log = logFor('recovery');

export const CLEAN_EXIT_FILE = 'clean-exit';
export const STATE_FILE = join('recovery', 'state.json');
/** Two unclean starts inside this window offer safe mode. */
export const CRASH_WINDOW_MS = 10 * 60_000;
/** The heartbeat that says when Core was last alive. */
export const HEARTBEAT_MS = 60_000;
/** Drafts written this long before the last heartbeat count as "from the last session". */
const DRAFT_WINDOW_MS = 30 * 60_000;
const KEEP_STARTS = 10;
const LIST_CAP = 20;
/** Exit codes that are deliberate: a normal quit, and "start every service again". */
export const CLEAN_EXIT_CODES = [0, 75];

export interface RecoveryState {
  version: 1;
  /** When Core last started after an unclean stop, newest last. */
  unclean_starts: string[];
  last_seen: string | null;
  noticed_at: string | null;
  dismissed_at: string | null;
  safe_mode: boolean;
}

const EMPTY: RecoveryState = {
  version: 1,
  unclean_starts: [],
  last_seen: null,
  noticed_at: null,
  dismissed_at: null,
  safe_mode: false,
};

const statePath = (dataDir: string) => join(dataDir, STATE_FILE);

export function readState(dataDir: string): RecoveryState | null {
  try {
    const raw = JSON.parse(readFileSync(statePath(dataDir), 'utf8')) as Partial<RecoveryState>;
    return { ...EMPTY, ...raw, version: 1 };
  } catch {
    return null;
  }
}

/** Written to a temp file and renamed: a crash never leaves half a state file. */
export function writeState(dataDir: string, state: RecoveryState): void {
  const path = statePath(dataDir);
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`);
  renameSync(tmp, path);
}

/** Say that this stop is a clean one. Synchronous: it runs as the process exits. */
export function markCleanExit(dataDir: string, now = new Date()): void {
  try {
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(join(dataDir, CLEAN_EXIT_FILE), `${now.toISOString()}\n`);
  } catch {
    /* the next start then reads this as unclean: worth a quiet list, never a failure */
  }
}

/**
 * Core runs under a file watcher (`tsx watch`, a dev reload) or a launcher that sets ANCILE_WATCHED=1: its stops
 * are the watcher's doing. A packaged or production run is never watched.
 */
export function isWatchedRun(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.ANCILE_WATCHED === '1') return true;
  return env.NODE_ENV !== 'production' && /\btsx\b.*\bwatch\b/.test(env.npm_lifecycle_script ?? '');
}

export interface Session {
  /** The last stop was not a clean one. */
  unclean: boolean;
  noticedAt: string | null;
  dismissed: boolean;
  safeMode: { active: boolean; offered: boolean };
  /** When the previous session was last alive, for "drafts from the last session". */
  previousSeen: string | null;
}

/**
 * Called once, early at start. Reads and removes the marker, so a crash from here on is seen next time.
 * The very first start (no state file yet) is never unclean: nothing was running before.
 */
export function beginSession(dataDir: string, now = new Date(), watched = isWatchedRun()): Session {
  const prior = readState(dataDir);
  const marker = join(dataDir, CLEAN_EXIT_FILE);
  const clean = existsSync(marker);
  try {
    rmSync(marker, { force: true });
  } catch {
    /* a marker that cannot be removed: this start is simply not counted twice */
  }
  const state: RecoveryState = { ...(prior ?? EMPTY), version: 1 };
  // A stop a file watcher or the launcher caused is not a crash (on Windows it cannot even be caught), so a run
  // under a watcher never counts one; only real crashes can offer safe mode.
  const unclean = prior !== null && !clean && !watched;
  const at = now.toISOString();
  if (unclean) {
    state.unclean_starts = [...state.unclean_starts, at].slice(-KEEP_STARTS);
    state.noticed_at = at;
    state.dismissed_at = null;
  }
  const recent = state.unclean_starts.filter((t) => now.getTime() - Date.parse(t) <= CRASH_WINDOW_MS);
  const offered = !state.safe_mode && recent.length >= 2;
  const previousSeen = state.last_seen;
  state.last_seen = at;
  try {
    writeState(dataDir, state);
  } catch (err) {
    log.warn({ err }, 'the recovery state could not be written');
  }
  if (unclean) log.warn({ crashes_in_window: recent.length }, 'the last stop was not a clean one');
  // Under a watcher the next reload can end this process without a word: say now that a stop is expected.
  if (watched) markCleanExit(dataDir, now);
  return {
    unclean,
    noticedAt: state.noticed_at,
    dismissed: state.dismissed_at !== null,
    safeMode: { active: state.safe_mode, offered },
    previousSeen,
  };
}

/**
 * "Dismiss" and "Start normally". When safe mode was on offer, choosing to start normally also forgets the crashes
 * that offered it, so the next start inside the same ten minutes cannot offer it again (PX3).
 */
export function dismissState(dataDir: string, wasOffered: boolean, now = new Date()): void {
  const s = readState(dataDir) ?? { ...EMPTY };
  writeState(dataDir, {
    ...s,
    dismissed_at: now.toISOString(),
    ...(wasOffered && { unclean_starts: [] }),
  });
}

/** The heartbeat: Core was alive at this time. */
export function heartbeat(dataDir: string, now = new Date()): void {
  const s = readState(dataDir);
  if (!s) return;
  try {
    writeState(dataDir, { ...s, last_seen: now.toISOString() });
  } catch {
    /* quiet: the next beat tries again */
  }
}

export function isSafeMode(dataDir: string): boolean {
  return readState(dataDir)?.safe_mode === true;
}

/** Turn safe mode on or off. Turning it off also forgets the crashes that offered it. */
export function setSafeMode(dataDir: string, on: boolean): void {
  const s = readState(dataDir) ?? { ...EMPTY };
  writeState(dataDir, { ...s, safe_mode: on, ...(on ? {} : { unclean_starts: [] }) });
}

/* ---- the answers a crash cut off ---------------------------------------------------- */

interface Part {
  type?: string;
  text?: string;
}
const textChars = (parts: unknown): number =>
  Array.isArray(parts)
    ? (parts as Part[]).reduce((n, p) => n + (p.type === 'text' ? (p.text?.length ?? 0) : 0), 0)
    : 0;
const preview = (parts: unknown): string => {
  const t = Array.isArray(parts)
    ? (parts as Part[])
        .filter((p) => p.type === 'text')
        .map((p) => p.text ?? '')
        .join(' ')
    : '';
  const one = t.replace(/\s+/g, ' ').trim();
  return one.length > 120 ? `${one.slice(0, 119)}…` : one;
};

/**
 * A message still marked streaming whose run is gone (interrupted, failed, cancelled, or never there) was cut
 * off. Keep what arrived (the longer of the message's text and the run's checkpoint), mark it stopped and say
 * when. A run that is queued, running or waiting still owns its message: it is left alone.
 */
export async function settleInterrupted(sql: Sql, now = new Date()): Promise<number> {
  const rows = await sql<
    {
      id: string;
      parts: unknown;
      provenance: { partial_at?: string } | null;
      created_at: Date;
      run_id: string | null;
      cp_parts: unknown;
    }[]
  >`
    select m.id, m.parts, m.provenance, m.created_at, m.run_id, r.checkpoint->'parts' as cp_parts
    from core.messages m
    left join core.runs r on r.id = m.run_id
    where m.status = 'streaming' and m.role = 'assistant' and m.deleted_at is null
      -- a run that just failed or was cancelled still has its own handler to write the message: give it a minute
      and m.created_at < now() - interval '1 minute'
      and (r.id is null or r.status = 'interrupted'
           or (r.status in ('failed', 'cancelled') and r.updated_at < now() - interval '1 minute'))`;
  let n = 0;
  for (const m of rows) {
    const keep = textChars(m.cp_parts) > textChars(m.parts) ? m.cp_parts : m.parts;
    const at = m.provenance?.partial_at ?? m.created_at.toISOString();
    const interrupted = { at, chars: textChars(keep), run_id: m.run_id, noticed_at: now.toISOString() };
    await sql`
      update core.messages set
        status = 'stopped',
        parts = ${sql.json(keep as never)},
        provenance = provenance || ${sql.json({ interrupted } as never)}
      where id = ${m.id} and status = 'streaming'`;
    n += 1;
  }
  if (n)
    log.warn(
      { answers: n },
      'answers that were streaming when Core stopped were kept and marked interrupted',
    );
  return n;
}

/* ---- what to show --------------------------------------------------------------------- */

export interface SnapshotDeps {
  sql: Sql;
  dataDir: string;
  session: Session;
}

/** What GET /system/recovery answers. */
export async function recoverySnapshot(deps: SnapshotDeps): Promise<Recovery> {
  const { sql, session } = deps;
  const state = readState(deps.dataDir);
  const answers = await sql<
    {
      id: string;
      thread_id: string;
      title: string;
      parts: unknown;
      provenance: { interrupted?: { at?: string; seen?: boolean } };
    }[]
  >`
    select m.id, m.thread_id, t.title, m.parts, m.provenance
    from core.messages m join core.threads t on t.id = m.thread_id
    where m.status = 'stopped' and m.deleted_at is null and t.deleted_at is null
      and m.provenance ? 'interrupted' and coalesce((m.provenance->'interrupted'->>'seen')::boolean, false) = false
    order by m.created_at desc limit ${LIST_CAP}`;
  const since = session.previousSeen
    ? new Date(Date.parse(session.previousSeen) - DRAFT_WINDOW_MS)
    : new Date(Date.now() - DRAFT_WINDOW_MS);
  const drafts = session.unclean
    ? await sql<
        {
          thread_id: string;
          parent_id: string;
          title: string;
          content: { text?: string };
          updated_at: Date;
        }[]
      >`
        select d.thread_id, d.parent_id, coalesce(t.title, '') as title, d.content, d.updated_at
        from core.drafts d left join core.threads t on t.id = d.thread_id
        where d.updated_at >= ${since} and (d.content->>'text') <> ''
        order by d.updated_at desc limit ${LIST_CAP}`
    : [];
  const runs = await sql<
    {
      id: string;
      thread_id: string | null;
      title: string | null;
      updated_at: Date;
      interruption: { effects_total?: number } | null;
    }[]
  >`
    select r.id, r.thread_id, t.title, r.updated_at, r.interruption
    from core.runs r left join core.threads t on t.id = r.thread_id
    where r.status = 'interrupted'
    order by r.updated_at desc limit ${LIST_CAP}`;
  return {
    unclean: session.unclean,
    noticed_at: state?.noticed_at ?? session.noticedAt,
    dismissed: state ? state.dismissed_at !== null : session.dismissed,
    answers: answers.map((a) => ({
      message_id: a.id,
      thread_id: a.thread_id,
      thread_title: a.title,
      at: a.provenance.interrupted?.at ?? new Date(0).toISOString(),
      chars: textChars(a.parts),
      preview: preview(a.parts),
    })),
    drafts: drafts.map((d) => ({
      thread_id: d.thread_id,
      parent_id: d.parent_id,
      thread_title: d.title,
      at: d.updated_at.toISOString(),
      preview: (d.content.text ?? '').replace(/\s+/g, ' ').trim().slice(0, 120),
    })),
    runs: runs.map((r) => ({
      run_id: r.id,
      thread_id: r.thread_id,
      thread_title: r.title ?? '',
      at: r.updated_at.toISOString(),
      effects_total: r.interruption?.effects_total ?? 0,
    })),
    safe_mode: { active: state?.safe_mode ?? session.safeMode.active, offered: session.safeMode.offered },
    disk_full: saveHealth.diskFull(),
  };
}

export interface RecoveryRouteDeps extends SnapshotDeps {
  /** The desktop app starts every service again when Core exits with this. */
  managed?: boolean;
  exit?: (code: number) => void;
  restartCode?: number;
  /** The weekly test restore (db/restoreTest.ts). */
  tester?: RestoreTester;
}

/** GET /system/recovery, POST /system/recovery/dismiss, POST /system/safe-mode. */
export function recoveryRoutes(deps: RecoveryRouteDeps) {
  const r = new Hono<AppEnv>();
  r.get('/system/recovery', async (c) => {
    c.header('cache-control', 'no-store');
    return c.json(await recoverySnapshot(deps));
  });
  r.post('/system/recovery/dismiss', async (c) => {
    dismissState(deps.dataDir, deps.session.safeMode.offered);
    // The answers keep their "Interrupted" line in their threads; they just stop being listed.
    await deps.sql`
      update core.messages set provenance = jsonb_set(provenance, '{interrupted,seen}', 'true'::jsonb)
      where status = 'stopped' and provenance ? 'interrupted'`;
    deps.session.dismissed = true;
    deps.session.safeMode.offered = false;
    return c.json({ ok: true });
  });
  r.post('/system/safe-mode', async (c) => {
    const req = await body(c, SafeModeRequest);
    setSafeMode(deps.dataDir, req.on);
    deps.session.safeMode = { active: req.on, offered: false };
    const managed = deps.managed === true;
    // Engines, automations and extensions start or stop with Core: a managed app starts it again now.
    if (managed) {
      const exit = deps.exit ?? ((code: number) => setTimeout(() => process.exit(code), 400).unref());
      exit(deps.restartCode ?? 75);
    }
    return c.json({ safe_mode: req.on, restarting: managed });
  });
  r.get('/system/durability', async (c) => c.json(await checkDurability(deps.sql)));
  const tester = deps.tester;
  if (tester) {
    r.get('/system/backup-test', async (c) => {
      c.header('cache-control', 'no-store');
      return c.json(await tester.status());
    });
    // Starts a test and answers at once; the Settings row polls the status.
    r.post('/system/backup-test', async (c) => {
      void tester.testNow().catch((err: unknown) => log.warn({ err }, 'the test restore could not start'));
      return c.json(await tester.status(), 202);
    });
    r.post('/system/backup-test/cancel', async (c) => {
      tester.cancel();
      return c.json(await tester.status());
    });
  }
  return r;
}
