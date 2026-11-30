/**
 * ------------------------------------------------------------------
 *  Title    |  The terminal manager
 *  Ref      |  docs/terminal.md · spec WS2 · DESIGN.md §5 (permissions)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Hold the terminals: Your shell (a real pseudo terminal in
 *           |  the person's own default shell) and one read-only tab per
 *           |  agent run. Stream their output, take the person's typing,
 *           |  and turn an agent's wish to type in Your shell into a
 *           |  question the person answers every time.
 *  How      |  Output goes into a per-terminal ring (100,000 lines, in
 *           |  memory only) and out to every attached stream, each event
 *           |  numbered so a reload or a dropped stream resumes. The
 *           |  person's own typing is not gated: it is them at their own
 *           |  keyboard. An agent's text goes through gate.check as
 *           |  shell.exec on the real text (so the floors and the shell
 *           |  skeleton read it, and a refusal ends it), then the person
 *           |  is asked: Approve once or Decline, CRITICAL in every preset,
 *           |  never remembered, never eased by Auto. Declined, not
 *           |  answered in time, or the terminal gone: nothing is typed.
 *           |  Agent tabs take text from the run that owns them and the
 *           |  person can read and copy but never type.
 *           |  Stop everything ends agent tabs' processes. It never
 *           |  touches Your shell.
 *           |  EH1b: a sign-in tab runs an engine's own sign-in program
 *           |  in a PTY the person types in (no agent may); the program
 *           |  a tab runs may report its own state (OSC 7501,
 *           |  status.ts), which the tab shows and nothing else reads;
 *           |  and each command the shell marks is counted, with its
 *           |  exit code and duration, for the terminal signals.
 *  Note     |  What a terminal printed is never logged, sent to a model,
 *           |  written to memory or disk, or counted in telemetry. Logs
 *           |  carry ids, sizes and exit codes only.
 * ------------------------------------------------------------------
 */

import { homedir } from 'node:os';
import {
  AncileError,
  TERMINAL_ASK_TTL_MS,
  TERMINAL_INPUT_MAX_BYTES,
  TERMINAL_SCROLLBACK_LINES,
  TERMINAL_SCROLLBACK_MAX_BYTES,
  type TerminalAgent,
  type TerminalAsk,
  type TerminalAskOutcome,
  type TerminalEvent,
  type TerminalHelperState,
  type TerminalInfo,
  type TerminalResultCard,
} from '@nvx/contracts';
import { ulid } from 'ulid';
import { logFor } from '../obs/logger';
import { refusalForModel } from '../permissions/decide';
import type { Gate } from '../permissions/gate';
import { cleanLine, ERROR_LINE, readWindow } from './agent/handles';
import type { HelperEvent, PtyHelper } from './helper';
import { defaultShell, shellPlan, writeIntegrationFiles } from './integration';
import { type Mark, MarkScanner } from './marks';
import { MAX_RESTORED_TABS, type TabStore } from './restore';
import { ScrollbackRing } from './ring';
import { type AgentReport, ReportLimiter, StatusScanner } from './status';

const log = logFor('terminal');

/** Agent tabs kept at once; the oldest finished one goes first. */
export const MAX_AGENT_TABS = 24;
/** A replayed ring is sent in events of about this size. */
const REPLAY_EVENT_BYTES = 256 * 1024;

export interface FolderAnswer {
  path: string;
  state: string;
}

export interface TerminalDeps {
  helper: PtyHelper;
  /** The gate for a call made from this folder (null: the home folder). */
  gateFor: (cwd: string | null) => Gate;
  /** The notebook's project folder, or null when it has none. */
  folderFor: (notebookId: string) => Promise<FolderAnswer | null>;
  /** Ancile's own data folder: the shell init files live under it. */
  dataDir: string;
  identity: { userId: string; workspaceId: string };
  platform?: NodeJS.Platform;
  env?: Record<string, string | undefined>;
  home?: () => string;
  /** Is a program installed (to prefer pwsh over Windows PowerShell)? */
  hasOnPath?: (name: string) => boolean;
  /** Does this folder exist? */
  isDir?: (path: string) => boolean;
  now?: () => number;
  maxLines?: number;
  maxBytes?: number;
  askTtlMs?: number;
  /** Tests: do not write init files. */
  writeFiles?: boolean;
  /** EH1b: told when a tab's program changes what it says about itself (tests; nothing that decides listens). */
  onAgentState?: (terminalId: string, agent: TerminalAgent | null) => void;
  /** TS3: where Your shell's tabs are remembered across a restart (folder, title, order; never output). */
  tabs?: TabStore;
}

