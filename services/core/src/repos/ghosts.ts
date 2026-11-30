/**
 * ------------------------------------------------------------------
 *  Title    |  Ghost commits
 *  Ref      |  DESIGN.md §17 · RP1bc item 2 · docs/repos.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Work that is not a commit yet, for the branch tree to
 *           |  draw above HEAD: an agent run's Undo checkpoints whose
 *           |  files are still uncommitted, and every other change in
 *           |  the folder as one ghost of its own.
 *  How      |  The folder's status says what is uncommitted. Each
 *           |  agent run Undo has checkpoints for (newest first) is
 *           |  given the uncommitted files it changed, once: a file
 *           |  two runs touched goes to the later one. A run with
 *           |  nothing left uncommitted (committed, or put back) is
 *           |  not a ghost. What is left is the `work` ghost. A
 *           |  source that fails is a source with nothing to say:
 *           |  the tree must never be the thing that breaks.
 *  Note     |  Undo keeps a store per folder; only one for exactly
 *           |  this repository's root is read. TODO(phase-5): runs
 *           |  that worked in a sub-folder of the repository.
 * ------------------------------------------------------------------
 */

import type { GhostCommit, GhostCommits, GhostFile, RepoStatus } from '@nvx/contracts';
import { logFor } from '../obs/logger';

const log = logFor('repos');
const MAX_FILES = 20;

/** An agent run that checkpointed this folder, with every file those checkpoints changed. */
export interface GhostRun {
  run: string;
  engine: string | null;
  model: string | null;
  /** When its last checkpoint was made (ms since the epoch). */
  at: number;
  steps: number;
  files: string[];
}

export interface GhostSource {
  /** The runs that checkpointed the folder at `root`, newest first; empty when none did. */
  runs(root: string): Promise<GhostRun[]>;
}

const changeOf = (f: RepoStatus['files'][number]): GhostFile['change'] => {
  if (f.staged === '?' || f.staged === 'A') return 'added';
  if (f.staged === 'D' || f.unstaged === 'D') return 'deleted';
  return 'changed';
};

const slice = (files: GhostFile[]) => files.slice(0, MAX_FILES);

export async function readGhosts(
  root: string,
  status: RepoStatus,
  source: GhostSource | null,
): Promise<GhostCommits> {
  const dirty = new Map(status.files.map((f) => [f.path, changeOf(f)] as const));
  if (dirty.size === 0) return { items: [], head: status.head };
  // git lists a new folder as one entry ("gen/"): every file under it is dirty.
  const dirs = [...dirty.keys()].filter((k) => k.endsWith('/'));
  const entryOf = (p: string): string | null =>
    dirty.has(p) ? p : (dirs.find((d) => p.startsWith(d)) ?? null);
  const items: GhostCommit[] = [];
  const taken = new Set<string>();
  const claimed = new Set<string>();
  let runs: GhostRun[] = [];
  try {
    runs = (await source?.runs(root)) ?? [];
  } catch (err) {
    log.warn({ err: (err as Error).message }, 'ghost commits: Undo could not be read');
  }
  for (const r of [...runs].sort((a, b) => b.at - a.at)) {
    const mine = r.files.filter((p) => entryOf(p) !== null && !taken.has(p));
    if (mine.length === 0) continue;
    for (const p of mine) {
      taken.add(p);
      claimed.add(entryOf(p) as string);
    }
    items.push({
      id: r.run,
      kind: 'checkpoint',
      at: new Date(r.at).toISOString(),
      title: 'Agent work, not committed',
      run: r.run,
      engine: r.engine,
      model: r.model,
      steps: r.steps,
      files: slice(
        mine.map((path) => ({ path, change: dirty.get(entryOf(path) as string) as GhostFile['change'] })),
      ),
      files_total: mine.length,
    });
  }
  const left = [...dirty].filter(([k]) => !claimed.has(k));
  if (left.length > 0)
    items.push({
      id: 'work',
      kind: 'work',
      at: status.checked_at,
      title: 'Changes in the folder',
      run: null,
      engine: null,
      model: null,
      steps: 0,
      files: slice(left.map(([path, change]) => ({ path, change }))),
      files_total: left.length,
    });
  return { items, head: status.head };
}
