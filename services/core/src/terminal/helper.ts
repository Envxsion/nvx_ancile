/**
 * ------------------------------------------------------------------
 *  Title    |  The link to ancile-pty
 *  Ref      |  docs/terminal.md · apps/desktop/src-tauri/ancile-pty
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Core never opens a pseudo terminal itself. A small Rust
 *           |  helper does, and Core talks to it over its stdin and
 *           |  stdout, one JSON object per line.
 *  How      |  `PtyHelper` is the interface the manager uses; a test
 *           |  gives it a fake. `ProcessHelper` starts the real binary
 *           |  the first time a terminal is opened, restarts it once
 *           |  when it dies, and says "missing" or "failed" in words the
 *           |  tile can show. `findHelperBinary` looks where the desktop
 *           |  app bundles it, then in a dev build.
 *  Note     |  Output bytes pass through here as base64 and are neither
 *           |  logged nor kept. Only ids, sizes and exit codes are
 *           |  logged.
 * ------------------------------------------------------------------
 */

import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { ownedProcesses, trackProcess } from '../guard/strays';
import { logFor } from '../obs/logger';
import { childEnv, childEnvPass } from '../permissions/childEnv';
import { PipeShellHelper } from './pipeShell';

const log = logFor('terminal');

export interface OpenRequest {
  id: string;
  cwd: string | null;
  shell: string;
  args: string[];
  env: Record<string, string>;
  cols: number;
  rows: number;
}

export type HelperEvent =
  | { type: 'ready'; version: string }
  | { type: 'opened'; id: string }
  | { type: 'output'; id: string; data: string }
  | { type: 'exit'; id: string; code: number }
  | { type: 'error'; id: string | null; code: string; message: string }
  | { type: 'pong' };

export type HelperStatus =
  /** Ok, or ok with a limited shell: no helper is built, so the shell runs over pipes (pipeShell.ts). */
  { state: 'ok'; limited?: string } | { state: 'missing'; hint: string } | { state: 'failed'; hint: string };

export interface PtyHelper {
  status(): HelperStatus;
  /** Start the helper if it is not running. Rejects with a HelperStatus-shaped error when it cannot. */
  start(): Promise<void>;
  open(r: OpenRequest): void;
  input(id: string, data: Buffer): void;
  resize(id: string, cols: number, rows: number): void;
  close(id: string): void;
  onEvent(fn: (e: HelperEvent) => void): void;
  /** Stop the helper and every terminal in it. */
  stop(): void;
}

export const HELPER_MISSING_HINT =
  'Build it with `cargo build -p ancile-pty` in apps/desktop/src-tauri, or reinstall the desktop app.';

/**
 * The helper's environment, and the built-in runner's: the allow-listed part of the person's own
 * (permissions/childEnv.ts). Ancile's names, the service tokens, the database and every provider key stay out.
 */
export function helperEnv(base: Record<string, string | undefined>): Record<string, string> {
  return childEnv(base, { pass: childEnvPass() });
}

/** Where the binary is: the env override, the desktop app's sidecars, then a dev build. */
export function findHelperBinary(opts: {
  env?: Record<string, string | undefined>;
  repoRoot?: string;
  platform?: NodeJS.Platform;
  exists?: (p: string) => boolean;
}): string | null {
  const env = opts.env ?? process.env;
  const exists = opts.exists ?? existsSync;
  const exe = (opts.platform ?? process.platform) === 'win32' ? 'ancile-pty.exe' : 'ancile-pty';
  const candidates: string[] = [];
  if (env.ANCILE_PTY_BIN) candidates.push(env.ANCILE_PTY_BIN);
  if (env.ANCILE_SIDECARS) candidates.push(join(env.ANCILE_SIDECARS, 'pty', exe));
  if (opts.repoRoot) {
    const t = join(opts.repoRoot, 'apps', 'desktop', 'src-tauri', 'target');
    candidates.push(join(t, 'release', exe), join(t, 'debug', exe));
  }
  return candidates.find((c) => exists(c)) ?? null;
}

export class ProcessHelper implements PtyHelper {
  private child: ChildProcessWithoutNullStreams | null = null;
  private listeners: ((e: HelperEvent) => void)[] = [];
  private failed: string | null = null;
  private ready: Promise<void> | null = null;

  /** The shell over pipes, used while no helper is built (UX2 item 4); null turns it off. */
  private readonly limited: PtyHelper | null;
  /** Which terminals are in the limited shell, so their input and close go there. */
  private readonly inLimited = new Set<string>();

