/**
 * ------------------------------------------------------------------
 *  Title    |  The shadow git runner
 *  Ref      |  spec LB5 (item 1) · FB review 16 Nov,
 *           |  section 7, C5 · repos/git.ts (the runner it follows)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Run git against a folder's shadow store: a git directory
 *           |  under the data folder, with the folder as its work tree.
 *           |  It never reads or writes the folder's own `.git`.
 *  How      |  spawn with an argv array and no shell, in the folder, with
 *           |  `--git-dir` and `--work-tree` named on every call. The
 *           |  environment is the child allow-list (permissions/
 *           |  childEnv.ts) with every GIT_* name taken out, then set on
 *           |  purpose: no prompts, no editor, no pager, and the person's
 *           |  own git configuration replaced by an empty one so a global
 *           |  autocrlf, filter, hook or signing rule cannot change what
 *           |  is stored. A timeout and an output cap sit on every call.
 *  Note     |  Output is bytes: a path or a file can be any bytes. Callers
 *           |  decode what they know is text.
 * ------------------------------------------------------------------
 */

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { AncileError } from '@nvx/contracts';
import { gitBinary } from '../git/binary';
import { childEnv, childEnvPass } from '../permissions/childEnv';

export interface ShadowGitOptions {
  timeoutMs?: number;
  /** Most bytes of output kept; more is cut and `truncated` is set. */
  maxBytes?: number;
  signal?: AbortSignal;
  /** Bytes written to git's stdin. */
  input?: string | Buffer;
}

export interface ShadowGitResult {
  code: number;
  out: Buffer;
  err: string;
  truncated: boolean;
}

export const GIT_TIMEOUT_MS = 60_000;
export const GIT_MAX_BYTES = 16 * 1024 * 1024;

/** Git configuration given on every call: bytes exact, no hooks, no prompts, nothing from the person's own setup. */
const FIXED: readonly (readonly [string, string])[] = [
  ['core.autocrlf', 'false'],
  ['core.safecrlf', 'false'],
  ['core.quotepath', 'off'],
  ['core.longpaths', 'true'],
  ['core.fsmonitor', 'false'],
  ['core.hooksPath', process.platform === 'win32' ? 'NUL' : '/dev/null'],
  ['core.fscache', 'true'],
  ['core.preloadindex', 'true'],
  ['commit.gpgsign', 'false'],
  ['tag.gpgsign', 'false'],
  ['gc.auto', '0'],
  ['maintenance.auto', 'false'],
  ['status.showUntrackedFiles', 'no'],
  ['safe.directory', '*'],
  ['color.ui', 'false'],
  ['advice.detachedHead', 'false'],
];

export const missingGit = (cause?: unknown) =>
  new AncileError({
    code: 'undo.git_missing',
    title: 'Undo is off because git is not installed',
    hint: 'Install git from git-scm.com, then restart NVX Ancile. Nothing else is affected.',
    status: 503,
    errorClass: 'permanent',
    ...(cause !== undefined && { detail: String((cause as Error)?.message ?? cause).slice(0, 200) }),
  });

/** The environment a shadow git call gets: allow-listed, no GIT_* from outside, then ours. */
export function shadowEnv(
  base: Record<string, string | undefined>,
  emptyConfig: string,
): Record<string, string> {
  const env = childEnv(base, { pass: childEnvPass() });
  for (const k of Object.keys(env)) if (k.toUpperCase().startsWith('GIT_')) delete env[k];
  return {
    ...env,
    GIT_TERMINAL_PROMPT: '0',
    GIT_EDITOR: 'true',
    GIT_SEQUENCE_EDITOR: 'true',
    GIT_PAGER: 'cat',
    GIT_ASKPASS: '',
    SSH_ASKPASS: '',
    GCM_INTERACTIVE: 'never',
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: emptyConfig,
    GIT_CONFIG_SYSTEM: emptyConfig,
    GIT_ATTR_NOSYSTEM: '1',
    GIT_OPTIONAL_LOCKS: '0',
    LC_ALL: 'C',
    GIT_AUTHOR_NAME: 'NVX Ancile',
    GIT_AUTHOR_EMAIL: 'undo@ancile.local',
    GIT_COMMITTER_NAME: 'NVX Ancile',
    GIT_COMMITTER_EMAIL: 'undo@ancile.local',
  };
}

/**
 * The git program to start. On Windows `git` on the path is often a small launcher (`cmd\git.exe`) that starts
 * the real one, which costs a second process on every call; the real one sits in git's own exec path.
 */
