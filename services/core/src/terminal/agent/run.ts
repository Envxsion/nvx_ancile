/**
 * ------------------------------------------------------------------
 *  Title    |  Running a command for an agent
 *  Ref      |  docs/terminal.md (Output agents can use) · TS3
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Run a command an agent asked for (after the gate
 *           |  allowed it), show it live in the agent's own tab, keep
 *           |  its full output as a handle, and give the agent back
 *           |  the exit code, the errors and a short summary.
 *  How      |  The command goes to the one shell the gate was told
 *           |  about (spawn.ts: cmd.exe on Windows, sh elsewhere) with
 *           |  Ancile's own variables left out. Output goes to the
 *           |  handle and, as it came (colour codes kept), to the tab.
 *           |  Waits:
 *           |  the call returns when the command ends, or after the
 *           |  time limit with status `running` and the handle, and
 *           |  the command keeps running in the tab (stopped by Stop
 *           |  everything, or after MAX_BACKGROUND_MS). A command
 *           |  that goes quiet at a question is stopped by default
 *           |  (stdin is closed and the question is reported); with
 *           |  the `decline` policy a plain yes/no question is
 *           |  answered "n" and anything asking for a secret is still
 *           |  refused. A question is never answered "yes" and never
 *           |  guessed.
 *  Note     |  The agent's text is read by the permission gate before
 *           |  this file is reached. Output is untrusted: it is parsed
 *           |  by fixed rules and returned as data.
 * ------------------------------------------------------------------
 */

import { type ChildProcess, spawn } from 'node:child_process';
import { StringDecoder } from 'node:string_decoder';
import type { CommandResult, CommandStatus, TerminalResultCard } from '@nvx/contracts';
import {
  type OwnedMeta,
  type OwnedProcesses,
  ownedProcesses,
  type ProcRow,
  readProcessTable,
  type TrackableChild,
} from '../../guard/strays';
import { scrub } from '../../permissions/secretGuard';
import { stripNoise } from '../../saver/noise';
import { helperEnv } from '../helper';
import type { AgentTab } from '../manager';
import { DETACH_GRACE_MS, descendantsOf, detachedPseudo, killPid, type WaitingCheck } from './detached';
import { readOutput } from './formats';
import type { Handle, OutputStore, Owner } from './handles';
import { spawnPlan } from './spawn';

/** A command that went on running after its call returned is stopped after this long. */
export const MAX_BACKGROUND_MS = 30 * 60_000;
/** Output this quiet, ending without a line end in a question, is a prompt. */
export const PROMPT_QUIET_MS = 1500;
/** Yes/no questions answered "n" under the decline policy, at most. */
const MAX_DECLINES = 3;
/** A whole result of this many lines or fewer is returned as it is. */
const SHORT_LINES = 25;
const SHORT_CHARS = 3000;

export type PromptPolicy = 'refuse' | 'decline';

const YES_NO = /(?:\[(?:y\/n|Y\/n|y\/N|yes\/no|Y\/N)\]|\((?:y\/n|Y\/n|y\/N|yes\/no|Y\/N)\)|\byes\/no\b)/;
const SECRET =
  /\b(?:password|passphrase|passcode|token|secret|api[ _-]?key|username|login|e-?mail|otp|verification code)\b/i;
const QUESTION = [
  /(?:press|hit) (?:any key|enter|return)/i,
  /\b(?:continue|proceed|overwrite|replace|install|accept|confirm|delete|remove|are you sure)\b.*\?\s*$/i,
  /\b(?:enter|type|input|choose|select|which|what|name)\b.*[:?>]\s*$/i,
];

/** The question a quiet output ends in, or null. `secret` questions are never answered. */
export function promptIn(line: string): { text: string; kind: 'yes_no' | 'secret' | 'other' } | null {
  const text = line.trim();
  if (text === '' || text.length > 300) return null;
  if (SECRET.test(text) && /[:?>]\s*$/.test(text)) return { text, kind: 'secret' };
  if (YES_NO.test(text)) return { text, kind: 'yes_no' };
  if (QUESTION.some((re) => re.test(text))) return { text, kind: 'other' };
  return null;
}

