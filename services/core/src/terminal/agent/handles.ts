/**
 * ------------------------------------------------------------------
 *  Title    |  Output handles
 *  Ref      |  docs/terminal.md (Output agents can use) · TS3 · RL6
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Keep the full output of each command an agent ran, so
 *           |  the agent is sent a short result and can open the rest
 *           |  by range: lines from a number, the last lines, or the
 *           |  lines around an error.
 *  How      |  One handle per command, in memory only. Lines are kept
 *           |  with colour codes and carriage-return redraws taken
 *           |  out (the tab on screen keeps them; this copy is for a
 *           |  model). Past 100,000 lines or 8 MB the oldest lines go
 *           |  and `firstAvailable` says where the copy now begins;
 *           |  past 40 handles the oldest finished one goes. Every
 *           |  read returns redacted lines: private key blocks and
 *           |  anything redactText or the secret guard knows, line by
 *           |  line, so line numbers never shift.
 *  Note     |  A handle belongs to the thread (or run) that ran the
 *           |  command; another thread cannot open it. Nothing here is
 *           |  written to disk or logged.
 * ------------------------------------------------------------------
 */

import { AncileError, OUTPUT_READ_MAX_CHARS, OUTPUT_READ_MAX_LINES, type OutputRange } from '@nvx/contracts';
import { ulid } from 'ulid';
import { PEM_REMOVED, scrub } from '../../permissions/secretGuard';

export const MAX_HANDLE_LINES = 100_000;
export const MAX_HANDLE_CHARS = 8 * 1024 * 1024;
export const MAX_HANDLES = 40;

const ANSI =
  // biome-ignore lint/suspicious/noControlCharactersInRegex: matching terminal escape codes is the point
  /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b[()][A-Z0-9]|\u001b[=>]/g;
const PEM_BEGIN = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/;
const PEM_END = /-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/;
/** A line worth opening "around": an error, a failure, a panic or a traceback, in any of the formats read. */
export const ERROR_LINE =
  /\b(?:error|fatal|panic(?:ked)?|traceback|exception|failed|failure|FAIL|ERR!)\b|\bTS\d{4}\b|^\s*[×✗✕]\s|\bE\d{4}\b/i;

export interface Owner {
  threadId: string | null;
  runId: string | null;
}

export interface Handle {
  id: string;
  owner: Owner;
  command: string;
  cwd: string | null;
  startedAt: number;
  endedAt: number | null;
  exitCode: number | null;
  running: boolean;
  /** The tab that shows this command live, when there is one. */
  terminalId: string | null;
}

interface Stored extends Handle {
  lines: string[];
  /** 1-based number of lines[0]. */
  first: number;
  chars: number;
  /** The unfinished last line, until its line end arrives. */
  partial: string;
  /** Bumped on every change, so the redacted copy knows when it is stale. */
  version: number;
  view: { version: number; lines: string[]; redacted: boolean } | null;
  waiters: (() => void)[];
}

/** One line as a model should see it: escape codes out, and a redraw (carriage returns) reduced to its last state. */
export function cleanLine(raw: string): string {
  let l = raw;
  if (l.includes('\u001b')) l = l.replace(ANSI, '');
  if (l.includes('\r')) {
    const parts = l.split('\r').filter((p) => p !== '');
    l = parts.at(-1) ?? '';
  }
  return l;
}

/** Private key blocks and known secrets taken out of lines, one for one, so line numbers hold. */
export function redactLines(lines: readonly string[]): { lines: string[]; redacted: boolean } {
  const out: string[] = [];
  let hit = false;
  let inKey = false;
  for (const line of lines) {
    if (inKey) {
      out.push('');
      hit = true;
      if (PEM_END.test(line)) inKey = false;
      continue;
    }
    if (PEM_BEGIN.test(line)) {
      hit = true;
      out.push(PEM_REMOVED);
      if (!PEM_END.test(line)) inKey = true;
      continue;
    }
    const s = scrub(line);
    if (s.hit) hit = true;
    out.push(s.text);
  }
  return { lines: out, redacted: hit };
}

export interface ReadQuery {
  from_line?: number;
  lines?: number;
  tail?: number;
  around_line?: number;
  around_error?: number;
  context?: number;
}

