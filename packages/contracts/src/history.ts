/**
 * ------------------------------------------------------------------
 *  Title    |  One history
 *  Ref      |  HI1 · DESIGN.md §4.12 · docs/history.md
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Every object with earlier states shows them the same
 *           |  way: a spine of versions, each naming who made it, a
 *           |  diff against now, and Restore that never destroys. One
 *           |  storage control keeps all of it inside one limit.
 *  How      |  A kind (memory, source, flow, settings, deleted, thread
 *           |  branches, and the planned note, checkpoint and
 *           |  repository file) has a small adapter in Core that answers
 *           |  list, get, diff, restore, keep, delete and size in the
 *           |  shapes below. The Cockpit has one component. GET
 *           |  /history/:kind/:id lists, GET .../:version/diff compares
 *           |  with now, POST .../restore, .../keep, .../repair and
 *           |  DELETE .../:version act. GET /history/storage, PUT
 *           |  /history/limits, GET /history/tidy and POST
 *           |  /history/tidy/run are the storage control.
 *  Note     |  Entries carry words about a change, never its content;
 *           |  the bus topics history.entry.added and history.purged
 *           |  carry ids and counts only. Nothing grants on an author.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';
import { DiffOp } from './knowledge';

/** Days that are always kept, whatever the limit says. */
export const HISTORY_ALWAYS_KEPT_DAYS = 30;
/** The limit before the person chooses one. */
export const HISTORY_LIMIT_DEFAULT_GB = 10;
export const HISTORY_LIMIT_MIN_GB = 0.5;
export const HISTORY_LIMIT_MAX_GB = 1000;
/** History is "near" its limit from here. */
export const HISTORY_NEAR_FRACTION = 0.85;
/** A forecast is shown only when the limit is under this many weeks away. */
export const HISTORY_FORECAST_MAX_WEEKS = 8;

/** The words under the limit (HI1 section 4). */
export const HISTORY_ALWAYS_KEPT_LINE = `Always kept: anything cited, anything you keep forever, and the last ${HISTORY_ALWAYS_KEPT_DAYS} days.`;

/* ---- kinds ------------------------------------------------------------------ */

export const HISTORY_KINDS = [
  'deleted',
  'source',
  'memory',
  'flow',
  'settings',
  'thread',
  'note',
  'checkpoint',
  'repo_file',
] as const;
export const HistoryKind = z.enum(HISTORY_KINDS);
export type HistoryKind = z.infer<typeof HistoryKind>;

/** What a kind is called, and whether it is built or waits on another row. */
export const HISTORY_KIND_INFO: Record<HistoryKind, { label: string; part: string; planned: string | null }> =
  {
    deleted: { label: 'Recently deleted', part: 'Recently deleted', planned: null },
    source: { label: 'Source', part: 'Earlier source versions', planned: null },
    memory: { label: 'Memory file', part: 'Memory history', planned: null },
    flow: { label: 'Flow', part: 'Flow versions', planned: null },
    settings: { label: 'Settings', part: 'Settings changes', planned: null },
    thread: { label: 'Thread', part: 'Thread branches', planned: null },
    // TODO(phase-5): NK1 notes in git plug in here: list the note's commits through the same adapter.
    note: { label: 'Note', part: 'Note history', planned: 'NK1' },
    // LB5: Undo's checkpoints, per folder, in a shadow git store (services/core/src/undo/historyAdapter.ts).
    checkpoint: { label: 'Undo checkpoints', part: 'Undo checkpoints', planned: null },
    // TODO(phase-5): RP1 file history in a repository plugs in here.
    repo_file: { label: 'Repository file', part: 'Repository file history', planned: 'RP1' },
  };

/** Kinds a tidy-up may remove from. Git history and settings changes are small and are never removed. */
export const HISTORY_TIDY_KINDS: readonly HistoryKind[] = ['deleted', 'source'];

/* ---- who, what, marks -------------------------------------------------------- */

export const HISTORY_AUTHOR_KINDS = ['you', 'agent', 'extension', 'automatic', 'device', 'unknown'] as const;

/** Who made a version. `unknown`: made before authorship was recorded ("Before authorship was recorded"). */
export const HistoryAuthor = z.object({
  kind: z.enum(HISTORY_AUTHOR_KINDS),
  /** The agent, extension, rule or device, in words. */
  name: z.string().max(120).optional(),
  /** The run an agent made it in. */
  run: z.string().max(120).optional(),
  model: z.string().max(120).optional(),
});
export type HistoryAuthor = z.infer<typeof HistoryAuthor>;

