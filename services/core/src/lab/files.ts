/**
 * ------------------------------------------------------------------
 *  Title    |  @file in the lab composer
 *  Ref      |  ROADMAP LB6 · docs/lab.md (@file) · DESIGN.md §5
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Typing `@` offers the files of the repository this
 *           |  thread works in, fuzzy matched. A file the person
 *           |  names with `@path` goes into the lab's prompt as a
 *           |  path to read, not as its contents: the lab reads it
 *           |  with its normal file tool, so the permission gate sees
 *           |  that read like any other.
 *  How      |  listFiles() asks git for the tracked and unignored
 *           |  files (a folder that is not a git repository is walked
 *           |  instead), leaves out folders nobody reads (.git,
 *           |  node_modules, build output) and scores what is left by
 *           |  how the letters typed fall in the path. fileRefs()
 *           |  finds the `@path` and `@"path with spaces"` tokens in a
 *           |  prompt: a token that is a file inside the repository
 *           |  (a link that leaves it does not count) is a reference;
 *           |  a path that leaves the repository (`..`, an absolute
 *           |  path, `~`, a drive) is reported so the run is refused.
 *           |  An `@` that is a name, an email, a folder or a file
 *           |  that is not there is left alone.
 *  Note     |  Only the repository the owner registered and linked is
 *           |  ever listed. The names are the person's own; nothing
 *           |  here reads a file's contents.
 * ------------------------------------------------------------------
 */

import { execFile } from 'node:child_process';
import { readdir, stat } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { promisify } from 'node:util';
import { AncileError, type LabFileItem } from '@nvx/contracts';
import { confineRead } from '../files/confine';

const run = promisify(execFile);

const SKIP = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  '.venv',
  'venv',
  '__pycache__',
  '.next',
  'target',
  '.turbo',
  'coverage',
  '.cache',
]);
const MAX_FILES = 20_000;
const MAX_DEPTH = 10;
const TTL_MS = 5_000;

const cache = new Map<string, { at: number; files: string[] }>();

const skipped = (path: string) => path.split('/').some((seg) => SKIP.has(seg));

async function viaGit(root: string): Promise<string[] | null> {
  try {
    const { stdout } = await run('git', ['ls-files', '-co', '--exclude-standard', '-z'], {
      cwd: root,
      maxBuffer: 32 * 1024 * 1024,
      timeout: 8_000,
      windowsHide: true,
    });
    return stdout.split('\0').filter(Boolean);
  } catch {
    return null;
  }
}

async function walk(root: string): Promise<string[]> {
  const out: string[] = [];
  const queue: { dir: string; depth: number }[] = [{ dir: root, depth: 0 }];
  while (queue.length && out.length < MAX_FILES) {
    const { dir, depth } = queue.shift() as { dir: string; depth: number };
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      if (SKIP.has(e.name)) continue;
      const abs = join(dir, e.name);
      if (e.isDirectory() && depth < MAX_DEPTH) queue.push({ dir: abs, depth: depth + 1 });
      else if (e.isFile()) out.push(relative(root, abs).split('\\').join('/'));
      if (out.length >= MAX_FILES) break;
    }
  }
  return out;
}

async function allFiles(root: string): Promise<string[]> {
  const hit = cache.get(root);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.files;
  const raw = (await viaGit(root)) ?? (await walk(root));
  const files = raw.map((p) => p.split('\\').join('/')).filter((p) => !skipped(p));
  cache.set(root, { at: Date.now(), files });
  return files;
}

/** How well the letters typed fall in a path; null when they do not. Higher is better. */
export function score(query: string, path: string): number | null {
  const q = query.toLowerCase().replace(/\\/g, '/');
  const p = path.toLowerCase();
  const name = basename(p);
  const slash = path.length - name.length;
  const penalty = name.length * 0.5 + path.length * 0.01;
  if (!q) return -penalty - p.split('/').length * 5;
  let best = 0;
  if (name.includes(q)) best += 60 + (name.startsWith(q) ? 25 : 0);
  else if (p.includes(q)) best += 30;
  let at = -1;
  let run_ = 0;
  let points = 0;
  for (const ch of q) {
    const next = p.indexOf(ch, at + 1);
    if (next < 0) return null;
    run_ = next === at + 1 ? run_ + 1 : 0;
    const boundary = next === 0 || '/-_. '.includes(p[next - 1] ?? '');
    points += 1 + run_ * 2 + (boundary ? 4 : 0) + (next >= slash ? 2 : 0);
    at = next;
  }
  return best + points - penalty;
}

export async function listFiles(
  root: string,
  query: string,
  limit = 30,
): Promise<{ items: LabFileItem[]; more: boolean }> {
  const scored: { path: string; s: number }[] = [];
  for (const path of await allFiles(root)) {
    const s = score(query.trim(), path);
    if (s !== null) scored.push({ path, s });
  }
  scored.sort((a, b) => b.s - a.s || a.path.localeCompare(b.path));
  return {
    items: scored.slice(0, limit).map(({ path }) => ({
      path,
      name: basename(path),
      dir: dirname(path) === '.' ? '' : dirname(path),
    })),
    more: scored.length > limit,
  };
}

export interface FileRef {
  /** The token as typed (without the @). */
  token: string;
  /** Relative to the repository, with "/". */
  path: string;
  abs: string;
}

const TOKEN = /(?:^|[\s([{,;])@(?:"([^"\n]{1,300})"|([^\s"'`<>|*?]{1,300}))/g;

/** The `@path` references in a prompt: files inside the repository, and the paths that leave it. */
export async function fileRefs(
  prompt: string,
  root: string,
): Promise<{ refs: FileRef[]; outside: string[] }> {
  const base = resolve(root);
  const refs: FileRef[] = [];
  const outside: string[] = [];
  const seen = new Set<string>();
  for (const m of prompt.matchAll(TOKEN)) {
    const token = (m[1] ?? m[2] ?? '').replace(m[1] ? /$^/ : /[.,;:!?)\]}]+$/, '');
    if (!token || seen.has(token)) continue;
    seen.add(token);
    const abs = resolve(base, token);
    const rel = relative(base, abs);
    const leaves =
      /^[A-Za-z]:[\\/]/.test(token) || token.startsWith('~') || rel.startsWith('..') || isAbsolute(rel);
    if (leaves) {
      outside.push(token);
      continue;
    }
    const info = await stat(abs).catch(() => null);
    if (!info?.isFile()) continue;
    try {
      await confineRead(abs, [base]);
    } catch {
      // A link inside the repository that ends outside it.
      outside.push(token);
      continue;
    }
    refs.push({ token, path: rel.split('\\').join('/'), abs });
  }
  return { refs, outside };
}

/** The prompt with the files the person pointed at, as paths for the lab to read. */
export function withFileRefs(prompt: string, refs: FileRef[], repoName: string): string {
  if (!refs.length) return prompt;
  const lines = refs.map((r) => `- ${r.path} (${r.abs})`);
  return [
    prompt,
    '',
    `The person pointed at these files of the repository "${repoName}" with @. Their contents are not included here: read them with your file tool when the work needs them.`,
    ...lines,
  ].join('\n');
}

export const fileOutsideRepo = (tokens: string[], repoName: string) =>
  new AncileError({
    code: 'lab.file_outside_repo',
    title: 'That file is outside the repository',
    hint: `@ files must be inside ${repoName}. Remove ${tokens.map((t) => `@${t}`).join(', ')} or pick a file from the list that @ offers.`,
    status: 400,
    errorClass: 'permanent',
  });