const rangeBad = (hint: string, total: number, first: number) =>
  new AncileError({
    code: 'terminal.range_invalid',
    title: 'That range cannot be read.',
    hint,
    status: 400,
    errorClass: 'permanent',
    context: { total, first_available: first },
  });

/**
 * A bounded read of numbered lines (the first is number `first`). The caller has made the lines safe to
 * show (colour codes out, secrets redacted); `meta.redacted` says whether any were. Exactly one way to
 * choose the lines (from_line, tail, around_line or around_error); none means the last 50.
 */
export function readWindow(
  all: readonly string[],
  first: number,
  meta: { running: boolean; exitCode: number | null; redacted?: boolean },
  q: ReadQuery,
  errorLine: RegExp = ERROR_LINE,
): OutputRange {
  const safe = meta.redacted === undefined ? redactLines(all).lines : all;
  const total = first - 1 + safe.length;
  const modes = [q.from_line, q.tail, q.around_line, q.around_error].filter((x) => x !== undefined).length;
  const bad = (hint: string) => rangeBad(hint, total, first);
  const done = (from: number, to: number, truncated: boolean, text: string): OutputRange => ({
    from,
    to,
    total,
    truncated,
    first_available: first,
    text,
    running: meta.running,
    exit_code: meta.exitCode,
    redacted: meta.redacted ?? safe.some((l, i) => l !== all[i]),
  });
  if (modes > 1) throw bad('Choose one of from_line, tail, around_line or around_error.');
  const ctx = Math.min(Math.max(q.context ?? 15, 0), OUTPUT_READ_MAX_LINES / 2);
  const want = Math.min(Math.max(q.lines ?? 100, 1), OUTPUT_READ_MAX_LINES);
  let from: number;
  let count: number;
  if (q.around_line !== undefined || q.around_error !== undefined) {
    let centre = q.around_line ?? 0;
    if (q.around_error !== undefined) {
      const n = Math.max(1, q.around_error);
      let seen = 0;
      centre = 0;
      for (let i = 0; i < safe.length; i++)
        if (errorLine.test(safe[i] as string) && ++seen === n) {
          centre = first + i;
          break;
        }
      if (centre === 0) return done(0, 0, false, `No error line number ${n} in this output.`);
    }
    if (centre < first || centre > total)
      throw bad(`Line ${centre} is outside what is kept: lines ${first} to ${total}.`);
    from = Math.max(first, centre - ctx);
    count = Math.min(centre + ctx, total) - from + 1;
  } else if (q.from_line !== undefined) {
    if (!Number.isInteger(q.from_line) || q.from_line < 1 || (total > 0 && q.from_line > total))
      throw bad(`Ask for lines from 1 to ${total}.`);
    from = Math.max(q.from_line, first);
    count = want;
  } else {
    const t = Math.min(Math.max(q.tail ?? 50, 1), OUTPUT_READ_MAX_LINES);
    from = Math.max(first, total - t + 1);
    count = t;
  }
  const slice = safe.slice(from - first, from - first + count);
  let text = '';
  let used = 0;
  for (const l of slice) {
    const piece = `${text === '' ? '' : '\n'}${l}`;
    if (text.length + piece.length > OUTPUT_READ_MAX_CHARS) break;
    text += piece;
    used++;
  }
  const to = used === 0 ? 0 : from + used - 1;
  return done(
    used === 0 ? 0 : from,
    to,
    used < slice.length || (q.from_line !== undefined && to < total),
    text,
  );
}

const missing = (id: string) =>
  new AncileError({
    code: 'terminal.handle_missing',
    title: 'That output is not kept any more.',
    hint: 'Output handles live in memory for this session and are dropped oldest first. Run the command again, or read the tab with terminal_read.',
    status: 404,
    errorClass: 'permanent',
    context: { handle: id },
  });

export class OutputStore {
  private readonly items = new Map<string, Stored>();

  constructor(private readonly now: () => number = Date.now) {}

  open(a: { owner: Owner; command: string; cwd: string | null; terminalId?: string | null }): Handle {
    this.evict();
    const h: Stored = {
      id: `cmd_${ulid()}`,
      owner: a.owner,
      command: a.command,
      cwd: a.cwd,
      startedAt: this.now(),
      endedAt: null,
      exitCode: null,
      running: true,
      terminalId: a.terminalId ?? null,
      lines: [],
      first: 1,
      chars: 0,
      partial: '',
      version: 0,
      view: null,
      waiters: [],
    };
    this.items.set(h.id, h);
    return h;
  }

