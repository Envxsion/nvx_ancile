/**
 * ------------------------------------------------------------------
 *  Title    |  Canonical paths
 *  Ref      |  DESIGN.md §5.3 · files/confine.ts · codeintel/target.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  One folder has several spellings: a Windows 8.3 short
 *           |  name (C:\Users\RUNNER~1\... for C:\Users\runneradmin\...),
 *           |  a link or junction, other capitals, macOS's /var for
 *           |  /private/var. Tools report the real one; a person or a
 *           |  setting may give any. Two spellings of one place never
 *           |  compare equal as text, so a result is wrongly "outside
 *           |  the project" and a path is shown whole instead of
 *           |  relative. This is the one place that turns a spelling
 *           |  into the real one before anything is compared.
 *  How      |  canonicalPath uses the operating system's own answer
 *           |  (node:fs/promises realpath, which is libuv's, so it
 *           |  expands short names and links; the callback and sync
 *           |  `fs.realpath` do NOT on Windows, only `.native` does).
 *           |  A place that is not made yet is read through the nearest
 *           |  folder that is there, with the rest as it was given (a
 *           |  root that does not exist yet still compares with the
 *           |  paths below it). canonicalProject does it for a project's
 *           |  folder and each of its roots.
 *  Note     |  Not a security check: files/confine.ts decides what may
 *           |  be reached. This only makes the answer comparable.
 * ------------------------------------------------------------------
 */

import { realpathSync } from 'node:fs';
import { realpath } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';

/** What a project folder is, as far as this file cares (codeintel/target.ts `Project` is the same shape). */
export interface HasRoots {
  dir: string;
  roots: string[];
}

/**
 * The real, long-named path of `p`. A place that is not there is read through the nearest folder that is, and the
 * rest is put back as it was given; nothing at all there gives `p` itself.
 */
export async function canonicalPath(p: string): Promise<string> {
  const tail: string[] = [];
  for (let cur = p; ; ) {
    try {
      const real = await realpath(cur);
      return tail.length ? join(real, ...tail) : real;
    } catch {
      const up = dirname(cur);
      if (up === cur) return p;
      tail.unshift(basename(cur));
      cur = up;
    }
  }
}

/** The same, for code that cannot wait. `.native` is the one that expands Windows short names. */
export function canonicalPathSync(p: string): string {
  const tail: string[] = [];
  for (let cur = p; ; ) {
    try {
      return tail.length ? join(realpathSync.native(cur), ...tail) : realpathSync.native(cur);
    } catch {
      const up = dirname(cur);
      if (up === cur) return p;
      tail.unshift(basename(cur));
      cur = up;
    }
  }
}

/** A project with its folder and every root in their real spelling. Anything else it carries is kept. */
export async function canonicalProject<P extends HasRoots>(
  project: P,
  real: (p: string) => Promise<string> = canonicalPath,
): Promise<P> {
  const [dir, roots] = await Promise.all([real(project.dir), Promise.all(project.roots.map((r) => real(r)))]);
  return { ...project, dir, roots };
}
