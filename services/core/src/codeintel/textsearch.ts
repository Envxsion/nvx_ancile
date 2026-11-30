/**
 * ------------------------------------------------------------------
 *  Title    |  Plain text search, for when no server is ready
 *  Ref      |  CD1a · item 1
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A language server can be slow to start on a big
 *           |  project, off, or crashed. The `code_*` tools still
 *           |  answer: they look for the word in the project's source
 *           |  files and say that is what they did.
 *  How      |  Walks the allowed roots (never a link, never a
 *           |  dependency or build folder), reads source files of the
 *           |  language asked for, and matches a whole word. A
 *           |  declaration is a line that starts like one in that
 *           |  language (`function x`, `def x`, `fn x`, `func x`).
 *           |  Bounded in files, bytes, hits and time; when a bound is
 *           |  hit the answer says "truncated".
 *  Note     |  This finds where a name is written, not what it
 *           |  means: two things with one name are both found. The
 *           |  tools word every answer from here accordingly, and
 *           |  never use it for a rename.
 * ------------------------------------------------------------------
 */

import { readdir, readFile, stat } from 'node:fs/promises';
import { extname, join } from 'node:path';

export interface TextHit {
  file: string;
  /** 1-based. */
  line: number;
  /** 1-based. */
  column: number;
  /** The line, without its end. */
  text: string;
}

export interface TextDeclaration extends TextHit {
  name: string;
  kind: string;
  /** 1-based, the line before the next declaration in the file (a rough end). */
  endLine: number;
}

export interface SearchBudget {
  maxFiles: number;
  maxFileBytes: number;
  maxHits: number;
  maxMs: number;
}

export const DEFAULT_BUDGET: SearchBudget = {
  maxFiles: 4000,
  maxFileBytes: 1_000_000,
  maxHits: 200,
  maxMs: 3000,
};

/** Folders that hold other people's code or build output. */
const SKIP = new Set([
  'node_modules',
  '.git',
  'dist',
  'build',
  'target',
  'out',
  '.next',
  '.venv',
  'venv',
  '__pycache__',
  '.tox',
  '.mypy_cache',
  '.cache',
  'coverage',
]);

const NAME = String.raw`([A-Za-z_$][\w$]*)`;

/** How a declaration starts, by extension. Group 1 is the keyword, group 2 the name. */
function declarationPattern(ext: string): RegExp | null {
  switch (ext) {
    case '.ts':
    case '.tsx':
    case '.mts':
    case '.cts':
    case '.js':
    case '.jsx':
    case '.mjs':
    case '.cjs':
      return new RegExp(
        String.raw`^\s*(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(function\*?|class|interface|type|enum|const|let|var|namespace)\s+${NAME}`,
      );
    case '.py':
    case '.pyi':
      return new RegExp(String.raw`^\s*(?:async\s+)?(def|class)\s+${NAME}`);
    case '.rs':
      return new RegExp(
        String.raw`^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:unsafe\s+)?(?:const\s+)?(fn|struct|enum|trait|type|static|mod|const)\s+${NAME}`,
      );
    case '.go':
      return new RegExp(String.raw`^\s*(func|type|var|const)\s+(?:\([^)]*\)\s*)?${NAME}`);
    default:
      return null;
  }
}

const KIND: Record<string, string> = {
  'function*': 'function',
  def: 'function',
  fn: 'function',
  func: 'function',
  const: 'constant',
  let: 'variable',
  var: 'variable',
  static: 'variable',
  mod: 'module',
  namespace: 'module',
  type: 'type',
};
const kindOf = (kw: string): string => KIND[kw] ?? kw;

