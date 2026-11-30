/**
 * ------------------------------------------------------------------
 *  Title    |  Run worktrees: the git side
 *  Ref      |  RP2a · repos/git.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Make a worktree on a named branch from the current
 *           |  head, save a run's work into that branch with the
 *           |  run, engine and model trailers, and answer the
 *           |  questions the card asks: how much changed, is it in
 *           |  any other branch, which files did something else touch.
 *  How      |  Every call is the real git through repos/git.ts's
 *           |  runner (non-interactive, bounded). Saving work uses
 *           |  --no-verify and an empty hooks folder: the project's
 *           |  own hooks are scripts, and a run's automatic save is
 *           |  not the person's commit. Links made in the folder are
 *           |  left out of `add` by pathspec, so a junction is never
 *           |  committed as a file.
 *  Note     |  `core.longpaths` is set on each call on Windows so a
 *           |  path past 260 characters checks out and commits.
 * ------------------------------------------------------------------
 */

import { mkdir, realpath } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { type GitOptions, type GitResult, gitFailed, operationOf, repoRootOf, runGit } from '../repos/git';
import { agentTrailers, withTrailers } from '../repos/trailers';
import { relativeInside } from './ready';

const LONG = process.platform === 'win32' ? ['-c', 'core.longpaths=true'] : [];

/** git with the settings every worktree call needs. */
export const g = (cwd: string, args: string[], o?: GitOptions): Promise<GitResult> =>
  runGit(cwd, [...LONG, ...args], o);

async function ok(cwd: string, args: string[], o?: GitOptions): Promise<string> {
  const r = await g(cwd, args, o);
  if (r.code !== 0) throw gitFailed(args, r);
  return r.stdout.trim();
}

/** The commit and branch a folder is on; null when there is no commit yet. */
export async function headOf(root: string): Promise<{ sha: string; branch: string | null } | null> {
  const sha = await g(root, ['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'], { timeoutMs: 10_000 });
  if (sha.code !== 0) return null;
  const br = await g(root, ['symbolic-ref', '--short', '-q', 'HEAD'], { timeoutMs: 10_000 });
  return { sha: sha.stdout.trim(), branch: br.code === 0 ? br.stdout.trim() : null };
}

/** A folder's repository root (its real path) and the commit it is on; null outside git or before a first commit. */
export async function rootAndHead(dir: string) {
  const top = await repoRootOf(dir);
  if (!top) return null;
  const root = await realpath(resolve(top)).catch(() => resolve(top));
  const head = await headOf(root);
  return head ? { root, head } : null;
}

/** `ancile/<short run id>-<slug>`: letters, digits and dashes only, and not already taken. */
export async function uniqueBranch(root: string, wanted: string): Promise<string> {
  for (let n = 1; n < 100; n += 1) {
    const name = n === 1 ? wanted : `${wanted}-${n}`;
    const r = await g(root, ['rev-parse', '--verify', '--quiet', `refs/heads/${name}`], { timeoutMs: 5_000 });
    if (r.code !== 0) return name;
  }
  return `${wanted}-${Date.now().toString(36)}`;
}

export async function addWorktree(root: string, dir: string, branch: string, sha: string): Promise<void> {
  await mkdir(join(dir, '..'), { recursive: true });
  await ok(root, ['worktree', 'add', '--quiet', '-b', branch, dir, sha], { timeoutMs: 120_000 });
}

/** Pathspecs that leave out the links made in a worktree (relative to its root). */
export function leaveOut(dir: string, links: string[]): string[] {
  return links
    .map((l) => relativeInside(dir, l))
    .filter((r): r is string => !!r)
    .map((r) => `:(exclude)${r}`);
}

/** Work in the folder that is not committed yet (the links we made do not count). */
export async function isDirty(dir: string, links: string[]): Promise<boolean> {
  const r = await g(
    dir,
    ['status', '--porcelain', '--untracked-files=all', '--', '.', ...leaveOut(dir, links)],
    {
      timeoutMs: 60_000,
      maxBytes: 4 * 1024 * 1024,
    },
  );
  return r.code === 0 && r.stdout.trim() !== '';
}

export interface Who {
  run: string;
  engine: string;
  model: string | null;
}

const ENGINE = /^[a-z0-9][a-z0-9._-]{0,39}$/;

