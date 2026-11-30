/**
 * ------------------------------------------------------------------
 *  Title    |  Reach: finding the folders a notebook needs
 *  Ref      |  RP2b item 2
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Nobody sets scope by hand, so the folders a notebook
 *           |  needs are worked out from what the person does: a
 *           |  folder or repository named in their own message, a
 *           |  file dropped in, and what their own code points at (a
 *           |  local path dependency in package.json, pyproject.toml,
 *           |  requirements or Cargo.toml, a compose file's build
 *           |  paths and bind mounts, a local submodule address, a go
 *           |  replace line).
 *  How      |  Plain functions with no state. `folderMentions` matches
 *           |  a message against folders the person already has (never
 *           |  against anything it was told to look for), and
 *           |  `codePointers` reads a few project files at the folder's
 *           |  top level (each at most 256 KB) and returns the real
 *           |  folders they point at outside the project.
 *  Note     |  Nothing here widens reach: it only names candidates.
 *           |  The service vets each one (safety, known, private) and
 *           |  the tier decides what happens next.
 * ------------------------------------------------------------------
 */

import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { isCoveredPath } from '../files/pathrules';

/** Words too common to mean a folder by themselves. */
const GENERIC = new Set([
  'code',
  'docs',
  'test',
  'tests',
  'data',
  'home',
  'work',
  'repo',
  'repos',
  'project',
  'projects',
  'main',
  'temp',
  'tmp',
  'build',
  'dist',
  'src',
  'lib',
  'app',
  'apps',
  'site',
]);

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The label a folder is called by: its last name. */
export const labelOf = (p: string): string => basename(p.replace(/[\\/]+$/, '')) || p;

/**
 * The known folders a message names: by their full path, or by their own name as a whole word (names under four
 * characters and everyday words such as "code" or "docs" do not count). At most `max` come back.
 */
export function folderMentions(text: string, known: readonly string[], max = 3): string[] {
  const out: string[] = [];
  const low = text.toLowerCase();
  for (const p of known) {
    if (out.length >= max) break;
    const label = labelOf(p);
    const byPath = low.includes(p.toLowerCase().split('\\').join('/')) || low.includes(p.toLowerCase());
    const byName =
      label.length >= 4 &&
      !GENERIC.has(label.toLowerCase()) &&
      new RegExp(`(^|[^A-Za-z0-9_-])${escapeRe(label)}($|[^A-Za-z0-9_-])`, 'i').test(text);
    if ((byPath || byName) && !out.includes(p)) out.push(p);
  }
  return out;
}

