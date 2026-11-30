/**
 * ------------------------------------------------------------------
 *  Title    |  A notebook's project folder
 *  Ref      |  docs/notebooks.md (Project folder) · DESIGN.md §4.1 ·
 *           |  0.2.0 row WS3 · migrations/0051
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  One folder per notebook, on this computer, that the lab,
 *           |  Claude Code threads, the file tools and the editor work
 *           |  in, inside what the notebook's scope allows.
 *  How      |  resolveProjectFolder({notebookId, threadId}) is the one
 *           |  question every consumer asks at the moment it needs the
 *           |  folder; none keeps the path. It checks the disk each
 *           |  time (2 second limit; no answer is "unreachable", and an
 *           |  absent drive counts as unreachable, not missing) and the
 *           |  scope, and says whether the whole folder is reachable or
 *           |  only parts of it. set() validates a typed path (the codes
 *           |  of docs/errors.md "Notebooks"), stores its real spelling
 *           |  (a link resolved to its target), remembers it in the
 *           |  recent list and tells the others.
 *  Note     |  Every comparison goes through files/pathrules.ts: the
 *           |  scope folder that lets a folder in is isInsidePath (it
 *           |  grants, so an unknown volume is exact); what keeps one
 *           |  out (Core's data, an excluded folder, the home folder,
 *           |  another notebook's folder) is isCoveredPath or
 *           |  isSamePath (they protect, so an unknown volume folds
 *           |  case). The path is device-only: it is never logged or put
 *           |  in an event for Sync. The one place a model is told it is
 *           |  the conductor's turn (QF15b), so the file tools and the
 *           |  terminal can start there.
 * ------------------------------------------------------------------
 */

import { opendir, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join, posix, win32 } from 'node:path';
import {
  AncileError,
  type ProjectFolder,
  type ProjectFolderState,
  type ProjectFolderView,
  type RecentFolder,
  type SetProjectFolderRequest,
} from '@nvx/contracts';
import { cwdKey } from '../claudecode/store';
import type { EventBus } from '../events/bus';
import {
  type CaseMode,
  type CaseProbe,
  caseModeOf,
  isCoveredPath,
  isInsidePath,
  isSamePath,
} from '../files/pathrules';
import { getEffectiveScope, type ScopeStore } from '../scopes';
import type { StateStore } from '../state/routes';

/* ---- errors -------------------------------------------------------------- */

const make = (
  code: string,
  title: string,
  hint: string,
  status: number,
  extra: { retryable?: boolean; detail?: string; context?: Record<string, unknown> } = {},
) =>
  new AncileError({
    code,
    title,
    hint,
    status,
    errorClass: extra.retryable ? 'transient' : 'permanent',
    ...extra,
  });

export const folderErrors = {
  notFound: (detail?: string) =>
    make(
      'project_folder.not_found',
      'That folder does not exist.',
      'Check the path, or reconnect the drive it is on.',
      422,
      { detail },
    ),
  notAFolder: () =>
    make('project_folder.not_a_folder', 'That path is a file.', 'Choose the folder that contains it.', 422),
  unreadable: () =>
    make(
      'project_folder.unreadable',
      'NVX Ancile cannot open that folder.',
      'Check its permissions, then try again.',
      403,
    ),
  unreachable: () =>
    make(
      'project_folder.unreachable',
      'That folder did not answer.',
      'If it is on a network drive, check the connection.',
      503,
      { retryable: true },
    ),
  tooBroad: () =>
    make(
      'project_folder.too_broad',
      'That folder is too broad.',
      'Choose the folder for one project, such as ~/code/my-app, not a drive or your home folder.',
      422,
    ),
  protected: (why: 'data' | 'excluded') =>
    make(
      'project_folder.protected',
      why === 'data'
        ? "That folder holds or sits inside NVX Ancile's own data."
        : 'That folder is one you took out of Claude Code.',
      why === 'data'
        ? 'Choose a folder for your project that is not NVX Ancile’s data folder.'
        : 'Add it back in the Claude Code settings first, or choose another folder.',
      422,
      { context: { why } },
    ),
  outsideScope: (reach: 'save' | 'use' = 'save') =>
    make(
      'project_folder.outside_scope',
      reach === 'save'
        ? "That folder is outside what this notebook's scope allows."
        : "This notebook's project folder is outside the folders its scope allows.",
      reach === 'save'
        ? "Choose Allow this folder to add it to the notebook's folders, or choose a folder inside them."
        : "Change the notebook's allowed folders, or choose another project folder.",
      409,
      { context: { can_allow: reach === 'save' } },
    ),
  privateOverlap: () =>
    make(
      'project_folder.private_overlap',
      'A private notebook cannot share a folder with one that is not private.',
      'Choose another folder, or make both notebooks private.',
      409,
    ),
  notSet: () =>
    make(
      'project_folder.not_set',
      'This notebook has no project folder.',
      "Set a project folder in this notebook's menu, or use a path in /workspace.",
      404,
    ),
};

