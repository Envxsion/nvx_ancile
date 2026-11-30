/**
 * ------------------------------------------------------------------
 *  Title    |  Run worktrees
 *  Ref      |  DESIGN.md §17 · spec RP2a
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  A run that would share a project folder with another
 *           |  live run, or that the person starts as parallel, works
 *           |  in its own git worktree on its own branch. These are
 *           |  the list a project checks in (.ancile/worktree.json),
 *           |  what a run's worktree is, and the one card a finished
 *           |  run shows: review, merge, keep or discard.
 *  How      |  Core's worktrees module makes and reads them; the
 *           |  Cockpit draws the card from `WorktreeCard`.
 *  Note     |  A worktree is a separate folder, not a sandbox: the run
 *           |  can still reach whatever the gate lets it reach. The
 *           |  card says so (WORKTREE_NOT_SANDBOX).
 * ------------------------------------------------------------------
 */

import { z } from 'zod';

/** The branch a run's work is on: `ancile/<short run id>-<slug>`. */
export const WORKTREE_BRANCH_PREFIX = 'ancile/';

/** Said on the card, and in the docs, in these words. */
export const WORKTREE_NOT_SANDBOX =
  'This is a separate folder for the run, not a sandbox. It can still reach whatever you have allowed it to.';

/** A path in the project's list: inside the project, never `..`, never absolute, never `.git`. */
const ListedPath = z
  .string()
  .min(1)
  .max(260)
  .refine((p) => !/^([a-zA-Z]:|[\\/])/.test(p), 'a path inside the project, not an absolute one')
  .refine((p) => !p.split(/[\\/]/).includes('..'), 'a path that stays inside the project')
  .refine((p) => p.split(/[\\/]/)[0]?.toLowerCase() !== '.git', 'not .git');

/**
 * `.ancile/worktree.json`, checked in with the project: what an ignored-but-needed file set looks like in a
 * worktree. Folders are linked (a junction on Windows), never copied; the setup command goes through the gate.
 */
export const WorktreeConfig = z.object({
  /** Ignored files the project needs (a local env file, a local settings file): copied once. */
  copy: z.array(ListedPath).max(100).default([]),
  /** Folders too big to copy (dependencies, caches): linked to the project's own. */
  link: z.array(ListedPath).max(50).default([]),
  /** Run in the worktree after the files are in place (for example `pnpm install --offline`). */
  setup: z.string().trim().min(1).max(2_000).optional(),
  /** What the merge queue runs before and after a merge (the project's own test command, lint, types). */
  checks: z.array(z.string().trim().min(1).max(2_000)).max(10).default([]),
  /** What each run needs of its own, so two runs at once do not collide. */
  resources: z
    .object({
      /** A port from a range, a different one for each run, handed over as `env`. */
      ports: z
        .array(
          z.object({
            env: z.string().regex(/^[A-Z][A-Z0-9_]{1,40}$/),
            from: z.number().int().min(1024).max(65_535),
            to: z.number().int().min(1024).max(65_535),
          }),
        )
        .max(10)
        .default([]),
      /** A name (a database, a schema, a queue) that is a different one for each run: `<prefix><short run id>`. */
      names: z
        .array(
          z.object({
            env: z.string().regex(/^[A-Z][A-Z0-9_]{1,40}$/),
            prefix: z.string().regex(/^[a-z][a-z0-9_]{0,30}$/),
          }),
        )
        .max(10)
        .default([]),
      /** A folder (a cache) that is a different one for each run, under NVX Ancile's data folder. */
      folders: z
        .array(z.object({ env: z.string().regex(/^[A-Z][A-Z0-9_]{1,40}$/) }))
        .max(10)
        .default([]),
      /** Something only one run can use at a time (a dev server on a fixed port, a device): a second run waits. */
      exclusive: z
        .array(z.string().regex(/^[a-z][a-z0-9_.-]{0,40}$/))
        .max(10)
        .default([]),
    })
    .default({ ports: [], names: [], folders: [], exclusive: [] }),
});
export type WorktreeConfig = z.infer<typeof WorktreeConfig>;

export const WorktreeMode = z.enum(['worktree', 'snapshot']);
export type WorktreeMode = z.infer<typeof WorktreeMode>;

/**
 * Where a worktree is in its life. `running`: its run is still working. `finished` and `interrupted`: the run
 * ended (interrupted: stopped, killed or crashed while it worked; the partial state is kept). `merged`, `kept`
 * and `discarded` are the person's answer.
 */
export const WorktreeStatus = z.enum(['running', 'finished', 'interrupted', 'merged', 'kept', 'discarded']);
export type WorktreeStatus = z.infer<typeof WorktreeStatus>;

