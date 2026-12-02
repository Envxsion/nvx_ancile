/**
 * ------------------------------------------------------------------
 *  Title    |  Other spellings of a folder, for tests
 *  Ref      |  files/canonical.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A test that wants "the same folder, spelt another way":
 *           |  a link to it (a junction on Windows, which needs no
 *           |  rights; a symlink elsewhere) and, on a Windows volume
 *           |  that makes 8.3 names, its short name (what a hosted
 *           |  runner's temp folder is reached by).
 *  How      |  linkTo makes the link. shortNameOf asks cmd.exe for the
 *           |  short name and returns null when there is none to give
 *           |  (not Windows, or the volume makes no 8.3 names), so a
 *           |  test can skip itself and say why.
 *  Note     |  A path's short name only exists for a folder whose name
 *           |  does not fit 8.3, so a test makes a folder with a long
 *           |  name first.
 * ------------------------------------------------------------------
 */

import { spawnSync } from 'node:child_process';
import { symlinkSync } from 'node:fs';

/** Make `link` point at the folder `target`. Returns `link`. */
export function linkTo(target: string, link: string): string {
  symlinkSync(target, link, 'junction');
  return link;
}

/** The 8.3 short name of an existing path, or null when this computer gives it none that differs. */
export function shortNameOf(path: string): string | null {
  if (process.platform !== 'win32') return null;
  const r = spawnSync('cmd.exe', ['/d', '/s', '/c', `for %I in ("${path}") do @echo %~sI`], {
    encoding: 'utf8',
    windowsVerbatimArguments: true,
  });
  const short = r.status === 0 ? r.stdout.trim() : '';
  return short && short.toLowerCase() !== path.toLowerCase() ? short : null;
}