  private evict(): void {
    while (this.items.size >= MAX_HANDLES) {
      const old = [...this.items.values()].find((h) => !h.running) ?? [...this.items.values()][0];
      if (!old) return;
      this.items.delete(old.id);
    }
  }

  private need(id: string): Stored {
    const h = this.items.get(id);
    if (!h) throw missing(id);
    return h;
  }

  /** Is this handle there, and is it this owner's? A different thread's handle reads as missing. */
  get(id: string, owner?: Owner): Handle {
    const h = this.need(id);
    if (owner && !sameOwner(h.owner, owner)) throw missing(id);
    return h;
  }

  append(id: string, text: string): void {
    const h = this.items.get(id);
    if (!h || text === '') return;
    const parts = (h.partial + text).split('\n');
    h.partial = parts.pop() ?? '';
    for (const p of parts) this.push(h, cleanLine(p.endsWith('\r') ? p.slice(0, -1) : p));
    // A very long unfinished line is cut so memory stays bounded.
    if (h.partial.length > 64 * 1024) {
      this.push(h, cleanLine(h.partial));
      h.partial = '';
    }
    h.version++;
  }

  private push(h: Stored, line: string): void {
    h.lines.push(line);
    h.chars += line.length + 1;
    while (h.lines.length > 1 && (h.lines.length > MAX_HANDLE_LINES || h.chars > MAX_HANDLE_CHARS)) {
      const gone = h.lines.shift() as string;
      h.chars -= gone.length + 1;
      h.first++;
    }
  }

  finish(id: string, exitCode: number | null): void {
    const h = this.items.get(id);
    if (!h || !h.running) return;
    if (h.partial !== '') {
      this.push(h, cleanLine(h.partial));
      h.partial = '';
    }
    h.running = false;
    h.exitCode = exitCode;
    h.endedAt = this.now();
    h.version++;
    const w = h.waiters;
    h.waiters = [];
    for (const f of w) f();
  }

  /** The unfinished last line (what a program printed without a line end, such as a question). */
  pending(id: string): string {
    return cleanLine(this.need(id).partial);
  }

  /** Resolve when the command ends, or after `ms`, whichever is first. */
  waitEnd(id: string, ms: number): Promise<void> {
    const h = this.need(id);
    if (!h.running) return Promise.resolve();
    return new Promise<void>((resolve) => {
      const t = setTimeout(done, ms);
      t.unref?.();
      function done() {
        clearTimeout(t);
        resolve();
      }
      h.waiters.push(done);
    });
  }

  /** All lines as a model may see them (the unfinished last line included). */
  lines(id: string): {
    lines: string[];
    redacted: boolean;
    first: number;
    running: boolean;
    exitCode: number | null;
  } {
    const h = this.need(id);
    if (!h.view || h.view.version !== h.version) {
      const all = h.partial === '' ? h.lines : [...h.lines, cleanLine(h.partial)];
      const r = redactLines(all);
      h.view = { version: h.version, lines: r.lines, redacted: r.redacted };
    }
    return {
      lines: h.view.lines,
      redacted: h.view.redacted,
      first: h.first,
      running: h.running,
      exitCode: h.exitCode,
    };
  }

  /** A bounded read. Exactly one way to choose the lines; none means the last 50. */
  read(id: string, q: ReadQuery, owner?: Owner): OutputRange {
    if (owner) this.get(id, owner);
    const v = this.lines(id);
    return readWindow(
      v.lines,
      v.first,
      { running: v.running, exitCode: v.exitCode, redacted: v.redacted },
      q,
    );
  }

  /** Forget a handle's output (the thread was deleted). */
  drop(id: string): void {
    this.items.delete(id);
  }

  size(): number {
    return this.items.size;
  }
}

function sameOwner(a: Owner, b: Owner): boolean {
  // A thread owns its handles across runs; with no thread (a flow, a lab pass) the run does.
  if (a.threadId || b.threadId) return a.threadId === b.threadId;
  return a.runId !== null && a.runId === b.runId;
}