export const WorktreeSetup = z.object({
  state: z.enum(['none', 'done', 'failed', 'needs_approval', 'refused']),
  command: z.string().nullable(),
  exit_code: z.number().int().nullable(),
  /** The end of the output, for a failed command. */
  output_tail: z.string().nullable(),
  /** Why it did not run (the gate's words). */
  reason: z.string().nullable(),
});
export type WorktreeSetup = z.infer<typeof WorktreeSetup>;

export const WorktreeChanges = z.object({
  files: z.number().int(),
  additions: z.number().int().nullable(),
  deletions: z.number().int().nullable(),
  commits: z.number().int(),
  /** Work in the folder that is not committed yet (a snapshot always counts as this). */
  uncommitted: z.boolean(),
  /** There is work here that is in no other branch: Discard asks first. */
  unmerged: z.boolean(),
  /** Files this run changed that something else also changed since the run started. */
  overlap: z.array(z.string()),
});
export type WorktreeChanges = z.infer<typeof WorktreeChanges>;

/** How a run was placed next to the others in its folder, and why (the person can change it). */
export const WorktreeLayout = z.object({
  kind: z.enum(['split', 'stacked', 'serial']),
  /** The run this one is stacked on, or waited for. */
  on: z.string().nullable(),
  why: z.string(),
});
export type WorktreeLayout = z.infer<typeof WorktreeLayout>;

export const WorktreeOverlap = z.object({
  run_id: z.string(),
  branch: z.string().nullable(),
  files: z.array(z.string()),
});

/** Where a run is in the merge queue (finished runs merge one at a time). */
export const WorktreeQueue = z.object({
  state: z.enum([
    'waiting',
    'working',
    'needs_confirm',
    'needs_resolution',
    'checks_failed',
    'merged',
    'merged_checks_failed',
  ]),
  position: z.number().int().nullable(),
  /** Both-sides-appended files joined by code, waiting for a yes. */
  joins: z.array(z.object({ path: z.string(), hunks: z.number().int(), preview: z.string() })),
  conflicts: z.array(z.string()),
  /** A check waiting for a yes from the gate's person. */
  approval: z.string().nullable(),
  output_tail: z.string().nullable(),
  note: z.string().nullable(),
});
export type WorktreeQueue = z.infer<typeof WorktreeQueue>;

/**
 * A list proposed for a project that has none (RP2c): what its own files already show that two runs at once would
 * collide on. `text` is the file as it would be written, for the person to edit before saying yes.
 */
export const WorktreeProposal = z.object({
  config: WorktreeConfig,
  text: z.string(),
  /** Where each part comes from, in words (and what a fixed port in a file means). */
  reasons: z.array(z.string()),
});
export type WorktreeProposal = z.infer<typeof WorktreeProposal>;

export const WorktreeCard = z.object({
  id: z.string(),
  run_id: z.string(),
  engine: z.string(),
  model: z.string().nullable(),
  mode: WorktreeMode,
  status: WorktreeStatus,
  /** `ancile/<run>-<slug>`; null for a snapshot. */
  branch: z.string().nullable(),
  /** The branch the project folder was on when the run started, where Merge goes. */
  base_branch: z.string().nullable(),
  base_sha: z.string().nullable(),
  /** Where the run worked. */
  path: z.string(),
  /** The project folder's place inside the repository ("" when it is the repository's root). */
  rel: z.string(),
  project_dir: z.string(),
  created_at: z.string(),
  ended_at: z.string().nullable(),
  setup: WorktreeSetup,
  /** Things said plainly: "Linked node_modules", "Copied .env", "This folder has no git, so the run works on a copy." */
  notes: z.array(z.string()),
  changes: WorktreeChanges.nullable(),
  /** How it was placed next to the other runs in its folder. */
  layout: WorktreeLayout,
  /** The names (not the values) of what this run was given of its own: PORT, DB_SCHEMA. */
  resources: z.array(z.string()),
  /** Live runs whose uncommitted work overlaps this one's, found at each checkpoint. */
  overlaps: z.array(WorktreeOverlap),
  queue: WorktreeQueue.nullable(),
  /**
   * The project folder is on another branch than the one this run started from: Merge asks which (RP2c). Both
   * branches are named; `now_on` is null when the folder is not on a branch. Absent when there is nothing to choose.
   */
  merge_target: z.object({ started_on: z.string(), now_on: z.string().nullable() }).nullish(),
  /** Why Merge cannot be pressed now (a merge, rebase, cherry-pick or revert half done in the folder), in words. */
  merge_blocked: z.string().nullish(),
  /** A list proposed for this project, which has none. Never written without the person's yes (op `list`). */
  proposal: WorktreeProposal.nullish(),
  /** The folder could not be removed yet (a program holds files in it): it is tried again on the next daily pass. */
  finishing_later: z.string().nullish(),
  /** Set for a copy a Claude Code session was continued in: "Continued in a copy · from a handoff written at 2:10 pm". */
  seam: z.string().nullish(),
  /** The ones the card offers now. */
  offers: z.array(
    z.enum(['review', 'merge', 'keep', 'discard', 'setup', 'pause', 'stack', 'queue', 'confirm']),
  ),
  not_sandbox: z.string(),
});
export type WorktreeCard = z.infer<typeof WorktreeCard>;