export interface RunDeps {
  store: OutputStore;
  /** The agent's own read-only tab for this run (terminal/manager.ts agentTab). */
  tab?: (a: { runId: string | null; title: string; cwd: string | null; stop: () => void }) => AgentTab | null;
  spawnFn?: typeof spawn;
  env?: () => Record<string, string | undefined>;
  promptQuietMs?: number;
  maxBackgroundMs?: number;
  now?: () => number;
  /** GH1g B21: the stray guard's registry (default: the one every spawn site uses). */
  owned?: Pick<OwnedProcesses, 'track' | 'endOwner'>;
  /** GH1g B21: ends one process and what it started (default: the system's, killPid). Tests give one. */
  kill?: (pid: number) => void;
  /** GH1g B21: the process table, to find children a command let go of (default: the stray guard's read). */
  readTable?: () => Promise<ProcRow[]>;
  platform?: NodeJS.Platform;
  detachGraceMs?: number;
  /** GH1g B21: asked once before a command is stopped for a quiet line that looks like a question (T24). */
  askWaiting?: WaitingCheck;
}

export interface RunArgs {
  command: string;
  cwd: string;
  owner: Owner;
  title: string;
  /** How long to wait for the command before handing back a handle (ms). */
  waitMs: number;
  policy?: PromptPolicy;
  signal?: AbortSignal;
}

/** End a command and everything it started. */
export function killTree(child: ChildProcess, spawnFn: typeof spawn = spawn): void {
  const pid = child.pid;
  if (pid === undefined) return;
  try {
    if (process.platform === 'win32') {
      const k = spawnFn('taskkill', ['/pid', String(pid), '/T', '/F'], {
        windowsHide: true,
        stdio: 'ignore',
      });
      k.on('error', () => child.kill());
    } else {
      try {
        process.kill(-pid, 'SIGKILL');
      } catch {
        child.kill('SIGKILL');
      }
    }
  } catch {
    child.kill();
  }
}

/** What a tab shows of a result: the status, one line, and the first few errors or failing tests. */
export function cardOf(r: CommandResult): TerminalResultCard {
  const items = [
    ...r.report.failures.map((f) => ({
      file: f.file,
      line: f.line,
      text: f.assertion ? `${f.name}: ${f.assertion}` : f.name,
    })),
    ...r.report.findings.map((f) => ({
      file: f.file,
      line: f.line,
      text: f.code ? `${f.code}: ${f.message}` : f.message,
    })),
  ];
  return {
    status: r.status,
    exit_code: r.exit_code,
    command: r.command.slice(0, 300),
    summary: r.report.summary.slice(0, 400),
    items: items.slice(0, 5).map((i) => ({ ...i, text: i.text.slice(0, 300) })),
    more: Math.max(0, items.length - 5) + r.report.more,
    prompt: r.prompt ? r.prompt.slice(0, 300) : null,
  };
}

export class CommandRunner {
  constructor(private readonly deps: RunDeps) {}

  /** What a result says about a handle right now. */
  result(h: Handle, status: CommandStatus, prompt: string | null = null): CommandResult {
    const { store } = this.deps;
    const v = store.lines(h.id);
    const text = v.lines.join('\n');
    const total = v.first - 1 + v.lines.length;
    const clean = stripNoise(text);
    const exit = h.exitCode;
    const report = readOutput(
      h.command,
      clean,
      status === 'running' || status === 'needs_input' ? null : exit,
    );
    const end = h.endedAt ?? (this.deps.now ?? Date.now)();
    let summary = report.summary;
    if (status === 'running') summary = `Still running. ${summary}`;
    if (status === 'needs_input') summary = `Stopped at a question. Nothing was answered. ${summary}`;
    let output: string | null = null;
    if (v.lines.length <= SHORT_LINES && text.length <= SHORT_CHARS) output = clean;
    else if (report.format === 'plain' && status !== 'passed') output = v.lines.slice(-20).join('\n');
    return {
      status,
      exit_code: status === 'running' || status === 'needs_input' ? null : exit,
      duration_ms: Math.max(0, end - h.startedAt),
      command: scrub(h.command).text,
      handle: h.id,
      lines: total,
      report: { ...report, summary },
      prompt,
      output,
      redacted: v.redacted,
    };
  }

