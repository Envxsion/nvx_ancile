/**
 * ------------------------------------------------------------------
 *  Title    |  Path rules
 *  Ref      |  DESIGN.md §5.3 · ROADMAP SC1 · docs/permissions.md (path
 *           |  confinement) · 0.2.0 row PT3
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Folder rules must compare two paths the way the disk
 *           |  does, or a path typed in other capitals walks past a
 *           |  protected folder. Windows disks ignore letter case,
 *           |  macOS disks do unless the volume was made case-sensitive,
 *           |  Linux disks do not. macOS also stores names decomposed
 *           |  (NFD) where people type them composed (NFC). This is the
 *           |  one place that knows all of that.
 *  How      |  Windows: no case, never probed. macOS and Linux: the
 *           |  root's volume is probed (a few entries inside the root
 *           |  are looked up again with their letters' case flipped;
 *           |  the same device and inode means the volume ignores
 *           |  case). Until it is known, macOS assumes no case and
 *           |  Linux exact, so vfat, exFAT and casefold ext4 mounts
 *           |  are caught on Linux and case-sensitive volumes on
 *           |  macOS. Windows and macOS compare names as NFC. When the
 *           |  probe cannot decide the answer is "unknown", and
 *           |  unknown fails closed: isInsidePath (which grants
 *           |  access) compares exactly, isCoveredPath and isSamePath
 *           |  (which protect something) compare without case. Every
 *           |  comparer takes the platform as a parameter, so a test
 *           |  can be macOS, Windows or Linux on any host.
 *           |  Sync code that grants access cannot wait for a probe:
 *           |  knownCaseMode gives the answer already found for that
 *           |  root, starts the probe for next time, and says
 *           |  "unknown" (an exact match) until then.
 *  Note     |  Paths are split into segments here and not with
 *           |  node:path, because node:path takes its flavour from the
 *           |  host and always ignores case in its Windows flavour. A
 *           |  Windows-shaped path (C:\ or \\server) is read as one on
 *           |  any host. Unicode is lower-cased with toLowerCase(),
 *           |  not the volume's own table, which only differs for rare
 *           |  letters.
 * ------------------------------------------------------------------
 */

import { lstat, opendir } from 'node:fs/promises';
import { posix, win32 } from 'node:path';

/** How a volume treats letter case in names. */
export type CaseMode = 'insensitive' | 'sensitive' | 'unknown';

/** Finds out how the volume under `root` treats letter case. Never throws; "unknown" when it cannot tell. */
export type CaseProbe = (root: string) => Promise<CaseMode>;

/** What the answer is used for, which decides what "unknown" means. */
export type PathPurpose = 'allow' | 'protect';

/** What a platform does before anything is known about the volume. */
export function defaultCaseMode(platform: NodeJS.Platform): CaseMode {
  return platform === 'win32' || platform === 'darwin' ? 'insensitive' : 'sensitive';
}

/** Do this platform's volumes treat the composed and decomposed spelling of a name as one name? */
export const composes = (platform: NodeJS.Platform) => platform === 'win32' || platform === 'darwin';

/** Compare without case? Unknown grants nothing (exact) and protects everything (folded). */
export function foldsCase(mode: CaseMode, purpose: PathPurpose): boolean {
  return mode === 'insensitive' || (mode === 'unknown' && purpose === 'protect');
}

/** A path as the rules compare it: NFC where the volume would, lower-cased when case is ignored. */
export function comparisonKey(text: string, platform: NodeJS.Platform, fold: boolean): string {
  const nfc = composes(platform);
  let key = nfc ? text.normalize('NFC') : text;
  if (fold) {
    key = key.toLowerCase();
    if (nfc) key = key.normalize('NFC');
  }
  return key;
}

/** C:\ or C:/, \\server, \\?\ : a Windows path, whatever host this is. */
const WINDOWS_SHAPE = /^(?:[A-Za-z]:(?:[\\/]|$)|\\\\)/;

interface Parsed {
  /** "" for a posix path, "c:" or "//server/share" for a Windows one. */
  anchor: string;
  parts: string[];
}