/** The trailer lines for a run's commit: the run, the agent as author, the model, and the engine. */
export function runTrailers(who: Who): Record<string, string> {
  const out = { ...agentTrailers({ run: who.run, model: who.model }) };
  if (ENGINE.test(who.engine)) out['Ancile-Engine'] = who.engine;
  return out;
}

/**
 * Save everything a run left in its folder as one commit on its branch. Returns false when there was nothing to
 * save. The project's hooks do not run (see the header).
 */
export async function commitWork(
  dir: string,
  links: string[],
  message: string,
  who: Who,
  emptyHooks: string,
): Promise<boolean> {
  if (!(await isDirty(dir, links))) return false;
  await mkdir(emptyHooks, { recursive: true });
  // Leaving a link out by pathspec makes git refuse when the link is ignored (a junction named in .gitignore); an
  // ignored folder is not walked, so adding everything is then safe, and any link that did get in is taken out.
  const add = await g(dir, ['add', '-A', '--', '.', ...leaveOut(dir, links)], { timeoutMs: 120_000 });
  if (add.code !== 0) {
    await ok(dir, ['add', '-A'], { timeoutMs: 120_000 });
    for (const l of leaveOut(dir, links))
      await g(dir, ['rm', '--cached', '-r', '-q', '--ignore-unmatch', '--', l.slice(':(exclude)'.length)], {
        timeoutMs: 30_000,
      });
  }
  const staged = await g(dir, ['diff', '--cached', '--quiet'], { timeoutMs: 60_000 });
  if (staged.code === 0) return false;
  const named = (await g(dir, ['config', 'user.name'], { timeoutMs: 5_000 })).stdout.trim();
  const identity = named ? [] : ['-c', 'user.name=NVX Ancile', '-c', 'user.email=ancile@localhost'];
  await ok(
    dir,
    [
      ...identity,
      '-c',
      `core.hooksPath=${emptyHooks}`,
      '-c',
      'commit.gpgsign=false',
      'commit',
      '--quiet',
      '--no-verify',
      '-F',
      '-',
    ],
    { timeoutMs: 120_000, input: withTrailers(message, runTrailers(who)) },
  );
  return true;
}

export async function tipOf(root: string, branch: string): Promise<string | null> {
  const r = await g(root, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}^{commit}`], {
    timeoutMs: 5_000,
  });
  return r.code === 0 ? r.stdout.trim() : null;
}

export async function countBetween(root: string, from: string, to: string): Promise<number> {
  const r = await g(root, ['rev-list', '--count', `${from}..${to}`], { timeoutMs: 20_000 });
  return r.code === 0 ? Number(r.stdout.trim()) || 0 : 0;
}

export async function mergeBase(root: string, a: string, b: string): Promise<string | null> {
  const r = await g(root, ['merge-base', a, b], { timeoutMs: 20_000 });
  return r.code === 0 ? r.stdout.trim() : null;
}

export async function isAncestor(root: string, a: string, b: string): Promise<boolean> {
  const r = await g(root, ['merge-base', '--is-ancestor', a, b], { timeoutMs: 20_000 });
  return r.code === 0;
}

export async function changedBetween(root: string, from: string, to: string): Promise<string[]> {
  const r = await g(root, ['diff', '--name-only', '-z', '--no-renames', from, to, '--'], {
    timeoutMs: 30_000,
    maxBytes: 4 * 1024 * 1024,
  });
  return r.code === 0 ? r.stdout.split('\0').filter(Boolean) : [];
}

export async function sizeBetween(
  root: string,
  from: string,
  to: string,
): Promise<{ files: number; additions: number | null; deletions: number | null }> {
  const r = await g(root, ['diff', '--numstat', '--no-renames', '-z', from, to, '--'], {
    timeoutMs: 30_000,
    maxBytes: 4 * 1024 * 1024,
  });
  if (r.code !== 0) return { files: 0, additions: null, deletions: null };
  let files = 0;
  let add: number | null = 0;
  let del: number | null = 0;
  for (const e of r.stdout.split('\0').filter(Boolean)) {
    const [a = '', d = ''] = e.split('\t');
    files += 1;
    if (a === '-' || d === '-') {
      add = add === null ? null : add;
      continue;
    }
    add = (add ?? 0) + Number(a);
    del = (del ?? 0) + Number(d);
  }
  return { files, additions: add, deletions: del };
}

export const currentOperation = (root: string) => operationOf(root);
