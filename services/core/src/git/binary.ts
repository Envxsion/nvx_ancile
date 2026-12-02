/**
 * ------------------------------------------------------------------
 *  Title    |  The git NVX Ancile runs
 *  Ref      |  IN1 (memory needs git) · DESIGN.md §6.1 (memory is git)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  One answer to "which git do I run?" for memory, notes,
 *           |  the settings history, backups and undo, so a computer
 *           |  with no git on its PATH (a desktop app often has none)
 *           |  still gets memory that works, and one with no git at
 *           |  all gets a clear message instead of a stack trace.
 *  How      |  program() answers the path of a git that runs, found
 *           |  once (locate.ts: ANCILE_GIT, PATH, the usual install
 *           |  places, then a copy NVX Ancile fetched) and re-found if
 *           |  the file goes. With none found and a copy published for
 *           |  this computer (Windows, portable.ts), the first call
 *           |  starts the fetch in the background and answers
 *           |  git.fetching; ensure() waits for it. A failed fetch is
 *           |  not tried again for five minutes (retryNow() skips the
 *           |  wait), so a flaky network is not hammered by every write.
 *           |  The person is told once each for: fetching, ready,
 *           |  failed, missing (a notification, plus the doctor's
 *           |  memory.git check and the errors on memory's own routes).
 *  Note     |  Nothing is fetched when ANCILE_GIT_FETCH is off, when a
 *           |  git is found, or on a system with no published copy
 *           |  (macOS, Linux): git.missing then says how to install it.
 *           |  The fetched copy is GPL-2.0, run as a separate program.
 * ------------------------------------------------------------------
 */

import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, posix, win32 } from 'node:path';
import { AncileError } from '@nvx/contracts';
import { type SimpleGit, simpleGit } from 'simple-git';
import { logFor } from '../obs/logger';
import { gitErrors } from './errors';
import { type GitFound, type LocateDeps, type Located, locateGit, runVersion, type Tried } from './locate';
import { megabytes, PORTABLE_GIT_SOURCE, PORTABLE_GIT_VERSION, PortableGit } from './portable';

const log = logFor('git');

export interface GitNotice {
  /** Stable, so a notice told twice is kept once. */
  id: string;
  level: 'info' | 'success' | 'error';
  title: string;
  body: string;
}

export interface GitBinaryDeps {
  /** Ancile's tools folder (`<data>/tools`): a fetched copy goes in `<dir>/git/`. */
  dir: string;
  /** ANCILE_GIT: a git the person wants used. */
  configured?: string | undefined;
  /** Fetch a copy when none is found (ANCILE_GIT_FETCH). Default: yes. */
  autoFetch?: boolean;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  /** Find a git; the real one unless a test gives its own. */
  locate?: (deps: LocateDeps) => Promise<Located>;
  version?: (path: string) => Promise<string | null>;
  portable?: PortableGit;
  /** Tell the person once (a notification). */
  notify?: (n: GitNotice) => void;
  guardWait?: () => Promise<void>;
  now?: () => number;
  /** How long a failed fetch is left alone. */
  retryAfterMs?: number;
}

export type GitState = 'ready' | 'fetching' | 'missing' | 'failed';

export interface GitStatus {
  state: GitState;
  path: string | null;
  version: string | null;
  source: GitFound['source'] | null;
  /** Candidates that were passed over, and why. */
  tried: Tried[];
  fetch: { bytes: number; total: number } | null;
  error: { code: string; title: string; hint: string } | null;
  /** The fetched copy's licence note, once there is one. */
  licence: string | null;
}

const FIVE_MINUTES = 5 * 60_000;

export class GitBinary {
  private found: GitFound | null = null;
  private locating: Promise<GitFound | null> | null = null;
  private fetchFlight: Promise<GitFound> | null = null;
  private failed: { at: number; error: AncileError } | null = null;
  private tried: Tried[] = [];
  private readonly told = new Set<string>();
  readonly portable: PortableGit;

  constructor(private readonly deps: GitBinaryDeps) {
    this.portable =
      deps.portable ??
      new PortableGit({
        dir: deps.dir,
        ...(deps.guardWait && { guardWait: deps.guardWait }),
        ...(deps.now && { now: deps.now }),
      });
  }

  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  private get canFetch(): boolean {
    return (this.deps.autoFetch ?? true) && this.portable.available;
  }