/** EH1b: a program to run in a tab of its own (an engine's sign-in), typed in by the person. */
export interface ProgramSpec {
  title: string;
  /** The program, as a path or a name on PATH. Started with argv, never through a shell. */
  cmd: string;
  args: string[];
  /** Added to (or overriding) the helper's environment. */
  env: Record<string, string>;
  cwd: string;
  engineId: string;
  cols?: number;
  rows?: number;
  /** The program ended (closed: the person closed the tab before it did). */
  onExit?: (code: number | null, closed: boolean) => void;
}

interface Ask extends TerminalAsk {
  resolve(outcome: TerminalAskOutcome): void;
  timer: NodeJS.Timeout;
}

interface Term {
  id: string;
  kind: 'shell' | 'agent' | 'signin';
  title: string;
  cwd: string | null;
  runId: string | null;
  state: 'running' | 'exited';
  exitCode: number | null;
  failure: 'folder_missing' | 'shell_failed' | null;
  running: { command: string | null; since: number } | null;
  asks: Map<string, Ask>;
  seq: number;
  exitSeq: number;
  ring: ScrollbackRing;
  scanner: MarkScanner;
  subs: Set<(e: TerminalEvent) => void>;
  createdAt: number;
  /** An agent tab's ways to stop what feeds it (Stop everything). One per command still running. */
  stops: Set<() => void>;
  /** EH1b: the program's own reports (OSC 7501), the limit on them, and the newest one. */
  status: StatusScanner;
  limiter: ReportLimiter;
  agent: TerminalAgent | null;
  /** EH1b: commands the shell marked: how many started, the last that ended, and how. */
  commands: {
    started: number;
    ended: number;
    lastEnd: { n: number; exit_code: number | null; duration_ms: number | null } | null;
  };
  /** EH1b: a sign-in tab's engine, and who to tell when its program ends. */
  engineId: string | null;
  onExit: ((code: number | null, closed: boolean) => void) | null;
  /** TS3: this tab came back after a restart (a fresh shell in the folder it had). */
  restored: boolean;
  /** TS3: the folder it had is gone, so it opened in the home folder. */
  folderGone: boolean;
  /** TS3: how the last command an agent ran here ended. */
  lastResult: TerminalResultCard | null;
}

export interface AgentTab {
  id: string;
  /** Add text the agent's command printed. Line ends become CR LF so the screen reads right. */
  write(text: string): void;
  /** The command or the run ended. The tab keeps its output until it is closed. */
  end(code: number | null): void;
  /** TS3: how the last command ended, for the card under the tab (the tab keeps only the newest). */
  result(card: TerminalResultCard): void;
}

export interface TypeResult {
  typed: boolean;
  outcome: TerminalAskOutcome;
}

type EventBody = TerminalEvent extends infer E ? (E extends { seq: number } ? Omit<E, 'seq'> : never) : never;

const isoOf = (ms: number) => new Date(ms).toISOString();

export class TerminalManager {
  private readonly terms = new Map<string, Term>();
  private readonly byRun = new Map<string, string>();
  private restoring = false;
  private readonly now: () => number;

  constructor(private readonly deps: TerminalDeps) {
    this.now = deps.now ?? Date.now;
    deps.helper.onEvent((e) => this.onHelper(e));
  }

  /* ---- reading ---- */

  helperState(): TerminalHelperState {
    const s = this.deps.helper.status();
    // An ok helper may say it is limited (UX2): the tile shows that line beside the shell, not instead of it.
    return s.state === 'ok' ? { state: 'ok', hint: s.limited ?? null } : { state: s.state, hint: s.hint };
  }

  list(): TerminalInfo[] {
    return [...this.terms.values()].map((t) => this.info(t));
  }

  get(id: string): TerminalInfo | null {
    const t = this.terms.get(id);
    return t ? this.info(t) : null;
  }

  /** The terminal's state, or the error that says it is not open. */
  view(id: string): TerminalInfo {
    return this.info(this.need(id));
  }

  private info(t: Term): TerminalInfo {
    return {
      id: t.id,
      kind: t.kind,
      title: t.title,
      cwd: t.cwd,
      read_only: t.kind === 'agent',
      run_id: t.runId,
      state: t.state,
      exit_code: t.exitCode,
      failure: t.failure,
      running: t.running ? { command: t.running.command, since: isoOf(t.running.since) } : null,
      asks: [...t.asks.values()].map(({ id, agent, run_id, text, created_at }) => ({
        id,
        agent,
        run_id,
        text,
        created_at,
      })),
      seq: t.seq,
      created_at: isoOf(t.createdAt),
      agent: t.agent,
      commands: { started: t.commands.started, last_end: t.commands.lastEnd },
      engine_id: t.engineId,
      restored: t.restored,
      restored_folder_missing: t.folderGone,
      last_result: t.lastResult,
    };
  }

