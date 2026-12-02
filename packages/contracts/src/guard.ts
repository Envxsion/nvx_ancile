/**
 * ------------------------------------------------------------------
 *  Title    |  This computer's guards: memory, disk and strays
 *  Ref      |  DESIGN.md §7.4 (compute) · 0.2.0 row C2 · Cloudroom
 *           |  study §2.4 and §5.1 (the first, local part of Kite)
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  The numbers and shapes of the guards that keep NVX
 *           |  Ancile from tipping this computer over: the memory
 *           |  and disk lines, the levels they give, what is waiting
 *           |  because of them, and the processes Ancile started and
 *           |  lost track of.
 *  How      |  Lines are numbers here, and the person's own choices
 *           |  live in Settings › This computer › Memory and disk
 *           |  (advanced.* prefs). A level ends only after the free
 *           |  amount climbs a margin above its line, so a reading
 *           |  that hovers cannot flap.
 *  Note     |  Pure: no I/O. Core's guard/ reads the computer and
 *           |  asks these functions what the reading means.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';

export const GB = 1024 ** 3;

/** What can wait when the computer is short, and what asks first. Strings are ids, never prose. */
export const GuardWorkKind = z.enum([
  'engine_session',
  'automation',
  'knowledge_ingest',
  'memory_learning',
  'decision_task',
  'backup',
  'download',
  'source',
]);
export type GuardWorkKind = z.infer<typeof GuardWorkKind>;

/** Words for the status bar and the ledger: "2 background jobs waiting". */
export const WORK_WORDS: Record<GuardWorkKind, string> = {
  engine_session: 'engine session',
  automation: 'automation',
  knowledge_ingest: 'source being read',
  memory_learning: 'memory learning',
  decision_task: 'background decision',
  backup: 'backup',
  download: 'download',
  source: 'new source',
};

/* ---- memory ------------------------------------------------------------------------- */

export const MemoryLevel = z.enum(['ok', 'low', 'critical', 'unknown']);
export type MemoryLevel = z.infer<typeof MemoryLevel>;

/** Low is below 15% of total or the low line in GB, whichever is lower; critical below 8% or its line. */
export const MEMORY_LOW_PERCENT = 0.15;
export const MEMORY_CRITICAL_PERCENT = 0.08;
export const MEMORY_DEFAULT_LOW_GB = 3;
export const MEMORY_DEFAULT_CRITICAL_GB = 1.5;
/** A level ends only this far above its line. */
export const MEMORY_HYSTERESIS_BYTES = 1 * GB;
/** How often available memory is read. */
export const GUARD_SAMPLE_MS = 10_000;

export interface MemoryLines {
  /** Bytes: below this is low. */
  low: number;
  /** Bytes: below this is critical. */
  critical: number;
}

export function memoryLines(
  totalBytes: number,
  prefs: { lowGb?: number; criticalGb?: number } = {},
): MemoryLines {
  const lowGb = prefs.lowGb ?? MEMORY_DEFAULT_LOW_GB;
  const critGb = prefs.criticalGb ?? MEMORY_DEFAULT_CRITICAL_GB;
  const low = Math.min(totalBytes * MEMORY_LOW_PERCENT, lowGb * GB);
  // Critical can never sit above low, whatever was chosen.
  const critical = Math.min(totalBytes * MEMORY_CRITICAL_PERCENT, critGb * GB, low);
  return { low, critical };
}

/**
 * The level for a reading, given the level before it (for hysteresis). A level ends only once free memory is
 * above its line by the margin; `unknown` (no reading) holds the previous level and never raises one.
 */
export function memoryLevel(
  freeBytes: number | null,
  lines: MemoryLines,
  previous: MemoryLevel = 'ok',
  margin: number = MEMORY_HYSTERESIS_BYTES,
): MemoryLevel {
  if (freeBytes === null || !Number.isFinite(freeBytes)) return previous === 'unknown' ? 'ok' : previous;
  if (freeBytes < lines.critical) return 'critical';
  if (previous === 'critical' && freeBytes < lines.critical + margin) return 'critical';
  if (freeBytes < lines.low) return 'low';
  if ((previous === 'low' || previous === 'critical') && freeBytes < lines.low + margin) return 'low';
  return 'ok';
}

/* ---- disk --------------------------------------------------------------------------- */

export const DiskLevel = z.enum(['ok', 'warn', 'paused', 'unknown']);
export type DiskLevel = z.infer<typeof DiskLevel>;

export const DISK_DEFAULT_WARN_GB = 5;
export const DISK_DEFAULT_PAUSE_GB = 2;
/** The warning ends above warn + this (5 GB warns, 6 GB ends it); a pause ends 0.5 GB above its line. */
export const DISK_WARN_MARGIN_BYTES = 1 * GB;
export const DISK_PAUSE_MARGIN_BYTES = 0.5 * GB;

export interface DiskLines {
  warn: number;
  pause: number;
}

export function diskLines(prefs: { warnGb?: number; pauseGb?: number } = {}): DiskLines {
  const warn = (prefs.warnGb ?? DISK_DEFAULT_WARN_GB) * GB;
  return { warn, pause: Math.min((prefs.pauseGb ?? DISK_DEFAULT_PAUSE_GB) * GB, warn) };
}

export function diskLevel(freeBytes: number | null, lines: DiskLines, previous: DiskLevel = 'ok'): DiskLevel {
  if (freeBytes === null || !Number.isFinite(freeBytes)) return previous === 'unknown' ? 'ok' : previous;
  if (freeBytes < lines.pause) return 'paused';
  if (previous === 'paused' && freeBytes < lines.pause + DISK_PAUSE_MARGIN_BYTES) return 'paused';
  if (freeBytes < lines.warn) return 'warn';
  if ((previous === 'warn' || previous === 'paused') && freeBytes < lines.warn + DISK_WARN_MARGIN_BYTES)
    return 'warn';
  return 'ok';
}