let gitProgram: Promise<string> | null = null;
export function gitExe(): Promise<string> {
  gitProgram ??= (async () => {
    // The git Core runs (git/binary.ts): the one on PATH, where installers put it, or a fetched copy.
    const base = (await gitBinary().locate())?.path ?? 'git';
    if (process.platform !== 'win32') return base;
    const r = await new Promise<string>((resolve) => {
      try {
        const c = spawn(base, ['--exec-path'], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
        let out = '';
        c.stdout?.on('data', (b: Buffer) => {
          out += b.toString('utf8');
        });
        c.on('error', () => resolve(''));
        c.on('close', () => resolve(out.trim()));
      } catch {
        resolve('');
      }
    });
    const real = r ? join(r, 'git.exe') : '';
    return real && existsSync(real) ? real : base;
  })();
  return gitProgram;
}

/** A shadow store's git: a git directory, the folder it watches, and the empty config file. */
export class ShadowGit {
  constructor(
    readonly gitDir: string,
    readonly folder: string,
    private readonly emptyConfig: string,
  ) {}

  async run(args: string[], opts: ShadowGitOptions = {}): Promise<ShadowGitResult> {
    const max = opts.maxBytes ?? GIT_MAX_BYTES;
    const cfg = FIXED.flatMap(([k, v]) => ['-c', `${k}=${v}`]);
    const exe = await gitExe();
    return new Promise((resolve, reject) => {
      let child: ReturnType<typeof spawn>;
      try {
        child = spawn(exe, [...cfg, '--git-dir', this.gitDir, '--work-tree', this.folder, ...args], {
          cwd: this.folder,
          env: shadowEnv(process.env, this.emptyConfig),
          windowsHide: true,
          stdio: ['pipe', 'pipe', 'pipe'],
        });
      } catch (err) {
        reject(missingGit(err));
        return;
      }
      const out: Buffer[] = [];
      const err: Buffer[] = [];
      let size = 0;
      let truncated = false;
      child.stdout?.on('data', (b: Buffer) => {
        if (size >= max) {
          truncated = true;
          return;
        }
        const room = max - size;
        out.push(room < b.length ? b.subarray(0, room) : b);
        if (room < b.length) truncated = true;
        size += Math.min(room, b.length);
      });
      child.stderr?.on('data', (b: Buffer) => {
        if (err.length < 64) err.push(b);
      });
      const timer = setTimeout(() => child.kill(), opts.timeoutMs ?? GIT_TIMEOUT_MS);
      const onAbort = () => child.kill();
      opts.signal?.addEventListener('abort', onAbort, { once: true });
      child.on('error', (e) => {
        clearTimeout(timer);
        reject((e as NodeJS.ErrnoException).code === 'ENOENT' ? missingGit(e) : e);
      });
      child.on('close', (code, sig) => {
        clearTimeout(timer);
        opts.signal?.removeEventListener('abort', onAbort);
        if (sig && code === null) {
          reject(
            new AncileError({
              code: 'undo.git_failed',
              title: 'Git took too long while saving a checkpoint',
              hint: 'Try again. If it keeps happening, the folder may be very large or on a slow drive.',
              status: 504,
              errorClass: 'transient',
            }),
          );
          return;
        }
        resolve({
          code: code ?? 1,
          out: Buffer.concat(out),
          err: Buffer.concat(err).toString('utf8'),
          truncated,
        });
      });
      // A closed pipe (git exited early) is not our fault: the exit code says what happened.
      child.stdin?.on('error', () => undefined);
      child.stdin?.end(opts.input);
    });
  }

  /** Run git and return its text output, or throw an `undo.git_failed` error with git's own words. */
  async text(args: string[], opts: ShadowGitOptions = {}): Promise<string> {
    const r = await this.run(args, opts);
    if (r.code !== 0) throw gitFailed(args, r.err || r.out.toString('utf8'));
    return r.out.toString('utf8');
  }
}

export function gitFailed(args: string[], said: string): AncileError {
  const op = args.find((a) => !a.startsWith('-')) ?? 'git';
  return new AncileError({
    code: 'undo.git_failed',
    title: `Undo's git ${op} failed`,
    hint: 'Nothing in your folder was changed by this. Try again; if it keeps failing, the details name what git said.',
    status: 500,
    errorClass: 'bug',
    detail: said.trim().split('\n').slice(-5).join('\n').slice(0, 800),
  });
}

/** The empty git configuration file every shadow call reads instead of the person's own. */
export const emptyConfigPath = (undoRoot: string) => join(undoRoot, 'empty.gitconfig');