  private need(id: string): Term {
    const t = this.terms.get(id);
    if (!t)
      throw new AncileError({
        code: 'terminal.unknown',
        title: 'That terminal is not open any more',
        hint: 'Open a new terminal in Keystone, or with the plus beside the tabs.',
        status: 404,
        errorClass: 'permanent',
      });
    return t;
  }

  /* ---- streams ---- */

  /**
   * Attach a stream: everything after `after` from the ring (in events of about 256 KB), then the
   * state that is still true (the end of the shell, a question waiting), then live events.
   */
  attach(id: string, after: number, emit: (e: TerminalEvent) => void): () => void {
    const t = this.need(id);
    const { chunks, lost } = t.ring.since(after);
    if (lost) emit({ seq: after, type: 'reset', lost: true });
    let batch: Buffer[] = [];
    let size = 0;
    let last = 0;
    const flush = () => {
      if (!batch.length) return;
      emit({ seq: last, type: 'output', data: Buffer.concat(batch).toString('base64') });
      batch = [];
      size = 0;
    };
    for (const c of chunks) {
      batch.push(c.bytes);
      size += c.bytes.length;
      last = c.seq;
      if (size >= REPLAY_EVENT_BYTES) flush();
    }
    flush();
    emit({ seq: t.seq, type: 'live' });
    for (const a of t.asks.values()) emit({ seq: t.seq, type: 'ask', ask: this.publicAsk(a) });
    if (t.state === 'exited' && t.exitSeq > after)
      emit({ seq: t.exitSeq, type: 'exit', code: t.exitCode ?? 0 });
    t.subs.add(emit);
    return () => {
      t.subs.delete(emit);
    };
  }

  private publicAsk(a: Ask): TerminalAsk {
    return { id: a.id, agent: a.agent, run_id: a.run_id, text: a.text, created_at: a.created_at };
  }

  private push(t: Term, e: EventBody): number {
    const seq = ++t.seq;
    const ev = { ...e, seq } as TerminalEvent;
    for (const s of t.subs) {
      try {
        s(ev);
      } catch {
        t.subs.delete(s);
      }
    }
    return seq;
  }

  private emitOutput(t: Term, bytes: Buffer): void {
    if (!bytes.length) return;
    const seq = ++t.seq;
    t.ring.append(seq, bytes);
    const ev: TerminalEvent = { seq, type: 'output', data: bytes.toString('base64') };
    for (const s of t.subs) {
      try {
        s(ev);
      } catch {
        t.subs.delete(s);
      }
    }
  }

  /* ---- Your shell ---- */

  async openShell(a: { notebookId?: string | null; cols?: number; rows?: number }): Promise<TerminalInfo> {
    const { helper } = this.deps;
    const st = helper.status();
    if (st.state === 'missing')
      throw new AncileError({
        code: 'terminal.helper_missing',
        title: 'The terminal helper is missing',
        hint: st.hint,
        status: 503,
        errorClass: 'permanent',
      });
    try {
      await helper.start();
    } catch (e) {
      throw new AncileError({
        code: 'terminal.helper_failed',
        title: 'The terminal helper did not start',
        hint: 'Restart NVX Ancile. If it keeps happening, run `pnpm doctor` and read the terminal line.',
        status: 503,
        errorClass: 'transient',
        retryable: true,
        context: { reason: (e as Error).message.slice(0, 120) },
      });
    }
    let cwd: string | null = null;
    if (a.notebookId) {
      const f = await this.deps.folderFor(a.notebookId);
      if (f) {
        if (f.state !== 'ready') throw this.folderMissing(f.path);
        cwd = f.path;
      }
    }
    const home = (this.deps.home ?? homedir)();
    const dir = cwd ?? home;
    const isDir = this.deps.isDir ?? (() => true);
    if (!isDir(dir)) throw this.folderMissing(dir);
    return this.launchShell(dir, a.cols ?? 100, a.rows ?? 30, { restored: false, folderGone: false });
  }