  /** The git that runs, if any; never fetches. Remembered until its file goes. */
  locate(): Promise<GitFound | null> {
    if (this.found && existsSync(this.found.path)) return Promise.resolve(this.found);
    this.found = null;
    this.locating ??= (async () => {
      const skipFetched = this.failed?.error.code === 'git.blocked' && this.failedRecently();
      const res = await (this.deps.locate ?? locateGit)({
        configured: this.deps.configured,
        ...(this.deps.env && { env: this.deps.env }),
        ...(this.deps.platform && { platform: this.deps.platform }),
        version: this.deps.version ?? runVersion,
        fetched: async () => (skipFetched ? null : await this.portable.path()),
      });
      this.tried = res.tried;
      this.found = res.found;
      if (res.found)
        log.info({ git: res.found.path, version: res.found.version, source: res.found.source }, 'git found');
      return res.found;
    })().finally(() => {
      this.locating = null;
    });
    return this.locating;
  }

  private failedRecently(): boolean {
    return this.failed !== null && this.now() - this.failed.at < (this.deps.retryAfterMs ?? FIVE_MINUTES);
  }

  /**
   * The program to run git with. Never waits for a download: with none found it starts one (where one
   * is published) and throws git.fetching, so a request is answered at once and tried again.
   */
  async program(): Promise<string> {
    const f = await this.locate();
    if (f) return f.path;
    throw this.unavailable(true);
  }

  /** As program(), but waits for a fetch to finish: for start-up, which has time. */
  async ensure(): Promise<GitFound> {
    const f = await this.locate();
    if (f) return f;
    if (this.fetchFlight) return this.fetchFlight;
    if (this.failedRecently() && this.failed) throw this.failed.error;
    if (this.canFetch) return this.startFetch();
    throw this.unavailable(false);
  }

  /** Forget a failed fetch, so the next call tries again (the doctor's "check again"). */
  retryNow(): void {
    this.failed = null;
    this.found = null;
  }

  /** The error a caller gets when there is no git now; with `start`, a fetch begins if one can. */
  private unavailable(start: boolean): AncileError {
    if (this.fetchFlight) return gitErrors.fetching(this.sizeText());
    if (this.failedRecently() && this.failed) return this.failed.error;
    if (this.canFetch) {
      // The flight reports its own failure through notify() and `failed`; nobody waits on it here.
      if (start) this.startFetch().catch(() => undefined);
      return gitErrors.fetching(this.sizeText());
    }
    const err = gitErrors.missing({
      fetchOff: this.deps.autoFetch === false && this.portable.available,
      ...(this.deps.platform && { platform: this.deps.platform }),
      detail: this.tried.map((t) => `${t.path}: ${t.why}`).join('; '),
    });
    this.tell({ id: 'ntf_git_missing', level: 'error', title: err.title, body: err.hint });
    return err;
  }

  private sizeText(): string | undefined {
    const n = this.portable.downloadBytes;
    return n ? megabytes(n) : undefined;
  }

  private startFetch(): Promise<GitFound> {
    this.fetchFlight ??= (async () => {
      this.tell({
        id: 'ntf_git_fetching',
        level: 'info',
        title: 'Getting Git for memory',
        body: `Git was not found on this computer, and memory needs it to keep its history. NVX Ancile is downloading a small copy${
          this.sizeText() ? ` (${this.sizeText()})` : ''
        } into its own folder. Nothing else is installed.`,
      });
      try {
        const path = await this.portable.fetch();
        const version = await (this.deps.version ?? runVersion)(path);
        if (!version) throw gitErrors.blocked(path, 'it was downloaded and checked, but it will not run');
        this.found = { path, version, source: 'fetched' };
        this.failed = null;
        this.tell({
          id: 'ntf_git_ready',
          level: 'success',
          title: 'Git is ready',
          body: `Memory can keep its history now. The copy of Git (${version}, GPL-2.0) is in NVX Ancile's own folder, with its licence and a note beside it.`,
        });
        return this.found;
      } catch (e) {
        const err = e instanceof AncileError ? e : gitErrors.downloadFailed((e as Error).message);
        this.failed = { at: this.now(), error: err };
        this.tell({ id: 'ntf_git_failed', level: 'error', title: err.title, body: err.hint });
        throw err;
      } finally {
        this.fetchFlight = null;
      }
    })();
    return this.fetchFlight;
  }

