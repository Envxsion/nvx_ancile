/**
 * ------------------------------------------------------------------
 *  Title    |  Run worktrees: what a folder holds right now, as a commit
 *  Ref      |  RP2a items 6, 8, 9
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Another run's work that is not committed yet has to be
 *           |  looked at (does it overlap mine?) and sometimes taken
 *           |  in (stack on it) without touching its folder, its
 *           |  index or its branch.
 *  How      |  `workSnapshot` builds a commit of the folder's current
 *           |  files in a temporary index (GIT_INDEX_FILE) on top of
 *           |  its HEAD: `read-tree`, `add -A`, `write-tree`,
 *           |  `commit-tree`. No branch, no ref, nothing in the work
 *           |  tree changes; the commit is a loose object that git
 *           |  tidies away by itself if nothing points at it. A clean
 *           |  folder answers its own HEAD.
 *  Note     |  Links made in the folder are left out, as when a run's
 *           |  work is saved (gitwork.ts).
 * ------------------------------------------------------------------
 */

import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { gitFailed } from '../repos/git';
import { g, leaveOut } from './gitwork';

const ID = ['-c', 'user.name=NVX Ancile', '-c', 'user.email=ancile@localhost', '-c', 'commit.gpgsign=false'];

/** A commit of `dir`'s files as they are now (its HEAD when nothing changed). `scratch` is a folder for the temporary index. */
export async function workSnapshot(dir: string, links: string[], scratch: string): Promise<string> {
  await mkdir(scratch, { recursive: true });
  const index = join(scratch, `index-${process.pid}-${Math.random().toString(36).slice(2, 8)}`);
  const env = { GIT_INDEX_FILE: index };
  const run = async (args: string[]) => {
    const r = await g(dir, args, { timeoutMs: 120_000, env, maxBytes: 4 * 1024 * 1024 });
    if (r.code !== 0) throw gitFailed(args, r);
    return r.stdout.trim();
  };
  try {
    const head = await run(['rev-parse', 'HEAD']);
    await run(['read-tree', 'HEAD']);
    const out = leaveOut(dir, links);
    const add = await g(dir, ['add', '-A', '--', '.', ...out], { timeoutMs: 120_000, env });
    if (add.code !== 0) await run(['add', '-A']);
    const tree = await run(['write-tree']);
    if (tree === (await run(['rev-parse', 'HEAD^{tree}']))) return head;
    return await run([...ID, 'commit-tree', tree, '-p', head, '-m', 'Checkpoint of a run in progress']);
  } finally {
    await rm(index, { force: true }).catch(() => undefined);
  }
}

/** Files a snapshot holds that its parent did not, and files it changed, as paths from the repository root. */
export async function snapshotChanges(
  dir: string,
  from: string,
  snap: string,
): Promise<{ edited: string[]; added: string[] }> {
  const names = async (extra: string[]) => {
    const r = await g(dir, ['diff', '--name-only', '-z', '--no-renames', ...extra, from, snap, '--'], {
      timeoutMs: 60_000,
      maxBytes: 4 * 1024 * 1024,
    });
    return r.code === 0 ? r.stdout.split('\0').filter(Boolean) : [];
  };
  return { edited: await names([]), added: await names(['--diff-filter=A']) };
}