/** Every declaration in one file's text. */
export function declarationsIn(text: string, file: string): TextDeclaration[] {
  const re = declarationPattern(extname(file).toLowerCase());
  if (!re) return [];
  const lines = text.split(/\r?\n/);
  const found: TextDeclaration[] = [];
  lines.forEach((l, i) => {
    const m = re.exec(l);
    if (!m?.[2]) return;
    found.push({
      file,
      line: i + 1,
      column: l.indexOf(m[2], m.index) + 1,
      text: l,
      name: m[2],
      kind: kindOf(m[1] ?? 'symbol'),
      endLine: lines.length,
    });
  });
  found.forEach((d, n) => {
    const next = found[n + 1];
    if (next) d.endLine = Math.max(d.line, next.line - 1);
  });
  return found;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The whole word under a 1-based line and column, or null. */
export function wordAt(text: string, line: number, column: number): string | null {
  const l = text.split(/\r?\n/)[line - 1];
  if (l === undefined) return null;
  let a = Math.min(Math.max(column - 1, 0), l.length);
  let b = a;
  while (a > 0 && /[\w$]/.test(l[a - 1] ?? '')) a--;
  while (b < l.length && /[\w$]/.test(l[b] ?? '')) b++;
  return b > a ? l.slice(a, b) : null;
}

export interface Walked {
  files: string[];
  truncated: boolean;
}

/** The source files under the roots, for the extensions asked for. */
export async function sourceFiles(
  roots: string[],
  exts: ReadonlySet<string>,
  budget: SearchBudget,
): Promise<Walked> {
  const files: string[] = [];
  const t0 = Date.now();
  let truncated = false;
  const walk = async (dir: string): Promise<void> => {
    if (truncated) return;
    let entries: import('node:fs').Dirent[];
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      if (files.length >= budget.maxFiles || Date.now() - t0 > budget.maxMs) {
        truncated = true;
        return;
      }
      if (e.isSymbolicLink()) continue;
      const p = join(dir, e.name);
      if (e.isDirectory()) {
        if (!SKIP.has(e.name)) await walk(p);
      } else if (e.isFile() && exts.has(extname(e.name).toLowerCase())) files.push(p);
    }
  };
  for (const r of roots) await walk(r);
  return { files, truncated };
}

async function readSmall(file: string, max: number): Promise<string | null> {
  try {
    if ((await stat(file)).size > max) return null;
    return await readFile(file, 'utf8');
  } catch {
    return null;
  }
}

export interface Found<T> {
  hits: T[];
  truncated: boolean;
}

/** Where a name is declared. */
export async function findDeclarations(
  roots: string[],
  name: string,
  exts: ReadonlySet<string>,
  budget: SearchBudget = DEFAULT_BUDGET,
  match: (declared: string) => boolean = (d) => d === name,
): Promise<Found<TextDeclaration>> {
  const { files, truncated } = await sourceFiles(roots, exts, budget);
  const hits: TextDeclaration[] = [];
  const cut = truncated;
  for (const f of files) {
    const text = await readSmall(f, budget.maxFileBytes);
    if (text === null) continue;
    for (const d of declarationsIn(text, f))
      if (match(d.name)) {
        if (hits.length >= budget.maxHits) return { hits, truncated: true };
        hits.push(d);
      }
  }
  return { hits, truncated: cut };
}

/** Where a name is written, as a whole word. */
export async function findWord(
  roots: string[],
  word: string,
  exts: ReadonlySet<string>,
  budget: SearchBudget = DEFAULT_BUDGET,
): Promise<Found<TextHit>> {
  const { files, truncated } = await sourceFiles(roots, exts, budget);
  const re = new RegExp(`(?<![\\w$])${escapeRe(word)}(?![\\w$])`);
  const hits: TextHit[] = [];
  for (const f of files) {
    const text = await readSmall(f, budget.maxFileBytes);
    if (text === null || !text.includes(word)) continue;
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i] as string;
      const m = re.exec(l);
      if (!m) continue;
      if (hits.length >= budget.maxHits) return { hits, truncated: true };
      hits.push({ file: f, line: i + 1, column: m.index + 1, text: l });
    }
  }
  return { hits, truncated };
}
