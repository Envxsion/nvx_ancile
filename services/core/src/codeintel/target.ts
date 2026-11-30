/**
 * ------------------------------------------------------------------
 *  Title    |  Which file, and where in it
 *  Ref      |  CD1a · item 5, scope
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Turn what an agent typed (a path, a 1-based line, a
 *           |  symbol or a column) into a file inside the notebook's
 *           |  project folder and a position in it, or refuse with an
 *           |  AncileError. This is the one place scope is enforced:
 *           |  a path outside the project folder never gets as far as
 *           |  a language server or a read.
 *  How      |  The path is resolved against the project folder and
 *           |  confined on the real disk (files/confine.ts: links,
 *           |  junctions and ".." that leave the allowed roots are
 *           |  refused). The server's root is the nearest folder with
 *           |  one of its marker files, never above the allowed root
 *           |  the file is in. A file over 2 MB is refused.
 *  Note     |  A Windows path may come as "/C:/a/b" (the form the file
 *           |  tools show) or "C:\a\b"; both work. Letter case follows
 *           |  the disk (files/pathrules.ts).
 * ------------------------------------------------------------------
 */

import { createHash } from 'node:crypto';
import { access, readFile, stat } from 'node:fs/promises';
import { isAbsolute, join, relative } from 'node:path';
import { AncileError } from '@nvx/contracts';
import { confineRead, PATH_ESCAPE } from '../files/confine';
import { isInsidePath } from '../files/pathrules';
import { rootFor, type ServerDef, serverForFile } from './catalogue';
import type { Position } from './client';
import { codeErrors } from './errors';

export interface Project {
  dir: string;
  /** The real folders inside it that agents may use (a limited folder's allowed parts). */
  roots: string[];
}

export interface Target {
  project: Project;
  /** The real path. */
  file: string;
  /** Relative to the project folder, with forward slashes. */
  rel: string;
  text: string;
  lines: string[];
  sha: string;
  def: ServerDef;
  languageId: string;
  /** The folder the language server is rooted at for this file. */
  root: string;
}

export const MAX_FILE_BYTES = 2 * 1024 * 1024;

const exists = (p: string) =>
  access(p).then(
    () => true,
    () => false,
  );

/** "/C:/a/b" (a posix-form Windows path) to "C:/a/b"; anything else unchanged. */
const nativeOf = (p: string): string => (/^\/[a-zA-Z]:[\\/]/.test(p) ? p.slice(1) : p);

export const sha256 = (data: Buffer | string): string => createHash('sha256').update(data).digest('hex');

/** The path shown to an agent: relative to the project folder, forward slashes. */
export function relOf(project: Project, file: string): string {
  let rel = relative(project.dir, file);
  if (rel.startsWith('..') || isAbsolute(rel)) {
    const root = project.roots.find((r) => isInsidePath(file, r));
    rel = root ? relative(root, file) : file;
  }
  return rel.split('\\').join('/');
}

/** Is a real path inside one of the allowed roots? (Without reading anything.) */
export const insideProject = (project: Project, file: string): boolean =>
  project.roots.some((r) => isInsidePath(file, r));

/** Confine a typed path to the project folder. */
export async function confine(project: Project, path: string): Promise<string> {
  const typed = nativeOf(String(path ?? '').trim());
  if (!typed) throw codeErrors.badPosition('No path was given.');
  const abs = isAbsolute(typed) ? typed : join(project.dir, typed);
  try {
    return (await confineRead(abs, project.roots)).path;
  } catch (e) {
    if (e instanceof AncileError && e.code === PATH_ESCAPE) throw codeErrors.outside(typed);
    throw e;
  }
}

/** Read a file the project folder holds, or null (outside it, missing, too large, not text). */
export async function readInside(
  project: Project,
  file: string,
): Promise<{ file: string; text: string } | null> {
  try {
    const real = (await confineRead(file, project.roots)).path;
    if ((await stat(real)).size > MAX_FILE_BYTES) return null;
    return { file: real, text: (await readFile(real)).toString('utf8') };
  } catch {
    return null;
  }
}

export async function loadTarget(project: Project, path: string): Promise<Target> {
  const real = await confine(project, path);
  const found = serverForFile(real);
  if (!found) throw codeErrors.unsupported(relOf(project, real));
  let buf: Buffer;
  try {
    const info = await stat(real);
    if (!info.isFile()) throw codeErrors.badPosition(`${relOf(project, real)} is not a file.`);
    if (info.size > MAX_FILE_BYTES) throw codeErrors.tooLarge(relOf(project, real));
    buf = await readFile(real);
  } catch (e) {
    if (e instanceof AncileError) throw e;
    throw codeErrors.badPosition(`${relOf(project, real)} could not be read.`);
  }
  const text = buf.toString('utf8');
  const ceiling = project.roots.find((r) => isInsidePath(real, r)) ?? project.dir;
  return {
    project,
    file: real,
    rel: relOf(project, real),
    text,
    lines: text.split(/\r?\n/),
    sha: sha256(buf),
    def: found.def,
    languageId: found.languageId,
    root: await rootFor(found.def, real, ceiling, exists),
  };
}

export interface PlaceArgs {
  line: number;
  column?: number | undefined;
  symbol?: string | undefined;
}

/** Where in the file: the position for the server, and the word there. */
export function placeIn(
  t: Pick<Target, 'lines' | 'rel'>,
  a: PlaceArgs,
): { pos: Position; word: string | null } {
  const n = Math.floor(Number(a.line));
  if (!Number.isFinite(n) || n < 1 || n > t.lines.length)
    throw codeErrors.badPosition(
      `${t.rel} has ${t.lines.length} lines, and line ${String(a.line)} is not one of them.`,
    );
  const text = t.lines[n - 1] as string;
  let col = -1;
  if (a.symbol) {
    const s = a.symbol.trim();
    const whole = new RegExp(`(?<![\\w$])${s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w$])`).exec(text);
    col = whole ? whole.index : text.indexOf(s);
    if (col < 0) throw codeErrors.badPosition(`"${s}" is not on line ${n} of ${t.rel}.`);
  } else if (a.column !== undefined) {
    const c = Math.floor(Number(a.column));
    if (!Number.isFinite(c) || c < 1 || c > text.length + 1)
      throw codeErrors.badPosition(
        `Line ${n} of ${t.rel} has ${text.length} characters, and column ${String(a.column)} is not in it.`,
      );
    col = c - 1;
  } else {
    col = Math.max(0, text.search(/[\w$]/));
  }
  const re = /[\w$]/;
  let s = Math.min(col, text.length);
  let e = s;
  while (s > 0 && re.test(text[s - 1] ?? '')) s--;
  while (e < text.length && re.test(text[e] ?? '')) e++;
  return { pos: { line: n - 1, character: col }, word: e > s ? text.slice(s, e) : null };
}
