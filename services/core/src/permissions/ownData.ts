/**
 * ------------------------------------------------------------------
 *  Title    |  NVX Ancile's own data folder is closed to agents
 *  Ref      |  owner decision 2 Dec (az.own_data) · plan row AZ1 ·
 *           |  GR5 and GR6 · docs/auto-mode.md · docs/permissions.md
 *           |  (Floors in every preset) · docs/errors.md (az.own_data)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The data folder holds every notebook's files (private
 *           |  ones too), memory, the secrets store, keys and the
 *           |  install key, the database and its backups. Read into a
 *           |  model's context, possibly a hosted model, it breaks GR5
 *           |  (a private notebook never leaves this computer) and GR6
 *           |  (a secret never reaches a model). So reading or changing
 *           |  it is refused for an agent, an automation or an outside
 *           |  app in every tier: never asked, never judged by a model,
 *           |  whatever a grant or a reviewer says. A person's own press
 *           |  keeps its normal confirm.
 *  How      |  A call's paths (a file tool's path, and every word of a
 *           |  shell command, a redirect or an assignment, resolved from
 *           |  where the shell starts) are each read in every spelling
 *           |  the disk accepts: ".." folded and left for the disk,
 *           |  /workspace mapped to the real workspace, trailing dots and
 *           |  streams folded, then files/canonical.ts (short names,
 *           |  links, junctions), compared without letter case. Closed:
 *           |  the real data folder (the shared workspace inside it stays
 *           |  the workspace, except its labs/ and scratch/ folders,
 *           |  which are threads' own), and the project folder of every
 *           |  notebook that is not the caller's. Open: the caller's own
 *           |  project folder, its own thread's lab and scratch folders
 *           |  (and those of the notebook's other threads), and the
 *           |  folder the engine or terminal it runs in works in when
 *           |  that is one of Core's own work areas (WORK_AREAS). A
 *           |  folder that holds the data folder is never an exemption.
 *  Note     |  A path built at run time (a variable, a substitution) is
 *           |  not readable here; the shell's own confinement and the
 *           |  rungs after it still apply. Kept in TypeScript beside the
 *           |  other floors: it is one rule inside the existing gate,
 *           |  not a new standalone critical piece (GR38).
 * ------------------------------------------------------------------
 */

import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { canonicalPath } from '../files/canonical';
import { isCoveredPath, isSamePath, partsBelow } from '../files/pathrules';
import { type FloorHit, foldShell, shellTexts } from './auto/floors';
import { shellFacts } from './auto/shell';
import { HARD_STOPS } from './auto/zeroTouch';
import { principalKind } from './cedar';
import type { GateRequest } from './gate';
import { foldWin, scheme } from './normalize';
import { type ProjectFolder, shellStart } from './project';
import type { SelfTargets } from './selfguard';

/** Core's own work folders inside the data folder: what an engine or terminal rooted there may reach (main.ts folderFor, claudecode/index.ts). */
export const WORK_AREAS: readonly string[] = ['engines/work', 'claude-code/no-folder', 'claude-model'];

const REASON =
  "It reaches NVX Ancile's own data folder, which holds every notebook's files, memory, secrets, keys and the database. No agent, automation or outside app may read or change it, in any mode, and this is not asked about. Do not try another way to do the same thing. Carry on without it, and say in your answer what you skipped";

export interface OwnDataDeps {
  /** Where the data folder and the workspace are (selfguard.ts). */
  self(): SelfTargets;
  /** The gate's own root: the name models know the workspace by, or the real folder an engine or terminal works in. */
  workspaceRoot: string;
  /** The notebook a thread belongs to (a lab folder is named for its thread). */
  notebookOf?: ((threadId: string) => Promise<string | null>) | undefined;
  /** Every notebook's own project folder. */
  notebookFolders?: (() => Promise<{ notebookId: string; path: string }[]>) | undefined;
  /** The caller's project folder, read only when a path is in the way. */
  project(req: GateRequest): Promise<ProjectFolder | null>;
  platform?: NodeJS.Platform | undefined;
  canonical?: ((path: string) => Promise<string>) | undefined;
  now?: (() => number) | undefined;
}

/** The decision-log entry for an Auto-tier refusal of this rule (so the morning list counts it); nothing in other tiers. */
export function azOfOwnData(
  r: { outcome: string; policyId?: string | null; reason?: string },
  autoOn: boolean,
): { settled: 'refused'; note: string; undoable: false } | undefined {
  return autoOn && r.outcome === 'deny' && r.policyId === HARD_STOPS.own_data
    ? { settled: 'refused', note: r.reason ?? '', undoable: false }
    : undefined;
}