  constructor(
    private readonly binary: () => string | null,
    opts: { fallback?: PtyHelper | false } = {},
  ) {
    this.limited = opts.fallback === false ? null : (opts.fallback ?? new PipeShellHelper());
    this.limited?.onEvent((e) => {
      if ((e.type === 'exit' || e.type === 'error') && e.id) this.inLimited.delete(e.id);
      for (const fn of this.listeners) fn(e);
    });
  }

  status(): HelperStatus {
    if (this.failed) return { state: 'failed', hint: this.failed };
    if (!this.binary())
      return this.limited ? this.limited.status() : { state: 'missing', hint: HELPER_MISSING_HINT };
    return { state: 'ok' };
  }

  onEvent(fn: (e: HelperEvent) => void): void {
    this.listeners.push(fn);
  }

  start(): Promise<void> {
    if (this.child && this.ready) return this.ready;
    const bin = this.binary();
    if (!bin && this.limited) return this.limited.start();
    if (!bin) return Promise.reject(new Error('missing'));
    this.ready = new Promise<void>((resolve, reject) => {
      let child: ChildProcessWithoutNullStreams;
      try {
        // EH1b: the shells and sign-in programs it starts inherit its environment, so Ancile's own variables (the
        // database address, keys) are left out of it, as they are from an engine's (acp/client.ts engineEnv).
        child = spawn(bin, [], {
          stdio: ['pipe', 'pipe', 'pipe'],
          windowsHide: true,
          env: helperEnv(process.env),
        });
      } catch (e) {
        this.failed = `The terminal helper could not start (${(e as Error).message}).`;
        reject(e);
        return;
      }
      this.child = child;
      // C2: the terminal helper and the shells under it count as ours (guard/strays.ts).
      trackProcess(child, { name: 'terminal helper', owner: 'terminal:helper', ownerLabel: 'The terminal' });
      const timer = setTimeout(() => reject(new Error('the helper did not say ready')), 5000);
      createInterface({ input: child.stdout }).on('line', (line) => {
        let e: HelperEvent;
        try {
          e = JSON.parse(line) as HelperEvent;
        } catch {
          return; // never echo a line: it may be a terminal's own output
        }
        if (e.type === 'ready') {
          clearTimeout(timer);
          this.failed = null;
          log.info({ version: e.version }, 'terminal helper ready');
          resolve();
        }
        for (const fn of this.listeners) fn(e);
      });
      child.stderr.on('data', () => undefined);
      child.on('error', (e) => {
        clearTimeout(timer);
        this.failed = `The terminal helper could not start (${e.message}).`;
        this.child = null;
        this.ready = null;
        reject(e);
      });
      child.on('exit', (code) => {
        clearTimeout(timer);
        log.warn({ code }, 'terminal helper exited');
        this.child = null;
        this.ready = null;
        // Every terminal in it is gone: tell the manager so each tile says the shell ended.
        for (const fn of this.listeners)
          fn({ type: 'error', id: null, code: 'pty.helper_exited', message: 'helper exited' });
      });
    });
    return this.ready;
  }

  private send(m: Record<string, unknown>): void {
    if (!this.child?.stdin.writable) return;
    this.child.stdin.write(`${JSON.stringify(m)}\n`);
  }

  open(r: OpenRequest): void {
    if (this.limited && !this.binary()) {
      this.inLimited.add(r.id);
      this.limited.open(r);
      return;
    }
    this.send({
      type: 'open',
      id: r.id,
      cwd: r.cwd,
      shell: r.shell,
      args: r.args,
      env: r.env,
      cols: r.cols,
      rows: r.rows,
    });
  }
  input(id: string, data: Buffer): void {
    if (this.inLimited.has(id)) {
      this.limited?.input(id, data);
      return;
    }
    this.send({ type: 'input', id, data: data.toString('base64') });
  }
  resize(id: string, cols: number, rows: number): void {
    if (this.inLimited.has(id)) {
      this.limited?.resize(id, cols, rows);
      return;
    }
    this.send({ type: 'resize', id, cols, rows });
  }
  close(id: string): void {
    if (this.inLimited.has(id)) {
      this.inLimited.delete(id);
      this.limited?.close(id);
      return;
    }
    this.send({ type: 'close', id });
  }
  stop(): void {
    this.limited?.stop();
    ownedProcesses.endOwner('terminal:helper');
    const c = this.child;
    this.child = null;
    this.ready = null;
    c?.stdin.end();
    setTimeout(() => c?.kill(), 500).unref?.();
  }
}
