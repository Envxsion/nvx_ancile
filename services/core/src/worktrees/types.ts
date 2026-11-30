/**
 * ------------------------------------------------------------------
 *  Title    |  Run worktrees: what is kept, and the words for what went wrong
 *  Ref      |  DESIGN.md §17 · packages/contracts/src/worktrees.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The record kept for each run's worktree (or snapshot
 *           |  copy), the five answers a run can be asked to give, and
 *           |  every error this module raises, each with its hint.
 *  How      |  Records are small JSON files in the data folder
 *           |  (<data>/worktrees/records), one per worktree, written
 *           |  whole and renamed into place.
 *  Note     |  Codes are in docs/fragments/errors/rp2a-worktrees.md.
 * ------------------------------------------------------------------
 */

import { AncileError, type WorktreeLayout, type WorktreeMode, type WorktreeSetup } from '@nvx/contracts';

/** Where a worktree's life stands in the person's hands. `active`: the run's own time (running, then ended). */
export type WorktreeState = 'active' | 'merged' | 'kept' | 'discarded';

export interface WorktreeRecord {
  id: string;
  run_id: string;
  engine: string;
  model: string | null;
  mode: WorktreeMode;
  branch: string | null;
  base_branch: string | null;
  base_sha: string | null;
  /** The repository the worktree belongs to (git), or null for a snapshot. */
  repo_root: string | null;
  /** The folder the run was asked to work in. */
  project_dir: string;
  /** That folder's place inside the repository, with forward slashes ("" at the root). */
  rel: string;
  /** The worktree's (or copy's) root. */
  dir: string;
  /** Where the run works: `dir` plus `rel`. */
  folder: string;
  /** Links made here (junctions on Windows), removed before the folder is, never followed. */
  links: string[];
  notes: string[];
  setup: WorktreeSetup;
  state: WorktreeState;
  /** Set once the run is over and its work is safe in git: how it ended. */
  end: 'finished' | 'interrupted' | null;
  created_at: string;
  ended_at: string | null;
  decided_at: string | null;
  /** The folder was removed (by Discard, or by the daily pass); the branch may remain. */
  dir_removed: boolean;
  /** A snapshot's files when the copy was made: path to [size, modified ms]. */
  manifest: Record<string, [number, number]> | null;
  /** What the branch pointed at when it was discarded, so the work can be found again. */
  discarded_tip: string | null;
  notebook_id: string | null;
  /** How it was placed next to the other runs in its folder. */
  layout: WorktreeLayout;
  /** Files the run named when it started (for the layout check); never shown. */
  names: string[];
  /** What this run was given of its own (a port, a name, a folder), passed to its commands as variables. */
  env: Record<string, string>;
  /** Exclusive things this run holds (a dev server, a device), released when it ends. */
  locks: string[];
  /** Live runs whose uncommitted work overlaps this one's, from the last look. */
  overlaps: { run_id: string; branch: string | null; files: string[] }[];
  /** Where it is in the merge queue. */
  queue: QueueRecord | null;
  /** The checks the queue runs for this run (from the list, else what the run ran). */
  checks: string[];
  /**
   * Continue in a copy (RP2c): this folder was made for a thread's next Claude Code turn and no run holds it yet.
   * The first run that asks for it for that thread takes it over (and this is cleared).
   */
  reserved_for?: string | null;
  /** The line the card shows for a copy a session was continued in: what it started from. */
  seam?: string | null;
  /**
   * The folder could not be removed (Windows held files): when it was first tried. The next daily pass tries again,
   * stops what was started in it first, and only then lets the branch go (RP2c).
   */
  cleanup_pending?: string | null;
}

/** One entry in the merge queue. `joins` holds the text of each file joined by code, waiting for a yes. */
export interface QueueRecord {
  state:
    | 'waiting'
    | 'working'
    | 'needs_confirm'
    | 'needs_resolution'
    | 'checks_failed'
    | 'merged'
    | 'merged_checks_failed';
  queued_at: string;
  /** The branch the person chose to merge into (AB1): the one the run started from, or the one the folder was on. */
  into?: string | null;
  joins: { path: string; hunks: number; text: string }[];
  conflicts: string[];
  /** A check the gate asked about, waiting for the person's yes. */
  approval: string | null;
  output_tail: string | null;
  note: string | null;
}

export type RunState = 'live' | 'completed' | 'ended' | 'unknown';

