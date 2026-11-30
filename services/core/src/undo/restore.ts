/**
 * ------------------------------------------------------------------
 *  Title    |  Putting files back from a shadow store
 *  Ref      |  spec LB5 (item 4) · lab/snapshot.ts
 *           |  (the lstat confinement this reuses)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Change a folder's files to match what a plan says:
 *           |  changed files restored, created files removed, deleted
 *           |  files recreated, bytes exact.
 *  How      |  `plan` turns the changes a run (or a step, or a stretch
 *           |  of history) made into a list of files, each with the
 *           |  version to put back (`to`), the version the run left
 *           |  (`expected`) and what is there now. A file whose current
 *           |  bytes are neither is "changed since": the person (or
 *           |  another run) moved it on, so it is a conflict the person
 *           |  decides, and the default keeps theirs. `apply` writes
 *           |  each file with `confinedWrite` and removes with
 *           |  `confinedRemove` (files/confine.ts: lstat on every
 *           |  folder on the way, no link followed, a link in the
 *           |  file's own place replaced, a swapped-in link caught on
 *           |  the second look). A fault on one file (a locked file on
 *           |  Windows) is listed and the rest go on.
 *  Note     |  A file is never written through a link, and a link is
 *           |  never recreated. A file over 25 MB that is there now is
 *           |  left alone and named.
 * ------------------------------------------------------------------
 */

import { chmod, lstat, rmdir, unlink } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { AncileError } from '@nvx/contracts';
import { confinedRemove, confinedWrite, PATH_ESCAPE } from '../files/confine';
import { MAX_FILE_BYTES } from './rules';
import type { RawChange, ShadowStore, TreeEntry } from './store';

export type ConflictCause = 'outside' | 'run' | 'later';

export interface PlanEntry {
  path: string;
  /** What the undo puts there; null means the file did not exist before, so it is removed. */
  to: TreeEntry | null;
  /** What the run left there. */
  expected: TreeEntry | null;
  /** What is there now (from the current tree). */
  now: TreeEntry | null;
  state: 'clean' | 'conflict';
  /** Who moved the file on, for a conflict. */
  cause?: ConflictCause;
  /** The run that changed it, when another run did. */
  by?: string;
}

export interface RestorePlan {
  entries: PlanEntry[];
  /** Files that already are as the undo would leave them. */
  already: number;
}

export interface Span {
  /** The file before the first change we are undoing, and after the last. */
  from: TreeEntry | null;
  to: TreeEntry | null;
  /** Another commit (not ours) touched it between our first and last, or after our last. */
  others: { run: string | null; commit: string; after: boolean }[];
}

const same = (a: TreeEntry | null | undefined, b: TreeEntry | null | undefined) =>
  (a?.sha ?? null) === (b?.sha ?? null);

/**
 * Fold a list of commits' changes (oldest first) into one span per file we changed. `mine` says which commits
 * are ours. A commit of someone else's that touched the same file from our first change on is recorded in
 * `others`: before our last change on it (`after: false`) or after it (`after: true`).
 */
export function aggregate(
  commits: { commit: string; run: string | null; changes: RawChange[] }[],
  mine: (commit: string) => boolean,
): Map<string, Span> {
  const first = new Map<string, number>();
  const last = new Map<string, number>();
  commits.forEach((c, i) => {
    if (!mine(c.commit)) return;
    for (const ch of c.changes) {
      if (!first.has(ch.path)) first.set(ch.path, i);
      last.set(ch.path, i);
    }
  });
  const out = new Map<string, Span>();
  commits.forEach((c, i) => {
    const ours = mine(c.commit);
    for (const ch of c.changes) {
      const lo = first.get(ch.path);
      if (lo === undefined) continue;
      const s = out.get(ch.path);
      if (ours) {
        if (s) s.to = ch.to;
        else out.set(ch.path, { from: ch.from, to: ch.to, others: [] });
      } else if (i > lo && s) {
        s.others.push({ run: c.run, commit: c.commit, after: i > (last.get(ch.path) as number) });
      }
    }
  });
  return out;
}

/** Decide, for each file in the spans, what the undo does, comparing with the current tree. */
export function planFrom(spans: Map<string, Span>, current: Map<string, TreeEntry>): RestorePlan {
  const entries: PlanEntry[] = [];
  let already = 0;
  for (const [path, s] of spans) {
    if (same(s.from, s.to)) continue;
    const now = current.get(path) ?? null;
    if (same(now, s.from)) {
      already++;
      continue;
    }
    const between = s.others.find((o) => !o.after);
    const later = s.others.find((o) => o.after);
    const e: PlanEntry = { path, to: s.from, expected: s.to, now, state: 'clean' };
    if (!same(now, s.to)) {
      e.state = 'conflict';
      if (later) {
        e.cause = later.run ? 'run' : 'later';
        if (later.run) e.by = later.run;
      } else e.cause = 'outside';
    } else if (between) {
      e.state = 'conflict';
      e.cause = between.run ? 'run' : 'later';
      if (between.run) e.by = between.run;
    }
    entries.push(e);
  }
  entries.sort((a, b) => (a.path < b.path ? -1 : 1));
  return { entries, already };
}

/**
 * Spans for a move from one tree to another (revert to a checkpoint, redo). `changes` is `diffTrees(target,
 * expected)`: its `from` side is what the undo puts back, its `to` side is the version the folder should be at.
 */