const DOWNLOAD =
  /\b(i\s+(?:just\s+|have\s+just\s+|'ve\s+just\s+)?downloaded|(?:just|recently)\s+downloaded|(?:my|the)\s+(?:latest|last|newest|recent)\s+download|the\s+download(?:ed)?\s+file)\b/i;

/** Does the message talk about a file the person just downloaded? */
export const mentionsDownload = (text: string): boolean => DOWNLOAD.test(text);

/* ---- what the person's own code points at ---------------------------------- */

const READ_LIMIT = 256 * 1024;
const COMPOSE = /^(docker-)?compose(\.[\w.-]+)?\.ya?ml$/i;

const readSmall = async (p: string): Promise<string | null> => {
  try {
    const st = await stat(p);
    if (!st.isFile() || st.size > READ_LIMIT) return null;
    return await readFile(p, 'utf8');
  } catch {
    return null;
  }
};

const strings = (v: unknown, into: string[] = []): string[] => {
  if (typeof v === 'string') into.push(v);
  else if (v && typeof v === 'object') for (const x of Object.values(v)) strings(x, into);
  return into;
};

const LOCAL_SPEC = /^(?:file|link|portal):(?!\/\/)(.+)$/;

function fromPackageJson(text: string): string[] {
  let j: Record<string, unknown>;
  try {
    j = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const k of [
    'dependencies',
    'devDependencies',
    'optionalDependencies',
    'peerDependencies',
    'resolutions',
    'overrides',
  ])
    for (const s of strings(j[k])) {
      const m = LOCAL_SPEC.exec(s.trim());
      if (m?.[1]) out.push(m[1]);
    }
  return out;
}

/** `path = "../x"` in pyproject.toml and Cargo.toml. */
const fromPathKeys = (text: string): string[] =>
  [...text.matchAll(/\bpath\s*=\s*["']([^"']+)["']/g)]
    .map((m) => m[1] as string)
    .filter((s): s is string => !!s);

const fromRequirements = (text: string): string[] =>
  text
    .split(/\r?\n/)
    .map(
      (l) =>
        /^\s*(?:-e|--editable)\s+(?:file:)?(\.{1,2}[\\/]\S*)/.exec(l)?.[1] ??
        /^\s*(?:file:)?(\.\.[\\/]\S*)\s*$/.exec(l)?.[1],
    )
    .filter((s): s is string => !!s);

function fromCompose(text: string): string[] {
  const out: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const build = /^\s*build:\s*["']?([^\s"'#]+)["']?\s*(?:#.*)?$/.exec(line);
    if (build?.[1]) out.push(build[1]);
    const ctx = /^\s*context:\s*["']?([^\s"'#]+)["']?\s*(?:#.*)?$/.exec(line);
    if (ctx?.[1]) out.push(ctx[1]);
    const mount = /^\s*-\s*["']?(\.{1,2}[\\/][^:"'\s]*):/.exec(line);
    if (mount?.[1]) out.push(mount[1]);
  }
  return out;
}

/** A submodule whose address is a folder on this computer (the others are inside the project already). */
const fromSubmodules = (text: string): string[] =>
  [...text.matchAll(/^\s*url\s*=\s*(.+?)\s*$/gm)]
    .map((m) => (m[1] as string).replace(/^file:\/\//, ''))
    .filter((u) => /^(\.{1,2}[\\/]|[a-zA-Z]:[\\/]|\/(?!\/))/.test(u));

const fromGoMod = (text: string): string[] =>
  [...text.matchAll(/=>\s+(\.{1,2}[\\/]\S*)/g)].map((m) => m[1] as string);

/**
 * The real folders the project's own files point at that are outside the project folder. A target that is
 * missing, is not a folder, sits inside a dependency folder, or is the project itself is left out.
 */
export async function codePointers(projectDir: string): Promise<string[]> {
  const names = await readdir(projectDir).catch(() => [] as string[]);
  const raw: string[] = [];
  const take = async (file: string, read: (t: string) => string[]) => {
    const t = names.includes(file) ? await readSmall(join(projectDir, file)) : null;
    if (t) raw.push(...read(t));
  };
  await take('package.json', fromPackageJson);
  await take('pyproject.toml', fromPathKeys);
  await take('Cargo.toml', fromPathKeys);
  await take('go.mod', fromGoMod);
  await take('.gitmodules', fromSubmodules);
  for (const n of names.filter((n) => /^requirements[\w.-]*\.txt$/i.test(n))) await take(n, fromRequirements);
  for (const n of names.filter((n) => COMPOSE.test(n))) await take(n, fromCompose);

  const home = await realpath(projectDir).catch(() => projectDir);
  const out: string[] = [];
  for (const r of raw.slice(0, 200)) {
    const target = await realpath(isAbsolute(r) ? r : resolve(projectDir, r)).catch(() => null);
    if (!target || !(await stat(target).catch(() => null))?.isDirectory()) continue;
    if (/[\\/]node_modules([\\/]|$)/.test(target)) continue;
    if (isCoveredPath(target, home) || out.some((o) => o.toLowerCase() === target.toLowerCase())) continue;
    out.push(target);
  }
  return out;
}

/** The folder a dropped path stands for: a folder is itself, a file is the folder it is in. */
export async function folderOfDrop(path: string): Promise<string | null> {
  const st = await stat(path).catch(() => null);
  if (!st) return null;
  return st.isDirectory() ? path : dirname(path);
}