/* ---- the disk ------------------------------------------------------------ */

export type DiskKind = 'dir' | 'file' | 'missing' | 'unreadable';

/** What the folder rules need from the disk, so a test can stand in for it. */
export interface FolderDisk {
  /** What is at the path. Throws only when the disk itself did not answer (a network error). */
  kind(path: string): Promise<DiskKind>;
  /** The path as the disk spells it, links resolved. */
  realpath(path: string): Promise<string>;
  /** The root of the git working tree the folder is in, or null. */
  gitRoot(path: string): Promise<string | null>;
}

const NETWORK = new Set(['ETIMEDOUT', 'ENETUNREACH', 'EHOSTUNREACH', 'ENETDOWN', 'ECONNRESET', 'EIO']);
const codeOf = (e: unknown) => (e as NodeJS.ErrnoException)?.code;

export const nodeDisk: FolderDisk = {
  async kind(path) {
    try {
      const s = await stat(path);
      if (!s.isDirectory()) return 'file';
      const d = await opendir(path);
      await d.close().catch(() => undefined);
      return 'dir';
    } catch (e) {
      const c = codeOf(e);
      if (c === 'ENOENT' || c === 'ENOTDIR') return 'missing';
      if (c === 'EACCES' || c === 'EPERM') return 'unreadable';
      throw e;
    }
  },
  realpath: (p) => realpath(p),
  async gitRoot(path) {
    let at = path;
    for (let i = 0; i < 64; i++) {
      const hit = await stat(join(at, '.git')).then(
        () => true,
        () => false,
      );
      if (hit) return at;
      const up = dirname(at);
      if (up === at) return null;
      at = up;
    }
    return null;
  },
};