export const HISTORY_MARKS = ['current', 'cited', 'kept', 'restored', 'lost'] as const;
export const HistoryMark = z.enum(HISTORY_MARKS);
export type HistoryMark = z.infer<typeof HistoryMark>;

export const HISTORY_ACTIONS = ['restore', 'branch', 'compare', 'keep', 'copy', 'delete'] as const;
export const HistoryAction = z.enum(HISTORY_ACTIONS);
export type HistoryAction = z.infer<typeof HistoryAction>;

export const HistoryEntry = z.object({
  kind: HistoryKind,
  object_id: z.string(),
  version_id: z.string(),
  at: z.string(),
  author: HistoryAuthor,
  /** One line worked out locally from the change: "3 paragraphs added, 1 removed". */
  summary: z.string(),
  /** Space this version holds; null when it cannot be told. */
  size_bytes: z.number().int().nonnegative().nullable(),
  marks: z.array(HistoryMark),
  /** The content is there. `missing`: shown as "This version's content is missing" with Repair. */
  content: z.enum(['ok', 'missing']),
  restorable: z.boolean(),
  /** Why not, in words, when `restorable` is false. */
  restorable_reason: z.string().nullable(),
  /** Why Delete this version is refused (cited, kept, the current one); null when it may be deleted. */
  delete_refused: z.string().nullable(),
  /** Which actions this kind offers on this entry. */
  actions: z.array(HistoryAction),
  /** ancile://history/<kind>/<id>/<version> */
  link: z.string(),
});
export type HistoryEntry = z.infer<typeof HistoryEntry>;

/** GET /history/:kind/:id */
export const HistoryList = z.object({
  kind: HistoryKind,
  object_id: z.string(),
  /** Newest first. */
  items: z.array(HistoryEntry),
  /** The kind is not built yet (its row), so the list is empty and says why. */
  planned: z.string().nullable(),
  /** The part that could not be read now (Knowledge is down): the list may be short. */
  unavailable: z.boolean(),
});
export type HistoryList = z.infer<typeof HistoryList>;

/** GET /history/:kind/:id/:version/diff : this version against now, in the kind's own form. */
export const HistoryDiff = z.object({
  /** words: runs that stayed, were added, were removed. patch: a unified diff. structural: setting by setting. */
  form: z.enum(['words', 'patch', 'structural', 'none']),
  words: z.array(DiffOp).optional(),
  patch: z.string().optional(),
  rows: z
    .array(
      z.object({
        label: z.string(),
        from: z.string().nullable(),
        to: z.string().nullable(),
      }),
    )
    .optional(),
  /** Said when there is nothing to draw ("Same as now", "Too long to compare here"). */
  note: z.string().nullable(),
  missing: z.boolean(),
});
export type HistoryDiff = z.infer<typeof HistoryDiff>;

/* ---- actions ------------------------------------------------------------------ */

/** POST /history/:kind/:id/:version/restore */
export const HistoryRestoreRequest = z
  .object({
    /**
     * The version the window last saw as current. When the object has changed since, the restore does
     * not write: it answers `merge` with both sides, so a newer change is never overwritten blind.
     */
    against: z.string().max(200).optional(),
  })
  .strict();
export type HistoryRestoreRequest = z.infer<typeof HistoryRestoreRequest>;

export const HistoryRestoreResult = z.object({
  /** restored: a new version now equals the old one. merge: a newer change exists; nothing was written. waiting: the lab holds the file. */
  outcome: z.enum(['restored', 'merge', 'waiting']),
  /** The new version, when restored. */
  entry: HistoryEntry.nullable(),
  /** Restoring is undone by restoring this version (every restore is a new version, so it can be undone). */
  undo: z.object({ version_id: z.string() }).nullable(),
  /** For `merge`: both sides, for the merge view (NB3). */
  merge: z.object({ current: z.string(), restored: z.string() }).nullable(),
  message: z.string(),
});
export type HistoryRestoreResult = z.infer<typeof HistoryRestoreResult>;

/** POST /history/:kind/:id/:version/keep */
export const HistoryKeepRequest = z.object({ keep: z.boolean() }).strict();
export type HistoryKeepRequest = z.infer<typeof HistoryKeepRequest>;

