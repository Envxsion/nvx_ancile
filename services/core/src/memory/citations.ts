/**
 * ------------------------------------------------------------------
 *  Title    |  Memory entries that cite a file
 *  Ref      |  ROADMAP 0.2.0 M10 · DESIGN.md §6.2
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  An entry that says "the build is set up in
 *           |  `vite.config.ts`" is true only while that file is. It
 *           |  records the file's git hash when it is written, and
 *           |  goes stale when the hash changes: the file changed, or
 *           |  was deleted. A rename is followed, not mistaken for a
 *           |  deletion.
 *  How      |  extractCite() picks the first file named in the words
 *           |  that exists inside the folder. probeCite() hashes it
 *           |  again (git hash-object), and when it is gone reads the
 *           |  folder's history for renames (git's own rename
 *           |  detection, -M) and follows the chain to where it went.
 *  Note     |  Reads only: no git command here writes. A path that
 *           |  leaves the folder is never read. A folder that is not a
 *           |  git repository still gets hashes (hash-object needs
 *           |  none), but cannot follow a rename: it reads as deleted.
 * ------------------------------------------------------------------
 */

import { execFile } from 'node:child_process';
import { stat } from 'node:fs/promises';
import { isAbsolute, join, normalize, relative, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { gitProgram } from '../git/binary';
import type { CiteRef } from './states';

const run = promisify(execFile);
const MAX_BYTES = 2_000_000;

async function git(cwd: string, args: string[]): Promise<string | null> {
  try {
    const { stdout } = await run(await gitProgram(), ['-C', cwd, ...args], {
      maxBuffer: 8_000_000,
      windowsHide: true,
    });
    return stdout;
  } catch {
    return null;
  }
}

/** A path inside the folder, as git writes it (forward slashes), or null when it points outside. */
export function insideFolder(cwd: string, path: string): string | null {
  if (!path || isAbsolute(path) || path.includes('\0')) return null;
  const rel = normalize(path);
  const abs = resolve(cwd, rel);
  const back = relative(resolve(cwd), abs);
  if (!back || back.startsWith('..') || isAbsolute(back)) return null;
  return back.split(sep).join('/');
}

async function hashOf(cwd: string, rel: string): Promise<string | null> {
  const st = await stat(join(cwd, rel)).catch(() => null);
  if (!st?.isFile() || st.size > MAX_BYTES) return null;
  const out = await git(cwd, ['hash-object', '--', rel]);
  const h = out?.trim();
  return h && /^[0-9a-f]{40,64}$/.test(h) ? h : null;
}

const PATHLIKE = /(?:`([^`\s]+)`|(?<![\w/.-])((?:[\w@.-]+\/)+[\w@.-]+\.[A-Za-z0-9]{1,8})(?![\w/-]))/g;

/** The first file the words name that exists in the folder, with the hash it has now. */
export async function extractCite(cwd: string, text: string): Promise<CiteRef | null> {
  for (const m of text.matchAll(PATHLIKE)) {
    const raw = (m[1] ?? m[2] ?? '').replace(/[.,;:)]+$/, '');
    if (!/\.[A-Za-z0-9]{1,8}$/.test(raw)) continue;
    const rel = insideFolder(cwd, raw);
    if (!rel) continue;
    const hash = await hashOf(cwd, rel);
    if (hash) return { path: rel, hash };
  }
  return null;
}

export type Probe =
  | { kind: 'same' }
  | { kind: 'changed'; hash: string }
  | { kind: 'renamed'; path: string; hash: string; changed: boolean }
  | { kind: 'deleted' }
  | { kind: 'unknown' };

/** Where git says a file went: committed renames, oldest first, then renames staged but not yet committed. */
async function followRename(cwd: string, from: string): Promise<string | null> {
  const lines: string[] = [];
  const log = await git(cwd, ['log', '-M', '--diff-filter=R', '--name-status', '--format=', '-n', '500']);
  if (log) lines.push(...log.split('\n').reverse());
  const staged = await git(cwd, ['diff', 'HEAD', '-M', '--diff-filter=R', '--name-status']);
  if (staged) lines.push(...staged.split('\n'));
  let at = from;
  let moved = false;
  for (const line of lines) {
    const [status, a, b] = line.split('\t');
    if (status?.startsWith('R') && a === at && b) {
      at = b;
      moved = true;
    }
  }
  return moved ? at : null;
}

export async function probeCite(cwd: string, cite: CiteRef): Promise<Probe> {
  const rel = insideFolder(cwd, cite.path);
  if (!rel) return { kind: 'unknown' };
  const now = await hashOf(cwd, rel);
  if (now) return now === cite.hash ? { kind: 'same' } : { kind: 'changed', hash: now };
  // Gone from where it was: renamed (follow it) or deleted. A folder we cannot read is not evidence of either.
  if ((await stat(cwd).catch(() => null)) === null) return { kind: 'unknown' };
  const to = await followRename(cwd, rel);
  const target = to ? insideFolder(cwd, to) : null;
  const hash = target ? await hashOf(cwd, target) : null;
  if (target && hash) return { kind: 'renamed', path: target, hash, changed: hash !== cite.hash };
  return { kind: 'deleted' };
}