  /** Start a shell in a folder that has been checked, and remember the tab. */
  private launchShell(
    dir: string,
    cols: number,
    rows: number,
    how: { restored: boolean; folderGone: boolean },
  ): TerminalInfo {
    const { helper } = this.deps;
    const env = this.deps.env ?? process.env;
    const platform = this.deps.platform ?? process.platform;
    const shell = defaultShell(platform, env, this.deps.hasOnPath);
    const root =
      this.deps.writeFiles === false ? this.deps.dataDir : writeIntegrationFiles(this.deps.dataDir);
    const plan = shellPlan(shell, root, env);
    const id = `term_${ulid()}`;
    const t = this.newTerm(id, 'shell', 'Your shell', dir, null);
    t.restored = how.restored;
    t.folderGone = how.folderGone;
    this.terms.set(id, t);
    helper.open({
      id,
      cwd: dir,
      shell: plan.shell,
      args: plan.args,
      env: plan.env,
      cols,
      rows,
    });
    log.info(
      {
        terminal_id: id,
        kind: 'shell',
        marked: plan.marked,
        shell_family: plan.family,
        restored: how.restored,
      },
      'terminal opened',
    );
    this.persist();
    return this.info(t);
  }

  /* ---- TS3: tabs that come back after a restart ---- */

  /** Save which shells are open (folder, title, order). Nothing the shell printed or ran is kept. */
  private persist(): void {
    const store = this.deps.tabs;
    if (!store || this.restoring) return;
    const open = [...this.terms.values()].filter((t) => t.kind === 'shell' && t.state === 'running');
    if (!store.save(open.map((t) => ({ title: t.title, cwd: t.cwd }))))
      log.warn({}, 'the terminal tabs could not be saved');
  }

  /**
   * Bring the saved tabs back: each a fresh shell in the folder it had (or the home folder, said on the tab,
   * when that folder is gone). A program that was running is never run again. Agent tabs are not saved.
   * Returns how many came back. A tab that cannot start is skipped and the rest still come back.
   */
  async restore(): Promise<number> {
    const store = this.deps.tabs;
    if (!store || this.helperState().state === 'missing') return 0;
    const saved = store.load().slice(0, MAX_RESTORED_TABS);
    if (saved.length === 0) return 0;
    try {
      await this.deps.helper.start();
    } catch (e) {
      log.warn({ reason: (e as Error).message.slice(0, 120) }, 'the terminal tabs could not be restored');
      return 0;
    }
    const home = (this.deps.home ?? homedir)();
    const isDir = this.deps.isDir ?? (() => true);
    let n = 0;
    this.restoring = true;
    for (const tab of saved) {
      try {
        const wanted = tab.cwd ?? home;
        const gone = !isDir(wanted);
        this.launchShell(gone ? home : wanted, 100, 30, { restored: true, folderGone: gone });
        n++;
      } catch (e) {
        log.warn({ reason: (e as Error).message.slice(0, 120) }, 'a saved terminal tab did not come back');
      }
    }
    this.restoring = false;
    this.persist();
    return n;
  }

  /* ---- TS3: what an agent may read, and type once the person said yes ---- */

  /**
   * A bounded read of a tab's output as lines (colour codes and redraws taken out). The ring holds raw
   * bytes, so line numbers count from the oldest line still kept. The caller redacts and gates; this does
   * neither. A sign-in tab is refused here because its screen can show a code or a token.
   */
  readLines(
    id: string,
    q: Parameters<typeof readWindow>[3],
  ): { range: ReturnType<typeof readWindow>; tab: TerminalInfo } {
    const t = this.need(id);
    if (t.kind === 'signin')
      throw new AncileError({
        code: 'terminal.agent_refused',
        title: 'NVX Ancile did not let that be read',
        hint: 'A sign-in tab can show a code or a token, so only the screen reads it.',
        status: 403,
        errorClass: 'permanent',
      });
    const { chunks } = t.ring.since(0);
    const text = Buffer.concat(chunks.map((c) => c.bytes)).toString('utf8');
    const raw =
      text === '' ? [] : text.split('\n').map((l) => cleanLine(l.endsWith('\r') ? l.slice(0, -1) : l));
    // A trailing empty line is the cursor after the last line end, not a line.
    if (raw.length && raw[raw.length - 1] === '') raw.pop();
    return {
      range: readWindow(raw, 1, { running: t.state === 'running', exitCode: t.exitCode }, q, ERROR_LINE),
      tab: this.info(t),
    };
  }

