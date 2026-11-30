/**
 * ------------------------------------------------------------------
 *  Title    |  Undo: requests and answers
 *  Ref      |  spec LB5 · docs/api.md (Undo)
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  What the Cockpit sends to undo a step, a run or
 *           |  everything since a message, to redo, and what comes
 *           |  back: the files an undo touches (with those changed
 *           |  since, listed for a choice), the project's git refs, and
 *           |  the "What Undo covers" line of a run.
 *  How      |  Every undo is a plan first (`preview: true`), then the
 *           |  same call without it. A file changed since is kept unless
 *           |  `choices` says `take`. Undo is the paired window's own
 *           |  action: a script with the install key is refused.
 *  Note     |  One storage meter for what the stores use is added to
 *           |  the History storage report (HistoryStorageReport).
 * ------------------------------------------------------------------
 */

import { z } from 'zod';

export const UndoChoice = z.enum(['keep', 'take']);
export type UndoChoice = z.infer<typeof UndoChoice>;

/** Body of POST /runs/:id/undo, /messages/:id/undo-to and /undo/:id/redo. */
export const UndoRequest = z
  .object({
    /** `run`: everything the run did (the default). `step`: one step. `after`: every step after one. */
    scope: z.enum(['run', 'step', 'after']).default('run'),
    /** The step's call id, for `step` and `after`. */
    call: z.string().min(1).max(200).optional(),
    /** Only these paths (one file of a run). */
    only: z.array(z.string().min(1).max(1_000)).max(500).optional(),
    /** Say what would happen; change nothing. */
    preview: z.boolean().default(false),
    /** Per file changed since: keep mine (the default) or take the undo. */
    choices: z.record(z.string(), UndoChoice).default({}),
    /** Put the project's own git refs back too (after the files). */
    refs: z.boolean().default(false),
    folder_id: z.string().min(1).max(64).optional(),
  })
  .strict();
export type UndoRequest = z.infer<typeof UndoRequest>;

export const UndoFile = z.object({
  path: z.string(),
  action: z.enum(['put_back', 'remove', 'keep']),
  folder_id: z.string(),
  /** Set when the file differs from what the run left: the person (`outside`) or another run (`run`, `later`). */
  conflict: z.object({ cause: z.enum(['outside', 'run', 'later']), by: z.string().optional() }).optional(),
});
export type UndoFile = z.infer<typeof UndoFile>;

export const RefChange = z.object({
  kind: z.enum(['moved', 'created', 'deleted', 'switched']),
  name: z.string(),
  from: z.string().nullable(),
  to: z.string().nullable(),
  commits: z.number().optional(),
  pushed: z.number().optional(),
});
export type RefChange = z.infer<typeof RefChange>;

export const UndoOutcome = z.object({
  run_id: z.string().nullable(),
  state: z.enum(['preview', 'done', 'nothing']),
  /** True when something was put back (the old lab reply). */
  undone: z.boolean(),
  undo_id: z.string().nullable(),
  files: z.array(UndoFile),
  counts: z.object({
    put_back: z.number(),
    removed: z.number(),
    kept: z.number(),
    failed: z.number(),
    already: z.number(),
  }),
  failed: z.array(z.object({ path: z.string(), reason: z.string() })),
  too_large: z.array(z.string()),
  refs: z
    .object({
      changes: z.array(RefChange),
      not_undone: z.array(z.string()),
      blocked: z.string().nullable(),
      applied: z.boolean(),
    })
    .nullable(),
  /** Redo is available for `undo_id`. */
  redo: z.boolean(),
});
export type UndoOutcome = z.infer<typeof UndoOutcome>;

/** GET /runs/:id/undo: what Undo covers for a run, and what it can do now. */
export const RunUndo = z.object({
  run_id: z.string(),
  enabled: z.boolean(),
  /** Why Undo is not recording: git is missing, or the disk is nearly full. */
  off: z.enum(['git', 'disk']).nullable(),
  /** "3 files put back. Not undone: 1 push, npm install (node_modules)." */
  line: z.string(),
  not_undone: z.array(z.string()),
  files: z.object({ put_back: z.number(), removed: z.number() }),
  folders: z.array(
    z.object({
      id: z.string(),
      path: z.string(),
      steps: z.array(z.object({ call: z.string(), tool: z.string(), files: z.number() })),
    }),
  ),
  undone: z.object({ undo_id: z.string(), at: z.number(), redone: z.boolean() }).nullable(),
});
export type RunUndo = z.infer<typeof RunUndo>;

/** GET /undo/status: the stores' disk use, per folder, and whether Undo is on. */
export const UndoStatus = z.object({
  enabled: z.boolean(),
  off: z.enum(['git']).nullable(),
  total_bytes: z.number(),
  folders: z.array(
    z.object({
      id: z.string(),
      path: z.string(),
      bytes: z.number(),
      checkpoints: z.number(),
    }),
  ),
});
export type UndoStatus = z.infer<typeof UndoStatus>;

/** One checkpoint of a folder, for its history. */
export const UndoCheckpoint = z.object({
  commit: z.string(),
  at: z.number(),
  kind: z.string(),
  subject: z.string(),
  run: z.string().nullable(),
  step: z.string().nullable(),
  engine: z.string().nullable(),
  model: z.string().nullable(),
  message: z.string().nullable(),
});
export type UndoCheckpoint = z.infer<typeof UndoCheckpoint>;