/* ---- strays ------------------------------------------------------------------------- */

/** Still running after its owner ended, or burning more than half a CPU for a minute while nothing works. */
export const StrayReason = z.enum(['owner_ended', 'idle_burn']);
export type StrayReason = z.infer<typeof StrayReason>;

export const Stray = z.object({
  /** An id Core made for it; the only thing Stop accepts. */
  id: z.string(),
  /** The program's name, never its arguments (they may hold paths or tokens). */
  name: z.string(),
  pid: z.number().int(),
  reason: StrayReason,
  /** What started it, in words: "A terminal", "Claude Code session". */
  owner: z.string(),
  since: z.string(),
  /** Share of one CPU it used over the last minute, when known. */
  cpu_percent: z.number().nullable(),
});
export type Stray = z.infer<typeof Stray>;

/** Half a CPU, for a minute. */
export const IDLE_BURN_CPU_FRACTION = 0.5;
export const IDLE_BURN_WINDOW_MS = 60_000;

/* ---- the state a screen reads ------------------------------------------------------- */

export const GuardWaiting = z.object({
  kind: GuardWorkKind,
  /** A short label for the item ("Memory backup", "Thread: Weekly review"); never content. */
  label: z.string(),
  since: z.string(),
  resource: z.enum(['memory', 'disk']),
});
export type GuardWaiting = z.infer<typeof GuardWaiting>;

export const GuardDisk = z.object({
  /** "C:" on Windows, the folder elsewhere. */
  drive: z.string(),
  /** What it holds: "Your data" or "The database". */
  holds: z.string(),
  free_bytes: z.number().nullable(),
  level: DiskLevel,
});
export type GuardDisk = z.infer<typeof GuardDisk>;

export const GuardState = z.object({
  /** Off in Settings: nothing waits, nothing closes early, nothing is shown. */
  enabled: z.boolean(),
  at: z.string(),
  memory: z.object({
    level: MemoryLevel,
    free_bytes: z.number().nullable(),
    total_bytes: z.number().nullable(),
    low_line_bytes: z.number(),
    critical_line_bytes: z.number(),
  }),
  /** Used share of all CPUs, 0 to 100, or null before the second reading or when unreadable. */
  cpu_percent: z.number().nullable(),
  disks: z.array(GuardDisk),
  disk_level: DiskLevel,
  disk_lines: z.object({ warn_bytes: z.number(), pause_bytes: z.number() }),
  waiting: z.array(GuardWaiting),
  strays: z.array(Stray),
  /** While set, a turn you start yourself skips the question at critical memory. */
  start_anyway_until: z.string().nullable(),
});
export type GuardState = z.infer<typeof GuardState>;

export const GuardStopStraysRequest = z.object({
  /** Stray ids from GuardState; absent: every stray listed now. */
  ids: z.array(z.string()).max(100).optional(),
});
export type GuardStopStraysRequest = z.infer<typeof GuardStopStraysRequest>;

export const GuardStopStraysResult = z.object({
  stopped: z.number().int(),
  /** Ids that were not (or no longer) strays Ancile started; nothing was done to them. */
  refused: z.array(z.string()),
});
export type GuardStopStraysResult = z.infer<typeof GuardStopStraysResult>;

/** One line of the guard's ledger (core.guard_events). */
export const GuardEvent = z.object({
  id: z.string(),
  at: z.string(),
  resource: z.enum(['memory', 'disk', 'strays', 'lab', 'session']),
  kind: z.enum([
    'level',
    'wait',
    'resume',
    'closed_early',
    'stray_stopped',
    'started_anyway',
    // The lab's engine took an answer to a request that Core never sent, or answered differently (label: the reply).
    'foreign_answer',
    // A model call carried the lab's key but named no lab session Core is following, and was refused.
    'unmatched_call',
    // A browser was paired (label: its name), or taken off the list (label: its name).
    'paired',
    'unpaired',
    // A cookie made the old way, from the install key, was sent and refused. The count is how many came in the minute.
    'old_cookie',
  ]),
  /** The level reached, for kind "level". */
  level: z.string().nullable(),
  label: z.string().nullable(),
  count: z.number().int().nullable(),
});
export type GuardEvent = z.infer<typeof GuardEvent>;

/** "Low memory: 2 background jobs waiting", "Disk almost full (C:)", "3 stray processes", or null when nothing is wrong. */
export function guardLine(s: GuardState): { text: string; kind: 'memory' | 'disk' | 'strays' } | null {
  if (!s.enabled) return null;
  const memWaiting = s.waiting.filter((w) => w.resource === 'memory').length;
  if (s.memory.level === 'critical') return { text: 'Very low memory', kind: 'memory' };
  if (s.memory.level === 'low')
    return {
      text: memWaiting
        ? `Low memory: ${memWaiting} background ${memWaiting === 1 ? 'job' : 'jobs'} waiting`
        : 'Low memory',
      kind: 'memory',
    };
  if (s.disk_level === 'warn' || s.disk_level === 'paused') {
    const worst = [...s.disks].sort((a, b) => (a.free_bytes ?? Infinity) - (b.free_bytes ?? Infinity))[0];
    return { text: `Disk almost full (${worst?.drive ?? 'data'})`, kind: 'disk' };
  }
  if (s.strays.length)
    return {
      text: `${s.strays.length} stray ${s.strays.length === 1 ? 'process' : 'processes'}`,
      kind: 'strays',
    };
  return null;
}