  /**
   * Type text in Your shell after the person approved the call (a critical tool call, asked every time and
   * never remembered by the gate). The gate is asked once more on the real text just before it is typed, so a
   * rule that changed while the question waited still stops it. Returns what happened.
   */
  async typeApproved(a: {
    terminalId: string;
    agent: string;
    runId: string | null;
    text: string;
    traceId?: string;
  }): Promise<TypeResult> {
    const t = this.need(a.terminalId);
    if (t.kind !== 'shell')
      throw new AncileError({
        code: 'terminal.read_only',
        title: 'An agent can only type in Your shell',
        hint: 'Agent tabs show output and take no typing.',
        status: 409,
        errorClass: 'permanent',
      });
    if (t.state === 'exited') return { typed: false, outcome: 'refused' };
    if (Buffer.byteLength(a.text, 'utf8') > TERMINAL_INPUT_MAX_BYTES || a.text.length === 0)
      return { typed: false, outcome: 'refused' };
    const gate = this.deps.gateFor(t.cwd);
    const refused = await gate.recheck({
      userId: this.deps.identity.userId,
      principal: `agent:${a.agent}`,
      action: 'shell.exec',
      resource: `shell:${a.text}`,
      toolTier: 'critical' as const,
      destructive: true,
      scope: { threadId: null, notebookId: null, workspaceId: this.deps.identity.workspaceId },
      runId: a.runId,
      traceId: a.traceId ?? `trc_${ulid()}`,
      tool: 'terminal_send',
      args: { command: a.text },
    });
    if (refused) return { typed: false, outcome: 'refused' };
    if (t.state !== 'running' || !this.terms.has(t.id)) return { typed: false, outcome: 'expired' };
    this.deps.helper.input(t.id, Buffer.from(a.text, 'utf8'));
    return { typed: true, outcome: 'allowed' };
  }

  private folderMissing(path: string): AncileError {
    return new AncileError({
      code: 'terminal.folder_missing',
      title: 'The project folder is gone',
      hint: 'Choose it again in the notebook.',
      status: 409,
      errorClass: 'permanent',
      context: { path_length: path.length },
    });
  }

  private newTerm(
    id: string,
    kind: 'shell' | 'agent' | 'signin',
    title: string,
    cwd: string | null,
    runId: string | null,
  ): Term {
    const t: Term = {
      id,
      kind,
      title,
      cwd,
      runId,
      state: 'running',
      exitCode: null,
      failure: null,
      running: null,
      asks: new Map(),
      seq: 0,
      exitSeq: 0,
      ring: new ScrollbackRing(
        this.deps.maxLines ?? TERMINAL_SCROLLBACK_LINES,
        this.deps.maxBytes ?? TERMINAL_SCROLLBACK_MAX_BYTES,
      ),
      scanner: new MarkScanner(),
      subs: new Set(),
      createdAt: this.now(),
      stops: new Set(),
      status: new StatusScanner(),
      // Set just below: the limiter applies to this very tab.
      limiter: null as unknown as ReportLimiter,
      agent: null,
      commands: { started: 0, ended: 0, lastEnd: null },
      engineId: null,
      onExit: null,
      restored: false,
      folderGone: false,
      lastResult: null,
    };
    t.limiter = new ReportLimiter((r) => this.applyReport(t, r), this.now);
    return t;
  }

  /* ---- EH1b: what a program says about itself ---- */

  /** Take the reports out of what the screen gets. They go to the tab's limiter; nothing else sees them. */
  private scanStatus(t: Term, bytes: Buffer): Buffer {
    const scan = t.status.feed(bytes);
    for (const r of scan.reports) t.limiter.offer(r);
    return scan.out;
  }

  /** A report made it past the limit: the tab shows it. Only the program itself counts, never a child record. */
  private applyReport(t: Term, r: AgentReport): void {
    if (!this.terms.has(t.id) || r.id || t.state === 'exited') return;
    const before = t.agent;
    const next: TerminalAgent | null =
      r.state === 'clear'
        ? null
        : {
            state: r.state,
            kind: r.kind,
            progress: r.progress,
            app: r.app,
            message: r.message,
            since: before && before.state === r.state ? before.since : isoOf(this.now()),
          };
    const same =
      before === next ||
      (!!before &&
        !!next &&
        before.state === next.state &&
        before.kind === next.kind &&
        before.progress === next.progress &&
        before.app === next.app &&
        before.message === next.message);
    if (same) return;
    t.agent = next;
    this.push(t, { type: 'agent', agent: next });
    this.tellAgent(t, next);
  }

  private tellAgent(t: Term, agent: TerminalAgent | null): void {
    try {
      this.deps.onAgentState?.(t.id, agent);
    } catch {
      // a listener's fault never reaches the terminal
    }
  }

  /** The program ended: what it held back goes to the screen, and what it said about itself goes with it. */
  private endReports(t: Term): void {
    t.limiter.stop();
    const rest = t.status.flush();
    if (rest.length) this.emitOutput(t, rest);
    if (t.agent) {
      t.agent = null;
      this.push(t, { type: 'agent', agent: null });
      this.tellAgent(t, null);
    }
  }