export const HistoryKeepResult = z.object({ kept: z.boolean() });
export type HistoryKeepResult = z.infer<typeof HistoryKeepResult>;

/** POST /history/:kind/:id/:version/repair */
export const HistoryRepairResult = z.object({
  /** refetched (a web source), rederived (an embedding), lost (marked lost; the entry stays). */
  outcome: z.enum(['refetched', 'rederived', 'lost']),
  message: z.string(),
});
export type HistoryRepairResult = z.infer<typeof HistoryRepairResult>;

/** DELETE /history/:kind/:id/:version needs the confirm. */
export const HistoryDeleteRequest = z.object({ confirm: z.boolean() }).strict();
export type HistoryDeleteRequest = z.infer<typeof HistoryDeleteRequest>;

export const HistoryDeleteResult = z.object({
  deleted: z.boolean(),
  freed_bytes: z.number().int().nonnegative(),
});
export type HistoryDeleteResult = z.infer<typeof HistoryDeleteResult>;

/* ---- one storage control ---------------------------------------------------------- */

/** "Keep history up to N GB", and the per-kind limits behind "Set limits per kind". */
export const HistoryLimits = z
  .object({
    /** null: no limit. */
    keep_gb: z.number().min(HISTORY_LIMIT_MIN_GB).max(HISTORY_LIMIT_MAX_GB).nullable(),
    /** Optional limit per kind; a missing kind has none of its own. */
    per_kind: z
      .partialRecord(HistoryKind, z.number().min(HISTORY_LIMIT_MIN_GB).max(HISTORY_LIMIT_MAX_GB).nullable())
      .default({}),
  })
  .strict();
export type HistoryLimits = z.infer<typeof HistoryLimits>;

export const DEFAULT_HISTORY_LIMITS: HistoryLimits = { keep_gb: HISTORY_LIMIT_DEFAULT_GB, per_kind: {} };

export const HistoryPart = z.object({
  kind: HistoryKind,
  label: z.string(),
  /** Bytes; null when it could not be read now. */
  bytes: z.number().int().nonnegative().nullable(),
  /** Versions or items it holds; null when not known. */
  count: z.number().int().nonnegative().nullable(),
  /** The kind is not built yet. */
  planned: z.string().nullable(),
});
export type HistoryPart = z.infer<typeof HistoryPart>;

/** GET /history/storage */
export const HistoryStorageReport = z.object({
  limits: HistoryLimits,
  used_bytes: z.number().int().nonnegative(),
  limit_bytes: z.number().int().nonnegative().nullable(),
  parts: z.array(HistoryPart),
  /** Bytes the tidy-up may not touch whatever the limit says (cited, kept, within 30 days). */
  always_kept_bytes: z.number().int().nonnegative(),
  state: z.enum(['under', 'near', 'over']),
  /** Weeks until the limit at the rate of the last weeks; shown only when under HISTORY_FORECAST_MAX_WEEKS. */
  forecast_weeks: z.number().nullable(),
  /** The disk itself is out of room: history has stopped growing and keeps everything it has. */
  disk_full: z.boolean(),
  /** `ok`, `down` or `unsupported` (an older knowledge service). */
  knowledge: z.enum(['ok', 'down', 'unsupported']),
  always_kept: z.string(),
});
export type HistoryStorageReport = z.infer<typeof HistoryStorageReport>;

/** PUT /history/limits */
export const SetHistoryLimitsRequest = z.object({ limits: HistoryLimits }).strict();
export type SetHistoryLimitsRequest = z.infer<typeof SetHistoryLimitsRequest>;

/** One part of a tidy-up plan. */
export const HistoryTidyPart = z.object({
  kind: HistoryKind,
  count: z.number().int().nonnegative(),
  bytes: z.number().int().nonnegative(),
});
export type HistoryTidyPart = z.infer<typeof HistoryTidyPart>;

/** GET /history/tidy : what would be removed, before anything is. */
export const HistoryTidyPlan = z.object({
  parts: z.array(HistoryTidyPart),
  count: z.number().int().nonnegative(),
  bytes: z.number().int().nonnegative(),
  /** "Would remove 214 earlier versions, oldest first (2.1 GB). None is cited or kept." */
  summary: z.string(),
  /** A purge that began and has not finished (a crash): Run now resumes it. */
  resuming: z.boolean(),
  /** The part that could not be planned now. */
  unknown: z.array(HistoryKind),
});
export type HistoryTidyPlan = z.infer<typeof HistoryTidyPlan>;

