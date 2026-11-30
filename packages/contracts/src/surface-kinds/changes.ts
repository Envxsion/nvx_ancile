/**
 * ------------------------------------------------------------------
 *  Title    |  Surface kind: changes, what a run changed
 *  Ref      |  roadmap DI1, GU1 (DI3e) · spec DI3 §3, §5.6
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Show what a run changed, to review and keep or undo,
 *           |  without the model ever carrying a diff.
 *  How      |  The model names the run, or names nothing (this run):
 *           |  `{ run?: string }`. Core fills the files, with lines
 *           |  added and removed, from the system the run worked in:
 *           |  its worktree (RP2), or the undo store (LB5) for a run
 *           |  that worked in place, and keeps them true while the
 *           |  surface is on screen. Each file opens to its diff. The
 *           |  actions are those systems' own: Merge, Keep and Discard
 *           |  for a worktree, Undo for changes made in place; each is
 *           |  the system's own route, pressed by the person. A merged
 *           |  or discarded run says so. `ChangesLive` is what Core
 *           |  reads back for the drawn surface.
 *  Note     |  Nothing the model writes reaches a button: the actions
 *           |  are Core's, not the spec's, so a surface made after
 *           |  outside content cannot be steered to act.
 *           |  TODO(phase-6): lowering to A2UI's basic catalogue (XP7).
 * ------------------------------------------------------------------
 */

import { z } from 'zod';
import type { SurfaceKindInfo } from '../surface-catalog';
import { failed, type Obj, type Problems, rename } from './rules';

/** A run id: letters, digits and `_ . : -`. */
export const CHANGES_RUN_ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/;

export const ChangesSpec = z.object({ run: z.string().max(120).optional() }).strict();
export type ChangesSpec = z.infer<typeof ChangesSpec>;

const THIS_RUN = new Set([
  '',
  'this',
  'current',
  'latest',
  'last',
  'self',
  'here',
  'now',
  'this run',
  'current run',
]);

/**
 * A changes call in the words models already use, before the checker runs: `run_id`, `runId` or `id` for the run;
 * "this", "current" or "latest" (or a null) for this run; and a file list, a diff, a summary or a title, which are
 * left out because NVX Ancile reads the files from the run itself and a model never carries them. It only renames,
 * leaves out and says so in `notes`; the run must still be one of this thread's, which Core checks.
 */
export function normaliseChanges(s: Obj, notes: string[]): Obj {
  rename(s, 'run', ['run_id', 'runId', 'id', 'run_ids'], notes);
  if (typeof s.run === 'string') {
    const r = s.run.trim();
    if (THIS_RUN.has(r.toLowerCase())) delete s.run;
    else if (!CHANGES_RUN_ID.test(r)) {
      delete s.run;
      notes.push('run was not a run id: this run');
    } else s.run = r;
  } else if (s.run !== undefined) delete s.run;
  const left = Object.keys(s).filter((k) => k !== 'run');
  if (left.length)
    notes.push(`left out ${left.slice(0, 4).join(', ')}: NVX Ancile reads the files from the run itself`);
  for (const k of left) delete s[k];
  return s;
}

export function checkChanges(spec: ChangesSpec, out: Problems): number {
  if (spec.run !== undefined && !CHANGES_RUN_ID.test(spec.run))
    out.push(
      failed(
        'bad_id',
        'run',
        'run: the id of a run in this thread, or leave it out for this run. Never a file or a diff.',
      ),
    );
  return 1;
}

export const changesText = (spec: ChangesSpec): string =>
  spec.run
    ? `Changes made by run ${spec.run}, as NVX Ancile lists them.`
    : 'The changes this run made, as NVX Ancile lists them.';

export const changesLine = (spec: ChangesSpec, at: string): string =>
  `Changes: ${spec.run ? `run ${spec.run}` : 'this run'}${at}`;

/** The root component and data model `changes` compiles to (A2UI). The live state is bound at `/live`. */
export function changesWire(spec: Record<string, unknown>): {
  root: { component: string; [prop: string]: unknown };
  data: Record<string, unknown>;
} {
  const s = spec as ChangesSpec;
  return {
    root: { component: 'Changes', ...(s.run && { run: s.run }), live: { '@path': '/live' } },
    data: { live: null },
  };
}