const HIT: FloorHit = { verdict: 'block', rule: HARD_STOPS.own_data, reason: REASON };
const GLOB = /[*?[]/;
const URL_SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;
const CD = /^(cd|pushd|chdir|set-location|sl)$/;
const MAX_WORDS = 200;
const FOLDERS_FRESH_MS = 3_000;

/** A posix-form drive path ("/C:/a") as the disk spells it ("C:/a"); anything else as it is. */
const nativeOf = (p: string) => (/^\/[a-zA-Z]:(\/|$)/.test(p) ? p.slice(1) : p);
const absolute = (p: string) => {
  const n = nativeOf(p.replace(/\\/g, '/'));
  return /^([a-zA-Z]:)?\//.test(n) || /^[a-zA-Z]:$/.test(n);
};
const slashed = (p: string) => p.replace(/\\/g, '/').replace(/\/+$/, '');
/** A word as a place: absolute as it is, `~` the home folder, anything else from `from`. Null for what names no place. */
const placeFrom = (word: string, from: string, home: string): string | null => {
  if (word.startsWith('-') || URL_SCHEME.test(word) || word === '/dev/null') return null;
  if (word === '~' || /^~[\\/]/.test(word)) return `${slashed(home)}/${word.slice(2)}`;
  return absolute(word) ? word : `${slashed(from)}/${word}`;
};

/** One path segment of a glob as a test on a plain name, without letter case. */
function segmentTest(seg: string): (name: string) => boolean {
  if (!GLOB.test(seg)) return (n) => n.toLowerCase() === seg.toLowerCase();
  const re = new RegExp(
    `^${seg
      .replace(/[.+^${}()|\\]/g, '\\$&')
      .replace(/\*/g, '[^/]*')
      .replace(/\?/g, '[^/]')}$`,
    'i',
  );
  return (n) => re.test(n);
}

export function createOwnData(d: OwnDataDeps) {
  const platform = d.platform ?? process.platform;
  const canonical = d.canonical ?? canonicalPath;
  const now = d.now ?? Date.now;
  let kept: { at: number; rows: { notebookId: string; real: string }[] } | null = null;

  const covered = (child: string, root: string) => isCoveredPath(child, root, platform, 'unknown');
  /** The real, long-named spelling of an absolute path. */
  const real = (p: string) => canonical(resolve(nativeOf(slashed(foldWin(p)))));

  /** Every notebook's project folder in its real spelling; the last good list when the lookup fails. */
  async function everyNotebookFolder() {
    if (!d.notebookFolders) return [];
    if (kept && now() - kept.at < FOLDERS_FRESH_MS) return kept.rows;
    try {
      const rows = await Promise.all(
        (await d.notebookFolders()).map(async (r) => ({
          notebookId: r.notebookId,
          real: await real(r.path),
        })),
      );
      kept = { at: now(), rows };
    } catch {
      // The last good list stands: a lookup that cannot run never opens what was closed.
    }
    return kept?.rows ?? [];
  }

  return async function ownData(req: GateRequest, resource: string): Promise<FloorHit | null> {
    if (principalKind(req.principal) === 'user') return null;
    const t = d.self();
    if (!t.dataDir) return null;
    const kind = scheme(req.resource);
    const target = req.resource.slice(kind.length + 1);
    const texts = kind === 'fs' ? [] : shellTexts(req, kind, target);
    if (kind !== 'fs' && texts.length === 0) return null;

    const D = await real(t.dataDir);
    const W = t.workspace ? await real(t.workspace.dir) : null;
    const virtual = t.workspace ? slashed(t.workspace.root) : null;
    const callerNotebook = req.scope.notebookId ?? req.ownNotebookId ?? null;
    let project: Promise<ProjectFolder | null> | null = null;
    const projectOnce = () => (project ??= d.project(req).catch(() => null));

    /** The real spellings of an absolute path: as given, with ".." folded, and under the workspace's real folder. */
    async function spellings(raw: string): Promise<string[]> {
      const p = slashed(foldWin(raw));
      const bases = [p];
      if (virtual && t.workspace && (p === virtual || p.startsWith(`${virtual}/`)))
        bases.push(`${slashed(t.workspace.dir)}${p.slice(virtual.length)}`);
      const out = new Set<string>();
      for (const b of bases) {
        const n = nativeOf(b);
        if (!absolute(n)) continue;
        out.add(await canonical(n));
        out.add(await canonical(resolve(n)));
      }
      return [...out];
    }

    let own: string[] | null = null;
    /** The caller's own folders in their real spelling, never one that holds the data folder. */
    async function ownFolders(): Promise<string[]> {
      if (own) return own;
      const found: string[] = [];
      const p = await projectOnce();
      for (const r of p ? [p.dir, ...p.roots] : []) found.push(await real(r));
      // The folder an engine or terminal works in: a real folder, not the name models know the workspace by.
      if (slashed(d.workspaceRoot) !== virtual) {
        const root = await real(d.workspaceRoot);
        if (!covered(root, D) || WORK_AREAS.some((a) => covered(root, join(D, ...a.split('/')))))
          found.push(root);
      }
      own = found.filter((f) => !covered(D, f));
      return own;
    }
    const insideOwn = async (p: string) => (await ownFolders()).some((f) => covered(p, f));

    /** A lab or scratch folder is named for its thread: this thread's, or another thread of the caller's notebook. */
    async function ownsThread(name: string): Promise<boolean> {
      const mine = req.scope.threadId;
      if (mine && name.toLowerCase() === mine.toLowerCase()) return true;
      if (!callerNotebook || !d.notebookOf) return false;
      return (await d.notebookOf(name).catch(() => null)) === callerNotebook;
    }

    /** Is this real path in a closed place? */
    async function closed(p: string): Promise<boolean> {
      const inD = covered(p, D);
      // The shared workspace is the workspace, even inside the data folder: only labs/ and scratch/ are threads' own.
      if (W && covered(p, W) && (!inD || (covered(W, D) && !isSamePath(W, D, platform, 'unknown')))) {
        const rel = partsBelow(p, W, platform, 'insensitive') ?? [];
        const area = (rel[0] ?? '').toLowerCase();
        if (area !== 'labs' && area !== 'scratch') return false;
        return !(rel.length >= 2 && (await ownsThread(rel[1] as string)));
      }
      if (inD) return !(await insideOwn(p));
      for (const f of await everyNotebookFolder())
        if (f.notebookId !== callerNotebook && covered(p, f.real)) return !(await insideOwn(p));
      return false;
    }

    /** A glob that can only land inside the data folder: every segment down to its depth matches. */
    function globReaches(raw: string): boolean {
      const segs = slashed(resolve(nativeOf(slashed(foldWin(raw)))))
        .split('/')
        .filter(Boolean);
      const dir = slashed(D).split('/').filter(Boolean);
      return segs.length >= dir.length && dir.every((s, i) => segmentTest(segs[i] as string)(s));
    }

    async function placeClosed(place: string): Promise<boolean> {
      let at = place;
      if (GLOB.test(place)) {
        if (globReaches(place)) return true;
        // The folder a glob starts in: everything before its first glob segment.
        const segs = slashed(foldWin(place)).split('/');
        at =
          segs
            .slice(
              0,
              segs.findIndex((s) => GLOB.test(s)),
            )
            .join('/') || '/';
      }
      for (const p of await spellings(at)) if (await closed(p)) return true;
      return false;
    }

    // ---- a file tool: the path it was asked for, and the one the gate made of it ----
    if (kind === 'fs') {
      for (const p of new Set([target, resource.startsWith('fs:') ? resource.slice(3) : '']))
        if (p && absolute(p) && (await placeClosed(p))) return HIT;
      return null;
    }

    // ---- a shell command: every word that names a place ----
    const home = homedir();
    for (const text of texts) {
      const facts = shellFacts(foldShell(text));
      // Each word, with the cd targets seen before it (they move where a relative word starts).
      const words: { word: string; cds: string[] }[] = [];
      const cds: string[] = [];
      const note = (word: string) => {
        if (word && word.length <= 2_000 && words.length < MAX_WORDS) words.push({ word, cds: [...cds] });
      };
      for (const c of facts.commands) {
        const args = c.args.filter((w) => !w.dynamic).map((w) => w.value);
        const bare = c.word && !c.word.dynamic ? c.word.value : '';
        for (const v of [
          ...(/[\\/]/.test(bare) ? [bare] : []),
          ...args,
          ...c.simple.redirects.flatMap((r) => (r.target && !r.target.dynamic ? [r.target.value] : [])),
          ...c.simple.assigns.filter((w) => !w.dynamic).map((w) => w.value),
        ])
          note(v);
        if (c.names.some((n) => CD.test(n)) && args[0] && !args[0].startsWith('-')) cds.push(args[0]);
      }
      for (const raw of facts.raw) for (const m of raw.matchAll(/[^\s'"`;|&<>(),]+/g)) note(m[0]);
      // --file=PATH, of=PATH, NAME=PATH: the value is the place.
      const wordValue = (w: string) => w.replace(/^-{0,2}[A-Za-z_][\w-]*=/, '');
      const rooted = (v: string) => absolute(v) || /^~([\\/]|$)/.test(v);
      // Where a relative word starts: the shell's own folder, and a lab's folder (the engine works in labs/<thread>).
      let starts = [''];
      if (words.some((w) => !rooted(wordValue(w.word)))) {
        const p = await projectOnce();
        const own = p ? shellStart(d.workspaceRoot, p) : d.workspaceRoot;
        starts = [own, ...(virtual && req.scope.threadId ? [`${virtual}/labs/${req.scope.threadId}`] : [])];
      }
      const found = new Set<string>();
      for (const { word, cds: moved } of words)
        for (const start of starts) {
          // After a cd the word starts from there; the folder before it is read too (a subshell, a launcher).
          let cwd = start;
          for (const m of moved) cwd = placeFrom(wordValue(m), cwd, home) ?? cwd;
          for (const from of new Set([start, cwd])) {
            const place = placeFrom(wordValue(word), from, home);
            if (place) found.add(place);
          }
        }
      for (const place of found) if (await placeClosed(place)) return HIT;
    }
    return null;
  };
}
