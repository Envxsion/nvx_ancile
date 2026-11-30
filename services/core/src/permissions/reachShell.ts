/**
 * ------------------------------------------------------------------
 *  Title    |  The reach floor's reading of a shell command
 *  Ref      |  QF15g · spec QF15g (items 3 and 4)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  In a folder that reaches only some of its parts, a shell
 *           |  command asks unless it plainly stays in them. What the
 *           |  floor cannot read, it does not guess at.
 *  How      |  `reachesOutside` answers true (the floor asks) for a
 *           |  command it cannot parse, a grouped or substituted one, a
 *           |  dynamic word, a here-doc or here-string, a glob that
 *           |  starts in a part not allowed, `xargs`, `cd -`, `pushd`,
 *           |  `popd`, a check that ran out of its 20 file lookups, a
 *           |  recursive read with no path started in a part not allowed,
 *           |  a path through a link that leads out, and a version-control
 *           |  command whose output could hold an excluded file.
 *           |  `gitLimitedOk` is the version-control part, shared with
 *           |  the read-only list.
 *  Note     |  Device-only: paths are read for a decision and never kept.
 * ------------------------------------------------------------------
 */

import { existsSync, realpathSync } from 'node:fs';
import { parseShell } from './auto/shell';
import { isLimited, type ProjectFolder, posixOf, within } from './project';