  /** A command the shell marked: counted, numbered and told to the stream (exit code and duration, never words). */
  private onMark(t: Term, m: Mark): void {
    if (m.kind === 'start') {
      t.running = { command: m.command, since: this.now() };
      t.commands.started += 1;
      this.push(t, {
        type: 'command',
        phase: 'started',
        n: t.commands.started,
        exit_code: null,
        duration_ms: null,
      });
      return;
    }
    if (m.kind !== 'end' && m.kind !== 'prompt') return;
    const since = t.running?.since ?? null;
    t.running = null;
    // A shell marks an end before every prompt, with or without a command: only a command that started ends.
    if (m.kind !== 'end' || t.commands.ended >= t.commands.started) return;
    const n = t.commands.started;
    t.commands.ended = n;
    const duration = m.ms ?? (since === null ? null : Math.max(0, this.now() - since));
    t.commands.lastEnd = { n, exit_code: m.code, duration_ms: duration };
    this.push(t, { type: 'command', phase: 'ended', n, exit_code: m.code, duration_ms: duration });
  }

  /* ---- EH1b: an engine's sign-in, in a tab of its own ---- */

  /**
   * Run a program (an engine's own sign-in) in a PTY the person types in. It opens in a folder of Ancile's own,
   * with argv only. No agent may type in it, and what it prints goes to the screen alone. When it ends, or the
   * person closes the tab first, `onExit` is told once.
   */
  async openProgram(p: ProgramSpec): Promise<TerminalInfo> {
    const { helper } = this.deps;
    const st = helper.status();
    if (st.state === 'missing')
      throw new AncileError({
        code: 'terminal.helper_missing',
        title: 'The terminal helper is missing',
        hint: st.hint,
        status: 503,
        errorClass: 'permanent',
      });
    try {
      await helper.start();
    } catch (e) {
      throw new AncileError({
        code: 'terminal.helper_failed',
        title: 'The terminal helper did not start',
        hint: 'Restart NVX Ancile. If it keeps happening, run `pnpm doctor` and read the terminal line.',
        status: 503,
        errorClass: 'transient',
        retryable: true,
        context: { reason: (e as Error).message.slice(0, 120) },
      });
    }
    const id = `term_${ulid()}`;
    const t = this.newTerm(id, 'signin', p.title.slice(0, 80), p.cwd, null);
    t.engineId = p.engineId;
    t.onExit = p.onExit ?? null;
    this.terms.set(id, t);
    helper.open({
      id,
      cwd: p.cwd,
      shell: p.cmd,
      args: p.args,
      env: p.env,
      cols: p.cols ?? 100,
      rows: p.rows ?? 30,
    });
    log.info({ terminal_id: id, kind: 'signin', engine: p.engineId }, 'terminal opened');
    return this.info(t);
  }

  /** What the person typed. Not gated: it is them at their own keyboard. */
  input(id: string, data: string): void {
    const t = this.need(id);
    if (t.kind === 'agent')
      throw new AncileError({
        code: 'terminal.read_only',
        title: 'This tab is read-only',
        hint: 'It shows what an agent ran. Type in Your shell instead.',
        status: 409,
        errorClass: 'permanent',
      });
    if (t.state === 'exited')
      throw new AncileError({
        code: 'terminal.exited',
        title: 'This shell has ended',
        hint: 'Press Start again to open a new one.',
        status: 409,
        errorClass: 'permanent',
      });
    const bytes = Buffer.from(data, 'utf8');
    if (bytes.length > TERMINAL_INPUT_MAX_BYTES)
      throw new AncileError({
        code: 'terminal.input_too_large',
        title: 'That is too much to type at once',
        hint: 'Paste it in smaller parts, or save it to a file and run the file.',
        status: 413,
        errorClass: 'permanent',
      });
    this.deps.helper.input(id, bytes);
  }

  resize(id: string, cols: number, rows: number): void {
    const t = this.need(id);
    if (t.kind !== 'agent' && t.state === 'running') this.deps.helper.resize(id, cols, rows);
  }

  /** Close a terminal. Your shell's process is stopped; an agent tab's feed is stopped and its output dropped. */
  close(id: string): void {
    const t = this.terms.get(id);
    if (!t) return;
    if (t.kind !== 'agent') {
      if (t.state === 'running') {
        this.deps.helper.close(id);
        // A sign-in closed before its program ended: say so once, then forget the tab.
        const told = t.onExit;
        t.onExit = null;
        if (told) {
          try {
            told(null, true);
          } catch {
            // the listener's fault stays with it
          }
        }
      }
    } else if (t.state === 'running') {
      this.safeStop(t);
    }
    t.limiter.stop();
    this.cancelAsks(t, 'denied');
    this.terms.delete(id);
    if (t.runId && this.byRun.get(t.runId) === id) this.byRun.delete(t.runId);
    t.ring.clear();
    log.info({ terminal_id: id, kind: t.kind }, 'terminal closed');
    if (t.kind === 'shell') this.persist();
  }

