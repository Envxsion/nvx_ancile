/**
 * ------------------------------------------------------------------
 *  Title    |  Staging parts of a file
 *  Ref      |  DESIGN.md §17 · RP1a item 6 · docs/repos.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Read a file's hunks for the panel, and stage or unstage
 *           |  the hunks or lines a person ticked.
 *  How      |  patch.ts parses and builds; this applies. A file git has
 *           |  not seen yet is first made known with `git add -N` (an
 *           |  empty entry), so its lines can be staged one by one; if
 *           |  the apply then fails that entry is taken out again. A
 *           |  selection that covers every change is just `git add` or
 *           |  `git restore --staged`. A digest of the hunks the person
 *           |  looked at is checked first: a file that changed since is
 *           |  never staged from a stale selection.
 * ------------------------------------------------------------------
 */

import { AncileError, type FileHunks, type HunkSelection, type RepoStatus } from '@nvx/contracts';
import { git, gitFailed, runGit, safePath } from './git';
import {
  buildPatch,
  hunksDigest,
  type ParsedFileDiff,
  parseFileDiff,
  selectsEverything,
  toFileHunks,
} from './patch';

const MAX_DIFF = 400 * 1024;

interface Read {
  parsed: ParsedFileDiff;
  truncated: boolean;
  /** The file is not known to git yet. */
  untracked: boolean;
}

async function readDiff(root: string, status: RepoStatus, path: string, staged: boolean): Promise<Read> {
  const f = status.files.find((x) => x.path === path);
  const untracked = !staged && f?.staged === '?';
  if (untracked) {
    // `--no-index` exits 1 when the files differ, which is the point.
    const r = await runGit(
      root,
      ['diff', '--no-index', '--no-ext-diff', '--no-color', '-U3', '--', '/dev/null', path],
      {
        maxBytes: MAX_DIFF,
        timeoutMs: 20_000,
      },
    );
    return { parsed: parseFileDiff(r.stdout, { truncated: r.truncated }), truncated: r.truncated, untracked };
  }
  const args = ['diff', '--no-ext-diff', '--no-color', '-U3', ...(staged ? ['--cached'] : []), '--', path];
  const r = await runGit(root, args, { maxBytes: MAX_DIFF, timeoutMs: 20_000 });
  if (r.code !== 0) throw gitFailed(args, r);
  return {
    parsed: parseFileDiff(r.stdout, { truncated: r.truncated }),
    truncated: r.truncated,
    untracked: false,
  };
}

export async function fileHunks(
  root: string,
  status: RepoStatus,
  rawPath: string,
  staged: boolean,
): Promise<FileHunks> {
  const path = safePath(rawPath);
  const read = await readDiff(root, status, path, staged);
  return toFileHunks(path, staged, read.parsed, read.truncated);
}

const unsupported = (why: string) =>
  new AncileError({
    code: 'repo.patch_unsupported',
    title: 'That file goes in whole',
    hint: why,
    status: 409,
    errorClass: 'permanent',
  });

export async function stagePatch(
  root: string,
  status: RepoStatus,
  req: { path: string; selection: HunkSelection[]; unstage?: boolean; digest?: string },
): Promise<string> {
  const path = safePath(req.path);
  const unstage = req.unstage === true;
  const read = await readDiff(root, status, path, unstage);
  const { parsed } = read;
  if (parsed.hunks.length === 0 && !parsed.reason)
    throw new AncileError({
      code: 'repo.nothing_to_stage',
      title: unstage ? 'Nothing of this file is staged' : 'There is nothing to stage in this file',
      hint: 'The file may have changed. Reload the changes and look again.',
      status: 409,
      errorClass: 'permanent',
    });
  if (req.digest && req.digest !== hunksDigest(parsed))
    throw new AncileError({
      code: 'repo.diff_changed',
      title: 'The file changed since you looked at it',
      hint: 'Nothing was staged. Reload the diff and choose again.',
      status: 409,
      errorClass: 'permanent',
    });
  if (!parsed.patchable) throw unsupported(parsed.reason ?? 'It has no text lines to choose from.');

  // Every change chosen is the same as the whole file.
  if (selectsEverything(parsed, req.selection)) {
    if (unstage) await git(root, ['restore', '--staged', '--', path]);
    else await git(root, ['add', '--', path]);
    return unstage ? `Unstaged all of ${path}.` : `Staged all of ${path}.`;
  }

  // Built before anything is touched, so a bad selection changes nothing.
  const patch = buildPatch(parsed, req.selection, { reverse: unstage });
  if (read.untracked) await git(root, ['add', '--intent-to-add', '--', path]);
  const args = [
    'apply',
    '--cached',
    '--recount',
    '--whitespace=nowarn',
    ...(unstage ? ['--reverse'] : []),
    '-',
  ];
  const r = await runGit(root, args, { input: patch, timeoutMs: 30_000 });
  if (r.code !== 0) {
    if (read.untracked) await runGit(root, ['reset', '--quiet', '--', path], { timeoutMs: 10_000 });
    throw gitFailed(args, r);
  }
  return unstage ? `Unstaged part of ${path}.` : `Staged part of ${path}.`;
}