/** A word that names a place: it has a separator, starts with a dot or the home folder, or names a drive. */
const PATH_LIKE = /[\\/]|^\.|^~|^[a-zA-Z]:/;
const GLOB = /[*?[]/;
/** Programs that run other commands from words the floor cannot see, or move the shell where it cannot follow. */
const LAUNCHERS = new Set(['xargs', 'pushd', 'popd', 'eval', 'source', '.', 'exec', 'parallel']);
/** Words a version-control command may open with (everything else may print or choose what it reads). */
const GIT_GLOBAL = /^(--no-pager|-P|--no-optional-locks|--literal-pathspecs)$/;
/** Flags that make `git log` print file text (patches, merged diffs, line histories). */
const GIT_PATCHY =
  /^(-[a-zA-Z]*[puLc]|--(patch|cc|combined|full-diff|word-diff|color-words|textconv|ext-diff))/;
const GIT_SOURCES = /^--(no-index|output|open-files-in-pager|exec|upload-pack|receive-pack)|^-O/;

/**
 * Can this version-control command's output hold the text of an excluded file? `pathspecs` is how many of its
 * words name a place (each of which the caller checks lies in an allowed part). status; log with no patch;
 * diff, show and blame with at least one pathspec, no `rev:path` word and no whole-repository diff.
 */
export function gitLimitedOk(args: string[], pathspecs: number): boolean {
  let k = 0;
  while (k < args.length && (args[k] as string).startsWith('-')) {
    if (!GIT_GLOBAL.test(args[k] as string)) return false;
    k++;
  }
  const sub = args[k];
  const rest = args.slice(k + 1);
  if (!sub) return false;
  const dd = rest.indexOf('--');
  const before = dd < 0 ? rest : rest.slice(0, dd);
  if (before.some((x) => !x.startsWith('-') && x.includes(':'))) return false;
  if (before.some((x) => GIT_SOURCES.test(x))) return false;
  if (sub === 'status') return true;
  if (sub === 'log') return !before.some((x) => GIT_PATCHY.test(x)) && !rest.includes('--full-diff');
  if (sub === 'diff' || sub === 'show' || sub === 'blame')
    return (
      pathspecs > 0 &&
      !before.includes('--full-diff') &&
      !(sub !== 'blame' && before.some((x) => /^-L/.test(x)))
    );
  return false;
}

const fsPath = (p: string) => p.replace(/^\/(?=[a-zA-Z]:)/, '');

/** A path with its links followed (the nearest folder that exists, then the rest as written). */
export function realOf(p: string): string {
  let cur = p;
  let rest = '';
  for (let i = 0; i < 64; i++) {
    if (/^\/?[a-zA-Z]:?$/.test(cur) || cur === '' || cur === '/') return p;
    try {
      const r = posixOf(realpathSync.native(fsPath(cur)));
      return rest ? `${r}/${rest}` : r;
    } catch {
      const at = cur.lastIndexOf('/');
      if (at < 0) return p;
      rest = rest ? `${cur.slice(at + 1)}/${rest}` : cur.slice(at + 1);
      cur = cur.slice(0, at);
    }
  }
  return p;
}

/** A word's place, resolved from `cwd` with ".." and "." folded (null: nowhere a file is, "~" for the home folder). */
export function placeOf(cwd: string, w: string): string | null {
  if (w === '/dev/null' || /^[a-z][a-z0-9+.-]*:\/\//i.test(w)) return null;
  if (w.startsWith('~')) return '~';
  const flat = w.split('\\').join('/');
  const abs = /^([a-zA-Z]:)?\//.test(flat) ? posixOf(flat.replace(/^([a-zA-Z]:)/, '/$1')) : `${cwd}/${flat}`;
  const out: string[] = [];
  for (const seg of abs.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') out.pop();
    else out.push(seg);
  }
  return `/${out.join('/')}`;
}

/** The allowed parts of a limited folder, as plain paths and as the disk has them (links followed). */
export function allowedPlaces(project: ProjectFolder) {
  const roots = project.roots.map(posixOf);
  const real = roots.map(realOf);
  return {
    roots,
    /** Inside an allowed part by its name, and still inside one once its links are followed. */
    ok: (p: string) => {
      if (!roots.some((r) => within(p, r))) return false;
      const rp = realOf(p);
      return rp === p || real.some((r) => within(rp, r)) || roots.some((r) => within(rp, r));
    },
  };
}

const flagValue = (w: string) =>
  w.startsWith('-') ? (w.includes('=') ? w.slice(w.indexOf('=') + 1) : '') : w;

const hasShort = (args: string[], letters: string) =>
  args.some((a) => /^-[a-zA-Z]+$/.test(a) && [...letters].some((l) => a.slice(1).includes(l)));

/** A program that reads every file below where it stands when it is given no place to read. */
function readsTreeAlone(name: string, args: string[]): boolean {
  if (/^(rg|ag|fd|find|du|tree)$/.test(name)) return true;
  if (name === 'ls') return hasShort(args, 'R') || args.includes('--recursive');
  if (/^(grep|egrep|fgrep)$/.test(name))
    return hasShort(args, 'rR') || args.some((a) => /^--(recursive|dereference-recursive)$/.test(a));
  if (name === 'findstr') return args.some((a) => /^\/s$/i.test(a));
  if (/^(get-childitem|gci|dir)$/.test(name)) return args.some((a) => /^[-/](recurse|s)$/i.test(a));
  return false;
}

/** True when the command could reach a part of the limited folder that is not allowed (or cannot be read). */
export function reachesOutside(command: string, project: ProjectFolder, start?: string): boolean {
  if (!isLimited(project)) return false;
  const parsed = parseShell(command);
  if (parsed.broken || parsed.grouped || parsed.subs.length) return true;
  const home = posixOf(start ?? project.dir);
  const allowed = allowedPlaces(project);
  let cwd = home;
  let stats = 0;
  let exhausted = false;
  // A bare word names a file when it is one where the shell is (one stat each, at most 20 a call).
  const isFile = (w: string) => {
    if (++stats > 20) {
      exhausted = true;
      return false;
    }
    return existsSync(`${cwd.replace(/^\/(?=[a-zA-Z]:)/, '')}/${w}`);
  };
  for (const sc of parsed.commands) {
    if (sc.heredocs.length || sc.herestrings.length) return true;
    if (sc.assigns.some((a) => a.dynamic)) return true;
    if (sc.words.some((w) => w.dynamic) || sc.redirects.some((r) => r.target?.dynamic)) return true;
    const words = sc.words.map((w) => w.value);
    const name = (words[0] ?? '').toLowerCase();
    const args = words.slice(1);
    if (LAUNCHERS.has(name)) return true;
    if (name === 'cd' && (!args[0] || args[0] === '-' || args[0].startsWith('-'))) return true;
    const named = [
      ...sc.words.slice(1).map((w) => ({ v: w.value, glob: !w.quoted })),
      ...sc.redirects.map((r) => ({ v: r.target?.value ?? '', glob: false })),
    ];
    let places = 0;
    for (const { v: w, glob } of named) {
      const v = flagValue(w);
      if (!v) continue;
      // A glob (unquoted, not a flag's value) stands for every name in its folder: that folder must be allowed.
      if (glob && !w.startsWith('-') && GLOB.test(v)) {
        const segs = v.split('\\').join('/').split('/');
        const at = segs.findIndex((s) => GLOB.test(s));
        if (segs.slice(at + 1).includes('..')) return true;
        const dir = segs.slice(0, at).join('/');
        const p = placeOf(cwd, dir === '' ? (v.startsWith('/') ? '/' : '.') : dir);
        if (p === null || p === '~' || !allowed.ok(p)) return true;
        places++;
        continue;
      }
      // After a cd, every plain word may be a file in the folder moved to; a cd's own word is always a place.
      if (!(PATH_LIKE.test(v) || cwd !== home || name === 'cd' || isFile(v))) continue;
      const p = placeOf(cwd, v);
      if (p === null) continue;
      if (p === '~' || !allowed.ok(p)) return true;
      places++;
    }
    if (exhausted) return true;
    if (name === 'git' && !gitLimitedOk(args, places)) return true;
    if (readsTreeAlone(name, args) && places === 0 && !allowed.ok(cwd)) return true;
    if (name === 'cd' && args[0]) cwd = placeOf(cwd, args[0]) ?? cwd;
  }
  return exhausted;
}
