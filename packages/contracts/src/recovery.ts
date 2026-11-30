/**
 * ------------------------------------------------------------------
 *  Title    |  Crash safety: what was recovered, safe mode, tested restores
 *  Ref      |  0.2.0 row DR1 · docs/api.md
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  The shapes behind "What was recovered" (answers cut off
 *           |  by a crash, drafts, interrupted runs), the offer of safe
 *           |  mode after two crashes, the scheduled test restore of a
 *           |  backup, and the Postgres durability check.
 *  How      |  Zod schemas only. Core writes them (system/recovery.ts,
 *           |  db/restoreTest.ts, db/durability.ts), the Cockpit reads
 *           |  them. Words people read come from Core.
 *  Note     |  Nothing here carries message text beyond a short
 *           |  preview, and nothing here leaves the computer.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';

/** An answer that was streaming when Ancile stopped: what arrived is kept. */
export const RecoveredAnswer = z.object({
  message_id: z.string(),
  thread_id: z.string(),
  thread_title: z.string(),
  /** When the last of it was saved (ISO); the answer reads "Interrupted at 4:12 pm". */
  at: z.string(),
  chars: z.number().int().nonnegative(),
  /** The first words, so the list says which answer it is. Never more than 120 characters. */
  preview: z.string().max(120),
});
export type RecoveredAnswer = z.infer<typeof RecoveredAnswer>;

/** A draft Core holds that was written in the last session. */
export const RecoveredDraft = z.object({
  thread_id: z.string(),
  parent_id: z.string(),
  thread_title: z.string(),
  at: z.string(),
  preview: z.string().max(120),
});
export type RecoveredDraft = z.infer<typeof RecoveredDraft>;

/** A run that was cut off and waits for you (RL8). */
export const RecoveredRun = z.object({
  run_id: z.string(),
  thread_id: z.string().nullable(),
  thread_title: z.string(),
  at: z.string(),
  /** How many things it had already done (its effects). */
  effects_total: z.number().int().nonnegative(),
});
export type RecoveredRun = z.infer<typeof RecoveredRun>;

export const SafeModeState = z.object({
  /** Safe mode is on now: engines, automations, extensions and custom CSS are off. */
  active: z.boolean(),
  /** Ancile stopped unexpectedly twice within ten minutes: offer it. */
  offered: z.boolean(),
});
export type SafeModeState = z.infer<typeof SafeModeState>;

/** GET /system/recovery */
export const Recovery = z.object({
  /** The last stop was not a clean one. */
  unclean: z.boolean(),
  /** When this start noticed it (ISO), or null. */
  noticed_at: z.string().nullable(),
  /** True once dismissed: the strip stays away. */
  dismissed: z.boolean(),
  answers: z.array(RecoveredAnswer),
  drafts: z.array(RecoveredDraft),
  runs: z.array(RecoveredRun),
  safe_mode: SafeModeState,
  /** The disk was full when Ancile last tried to save: writes are paused, nothing is half written. */
  disk_full: z.boolean().default(false),
});
export type Recovery = z.infer<typeof Recovery>;

export const SafeModeRequest = z.object({ on: z.boolean() }).strict();
export type SafeModeRequest = z.infer<typeof SafeModeRequest>;

/* ---- A backup is proved by restoring it ----------------------------------------- */

export const RestoreCheck = z.object({
  /** "Rows match the backup's list", "A sample read", "Schema version". */
  name: z.string(),
  ok: z.boolean(),
  detail: z.string(),
});
export type RestoreCheck = z.infer<typeof RestoreCheck>;

/** The result of one test restore. */
export const RestoreTest = z.object({
  at: z.string(),
  backup: z.string(),
  state: z.enum(['passed', 'failed']),
  took_ms: z.number().int().nonnegative(),
  checks: z.array(RestoreCheck),
  /** Why it failed, and what to do, when it did. */
  failure: z.object({ title: z.string(), hint: z.string() }).nullable(),
});
export type RestoreTest = z.infer<typeof RestoreTest>;

/** GET /system/backup-test */
export const RestoreTestStatus = z.object({
  last: RestoreTest.nullable(),
  running: z.boolean(),
  /** Why a test is waiting: low memory or disk. Null when nothing holds it. */
  paused: z.string().nullable(),
  /** The newest backup, so "never tested" can say what would be tested. */
  newest_backup: z.object({ name: z.string(), created_at: z.string() }).nullable(),
  /** When the next scheduled test is due (ISO), or null when there is no backup yet. */
  next_due: z.string().nullable(),
});
export type RestoreTestStatus = z.infer<typeof RestoreTestStatus>;

/* ---- Postgres writes are durable ------------------------------------------------ */

export const DURABILITY_SETTINGS = ['synchronous_commit', 'fsync', 'full_page_writes'] as const;

export const Durability = z.object({
  ok: z.boolean(),
  settings: z.array(z.object({ name: z.string(), value: z.string(), ok: z.boolean() })),
});
export type Durability = z.infer<typeof Durability>;
