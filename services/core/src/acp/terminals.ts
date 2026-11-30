/**
 * ------------------------------------------------------------------
 *  Title    |  Terminals an engine asks Ancile to run
 *  Ref      |  agentclientprotocol.com (terminals) · EH1a
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  When an engine asks the client to run a command
 *           |  (terminal/create), Ancile runs it, keeps its output for
 *           |  the engine to read, and lets the engine wait for it,
 *           |  stop it and release it.
 *  How      |  The command is decided by the gate before this file is
 *           |  reached (live.ts); this file only runs what was allowed.
 *           |  argv only, no shell. Output is kept up to the byte limit
 *           |  the engine named (default 1 MB), cutting from the start.
 *           |  A terminal is killed when released, when its session
 *           |  ends, or after the longest time one may run.
 *  Note     |  The environment has Ancile's own variables removed
 *           |  (client.ts engineEnv).
 * ------------------------------------------------------------------
 */

import { type ChildProcess, spawn } from 'node:child_process';
import { basename } from 'node:path';
import { ulid } from 'ulid';
import { trackProcess } from '../guard/strays';
import { engineEnv } from './client';

export const DEFAULT_OUTPUT_LIMIT = 1024 * 1024;
export const MAX_RUN_MS = 10 * 60_000;

interface Term {
  id: string;
  child: ChildProcess | null;
  output: string;
  truncated: boolean;
  limit: number;
  exit: { exitCode: number | null; signal: string | null } | null;
  waiters: ((e: { exitCode: number | null; signal: string | null }) => void)[];
  timer: NodeJS.Timeout | null;
  /** WS2: the read-only tab that shows this command live, when the terminal is open. */
  tap: TerminalTap | null;
}

/** Where a command's output is also shown, live and read-only (terminal/manager.ts agentTab). */
export interface TerminalTap {
  write(text: string): void;
  end(code: number | null): void;
}

export class Terminals {
  private readonly terms = new Map<string, Term>();

  /** `ownerId` names who started these commands ("acp:thr_1"), so any that outlive the session are found (guard/strays.ts). */
  constructor(private readonly ownerId?: string) {}

  create(a: {
    command: string;
    args?: string[];
    env?: { name: string; value: string }[];
    cwd: string;
    outputByteLimit?: number | null;
    maxRunMs?: number;
    tap?: TerminalTap | undefined;
  }): string {
    const id = `term_${ulid()}`;
    const t: Term = {
      id,
      child: null,
      output: '',
      truncated: false,
      limit: Math.max(1024, a.outputByteLimit ?? DEFAULT_OUTPUT_LIMIT),
      exit: null,
      waiters: [],
      timer: null,
      tap: a.tap ?? null,
    };
    t.tap?.write(`$ ${[a.command, ...(a.args ?? [])].join(' ')}
`);
    this.terms.set(id, t);
    const extra = Object.fromEntries((a.env ?? []).map((e) => [e.name, e.value]));
    let child: ChildProcess;
    try {
      child = spawn(a.command, a.args ?? [], {
        cwd: a.cwd,
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: engineEnv(process.env, extra),
      });
    } catch (e) {
      this.finish(t, { exitCode: 127, signal: null }, String(e));
      return id;
    }
    t.child = child;
    // C2: a tool command is the first thing the system should kill under memory pressure (oom_score_adj 500 on Linux).
    if (this.ownerId)
      trackProcess(child, {
        name: basename(a.command),
        owner: this.ownerId,
        ownerLabel: 'An engine tool command',
        oomAdj: 500,
        ...(a.cwd && { folder: a.cwd }),
      });
    const take = (b: Buffer) => this.append(t, b.toString('utf8'));
    child.stdout?.on('data', take);
    child.stderr?.on('data', take);
    child.on('error', (e) => this.finish(t, { exitCode: 127, signal: null }, e.message));
    child.on('close', (code, signal) => this.finish(t, { exitCode: code, signal: signal ?? null }));
    t.timer = setTimeout(() => child.kill(), a.maxRunMs ?? MAX_RUN_MS);
    t.timer.unref?.();
    return id;
  }

  private append(t: Term, s: string): void {
    t.tap?.write(s);
    t.output += s;
    if (t.output.length > t.limit) {
      t.output = t.output.slice(t.output.length - t.limit);
      t.truncated = true;
    }
  }

  private finish(t: Term, exit: { exitCode: number | null; signal: string | null }, note?: string): void {
    if (t.exit) return;
    if (note) this.append(t, `${note}\n`);
    t.exit = exit;
    t.tap?.end(exit.exitCode);
    if (t.timer) clearTimeout(t.timer);
    for (const w of t.waiters) w(exit);
    t.waiters = [];
  }

  private get(id: string): Term {
    const t = this.terms.get(id);
    if (!t) throw new Error('That terminal is not there any more');
    return t;
  }

  /** EH1f: is this one of the terminals Ancile created for the engine? */
  has(id: string): boolean {
    return this.terms.has(id);
  }

  output(id: string) {
    const t = this.get(id);
    return { output: t.output, truncated: t.truncated, exitStatus: t.exit };
  }

  wait(id: string): Promise<{ exitCode: number | null; signal: string | null }> {
    const t = this.get(id);
    if (t.exit) return Promise.resolve(t.exit);
    return new Promise((r) => t.waiters.push(r));
  }

  kill(id: string): void {
    const t = this.get(id);
    if (!t.exit) t.child?.kill();
  }

  release(id: string): void {
    const t = this.terms.get(id);
    if (!t) return;
    if (!t.exit) t.child?.kill();
    if (t.timer) clearTimeout(t.timer);
    this.terms.delete(id);
  }

  /** How many are still running. */
  running(): number {
    let n = 0;
    for (const t of this.terms.values()) if (!t.exit) n++;
    return n;
  }

  /** Stop and forget every terminal (the session ended). */
  releaseAll(): void {
    for (const id of [...this.terms.keys()]) this.release(id);
  }
}