/* ------------------------------------------------------------------ what Core reads back for a drawn surface */

export const CHANGE_FILE_STATUS = ['added', 'modified', 'deleted', 'renamed'] as const;
export const ChangesFile = z.object({
  path: z.string(),
  status: z.enum(CHANGE_FILE_STATUS),
  /** Lines added and removed; null for a file git or the store cannot count (binary, too large). */
  additions: z.number().int().nullable(),
  deletions: z.number().int().nullable(),
});
export type ChangesFile = z.infer<typeof ChangesFile>;

/**
 * `working`: the run is still writing (files are added as it goes; nothing can be pressed yet). `ready`: the run is
 * over and its work waits for you. `merged`, `kept`, `discarded`, `undone`: what you did. `nothing`: the run changed
 * no file. `gone`: the record of the run's folder is no longer there.
 */
export const CHANGES_STATES = [
  'working',
  'ready',
  'merged',
  'kept',
  'discarded',
  'undone',
  'nothing',
  'gone',
] as const;

/** The worktree the run worked in, with what its own card offers now. */
export const ChangesWorktree = z.object({
  id: z.string(),
  branch: z.string().nullable(),
  base_branch: z.string().nullable(),
  /** Set when the folder is on another branch than the run started from: Merge asks which. */
  merge_target: z.object({ started_on: z.string(), now_on: z.string().nullable() }).nullable(),
  /** Why Merge cannot be pressed now, in words. */
  merge_blocked: z.string().nullable(),
  /** Files this run changed that something else changed since it started. */
  overlap: z.array(z.string()),
  offers: z.array(z.enum(['merge', 'keep', 'discard'])),
});
export type ChangesWorktree = z.infer<typeof ChangesWorktree>;

export const ChangesLive = z.object({
  surface_id: z.string(),
  run_id: z.string().nullable(),
  rev: z.number().int().nonnegative(),
  mode: z.enum(['worktree', 'in_place', 'none']),
  state: z.enum(CHANGES_STATES),
  files: z.array(ChangesFile),
  files_more: z.number().int().nonnegative(),
  totals: z.object({
    files: z.number().int().nonnegative(),
    additions: z.number().int().nullable(),
    deletions: z.number().int().nullable(),
  }),
  worktree: ChangesWorktree.nullable(),
  /** Changes made in place can be put back (Undo, from the undo store). */
  can_undo: z.boolean(),
  /** What the system says in its own words (what Undo covers, why it is off). */
  note: z.string().nullable(),
});
export type ChangesLive = z.infer<typeof ChangesLive>;

/** One file's diff, as the person opens it. */
export const ChangesDiff = z.object({
  path: z.string(),
  patch: z.string(),
  truncated: z.boolean(),
});
export type ChangesDiff = z.infer<typeof ChangesDiff>;

/** The sentence under the heading, from the live state. */
export function changesSummary(l: Pick<ChangesLive, 'state' | 'totals' | 'mode'>): string {
  const t = l.totals;
  const files = `${t.files} file${t.files === 1 ? '' : 's'} changed`;
  const lines =
    t.additions !== null && t.deletions !== null ? `, ${t.additions} added and ${t.deletions} removed` : '';
  return `${files}${lines}`;
}

export const CHANGES_INFO: SurfaceKindInfo = {
  available: true,
  use: 'changes {run?}: after you changed files, to merge, keep or undo them. Send {} for this run',
  guide: [
    'changes: the files this run changed, with lines added and removed, for the person to review and then merge, keep, discard or undo. Show it after you have changed files in a folder.',
    'Fields: run (optional: the id of a run in this thread; leave it out for this run). Send spec {} for this run. A file list or a diff you write is left out: NVX Ancile reads them from the run’s own folder, and keeps them true.',
    'The buttons are the folder’s own (Merge, Keep, Discard for a separate folder; Undo for changes made in place). You cannot add any.',
    'Refused: when the run changed no file (say so in words), or a run of another thread.',
  ].join('\n'),
  example: { kind: 'changes', spec: {} },
};