  /* ---- an agent typing in Your shell ---- */

  /**
   * An agent asks to type `text` in Your shell. The gate reads the real text first (floors, the shell
   * skeleton, policies): a refusal ends it. Then the person is asked, every time. Nothing is typed unless
   * they answer Approve once before the question expires and the gate still agrees.
   */
  async agentType(a: {
    terminalId: string;
    agent: string;
    runId: string | null;
    text: string;
    traceId?: string;
  }): Promise<TypeResult> {
    const t = this.need(a.terminalId);
    if (t.kind !== 'shell')
      throw new AncileError({
        code: 'terminal.read_only',
        title: 'An agent can only type in Your shell',
        hint: 'Agent tabs show output and take no typing.',
        status: 409,
        errorClass: 'permanent',
      });
    if (t.state === 'exited') return { typed: false, outcome: 'refused' };
    if (Buffer.byteLength(a.text, 'utf8') > TERMINAL_INPUT_MAX_BYTES || a.text.length === 0)
      return { typed: false, outcome: 'refused' };
    const gate = this.deps.gateFor(t.cwd);
    const req = {
      userId: this.deps.identity.userId,
      principal: `agent:${a.agent}`,
      action: 'shell.exec',
      resource: `shell:${a.text}`,
      toolTier: 'critical' as const,
      destructive: true,
      scope: { threadId: null, notebookId: null, workspaceId: this.deps.identity.workspaceId },
      runId: a.runId,
      traceId: a.traceId ?? `trc_${ulid()}`,
      tool: 'terminal.type',
      args: { command: a.text },
    };
    const decision = await gate.check(req);
    if (decision.outcome === 'deny') {
      throw new AncileError({
        code: 'terminal.agent_refused',
        title: 'NVX Ancile did not let that be typed',
        hint: refusalForModel(decision),
        status: 403,
        errorClass: 'permanent',
      });
    }
    // Whatever the gate said (ask, or an allow from a grant or a reviewer), the person is asked: typing in
    // their own shell is critical in every preset, never remembered, never eased.
    const outcome = await this.ask(t, a);
    if (outcome !== 'allowed') return { typed: false, outcome };
    const again = await gate.recheck(req);
    if (again) return { typed: false, outcome: 'refused' };
    if (t.state !== 'running' || !this.terms.has(t.id)) return { typed: false, outcome: 'expired' };
    this.deps.helper.input(t.id, Buffer.from(a.text, 'utf8'));
    return { typed: true, outcome: 'allowed' };
  }

  private ask(
    t: Term,
    a: { agent: string; runId: string | null; text: string },
  ): Promise<TerminalAskOutcome> {
    const id = `ask_${ulid()}`;
    return new Promise<TerminalAskOutcome>((resolve) => {
      const timer = setTimeout(
        () => this.settleAsk(t, id, 'expired'),
        this.deps.askTtlMs ?? TERMINAL_ASK_TTL_MS,
      );
      timer.unref?.();
      const ask: Ask = {
        id,
        agent: a.agent,
        run_id: a.runId,
        text: a.text,
        created_at: isoOf(this.now()),
        resolve,
        timer,
      };
      t.asks.set(id, ask);
      this.push(t, { type: 'ask', ask: this.publicAsk(ask) });
    });
  }

  /** The person's answer. Only the paired browser reaches this (the route's session rule). */
  answer(terminalId: string, askId: string, answer: 'allow' | 'deny'): void {
    const t = this.need(terminalId);
    if (!t.asks.has(askId))
      throw new AncileError({
        code: 'terminal.ask_unknown',
        title: 'That question has already been answered',
        hint: 'If the agent still wants it, it will ask again.',
        status: 404,
        errorClass: 'permanent',
      });
    this.settleAsk(t, askId, answer === 'allow' ? 'allowed' : 'denied');
  }

  private settleAsk(t: Term, askId: string, outcome: TerminalAskOutcome): void {
    const a = t.asks.get(askId);
    if (!a) return;
    clearTimeout(a.timer);
    t.asks.delete(askId);
    this.push(t, { type: 'ask_done', id: askId, outcome });
    a.resolve(outcome);
  }

  private cancelAsks(t: Term, outcome: TerminalAskOutcome): void {
    for (const id of [...t.asks.keys()]) this.settleAsk(t, id, outcome);
  }

  /* ---- agent tabs ---- */