/** POST /history/tidy/run needs the confirm. */
export const HistoryTidyRunRequest = z.object({ confirm: z.boolean() }).strict();
export type HistoryTidyRunRequest = z.infer<typeof HistoryTidyRunRequest>;

export const HistoryTidyRunResult = z.object({
  removed: z.number().int().nonnegative(),
  freed_bytes: z.number().int().nonnegative(),
  /** What went, in the changes list's words. */
  record: z.string(),
  /** The run picked up a purge that had stopped halfway. */
  resumed: z.boolean(),
});
export type HistoryTidyRunResult = z.infer<typeof HistoryTidyRunResult>;

/* ---- deep links ------------------------------------------------------------------ */

export const HISTORY_LINK_PREFIX = 'ancile://history/';

/** ancile://history/<kind>/<id>/<version>, each part encoded so a path or sha cannot break it. */
export function historyLink(kind: HistoryKind, objectId: string, versionId: string): string {
  return `${HISTORY_LINK_PREFIX}${kind}/${encodeURIComponent(objectId)}/${encodeURIComponent(versionId)}`;
}

/** The parts of a history link, or null when it is not one. */
export function parseHistoryLink(
  link: string,
): { kind: HistoryKind; object_id: string; version_id: string } | null {
  if (!link.startsWith(HISTORY_LINK_PREFIX)) return null;
  const parts = link.slice(HISTORY_LINK_PREFIX.length).split('/');
  if (parts.length !== 3) return null;
  const kind = HistoryKind.safeParse(parts[0]);
  if (!kind.success) return null;
  try {
    const object_id = decodeURIComponent(parts[1] as string);
    const version_id = decodeURIComponent(parts[2] as string);
    if (!object_id || !version_id) return null;
    return { kind: kind.data, object_id, version_id };
  } catch {
    return null;
  }
}

/* ---- words ------------------------------------------------------------------------ */

/** "you", "Inbox tidy (agent)", "Before authorship was recorded". */
export function authorWords(a: HistoryAuthor): string {
  switch (a.kind) {
    case 'you':
      return 'You';
    case 'agent':
      return a.name ? `${a.name} (agent)` : 'An agent';
    case 'extension':
      return a.name ? `${a.name} (extension)` : 'An extension';
    case 'device':
      return a.name ? `Another device (${a.name})` : 'Another device';
    case 'automatic':
      return a.name ?? 'Automatic';
    case 'unknown':
      return 'Before authorship was recorded';
  }
}

/** Map an IB1 principal string (person, agent:run, extension:x@v, automation:x, service:x) to an author. */
export function authorOfPrincipal(
  principal: string | null | undefined,
  extra: { run?: string | null | undefined; model?: string | null | undefined } = {},
): HistoryAuthor {
  const base = (a: HistoryAuthor): HistoryAuthor => ({
    ...a,
    ...(extra.run ? { run: extra.run } : {}),
    ...(extra.model ? { model: extra.model } : {}),
  });
  if (!principal) return { kind: 'unknown' };
  if (principal === 'person') return { kind: 'you' };
  if (principal.startsWith('agent:')) return base({ kind: 'agent', name: principal.slice(6).slice(0, 120) });
  if (principal.startsWith('extension:'))
    return base({ kind: 'extension', name: principal.slice(10).split('@')[0] ?? 'extension' });
  if (principal.startsWith('automation:')) return { kind: 'automatic', name: principal.slice(11) };
  if (principal.startsWith('service:')) return { kind: 'automatic', name: principal.slice(8) };
  return { kind: 'unknown' };
}

/** The tidy-up line, in the plan's own words. */
export function tidySummary(parts: HistoryTidyPart[], bytesLabel: (n: number) => string): string {
  const live = parts.filter((p) => p.count > 0);
  if (live.length === 0) return 'Nothing to remove. History is within its limit.';
  const words = live.map((p) => {
    const noun =
      p.kind === 'source'
        ? p.count === 1
          ? 'earlier version'
          : 'earlier versions'
        : p.count === 1
          ? 'deleted item'
          : 'deleted items';
    return `${p.count} ${noun}`;
  });
  const bytes = live.reduce((n, p) => n + p.bytes, 0);
  return `Would remove ${words.join(' and ')}, oldest first (${bytesLabel(bytes)}). None is cited or kept.`;
}