export function spansBetween(changes: RawChange[]): Map<string, Span> {
  const out = new Map<string, Span>();
  for (const c of changes) out.set(c.path, { from: c.from, to: c.to, others: [] });
  return out;
}

export interface ApplyResult {
  restored: string[];
  removed: string[];
  failed: { path: string; reason: 'locked' | 'link' | 'other' }[];
  /** Left alone because the file there now is over 25 MB. */
  tooLarge: string[];
}

const unsafe = (path: string) =>
  new AncileError({
    code: 'undo.unsafe',
    title: 'Undo stopped at a link inside the folder',
    detail: `${path} is a link, and restoring through it could write outside the folder.`,
    hint: 'Remove the link from the folder, then undo again. Nothing was written outside it.',
    status: 409,
    errorClass: 'permanent',
  });

const lstatOrNull = (p: string) =>
  lstat(p).catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT' || err.code === 'ENOTDIR') return null;
    throw err;
  });

/**
 * The real path for `rel` inside `folder`, refusing any folder on the way that is a link. A link in the file's
 * own place is removed (not followed), so the restored copy replaces the link itself.
 */
async function safeTarget(folder: string, rel: string): Promise<string> {
  const root = await lstatOrNull(folder);
  if (root?.isSymbolicLink()) throw unsafe('The folder');
  const segs = rel.split('/');
  let cur = folder;
  for (let i = 0; i < segs.length; i++) {
    cur = join(cur, segs[i] as string);
    const st = await lstatOrNull(cur);
    if (!st) break;
    if (st.isSymbolicLink()) {
      if (i < segs.length - 1) throw unsafe(segs.slice(0, i + 1).join('/'));
      await unlink(cur);
    }
  }
  return join(folder, ...segs);
}

const faultOf = (err: unknown): 'locked' | 'link' | 'other' => {
  const code = (err as NodeJS.ErrnoException)?.code;
  if (code === 'EBUSY' || code === 'EPERM' || code === 'EACCES') return 'locked';
  if (code === PATH_ESCAPE || code === 'undo.unsafe') return 'link';
  return 'other';
};

/** Remove folders the removal of files left empty, up to (not including) the folder itself. */
async function tidyEmpty(folder: string, rel: string): Promise<void> {
  let dir = dirname(rel);
  while (dir && dir !== '.' && dir !== '/') {
    try {
      await rmdir(join(folder, ...dir.split('/')));
    } catch {
      return;
    }
    dir = dirname(dir);
  }
}

/**
 * Do what the entries say. Deletions go first (a rename that only changes case needs the old name gone), then
 * writes. A link anywhere on the way stops that file with an error the caller can name; a link planted in the
 * folder stops the whole undo with `undo.unsafe` so nothing is written outside the folder.
 */
export async function apply(store: ShadowStore, entries: PlanEntry[]): Promise<ApplyResult> {
  const folder = store.folder;
  const res: ApplyResult = { restored: [], removed: [], failed: [], tooLarge: [] };
  const writes = entries.filter((e) => e.to);
  const removes = entries.filter((e) => !e.to);

  for (const e of removes) {
    try {
      const to = await safeTarget(folder, e.path);
      const st = await lstatOrNull(to);
      if (!st) continue;
      if (st.isFile() && st.size > MAX_FILE_BYTES) {
        res.tooLarge.push(e.path);
        continue;
      }
      if (st.isSymbolicLink()) await unlink(to);
      else if (st.isDirectory()) continue;
      else await confinedRemove(to, [folder]);
      res.removed.push(e.path);
      await tidyEmpty(folder, e.path);
    } catch (err) {
      if (err instanceof AncileError && err.code === 'undo.unsafe') throw err;
      res.failed.push({ path: e.path, reason: faultOf(err) });
    }
  }

  const byBlob = new Map<string, PlanEntry[]>();
  for (const e of writes) {
    if (e.to?.mode === '120000') {
      res.failed.push({ path: e.path, reason: 'link' }); // a link is never recreated
      continue;
    }
    const sha = (e.to as TreeEntry).sha;
    byBlob.set(sha, [...(byBlob.get(sha) ?? []), e]);
  }
  const wanted = [...byBlob.keys()];
  await store.blobs(wanted, async (sha, data) => {
    for (const e of byBlob.get(sha) ?? []) {
      try {
        const to = await safeTarget(folder, e.path);
        const st = await lstatOrNull(to);
        if (st?.isFile() && st.size > MAX_FILE_BYTES) {
          res.tooLarge.push(e.path);
          continue;
        }
        if (st?.isDirectory()) {
          res.failed.push({ path: e.path, reason: 'other' });
          continue;
        }
        await confinedWrite(to, [folder], data, { mkdirp: true });
        if (process.platform !== 'win32')
          await chmod(to, e.to?.mode === '100755' ? 0o755 : 0o644).catch(() => undefined);
        res.restored.push(e.path);
      } catch (err) {
        if (err instanceof AncileError && (err.code === 'undo.unsafe' || err.code === PATH_ESCAPE))
          throw err.code === PATH_ESCAPE ? unsafe(e.path) : err;
        res.failed.push({ path: e.path, reason: faultOf(err) });
      }
    }
  });
  return res;
}