const permanent = (code: string, title: string, hint: string, status = 409, detail?: string) =>
  new AncileError({
    code,
    title,
    hint,
    status,
    errorClass: 'permanent',
    ...(detail !== undefined && { detail }),
  });

export const worktreeErrors = {
  notFound: () =>
    permanent(
      'worktree.not_found',
      'That run has no separate folder',
      'It may have been discarded or tidied away. The branch, if it was kept, is still in your repository.',
      404,
    ),
  running: () =>
    permanent(
      'worktree.running',
      'That run is still working',
      'Stop it or wait until it has finished, then merge, keep or discard its work.',
    ),
  gone: (dir: string) =>
    permanent(
      'worktree.gone',
      'The folder for that run is not there any more',
      'If the drive is disconnected, reconnect it and try again. If the folder was deleted by hand, discard this run.',
      410,
      dir,
    ),
  unmerged: (commits: number, uncommitted: boolean) =>
    permanent(
      'worktree.unmerged',
      uncommitted && commits
        ? `This run has ${commits} commit${commits === 1 ? '' : 's'} and changes that are in no other branch`
        : commits
          ? `This run has ${commits} commit${commits === 1 ? '' : 's'} that are in no other branch`
          : 'This run has changes that are in no other branch',
      'Merge them first, or choose Keep to leave the branch as it is. Discard again with confirmation if you really want them gone.',
    ),
  overlap: (files: string[]) =>
    permanent(
      'worktree.overlap',
      `${files.length} file${files.length === 1 ? ' was' : 's were'} changed here since this run started`,
      'Review the files, then merge again and confirm. Git will stop and show you any real conflict.',
      409,
      files.slice(0, 20).join('\n'),
    ),
  noBranch: () =>
    permanent(
      'worktree.no_branch',
      'Your folder is not on a branch',
      'Switch it to the branch you want this run merged into, then merge again.',
    ),
  busy: (op: string) =>
    permanent(
      'worktree.busy',
      `A ${op} is half done in your folder`,
      'Finish or abort it in the repository panel, then merge again.',
    ),
  listExists: () =>
    permanent(
      'worktree.list_exists',
      'This project already has a list',
      'Edit .ancile/worktree.json in the project by hand. NVX Ancile never writes over it.',
    ),
  badList: (why: string) =>
    permanent('worktree.bad_list', 'That list cannot be used', `Fix it and try again: ${why}.`, 400),
  nothingToPropose: () =>
    permanent(
      'worktree.nothing_to_propose',
      'There is no list to use',
      'Nothing in the project suggests one. Write .ancile/worktree.json by hand if you want one.',
    ),
  nothingToContinue: () =>
    permanent(
      'worktree.nothing_to_continue',
      'There is nothing to continue in a copy',
      'Another run is no longer writing in this folder, or this run was not sharing it. Carry on as you were.',
    ),
  chooseTarget: (started: string, now: string | null) =>
    permanent(
      'worktree.choose_target',
      now
        ? `Merge into ${started}, where it started, or ${now}, where you are now?`
        : `Merge into ${started}, where it started?`,
      now
        ? `Your folder is on ${now}, not on ${started} any more. Choose one on the card. Your folder stays on ${now} either way.`
        : `Your folder is not on a branch. Choose ${started} on the card, or switch the folder to a branch first.`,
    ),
  targetBusy: (branch: string, why: string) =>
    permanent(
      'worktree.target_busy',
      `${branch} cannot be merged into from here`,
      `It is probably open in another folder. Switch your folder to ${branch} and merge from there.`,
      409,
      why.slice(0, 400),
    ),
  stackConflicts: (files: string[]) =>
    permanent(
      'worktree.stack_conflicts',
      `Moving it onto the other run would conflict in ${files.length} file${files.length === 1 ? '' : 's'}`,
      'Nothing was changed. Let the other run finish and merge first, or resolve the clash by hand.',
      409,
      files.slice(0, 20).join('\n'),
    ),
  noSetup: () =>
    permanent(
      'worktree.no_setup',
      'There is no setup command to run',
      'Add one to .ancile/worktree.json in the project if you want one.',
    ),
  unreadable: (why: string) =>
    permanent(
      'worktree.git_failed',
      'The separate folder could not be updated',
      'Nothing in your own folder changed. Try again, or work in the one folder.',
      409,
      why.slice(0, 600),
    ),
};