/**
 * A resumed Claude Code session is bound to its folder; when another live run is writing there the person is offered
 * "Continue in a copy" (RP2c). Not a worktree yet: it is what GET /worktrees?run_id= lists beside the cards.
 */
export const WorktreeSharedOffer = z.object({
  run_id: z.string(),
  thread_id: z.string(),
  other_run_id: z.string(),
  engine: z.string(),
  /** The folder both runs write in. */
  folder: z.string(),
  message: z.string(),
});
export type WorktreeSharedOffer = z.infer<typeof WorktreeSharedOffer>;

/** POST /worktrees/continue-in-copy: the run whose session is to carry on in a copy. */
export const WorktreeContinueRequest = z.object({ run_id: z.string().min(1).max(80) });
export type WorktreeContinueRequest = z.infer<typeof WorktreeContinueRequest>;

export const WorktreeReviewFile = z.object({
  path: z.string(),
  status: z.string(),
  additions: z.number().int().nullable(),
  deletions: z.number().int().nullable(),
});
export const WorktreeReview = z.object({
  id: z.string(),
  files: z.array(WorktreeReviewFile),
  more: z.number().int(),
  commits: z.array(z.object({ sha: z.string(), subject: z.string(), who: z.string().nullable() })),
});
export type WorktreeReview = z.infer<typeof WorktreeReview>;

export const WorktreeMergePreview = z.object({
  id: z.string(),
  into: z.string().nullable(),
  state: z.enum(['clean', 'fast_forward', 'conflicts', 'up_to_date', 'unknown', 'unrelated']),
  conflicts: z.array(z.string()),
  /** The base check: files this run changed that were changed again in the project since it started. */
  overlap: z.array(z.string()),
  commits: z.number().int(),
  message: z.string().nullable(),
});
export type WorktreeMergePreview = z.infer<typeof WorktreeMergePreview>;

/** What the card's buttons send (POST /worktrees/:id/actions). */
export const WorktreeAction = z.discriminatedUnion('op', [
  z.object({ op: z.literal('review') }),
  z.object({
    op: z.literal('merge'),
    acknowledge_overlap: z.boolean().optional(),
    /** The branch to merge into: the one the run started from, or the one the folder is on now (RP2c). */
    into: z.string().min(1).max(255).optional(),
  }),
  z.object({ op: z.literal('keep') }),
  z.object({ op: z.literal('discard'), confirm_unmerged: z.boolean().optional() }),
  z.object({ op: z.literal('setup') }),
  /** Pause this run (stop it where it is; its work is kept). */
  z.object({ op: z.literal('pause') }),
  /** Move this run onto another run's branch: its work, taken in by a merge (nothing is rewritten). */
  z.object({ op: z.literal('stack'), onto_run: z.string().min(1).max(80) }),
  /** Answer the proposed list: `use` writes it (the edited one when `config` is given), `later` stops proposing for this project. */
  z.object({ op: z.literal('list'), choice: z.enum(['use', 'later']), config: WorktreeConfig.optional() }),
  /** Add this finished run to the merge queue, into the branch it started from or the one the folder is on now. */
  z.object({ op: z.literal('queue'), into: z.string().min(1).max(255).optional() }),
  /** Say yes to what the queue is waiting on: the joined files, or a check the gate asked about. */
  z.object({ op: z.literal('confirm') }),
]);
export type WorktreeAction = z.infer<typeof WorktreeAction>;

/** What Continue in a copy answers: the copy's card (waiting for the next message) and the seam line. */
export const WorktreeContinueResult = z.object({ card: WorktreeCard, seam: z.string() });
export type WorktreeContinueResult = z.infer<typeof WorktreeContinueResult>;

export const WorktreeActionResult = z.object({
  card: WorktreeCard,
  review: WorktreeReview.optional(),
  /** Set by Merge: what git said, and the files left in conflict when it stopped half way. */
  merge: z.object({ output: z.string(), conflicts: z.array(z.string()) }).optional(),
});
export type WorktreeActionResult = z.infer<typeof WorktreeActionResult>;
