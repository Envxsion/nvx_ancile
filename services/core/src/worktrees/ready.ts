/**
 * ------------------------------------------------------------------
 *  Title    |  Run worktrees: getting a folder ready to work in
 *  Ref      |  RP2a item 2
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A fresh worktree has only what git tracks. This brings
 *           |  across what the project needs and git ignores: files
 *           |  from the list the project checks in, and its
 *           |  dependency folders as links (never copies).
 *  How      |  `readConfig` reads and checks .ancile/worktree.json in
 *           |  the new folder (the checked-in copy). `bringAcross`
 *           |  copies the listed files and links the listed folders
 *           |  and the ignored dependency folders git names
 *           |  (node_modules, .venv, venv). A link is a junction on
 *           |  Windows (no privilege needed) and a directory link
 *           |  elsewhere.
 *  Note     |  Every path is checked to stay inside the project, both
 *           |  by name and after links are followed; a bad list is
 *           |  said in the card's notes and nothing from it is used.
 *           |  A secret-looking file is copied only when the list
 *           |  names it. Removing a link never reaches what it
 *           |  points at (`removeLinks`).
 * ------------------------------------------------------------------
 */

import { copyFile, cp, lstat, mkdir, readFile, realpath, stat, symlink, unlink } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { WorktreeConfig } from '@nvx/contracts';
import { runGit } from '../repos/git';

/** Dependency folders that are linked whenever git ignores them in the project. */
export const DEPENDENCY_DIRS = ['node_modules', '.venv', 'venv'];

/** A listed folder is copied only up to this size; anything bigger belongs in `link`. */
const COPY_DIR_LIMIT = 20 * 1024 * 1024;

export interface ReadConfig {
  config: WorktreeConfig;
  /** Said on the card when the list could not be used. */
  problem: string | null;
}

const EMPTY: WorktreeConfig = WorktreeConfig.parse({});

/** The project's list, from the new folder's checked-in `.ancile/worktree.json`. */
export async function readConfig(root: string): Promise<ReadConfig> {
  const file = join(root, '.ancile', 'worktree.json');
  let text: string;
  try {
    const s = await stat(file);
    if (!s.isFile() || s.size > 64 * 1024)
      return { config: EMPTY, problem: '.ancile/worktree.json is not a small file, so it was not used.' };
    text = await readFile(file, 'utf8');
  } catch {
    return { config: EMPTY, problem: null };
  }
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { config: EMPTY, problem: '.ancile/worktree.json is not valid JSON, so it was not used.' };
  }
  const parsed = WorktreeConfig.safeParse(json);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    return {
      config: EMPTY,
      problem: `.ancile/worktree.json was not used: ${first?.message ?? 'it does not match the list format'}.`,
    };
  }
  return { config: parsed.data, problem: null };
}

/** True when `child` is `parent` or inside it, comparing the way the disk does (Windows ignores case). */
export function isInside(parent: string, child: string): boolean {
  const fold = (p: string) => (process.platform === 'win32' ? p.toLowerCase() : p);
  const rel = relative(fold(resolve(parent)), fold(resolve(child)));
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

/** The ignored dependency folders git sees in a project, as paths relative to its root. */
export async function ignoredDependencyDirs(srcRoot: string): Promise<string[]> {
  const r = await runGit(
    srcRoot,
    ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory'],
    {
      timeoutMs: 20_000,
    },
  );
  if (r.code !== 0) return [];
  return r.stdout
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.endsWith('/') && DEPENDENCY_DIRS.includes(l.slice(0, -1).split('/').pop() ?? ''))
    .map((l) => l.slice(0, -1));
}

export interface BroughtAcross {
  notes: string[];
  /** Absolute paths of the links made. */
  links: string[];
}

async function dirBytes(dir: string, cap: number): Promise<number> {
  const { readdir } = await import('node:fs/promises');
  let total = 0;
  const walk = async (d: string): Promise<void> => {
    for (const e of await readdir(d, { withFileTypes: true })) {
      if (total > cap) return;
      const p = join(d, e.name);
      if (e.isDirectory()) await walk(p);
      else if (e.isFile()) total += (await stat(p)).size;
    }
  };
  await walk(dir);
  return total;
}

/**
 * Copy the listed files, link the listed folders, and link the project's ignored dependency folders.
 * Anything that cannot be done is said in `notes`; the run still gets its folder.
 */
export async function bringAcross(
  src: string,
  dst: string,
  config: WorktreeConfig,
  extraLinks: string[],
): Promise<BroughtAcross> {
  const notes: string[] = [];
  const links: string[] = [];
  const srcReal = await realpath(src).catch(() => src);

  for (const p of config.copy) {
    const from = resolve(src, p);
    const to = resolve(dst, p);
    try {
      if (!isInside(src, from) || !isInside(dst, to)) throw new Error('outside');
      const real = await realpath(from);
      if (!isInside(srcReal, real)) throw new Error('outside');
      const s = await stat(real);
      await mkdir(dirname(to), { recursive: true });
      if (s.isDirectory()) {
        if ((await dirBytes(real, COPY_DIR_LIMIT)) > COPY_DIR_LIMIT) {
          notes.push(`${p} is too big to copy. List it under "link" in .ancile/worktree.json instead.`);
          continue;
        }
        await cp(real, to, { recursive: true, dereference: false, errorOnExist: false, force: false });
      } else await copyFile(real, to);
      notes.push(`Copied ${p}`);
    } catch {
      notes.push(`Could not copy ${p}: it is not there, or it is outside the project.`);
    }
  }

  const wanted = [...new Set([...config.link, ...extraLinks].map((p) => p.replace(/\\/g, '/')))];
  for (const p of wanted) {
    const from = resolve(src, p);
    const to = resolve(dst, p);
    try {
      if (!isInside(src, from) || !isInside(dst, to)) throw new Error('outside');
      const real = await realpath(from);
      if (!isInside(srcReal, real)) throw new Error('outside');
      if (!(await stat(real)).isDirectory()) throw new Error('not a folder');
      const there = await lstat(to).then(
        (s) => s,
        () => null,
      );
      if (there) {
        notes.push(`${p} is part of the project, so it was not linked.`);
        continue;
      }
      await mkdir(dirname(to), { recursive: true });
      await symlink(real, to, process.platform === 'win32' ? 'junction' : 'dir');
      links.push(to);
      notes.push(`Linked ${p}`);
    } catch {
      notes.push(`Could not link ${p}: it is not there, or it is outside the project.`);
    }
  }
  return { notes, links };
}

/** Remove links we made. `unlink` takes a junction or a directory link away without touching its target. */
export async function removeLinks(links: string[]): Promise<void> {
  for (const l of links) {
    try {
      if ((await lstat(l)).isSymbolicLink()) await unlink(l);
    } catch {
      /* already gone */
    }
  }
}

/** A path inside `base`, as forward slashes, or null when it is not inside. */
export function relativeInside(base: string, p: string): string | null {
  if (!isInside(base, p)) return null;
  return relative(resolve(base), resolve(p)).split(sep).join('/');
}
