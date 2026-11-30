/**
 * ------------------------------------------------------------------
 *  Title    |  DX6: the scanner behind the ratchets
 *  Ref      |  DX6-SC11
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Walk the repository's own source once and count the
 *           |  things a ratchet cares about, per file, with the same
 *           |  answer on Windows, macOS and Linux.
 *  How      |  Paths are repo-relative with forward slashes; lines
 *           |  split on CRLF or LF; the walk skips dependencies,
 *           |  build output, worktrees and the private pro/ folder.
 *           |  compare() is the ratchet: a count may not grow, and a
 *           |  count that fell must be lowered in baseline.json. The
 *           |  baseline keys are sorted so two rebased branches merge.
 *  Note     |  Run with ANCILE_RATCHET=record to rewrite baseline.json
 *           |  after you shrank something on purpose.
 * ------------------------------------------------------------------
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';

export const ROOT = join(import.meta.dirname, '..', '..', '..', '..');

const SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  'build',
  'target',
  'coverage',
  '.git',
  '.claude',
  '.venv',
  '.ancile',
  'pro',
  'vendor',
  'playwright-report',
  'test-results',
]);

export interface Source {
  /** Repo-relative, forward slashes. */
  path: string;
  lines: string[];
}

let cache: Source[] | null = null;

const OWN = 'packages/contracts/test/ratchets'; // its own patterns would count themselves
const SOURCE = (name: string) => /\.(ts|tsx|mts|mjs)$/.test(name) && !name.endsWith('.d.ts');

/**
 * The files git would see: tracked, plus new ones not ignored (`-co --exclude-standard`). 29 Nov: walking the
 * disk counted git-ignored folders (upstream checkouts, data/runtime, the desktop sidecars), so four of the five
 * rules failed in a full checkout and a real breach was buried in other people's code. Null without git.
 */
function listed(): string[] | null {
  try {
    const out = execFileSync('git', ['ls-files', '-z', '-co', '--exclude-standard'], {
      cwd: ROOT,
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
      windowsHide: true,
    });
    return out.split('\0').filter(Boolean);
  } catch {
    return null;
  }
}

function fromGit(paths: string[], out: Source[]) {
  for (const r of paths) {
    if (r.startsWith(`${OWN}/`) || !SOURCE(r) || r.split('/').some((seg) => SKIP_DIRS.has(seg))) continue;
    const abs = join(ROOT, ...r.split('/'));
    if (!existsSync(abs)) continue; // tracked but deleted in the working tree
    if (statSync(abs).size >= 4_000_000) continue;
    out.push({ path: r, lines: readFileSync(abs, 'utf8').split(/\r?\n/) });
  }
}

function walk(dir: string, rel: string, out: Source[]) {
  for (const name of readdirSync(dir)) {
    if (SKIP_DIRS.has(name)) continue;
    const abs = join(dir, name);
    const r = rel ? `${rel}/${name}` : name;
    if (r === OWN) continue;
    const st = statSync(abs);
    if (st.isDirectory()) walk(abs, r, out);
    else if (SOURCE(name) && st.size < 4_000_000)
      out.push({ path: r.split(sep).join('/'), lines: readFileSync(abs, 'utf8').split(/\r?\n/) });
  }
}

/** Every TypeScript and module-JS source file in the repository. */
export function sources(): Source[] {
  if (cache) return cache;
  const out: Source[] = [];
  const paths = listed();
  if (paths) fromGit(paths, out);
  else walk(ROOT, '', out);
  cache = out.sort((a, b) => (a.path < b.path ? -1 : 1));
  return cache;
}

/** Counts per file, for the files where the count is above zero. */
export function countBy(pick: (s: Source) => number): Record<string, number> {
  const out: Record<string, number> = {};
  for (const s of sources()) {
    const n = pick(s);
    if (n > 0) out[s.path] = n;
  }
  return out;
}

export const countMatches = (s: Source, re: RegExp, skipLine?: (l: string) => boolean) =>
  s.lines.reduce((n, l) => n + (skipLine?.(l) ? 0 : (l.match(re)?.length ?? 0)), 0);

export interface Verdict {
  grew: string[];
  shrank: string[];
}

/**
 * A count may only go down. Equal passes; more fails (`grew`); fewer fails until the baseline is lowered (`shrank`).
 * `absentOk` names baseline files that may be missing from this checkout (a folder that is not published).
 */
export function compare(
  now: Record<string, number>,
  base: Record<string, number>,
  absentOk: (file: string) => boolean = () => false,
): Verdict {
  const grew: string[] = [];
  const shrank: string[] = [];
  for (const [file, n] of Object.entries(now)) {
    const b = base[file] ?? 0;
    if (n > b) grew.push(`${file}: ${n} (was ${b})`);
  }
  for (const [file, b] of Object.entries(base)) {
    const n = now[file] ?? 0;
    if (n === 0 && absentOk(file)) continue;
    if (n < b) shrank.push(`${file}: ${n} (baseline ${b})`);
  }
  return { grew, shrank };
}

export const sortKeys = <T>(o: Record<string, T>): Record<string, T> =>
  Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