  /** Tell the person, once per kind for as long as this process runs. */
  private tell(n: GitNotice): void {
    if (this.told.has(n.id)) return;
    this.told.add(n.id);
    try {
      this.deps.notify?.(n);
    } catch (err) {
      log.warn({ err }, 'a git notice could not be sent');
    }
  }

  /** For the doctor and Health: where git stands, without starting anything. */
  status(): GitStatus {
    const f = this.found;
    const progress = this.portable.progress;
    const error = this.failed?.error ?? null;
    const state: GitState = f
      ? 'ready'
      : this.fetchFlight
        ? 'fetching'
        : error && this.failedRecently()
          ? 'failed'
          : 'missing';
    const folder = this.portable.folder();
    return {
      state,
      path: f?.path ?? null,
      version: f?.version ?? null,
      source: f?.source ?? null,
      tried: this.tried,
      fetch: progress,
      error: state === 'failed' && error ? { code: error.code, title: error.title, hint: error.hint } : null,
      licence:
        f?.source === 'fetched' && folder
          ? `Git ${PORTABLE_GIT_VERSION} (GPL-2.0), fetched from ${PORTABLE_GIT_SOURCE}. Its licence and a note are in ${join(folder, 'LICENSE.txt')} and ${join(folder, 'NOTICE.txt')}.`
          : null,
    };
  }
}

/* ---- the one Core uses ------------------------------------------------------------------------ */

let current: GitBinary | null = null;

/** Set up the git Core uses (main.ts, once at start). */
export function configureGit(deps: GitBinaryDeps): GitBinary {
  current = new GitBinary(deps);
  return current;
}

/**
 * The git Core uses. Before configureGit() (tests, scripts) it only looks, using ANCILE_GIT and the usual
 * places, and never fetches.
 */
export function gitBinary(): GitBinary {
  current ??= new GitBinary({
    dir: join(tmpdir(), 'ancile-git-tools'),
    autoFetch: false,
    configured: process.env.ANCILE_GIT,
  });
  return current;
}

/** The program to run git with (see GitBinary.program). */
export const gitProgram = (): Promise<string> => gitBinary().program();

/**
 * `env` with the folder of `program` first on PATH, so a command that can only say "git" runs that one. Unchanged
 * (the same object) when it is first already.
 */
export function withGitOnPath(
  env: NodeJS.ProcessEnv,
  program: string,
  platform: NodeJS.Platform = process.platform,
): NodeJS.ProcessEnv {
  const sep = platform === 'win32' ? ';' : ':';
  const key = Object.keys(env).find((k) => k.toLowerCase() === 'path') ?? 'PATH';
  const parts = (env[key] ?? '').split(sep).filter(Boolean);
  const dir = platform === 'win32' ? win32.dirname(program) : posix.dirname(program);
  const same = (a: string, b: string) =>
    platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
  if (parts[0] && same(parts[0].replace(/[\\/]+$/, ''), dir)) return env;
  return { ...env, [key]: [dir, ...parts].join(sep) };
}

/**
 * What simple-git refuses to see in an environment it is given (an editor, a pager, an ask-pass or ssh program, git's
 * own config paths). None of it matters to the plumbing memory runs, and leaving it out is safer.
 */
const SIMPLE_GIT_REFUSES = new Set([
  'editor',
  'pager',
  'prefix',
  'ssh_askpass',
  'git_askpass',
  'git_config',
  'git_config_global',
  'git_config_system',
  'git_config_count',
  'git_editor',
  'git_exec_path',
  'git_external_diff',
  'git_pager',
  'git_proxy_command',
  'git_sequence_editor',
  'git_ssh',
  'git_ssh_command',
  'git_template_dir',
]);

export function withoutRefusedNames(env: NodeJS.ProcessEnv): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) {
    const name = k.toLowerCase();
    if (v === undefined || SIMPLE_GIT_REFUSES.has(name) || /^git_config_(key|value)_\d+$/.test(name))
      continue;
    out[k] = v;
  }
  return out;
}

/**
 * A simple-git client in `root` that runs the git Core found. simple-git's own `binary` option refuses a path with a
 * space or a non-ASCII letter ("Program Files", a user called José), so the git's folder goes first on PATH instead.
 */
export async function gitClient(root: string): Promise<SimpleGit> {
  const program = await gitProgram();
  const env = withGitOnPath(process.env, program);
  const git = simpleGit(root);
  return env === process.env ? git : git.env(withoutRefusedNames(env));
}

/** Test hook: forget the configured git. */
export function resetGitForTests(): void {
  current = null;
}