  run(a: RunArgs): Promise<CommandResult> {
    const { store } = this.deps;
    const spawnFn = this.deps.spawnFn ?? spawn;
    const policy = a.policy ?? 'refuse';
    const handle = store.open({ owner: a.owner, command: a.command, cwd: a.cwd });
    let child: ChildProcess | null = null;
    /** GH1g B21: children the command let go of (found after its own process ended): Stop ends them too. */
    const detached: number[] = [];
    const kill = this.deps.kill ?? ((pid: number) => killPid(pid, spawnFn));
    const stop = () => {
      if (child) {
        if (this.deps.kill && child.pid !== undefined) this.deps.kill(child.pid);
        else killTree(child, spawnFn);
      }
      for (const pid of detached) kill(pid);
    };
    const tab = this.deps.tab?.({ runId: a.owner.runId, title: a.title, cwd: a.cwd, stop }) ?? null;
    tab?.write(`$ ${a.command}\n`);
    const put = (text: string) => {
      store.append(handle.id, text);
      tab?.write(text);
    };

    return new Promise<CommandResult>((resolve) => {
      let settled = false;
      let exited = false;
      let stoppedAtPrompt: string | null = null;
      let declines = 0;
      let quiet: NodeJS.Timeout | null = null;
      let limit: NodeJS.Timeout | null = null;
      let background: NodeJS.Timeout | null = null;
      const settle = (status: CommandStatus, prompt: string | null = null) => {
        if (settled) return;
        settled = true;
        if (limit) clearTimeout(limit);
        a.signal?.removeEventListener('abort', onAbort);
        const r = this.result(store.get(handle.id), status, prompt);
        tab?.result?.(cardOf(r));
        resolve(r);
      };
      const onAbort = () => {
        if (settled) return;
        stop();
        put('\n[Stopped: the run was cancelled.]\n');
        settle('stopped');
      };
      a.signal?.addEventListener('abort', onAbort, { once: true });
      if (a.signal?.aborted) {
        onAbort();
        return;
      }

      try {
        // GH1a: the one shell the gate read the command for (permissions/auto/grammar.ts runnerGrammar).
        const plan = spawnPlan(a.command);
        child = spawnFn(plan.file, plan.args, {
          cwd: a.cwd,
          ...plan.options,
          windowsHide: true,
          detached: process.platform !== 'win32',
          stdio: ['pipe', 'pipe', 'pipe'],
          env: helperEnv(this.deps.env?.() ?? process.env),
        });
      } catch (e) {
        put(`${(e as Error).message}\n`);
        store.finish(handle.id, 127);
        tab?.end(127);
        settle('failed');
        return;
      }
      const proc = child;
      // GH1g B21: the stray guard knows this process like every other spawn site's (a tool command is the system's
      // first pick under memory pressure), and learns when its owner, this command, is over.
      const owned = this.deps.owned ?? ownedProcesses;
      const owner = `agent-command:${handle.id}`;
      const spawnedAt = (this.deps.now ?? Date.now)();
      const track = (c: TrackableChild, m: OwnedMeta) => {
        try {
          owned.track(c, m);
        } catch {
          /* the guard never stops a command from running */
        }
      };
      track(proc, {
        name: 'command',
        owner,
        ownerLabel: 'A command an agent ran',
        oomAdj: 500,
        folder: a.cwd,
      });
      let closed = false;
      // The command's own process can end while something it started keeps its output open: then `close` never
      // comes. Look for what it left behind while the parent id still shows (Windows keeps it; POSIX has the group).
      proc.on('exit', () => {
        if ((this.deps.platform ?? process.platform) !== 'win32' || proc.pid === undefined) return;
        const t = setTimeout(async () => {
          if (closed) return;
          try {
            const rows = descendantsOf(
              await (this.deps.readTable ?? (() => readProcessTable('win32')))(),
              proc.pid as number,
              spawnedAt - 2_000,
            );
            for (const row of rows) {
              detached.push(row.pid);
              track(detachedPseudo(row.pid), {
                name: row.name,
                owner,
                ownerLabel: 'A command an agent ran',
                oomAdj: 500,
              });
            }
            if (rows.length) put('\n[A program this command started is still running. Stop ends it too.]\n');
          } catch {
            /* the table could not be read: Stop still ends the command's own tree */
          }
        }, this.deps.detachGraceMs ?? DETACH_GRACE_MS);
        t.unref?.();
      });
      // A command that reads its input gets the end of input at once, unless the policy may answer a question.
      if (policy !== 'decline') proc.stdin?.end();
      proc.stdin?.on('error', () => undefined);

      const arm = () => {
        if (quiet) clearTimeout(quiet);
        quiet = setTimeout(askedAQuestion, this.deps.promptQuietMs ?? PROMPT_QUIET_MS);
        quiet.unref?.();
      };
      /** GH1g B21 (T24): lines a model has said are not questions: the same line is not asked about again. */
      const notAQuestion = new Set<string>();
      const stopAtPrompt = (text: string) => {
        if (exited || settled) return;
        stoppedAtPrompt = text;
        put('\n[Stopped: the command is waiting for an answer, and NVX Ancile does not guess one.]\n');
        stop();
      };
      const askedAQuestion = () => {
        if (exited) return;
        const q = promptIn(store.pending(handle.id));
        if (!q || notAQuestion.has(q.text)) return;
        if (policy === 'decline' && q.kind === 'yes_no' && declines < MAX_DECLINES) {
          declines++;
          put('n\n');
          proc.stdin?.write('n\n');
          put('[NVX Ancile answered "n" to this question, as its policy says.]\n');
          arm();
          return;
        }
        // A password or a login is never worked out by a model: stopped at once. Anything else is checked once
        // (the last line only, on this computer): a script that prints "Checking type: " and then works carries on.
        const check = this.deps.askWaiting;
        if (q.kind === 'secret' || !check) return stopAtPrompt(q.text);
        void check({ text: q.text, command: a.command })
          .then((waiting) => {
            if (waiting === false) notAQuestion.add(q.text);
            else stopAtPrompt(q.text);
          })
          .catch(() => stopAtPrompt(q.text));
      };

      for (const stream of [proc.stdout, proc.stderr]) {
        if (!stream) continue;
        const dec = new StringDecoder('utf8');
        stream.on('data', (b: Buffer) => {
          put(dec.write(b));
          arm();
        });
        stream.on('end', () => {
          const rest = dec.end();
          if (rest) put(rest);
        });
      }
      proc.on('error', (e) => put(`${e.message}\n`));
      proc.on('close', (code, signal) => {
        exited = true;
        closed = true;
        owned.endOwner(owner);
        if (quiet) clearTimeout(quiet);
        if (background) clearTimeout(background);
        const exit = code ?? (signal ? 1 : null);
        store.finish(handle.id, exit);
        tab?.end(exit);
        const status: CommandStatus =
          stoppedAtPrompt !== null ? 'needs_input' : exit === 0 ? 'passed' : 'failed';
        // A call that already returned (the time limit) still gets the card brought up to date when the command ends.
        if (settled) tab?.result?.(cardOf(this.result(store.get(handle.id), status, stoppedAtPrompt)));
        else settle(status, stoppedAtPrompt);
      });
      limit = setTimeout(() => settle('running'), Math.max(50, a.waitMs));
      limit.unref?.();
      background = setTimeout(() => {
        if (exited) return;
        put('\n[Stopped: it ran longer than NVX Ancile lets a command run unattended.]\n');
        stop();
      }, this.deps.maxBackgroundMs ?? MAX_BACKGROUND_MS);
      background.unref?.();
    });
  }
}