/** An absolute path as its anchor and segments, "." and ".." resolved. Null when it is not absolute. */
function parse(path: string, win: boolean): Parsed | null {
  let rest = win ? path.replace(/\\/g, '/').replace(/^\/\/\?\//, '') : path;
  let anchor = '';
  if (win) {
    const unc = /^\/\/([^/]+)\/([^/]+)/.exec(rest);
    const drive = /^[A-Za-z]:(?=\/|$)/.exec(rest);
    if (unc) {
      anchor = unc[0];
      rest = rest.slice(anchor.length);
    } else if (drive) {
      anchor = drive[0];
      rest = rest.slice(anchor.length);
    } else if (!rest.startsWith('/')) return null;
  } else if (!rest.startsWith('/')) return null;
  const parts: string[] = [];
  for (const seg of rest.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') parts.pop();
    else parts.push(seg);
  }
  return { anchor, parts };
}

function parsePair(
  a: string,
  b: string,
  platform: NodeJS.Platform,
  fold: boolean,
): { a: Parsed; b: Parsed } | null {
  const win = platform === 'win32' || WINDOWS_SHAPE.test(a) || WINDOWS_SHAPE.test(b);
  const pa = parse(comparisonKey(a, platform, fold), win);
  const pb = parse(comparisonKey(b, platform, fold), win);
  return pa && pb && pa.anchor === pb.anchor ? { a: pa, b: pb } : null;
}

function startsWith(child: string[], root: string[]): boolean {
  return root.length <= child.length && root.every((seg, i) => seg === child[i]);
}

function inside(child: string, root: string, platform: NodeJS.Platform, fold: boolean): boolean {
  const pair = parsePair(child, root, platform, fold);
  return !!pair && startsWith(pair.a.parts, pair.b.parts);
}

/**
 * Is `child` the folder `root` or inside it, by whole segments? For deciding
 * what may be reached: when the volume is unknown the match is exact.
 */
export function isInsidePath(
  child: string,
  root: string,
  platform: NodeJS.Platform = process.platform,
  mode: CaseMode = defaultCaseMode(platform),
): boolean {
  return inside(child, root, platform, foldsCase(mode, 'allow'));
}

/**
 * Is `child` the folder `root` or inside it, for deciding what is kept out
 * (an excluded folder, a folder that belongs to another notebook)? When the
 * volume is unknown, case is ignored, so a variant cannot slip past.
 */
export function isCoveredPath(
  child: string,
  root: string,
  platform: NodeJS.Platform = process.platform,
  mode: CaseMode = defaultCaseMode(platform),
): boolean {
  return inside(child, root, platform, foldsCase(mode, 'protect'));
}

/** Are these the same folder or file? For protecting a root and for telling two entries apart; unknown ignores case. */
export function isSamePath(
  a: string,
  b: string,
  platform: NodeJS.Platform = process.platform,
  mode: CaseMode = defaultCaseMode(platform),
): boolean {
  const pair = parsePair(a, b, platform, foldsCase(mode, 'protect'));
  return !!pair && pair.a.parts.length === pair.b.parts.length && startsWith(pair.a.parts, pair.b.parts);
}

/**
 * The part of `child` below `root`, spelled as `child` spells it, or null when it is not inside.
 * [] is the root itself.
 */
export function partsBelow(
  child: string,
  root: string,
  platform: NodeJS.Platform = process.platform,
  mode: CaseMode = defaultCaseMode(platform),
): string[] | null {
  const fold = foldsCase(mode, 'allow');
  const pair = parsePair(child, root, platform, fold);
  if (!pair || !startsWith(pair.a.parts, pair.b.parts)) return null;
  const win = platform === 'win32' || WINDOWS_SHAPE.test(child) || WINDOWS_SHAPE.test(root);
  // Same segments, in the spelling the caller gave: the key only changes letters, never the structure.
  return (parse(child, win)?.parts ?? []).slice(pair.b.parts.length);
}

/* ---- finding out how a volume treats case ------------------------------ */

/** What the probe needs from the disk, so a test can stand in for it. */
export interface ProbeFs {
  lstat(path: string): Promise<{ dev: number | bigint; ino: number | bigint }>;
  names(dir: string): AsyncIterable<string>;
}

const nodeFs: ProbeFs = {
  lstat: (p) => lstat(p, { bigint: true }),
  async *names(dir) {
    const d = await opendir(dir);
    try {
      for await (const entry of d) yield entry.name;
    } finally {
      await d.close().catch(() => undefined);
    }
  },
};

/** The name with the case of every ASCII letter flipped (the same name on a volume that ignores case). */
const flip = (s: string) =>
  s.replace(/[A-Za-z]/g, (c) => (c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase()));

const missing = (err: unknown) => {
  const code = (err as NodeJS.ErrnoException)?.code;
  return code === 'ENOENT' || code === 'ENOTDIR';
};

/** The path functions that fit this path, whatever host this is (a test may probe a Windows path on Linux). */
const flavour = (p: string) => (WINDOWS_SHAPE.test(p) ? win32 : posix);

/** Look up `name` in `dir` as spelled and with its case flipped: the same entry or not? */
async function sameEntry(fs: ProbeFs, dir: string, name: string): Promise<CaseMode> {
  const other = flip(name);
  if (other === name) return 'unknown';
  const { join } = flavour(dir);
  const here = await fs.lstat(join(dir, name)).catch(() => null);
  if (!here) return 'unknown';
  try {
    const there = await fs.lstat(join(dir, other));
    return there.dev === here.dev && there.ino === here.ino ? 'insensitive' : 'sensitive';
  } catch (err) {
    return missing(err) ? 'sensitive' : 'unknown';
  }
}

/** How many entries inside a root are tried before giving up on them. */
const PROBE_ENTRIES = 16;

/**
 * A probe over the given disk. It asks the entries inside the root first,
 * because a root can be a mount point whose own name is looked up on another
 * volume; a root with nothing lettered inside falls back to its own name.
 */
export function makeProbe(fs: ProbeFs): CaseProbe {
  return async (root) => {
    try {
      let tried = 0;
      for await (const name of fs.names(root)) {
        if (flip(name) === name) continue;
        const verdict = await sameEntry(fs, root, name);
        if (verdict !== 'unknown') return verdict;
        if (++tried >= PROBE_ENTRIES) break;
      }
    } catch {
      // An unreadable folder: its own name may still tell.
    }
    const { dirname, basename } = flavour(root);
    return sameEntry(fs, dirname(root), basename(root)).catch(() => 'unknown' as const);
  };
}

/** The probe Core uses: the real disk. */
export const probeVolume: CaseProbe = makeProbe(nodeFs);

const CACHE_MS = 5 * 60_000;
const CACHE_MAX = 200;

/** A probe that remembers: `peek` is what it already found for a root, without asking again. */
export type CachedProbe = CaseProbe & { peek(root: string): CaseMode | undefined; forget(): void };

/**
 * A probe that keeps each root's answer for five minutes (a drive can be
 * swapped for another at the same path) and asks the disk once at a time per
 * root. "Unknown" is never kept, so the next call tries again.
 */
export function cachedProbe(probe: CaseProbe, now: () => number = Date.now): CachedProbe {
  const kept = new Map<string, { mode: CaseMode; at: number }>();
  const asking = new Map<string, Promise<CaseMode>>();
  const peek = (root: string): CaseMode | undefined => {
    const hit = kept.get(root);
    return hit && now() - hit.at < CACHE_MS ? hit.mode : undefined;
  };
  const ask = async (root: string): Promise<CaseMode> => {
    const known = peek(root);
    if (known) return known;
    const pending = asking.get(root);
    if (pending) return pending;
    const run = (async () => {
      try {
        const mode = await probe(root);
        if (mode !== 'unknown') {
          if (kept.size >= CACHE_MAX) kept.clear();
          kept.set(root, { mode, at: now() });
        }
        return mode;
      } finally {
        asking.delete(root);
      }
    })();
    asking.set(root, run);
    return run;
  };
  return Object.assign(ask, {
    peek,
    forget: () => {
      kept.clear();
    },
  });
}

const disk = cachedProbe(probeVolume);

/** Forget what was probed on the real disk (a test, or a drive that was swapped). */
export function forgetCaseModes(): void {
  disk.forget();
}

/**
 * How the volume under `root` treats case. Windows is always case-blind and is
 * never probed. macOS and Linux are probed, but only for the real platform: a
 * faked platform answers with the platform's default, unless a probe is given
 * (that probe's answer is not kept).
 */
export async function caseModeOf(
  root: string,
  platform: NodeJS.Platform = process.platform,
  probe?: CaseProbe,
): Promise<CaseMode> {
  if (platform === 'win32') return 'insensitive';
  if (probe) {
    try {
      return await probe(root);
    } catch {
      return 'unknown';
    }
  }
  if (platform !== process.platform) return defaultCaseMode(platform);
  return disk(root);
}

/**
 * The answer for a place where code cannot wait: what the real disk's probe has
 * already found for `root`. With nothing found yet it starts the probe for next
 * time and says "unknown", which grants nothing (an exact match). Windows is
 * always case-blind; a faked platform has no disk to ask, so it is unknown.
 */
export function knownCaseMode(
  root: string,
  platform: NodeJS.Platform = process.platform,
  cache: CachedProbe = disk,
  host: NodeJS.Platform = process.platform,
): CaseMode {
  if (platform === 'win32') return 'insensitive';
  if (platform !== host) return 'unknown';
  const found = cache.peek(root);
  if (found) return found;
  void cache(root).catch(() => undefined);
  return 'unknown';
}
