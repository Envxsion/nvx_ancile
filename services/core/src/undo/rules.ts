/**
 * ------------------------------------------------------------------
 *  Title    |  What the shadow store keeps, and what it leaves out
 *  Ref      |  spec LB5 (item 2) · permissions/
 *           |  protected.ts (the one table of protected files)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  One place that says which files a checkpoint stores.
 *           |  Everything in the folder is stored except: the folder's
 *           |  own `.git`; rebuildable folders; files over 25 MB (listed,
 *           |  not stored); links; and protected files, so no secret is
 *           |  ever copied into the data folder.
 *  How      |  The folders go in the shadow repo's own `info/exclude`
 *           |  and are passed to `ls-files` with `--exclude-from`, never
 *           |  `--exclude-standard`: the project's `.gitignore` is not
 *           |  read, so an ignored file an agent deletes still comes
 *           |  back. Protected files are matched on the path with the
 *           |  table in permissions/protected.ts, before anything is
 *           |  added.
 *  Note     |  Nothing here writes to the project.
 * ------------------------------------------------------------------
 */

import { PROTECTED_FILES } from '../permissions/protected';

/** Folders a build or an install makes again: not stored, named in "What Undo covers". */
export const EXCLUDED_FOLDERS: readonly string[] = [
  'node_modules',
  '.venv',
  'venv',
  '__pycache__',
  'dist',
  'build',
  'target',
  '.next',
  '.turbo',
  '.cache',
];

/** A file over this is listed but not stored. */
export const MAX_FILE_BYTES = 25 * 1024 * 1024;

/** The shadow repo's `info/exclude`: the rebuildable folders at any depth, and the folder's own `.git`. */
export const EXCLUDE_FILE_TEXT = `${['.git', ...EXCLUDED_FOLDERS].map((f) => `${f}/`).join('\n')}\n.git\n`;

/** Attributes that stop git changing bytes: no line-end conversion, no filters (LFS), no `$Id$` expansion. */
export const ATTRIBUTES_TEXT = '* -text -filter -ident -working-tree-encoding -eol -diff -merge\n';

/** Is this path (relative, with `/`) one of the protected files? Such a file is never stored. */
export function isProtectedPath(rel: string): boolean {
  return PROTECTED_FILES.test(rel);
}

/** Does this relative path sit inside an excluded folder, or inside a `.git`? */
export function isExcludedPath(rel: string): boolean {
  const segs = rel.split('/');
  for (let i = 0; i < segs.length - 1; i++) {
    const s = segs[i] as string;
    if (s === '.git' || EXCLUDED_FOLDERS.includes(s)) return true;
  }
  return segs.at(-1) === '.git';
}