  /**
   * A read-only tab for a run's commands, named for the run. A run has one tab: each of its commands writes
   * into it, and the tab reads as running while one is. `stop` ends whatever feeds it (Stop everything).
   */
  agentTab(a: { runId: string | null; title: string; cwd?: string | null; stop?: () => void }): AgentTab {
    let t = a.runId ? this.terms.get(this.byRun.get(a.runId) ?? '') : undefined;
    if (!t) {
      this.trimAgentTabs();
      const id = `term_${ulid()}`;
      t = this.newTerm(id, 'agent', a.title.slice(0, 80), a.cwd ?? null, a.runId);
      this.terms.set(id, t);
      if (a.runId) this.byRun.set(a.runId, id);
      log.info({ terminal_id: id, kind: 'agent' }, 'terminal opened');
    }
    const tab = t;
    const stop = a.stop;
    if (stop) tab.stops.add(stop);
    if (tab.state === 'exited') {
      tab.state = 'running';
      tab.exitCode = null;
    }
    return {
      id: tab.id,
      write: (text) => {
        if (!this.terms.has(tab.id)) return;
        if (tab.state === 'exited') {
          tab.state = 'running';
          tab.exitCode = null;
        }
        this.emitOutput(tab, this.scanStatus(tab, Buffer.from(text.replace(/\r?\n/g, '\r\n'), 'utf8')));
      },
      end: (code) => {
        if (stop) tab.stops.delete(stop);
        if (tab.stops.size === 0 || !stop) this.finish(tab, code ?? 0);
      },
      result: (card) => {
        if (this.terms.has(tab.id)) tab.lastResult = card;
      },
    };
  }

  private trimAgentTabs(): void {
    const tabs = [...this.terms.values()].filter((t) => t.kind === 'agent');
    if (tabs.length < MAX_AGENT_TABS) return;
    const old = tabs.find((t) => t.state === 'exited');
    if (old) this.close(old.id);
  }

  /** Stop everything: agent tabs' processes stop. Your shell is not touched. Returns how many stopped. */
  stopAgentTabs(): number {
    let n = 0;
    for (const t of this.terms.values()) {
      if (t.kind !== 'agent' || t.state !== 'running') continue;
      this.safeStop(t);
      t.stops.clear();
      this.finish(t, 130);
      n++;
    }
    return n;
  }

  /** How many agent tabs have a command running now, and whether Your shell is open (it will be left alone). */
  stopPreview(): { agentTabs: number; yourShellOpen: boolean } {
    let agentTabs = 0;
    let yourShellOpen = false;
    for (const t of this.terms.values()) {
      if (t.kind === 'agent' && t.state === 'running') agentTabs++;
      if (t.kind === 'shell' && t.state === 'running') yourShellOpen = true;
    }
    return { agentTabs, yourShellOpen };
  }

  private safeStop(t: Term): void {
    for (const stop of [...t.stops]) {
      try {
        stop();
      } catch (e) {
        log.warn({ terminal_id: t.id, err: (e as Error).message }, 'an agent tab could not stop its command');
      }
    }
  }

  /** Core is going away: stop every shell too (the person quit). */
  shutdown(): void {
    for (const t of this.terms.values()) this.cancelAsks(t, 'expired');
    this.deps.helper.stop();
  }

  /* ---- from the helper ---- */

  private finish(t: Term, code: number): void {
    if (t.state === 'exited') return;
    this.endReports(t);
    t.state = 'exited';
    t.exitCode = code;
    t.running = null;
    this.cancelAsks(t, 'expired');
    t.exitSeq = this.push(t, { type: 'exit', code });
    log.info({ terminal_id: t.id, kind: t.kind, exit_code: code, bytes: t.ring.byteCount }, 'terminal ended');
    const told = t.onExit;
    t.onExit = null;
    if (told) {
      try {
        told(code, false);
      } catch {
        // the listener's fault stays with it
      }
    }
  }

  private onHelper(e: HelperEvent): void {
    switch (e.type) {
      case 'output': {
        const t = this.terms.get(e.id);
        if (!t) return;
        const bytes = Buffer.from(e.data, 'base64');
        this.emitOutput(t, this.scanStatus(t, bytes));
        for (const m of t.scanner.feed(bytes)) this.onMark(t, m);
        return;
      }
      case 'exit': {
        const t = this.terms.get(e.id);
        if (t) this.finish(t, e.code);
        return;
      }
      case 'error': {
        if (e.id === null) {
          // The helper died: every shell (and sign-in) in it is gone.
          for (const t of this.terms.values()) if (t.kind !== 'agent') this.finish(t, -1);
          return;
        }
        const t = this.terms.get(e.id);
        if (!t) return;
        t.failure = e.code === 'pty.cwd_missing' ? 'folder_missing' : 'shell_failed';
        log.warn({ terminal_id: t.id, code: e.code }, 'a terminal could not start');
        this.finish(t, -1);
        return;
      }
      default:
        return;
    }
  }
}