/** The disk, but a call that does not answer in `ms` is "unreachable". */
const TIMED_OUT = Symbol('timed out');
async function within<T>(work: Promise<T>, ms: number): Promise<T | typeof TIMED_OUT> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<typeof TIMED_OUT>((resolve) => {
    timer = setTimeout(() => resolve(TIMED_OUT), ms);
    timer.unref?.();
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/* ---- stores -------------------------------------------------------------- */

export interface FolderRow {
  notebook_id: string;
  path: string;
  set_at: string;
  checked_at: string | null;
}

export interface FolderStore {
  get(notebookId: string): Promise<FolderRow | undefined>;
  /** Insert or replace the notebook's folder (one row per notebook). */
  put(notebookId: string, path: string): Promise<FolderRow>;
  remove(notebookId: string): Promise<boolean>;
  /** Every notebook's folder, deleted notebooks included (Restore needs theirs). */
  all(): Promise<FolderRow[]>;
  /** The folder was found fine just now. */
  touch(notebookId: string): Promise<void>;
}

export class MemoryFolderStore implements FolderStore {
  readonly rows = new Map<string, FolderRow>();
  constructor(private readonly now: () => Date = () => new Date()) {}
  async get(id: string) {
    const r = this.rows.get(id);
    return r ? { ...r } : undefined;
  }
  async put(id: string, path: string) {
    const row = { notebook_id: id, path, set_at: this.now().toISOString(), checked_at: null };
    this.rows.set(id, row);
    return { ...row };
  }
  async remove(id: string) {
    return this.rows.delete(id);
  }
  async all() {
    return [...this.rows.values()].map((r) => ({ ...r }));
  }
  async touch(id: string) {
    const r = this.rows.get(id);
    if (r) r.checked_at = this.now().toISOString();
  }
}

interface PgRow {
  notebook_id: string;
  path: string;
  set_at: Date;
  checked_at: Date | null;
}
const fromPg = (r: PgRow): FolderRow => ({
  notebook_id: r.notebook_id,
  path: r.path,
  set_at: r.set_at.toISOString(),
  checked_at: r.checked_at ? r.checked_at.toISOString() : null,
});

export class PgFolderStore implements FolderStore {
  constructor(private readonly sql: import('postgres').Sql) {}

  async get(id: string) {
    const rows = await this.sql<PgRow[]>`
      select notebook_id, path, set_at, checked_at from core.notebook_folders where notebook_id = ${id}`;
    return rows[0] ? fromPg(rows[0]) : undefined;
  }

  async put(id: string, path: string) {
    const rows = await this.sql<PgRow[]>`
      insert into core.notebook_folders (notebook_id, path) values (${id}, ${path})
      on conflict (notebook_id) do update set path = excluded.path, set_at = now(), checked_at = null
      returning notebook_id, path, set_at, checked_at`;
    return fromPg(rows[0] as PgRow);
  }

  async remove(id: string) {
    const rows = await this
      .sql`delete from core.notebook_folders where notebook_id = ${id} returning notebook_id`;
    return rows.length > 0;
  }

  async all() {
    const rows = await this.sql<PgRow[]>`
      select notebook_id, path, set_at, checked_at from core.notebook_folders order by set_at`;
    return rows.map(fromPg);
  }

  async touch(id: string) {
    await this.sql`update core.notebook_folders set checked_at = now() where notebook_id = ${id}`;
  }
}

/* ---- the service --------------------------------------------------------- */

/** ui_state key for the recent folders (device-only: only `prefs` and `help` sync). */
export const RECENT_KEY = 'project_folders.recent';
export const RECENT_CAP = 12;
/** The disk gets this long to answer. */
export const DISK_LIMIT_MS = 2000;

export interface ResolvedFolder {
  path: string;
  state: ProjectFolderState;
  reach: 'whole' | 'limited';
  /** Scope folders inside the project folder, when the scope allows only parts of it. */
  allowed_inside: string[];
  case_mode: CaseMode;
  set_at: string;
}

export interface FolderServiceDeps {
  store: FolderStore;
  scopes: ScopeStore;
  notebooks: { get(id: string): Promise<{ id: string; title: string } | undefined> };
  state: Pick<StateStore, 'getUi' | 'putUi'>;
  bus?: Pick<EventBus, 'publish'>;
  disk?: FolderDisk;
  platform?: NodeJS.Platform;
  /** How a volume treats case (pathrules' cached probe when absent). */
  probe?: CaseProbe;
  home?: () => string;
  /** NVX Ancile's own data folder (Core's data directory). */
  dataDir: () => string;
  /** Is this folder inside one the person took out of Claude Code? */
  excluded?: (path: string) => Promise<boolean>;
  /** Claude Code folders and registered repositories offered as recent folders. */
  suggestions?: () => Promise<{ path: string; source: 'claude_code' | 'repo' }[]>;
  /** A folder was set: bind it for Claude Code imports when no other notebook has it. */
  bind?: (path: string, notebookId: string) => Promise<unknown>;
  diskLimitMs?: number;
  now?: () => Date;
}

const WINDOWS_PATH = /^(?:[A-Za-z]:[\\/]|\\\\)/;
const isAbsolutePath = (p: string) => p.startsWith('/') || WINDOWS_PATH.test(p);
/** A drive root, a share root or `/`. */
const ROOT = /^(?:[A-Za-z]:[\\/]*|[\\/]{2}[^\\/]+[\\/][^\\/]+[\\/]*|\/+)$/;
/** The drive or share a Windows path is on ("C:\" or "\\server\share"), or null. */
function anchorOf(p: string): string | null {
  const drive = /^([A-Za-z]:)[\\/]/.exec(p) ?? /^([A-Za-z]:)$/.exec(p);
  if (drive) return `${drive[1]}\\`;
  const unc = /^([\\/]{2}[^\\/]+[\\/][^\\/]+)/.exec(p);
  return unc ? (unc[1] as string) : null;
}

const labelOf = (p: string) =>
  p
    .replace(/[\\/]+$/, '')
    .split(/[\\/]/)
    .pop() || p;

export class ProjectFolders {
  private readonly disk: FolderDisk;
  private readonly platform: NodeJS.Platform;
  private readonly limit: number;

  /** RP2b: the folders linked beside a notebook's project folder (set once by reach/, read by every consumer). */
  linkedFor: ((notebookId: string) => Promise<{ path: string; mode: 'read' | 'write' }[]>) | null = null;
  /** RP2b: told after a notebook's folder is set (reach/ scans what its own files point at). */
  afterSet: ((notebookId: string) => void) | null = null;

  constructor(private readonly deps: FolderServiceDeps) {
    this.disk = deps.disk ?? nodeDisk;
    this.platform = deps.platform ?? process.platform;
    this.limit = deps.diskLimitMs ?? DISK_LIMIT_MS;
  }

  private home = () => (this.deps.home ?? homedir)();
  private now = () => (this.deps.now ?? (() => new Date()))();
  private mode = (root: string) => caseModeOf(root, this.platform, this.deps.probe);

  /** What is at the path, in 2 seconds or "unreachable"; an absent drive is "unreachable", not "missing". */
  private async inspect(path: string): Promise<DiskKind | 'unreachable'> {
    let kind: DiskKind | typeof TIMED_OUT;
    try {
      kind = await within(this.disk.kind(path), this.limit);
    } catch (e) {
      return NETWORK.has(codeOf(e) ?? '') ? 'unreachable' : 'unreadable';
    }
    if (kind === TIMED_OUT) return 'unreachable';
    if (kind !== 'missing') return kind;
    const anchor = anchorOf(path);
    if (anchor) {
      const there = await within(
        this.disk.kind(anchor).catch(() => 'missing' as const),
        this.limit,
      );
      if (there === TIMED_OUT || there === 'missing') return 'unreachable';
    }
    return 'missing';
  }

  /** `~` and a leading `~/` or `~\` are the home folder; surrounding space and quotes go. */
  private expand(raw: string): string {
    let p = raw.trim().replace(/^["']|["']$/g, '');
    if (p === '~') p = this.home();
    else if (/^~[\\/]/.test(p)) {
      const home = this.home();
      p = (WINDOWS_PATH.test(home) ? win32 : posix).join(home, p.slice(2));
    }
    return p.length > 1 && !ROOT.test(p) ? p.replace(/[\\/]+$/, '') : p;
  }

  /* ---- scope and neighbours ---- */

  /** Where the scope lets the folder in: whole, only parts, or not at all. */
  private async reachFor(
    notebookId: string,
    folder: string,
    mode: CaseMode,
  ): Promise<{ reach: 'whole' | 'limited'; allowed_inside: string[]; outside: boolean }> {
    const eff = await getEffectiveScope(this.deps.scopes, { notebookId });
    const scoped = eff.scope.folders;
    if (scoped === null) return { reach: 'whole', allowed_inside: [], outside: false };
    for (const s of scoped) {
      // A scope folder lets the folder in: this grants, so the scope folder's own volume decides.
      if (isInsidePath(folder, s, this.platform, await this.mode(s))) {
        return { reach: 'whole', allowed_inside: [], outside: false };
      }
    }
    const inside = scoped.filter((s) => isInsidePath(s, folder, this.platform, mode));
    return inside.length
      ? { reach: 'limited', allowed_inside: inside, outside: false }
      : { reach: 'whole', allowed_inside: [], outside: true };
  }

  /** Does anything about the folder keep NVX Ancile out of it? */
  private async keptOut(folder: string, mode: CaseMode): Promise<'data' | 'excluded' | null> {
    const data = this.deps.dataDir();
    if (
      isCoveredPath(data, folder, this.platform, mode) ||
      isCoveredPath(folder, data, this.platform, mode)
    ) {
      return 'data';
    }
    if (await this.deps.excluded?.(folder)) return 'excluded';
    return null;
  }

  /** Other notebooks whose folder is this one, inside it or around it. */
  private async neighbours(notebookId: string, folder: string, mode: CaseMode) {
    const out: { id: string; title: string }[] = [];
    for (const row of await this.deps.store.all()) {
      if (row.notebook_id === notebookId) continue;
      const other = await this.deps.notebooks.get(row.notebook_id);
      if (!other) continue;
      if (
        isSamePath(row.path, folder, this.platform, mode) ||
        isCoveredPath(row.path, folder, this.platform, mode) ||
        isCoveredPath(folder, row.path, this.platform, mode)
      ) {
        out.push({ id: other.id, title: other.title });
      }
    }
    return out;
  }

  /* ---- the question every consumer asks ---- */

  /**
   * The notebook's project folder as it is right now, or null when it has none. `ref.threadId`
   * finds the thread's notebook (a thread without one has no folder).
   */
  async resolveProjectFolder(ref: {
    notebookId?: string | null;
    threadId?: string | null;
  }): Promise<ResolvedFolder | null> {
    let notebookId = ref.notebookId ?? null;
    if (ref.threadId) {
      const nb = await this.deps.scopes.threadNotebook(ref.threadId);
      if (nb) notebookId = nb;
    }
    if (!notebookId) return null;
    const row = await this.deps.store.get(notebookId);
    if (!row) return null;
    return this.check(row);
  }

  private async check(row: FolderRow): Promise<ResolvedFolder> {
    const base = { path: row.path, set_at: row.set_at };
    const gone = (state: ProjectFolderState): ResolvedFolder => ({
      ...base,
      state,
      reach: 'whole',
      allowed_inside: [],
      case_mode: 'unknown',
    });
    const kind = await this.inspect(row.path);
    if (kind === 'missing') return gone('missing');
    if (kind === 'file') return gone('not_a_folder');
    if (kind === 'unreadable') return gone('unreadable');
    if (kind === 'unreachable') return gone('unreachable');
    const mode = await this.mode(row.path);
    if (await this.keptOut(row.path, mode)) return { ...gone('excluded'), case_mode: mode };
    const reach = await this.reachFor(row.notebook_id, row.path, mode);
    if (reach.outside) return { ...gone('outside_scope'), case_mode: mode };
    await this.deps.store.touch(row.notebook_id).catch(() => undefined);
    return {
      ...base,
      state: 'ready',
      reach: reach.reach,
      allowed_inside: reach.allowed_inside,
      case_mode: mode,
    };
  }

  /** For a consumer that needs a usable folder: the resolved folder, or the error the person should see. */
  async requireProjectFolder(ref: { notebookId?: string | null; threadId?: string | null }) {
    const f = await this.resolveProjectFolder(ref);
    if (!f) throw folderErrors.notSet();
    if (f.state !== 'ready') throw stateError(f.state);
    return f;
  }

  /* ---- the contract view ---- */

  async view(notebookId: string): Promise<ProjectFolderView> {
    const row = await this.deps.store.get(notebookId);
    const folder = row ? await this.describe(row) : null;
    return { folder, recent: await this.recent(notebookId) };
  }

  private async describe(row: FolderRow): Promise<ProjectFolder> {
    const r = await this.check(row);
    const mode = r.case_mode === 'unknown' ? await this.mode(row.path) : r.case_mode;
    const git = r.state === 'ready' || r.state === 'outside_scope' ? await this.gitRootOf(row.path) : null;
    return {
      path: row.path,
      state: r.state,
      reach: r.reach,
      allowed_inside: r.allowed_inside,
      shared_with: await this.neighbours(row.notebook_id, row.path, mode),
      git: git ? { root: git } : null,
      set_at: row.set_at,
    };
  }

  private async gitRootOf(path: string): Promise<string | null> {
    const found = await within(
      this.disk.gitRoot(path).catch(() => null),
      this.limit,
    );
    return found === TIMED_OUT ? null : found;
  }

  /* ---- setting and clearing ---- */

  /**
   * Check a typed path for a notebook without saving it (the verdict the dialog shows as you stop
   * typing): the folder it would be stored as and who else uses it, or the error `set` would give.
   */
  async verdict(notebookId: string, req: SetProjectFolderRequest) {
    const v = await this.validate(notebookId, req);
    return {
      path: v.real,
      reach: v.reach.reach,
      allowed_inside: v.reach.allowed_inside,
      shared_with: v.neighbours,
      allow_needed: v.allowed,
    };
  }

  private async validate(notebookId: string, req: SetProjectFolderRequest) {
    if (!(await this.deps.notebooks.get(notebookId))) throw folderErrors.notFound('The notebook is gone');
    const typed = this.expand(req.path);
    if (!isAbsolutePath(typed))
      throw folderErrors.notFound('Use a full path, such as C:\\code\\app or /home/you/app');
    const kind = await this.inspect(typed);
    if (kind === 'missing') throw folderErrors.notFound();
    if (kind === 'file') throw folderErrors.notAFolder();
    if (kind === 'unreadable') throw folderErrors.unreadable();
    if (kind === 'unreachable') throw folderErrors.unreachable();
    const resolved = await within(
      this.disk.realpath(typed).catch(() => typed),
      this.limit,
    );
    if (resolved === TIMED_OUT) throw folderErrors.unreachable();
    const real = resolved.length > 1 && !ROOT.test(resolved) ? resolved.replace(/[\\/]+$/, '') : resolved;
    const mode = await this.mode(real);

    // Too broad: a drive or share root, the home folder, or a folder that holds the home folder.
    const home = this.home();
    if (
      ROOT.test(real) ||
      isSamePath(real, home, this.platform, mode) ||
      isCoveredPath(home, real, this.platform, mode)
    ) {
      throw folderErrors.tooBroad();
    }
    const out = await this.keptOut(real, mode);
    if (out) throw folderErrors.protected(out);

    // Scope: inside what the notebook allows, or only partly, or the person says "allow this folder".
    let reach = await this.reachFor(notebookId, real, mode);
    let allowed = false;
    if (reach.outside) {
      if (!req.allow_in_scope) throw folderErrors.outsideScope('save');
      allowed = true;
      reach = { reach: 'whole', allowed_inside: [], outside: false };
    }

    // Privacy: a private notebook's folder is never shared with a notebook that is not private.
    const priv = await this.deps.scopes.isPrivate(notebookId);
    const neighbours = await this.neighbours(notebookId, real, mode);
    for (const n of neighbours) {
      if ((await this.deps.scopes.isPrivate(n.id)) !== priv) throw folderErrors.privateOverlap();
    }
    return { real, reach, neighbours, allowed };
  }

  /**
   * Set the folder. `allow_in_scope` adds it to the notebook's allowed folders first (the caller
   * is the paired browser: PUT is browser-session-only). Returns the folder as the view shows it.
   */
  async set(notebookId: string, req: SetProjectFolderRequest): Promise<ProjectFolder> {
    const v = await this.validate(notebookId, req);
    if (v.allowed) {
      const eff = await getEffectiveScope(this.deps.scopes, { notebookId });
      await this.deps.scopes.mergePatch('notebook', notebookId, {
        folders: [...(eff.scope.folders ?? []), v.real],
      });
    }
    const before = await this.deps.store.get(notebookId);
    const row = await this.deps.store.put(notebookId, v.real);
    await this.remember(v.real);
    if (before && !isSamePath(before.path, v.real, this.platform, await this.mode(v.real))) {
      await this.remember(before.path);
    }
    // The imports: this folder's Claude Code sessions go to this notebook when no other has it.
    await this.deps.bind?.(v.real, notebookId).catch(() => undefined);
    await this.announce(notebookId, 'ready', v.real);
    this.afterSet?.(notebookId); // RP2b: what the folder's own files point at can now be offered as links
    return this.describe(row);
  }

  async clear(notebookId: string): Promise<boolean> {
    const before = await this.deps.store.get(notebookId);
    const gone = await this.deps.store.remove(notebookId);
    if (before) await this.remember(before.path);
    if (gone) await this.announce(notebookId, 'missing', null);
    return gone;
  }

  private async announce(notebookId: string, state: ProjectFolderState, path: string | null) {
    await this.deps.bus
      ?.publish({ type: 'project_folder.changed', notebook_id: notebookId, state, path })
      .catch(() => undefined);
  }

  /* ---- recent folders ---- */

  private async stored(): Promise<string[]> {
    const raw = await this.deps.state.getUi(RECENT_KEY);
    return Array.isArray(raw) ? raw.filter((p): p is string => typeof p === 'string') : [];
  }

  /** Put a folder first in the recent list, once (two spellings of one folder count once). */
  async remember(path: string): Promise<void> {
    const mode = await this.mode(path);
    const rest = (await this.stored()).filter((p) => !isSamePath(p, path, this.platform, mode));
    await this.deps.state.putUi(RECENT_KEY, [path, ...rest].slice(0, RECENT_CAP));
  }

  /** This notebook's earlier folders, then Claude Code folders and repositories, each folder once. */
  async recent(notebookId?: string): Promise<RecentFolder[]> {
    const out: RecentFolder[] = [];
    const seen = async (p: string) => {
      const mode = await this.mode(p);
      return out.some((r) => isSamePath(r.path, p, this.platform, mode));
    };
    const current = notebookId ? (await this.deps.store.get(notebookId))?.path : undefined;
    const add = async (path: string, source: RecentFolder['source']) => {
      if (out.length >= 8 || (current && isSamePath(current, path, this.platform, await this.mode(path))))
        return;
      if (await seen(path)) return;
      const kind = await this.inspect(path);
      out.push({ path, label: labelOf(path), source, exists: kind === 'dir' });
    };
    for (const p of await this.stored()) await add(p, 'recent');
    for (const s of (await this.deps.suggestions?.()) ?? []) await add(s.path, s.source);
    return out;
  }

  /**
   * The folders the editor may open as roots: every live notebook's project folder that is usable
   * now, narrowed to the scope folders inside it when the scope allows only parts.
   */
  async readyRoots(): Promise<{ path: string; label: string }[]> {
    const out: { path: string; label: string }[] = [];
    for (const row of await this.deps.store.all()) {
      const nb = await this.deps.notebooks.get(row.notebook_id);
      if (!nb) continue;
      const r = await this.check(row);
      if (r.state !== 'ready') continue;
      for (const path of r.reach === 'limited' ? r.allowed_inside : [r.path]) {
        out.push({ path, label: nb.title });
      }
    }
    return out;
  }

  /* ---- who else uses a folder, for consumers that route by folder ---- */

  /** RP2b: did the person take this folder out of reach (Claude Code's exclusions, NVX Ancile's own data)? */
  async keptOutOf(path: string): Promise<boolean> {
    return (await this.keptOut(path, await this.mode(path))) !== null;
  }

  /** RP2b: every notebook's project folder as stored (usable or not), for reach/. Device-only. */
  async mainFolders(): Promise<{ notebookId: string; path: string }[]> {
    return (await this.deps.store.all()).map((r) => ({ notebookId: r.notebook_id, path: r.path }));
  }

  /** The notebooks whose folder is this one or holds it, for "Also used by". */
  async usedBy(path: string, except?: string) {
    return this.neighbours(except ?? '', path, await this.mode(path));
  }
}

/** The error a consumer shows when the folder exists in the table but cannot be used. */
export function stateError(state: ProjectFolderState): AncileError {
  switch (state) {
    case 'missing':
      return folderErrors.notFound();
    case 'not_a_folder':
      return folderErrors.notAFolder();
    case 'unreadable':
      return folderErrors.unreadable();
    case 'unreachable':
      return folderErrors.unreachable();
    case 'outside_scope':
      return folderErrors.outsideScope('use');
    case 'excluded':
      return folderErrors.protected('excluded');
    default:
      return folderErrors.notFound();
  }
}

/* ---- binding a folder for Claude Code imports ------------------------------ */

export interface ImportBinderDeps {
  workspaceId: string;
  store: Pick<import('../claudecode/store').ClaudeCodeStore, 'projects' | 'putProject' | 'dismissed'>;
  excluded?: (path: string) => Promise<boolean>;
  platform?: NodeJS.Platform;
}

/**
 * Setting a project folder also routes that folder's Claude Code sessions to the notebook, when
 * no other notebook has the folder and it is not excluded or dismissed. An explicit binding to
 * another notebook always wins. Returns whether the folder is now bound to this notebook.
 */
export function importBinder(d: ImportBinderDeps): (path: string, notebookId: string) => Promise<boolean> {
  const platform = d.platform ?? process.platform;
  return async (path, notebookId) => {
    if (await d.excluded?.(path)) return false;
    const mode = await caseModeOf(path, platform);
    for (const b of await d.store.projects(d.workspaceId)) {
      if (isSamePath(b.cwd, path, platform, mode)) return b.notebook_id === notebookId;
    }
    if ((await d.store.dismissed(d.workspaceId)).has(cwdKey(path, platform))) return false;
    await d.store.putProject(d.workspaceId, path, notebookId);
    return true;
  };
}
