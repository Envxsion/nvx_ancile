/**
 * ------------------------------------------------------------------
 *  Title    |  The limited shell (no pseudo terminal)
 *  Ref      |  UX2 item 4 (spec UX2) · docs/terminal.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  When the terminal helper (ancile-pty) is not built, as
 *           |  in a browser dev run before `cargo build -p ancile-pty`,
 *           |  the terminal still works: a shell over plain pipes, one
 *           |  line at a time. It is the same PtyHelper the manager
 *           |  already uses, so the gate, the read-only agent tab, the
 *           |  ring buffer and the marks work as they do with the
 *           |  helper. It says what it cannot do, in the terminal.
 *  How      |  Each tab spawns the shell with piped stdin and stdout
 *           |  (stderr is merged into the output). A small line editor
 *           |  echoes what you type, handles Backspace and Ctrl+U, and
 *           |  sends the line when you press Enter. Ctrl+C ends the
 *           |  shell and starts a new one in the same folder (a pipe
 *           |  cannot interrupt one command); Ctrl+D on an empty line
 *           |  ends it. Arrow keys and other escape sequences are
 *           |  dropped, not typed.
 *  Note     |  Limits, said on the tab: no full-screen programs (vim,
 *           |  less, top), no prompts that need a terminal (a sign-in
 *           |  that asks for a password), no colours from programs
 *           |  that check for one, no history or completion. The
 *           |  sign-in tabs (openProgram) are not run here: they need
 *           |  a real terminal and say so.
 * ------------------------------------------------------------------
 */

import { type ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
import { trackProcess } from '../guard/strays';
import { logFor } from '../obs/logger';
import { type HelperEvent, type HelperStatus, helperEnv, type OpenRequest, type PtyHelper } from './helper';
import { familyOf } from './integration';

const log = logFor('terminal');

/** What the tab says first. Plain words, and what to do for the full terminal. */
export const LIMITED_BANNER =
  'Limited terminal: the terminal helper is not built here, so this shell runs one line at a time. ' +
  'Full-screen programs (vim, less, top), programs that ask for a password and Ctrl+C on a running command do not work. ' +
  'Build the helper for the full terminal: cargo build -p ancile-pty (in apps/desktop/src-tauri).';

/** The words the tile shows beside a limited terminal. */
export const LIMITED_HINT =
  'Limited terminal: one line at a time, no full-screen programs. Build the helper with `cargo build -p ancile-pty` in apps/desktop/src-tauri for the full one.';

/** How each shell reads its commands from a pipe, one line at a time, without a prompt of its own. */
export function pipeArgs(shell: string): string[] {
  switch (familyOf(shell)) {
    case 'pwsh':
      return ['-NoLogo', '-NoProfile', '-Command', '-'];
    case 'bash':
    case 'zsh':
      return ['-s'];
    default:
      return [];
  }
}

interface Tab {
  req: OpenRequest;
  child: ChildProcessWithoutNullStreams | null;
  /** What has been typed and not sent yet. */
  line: string;
  /** True while a Ctrl+C is replacing the shell, so the old one's exit is not the tab's end. */
  replacing: boolean;
  /** The last byte sent out, so a lone line feed becomes a carriage return and a line feed. */
  last: number;
  closed: boolean;
}

export class PipeShellHelper implements PtyHelper {
  private readonly tabs = new Map<string, Tab>();
  private listeners: ((e: HelperEvent) => void)[] = [];

  constructor(private readonly baseEnv: () => Record<string, string> = () => helperEnv(process.env)) {}

  status(): HelperStatus {
    return { state: 'ok', limited: LIMITED_HINT };
  }

  onEvent(fn: (e: HelperEvent) => void): void {
    this.listeners.push(fn);
  }

  start(): Promise<void> {
    return Promise.resolve();
  }

  private emit(e: HelperEvent): void {
    for (const fn of this.listeners) fn(e);
  }

  private say(id: string, text: string): void {
    this.emit({ type: 'output', id, data: Buffer.from(text, 'utf8').toString('base64') });
  }

  open(r: OpenRequest): void {
    const tab: Tab = { req: r, child: null, line: '', replacing: false, last: 0, closed: false };
    this.tabs.set(r.id, tab);
    this.emit({ type: 'opened', id: r.id });
    this.say(r.id, `${LIMITED_BANNER}\r\n\r\n`);
    this.spawnShell(tab);
  }

  private spawnShell(tab: Tab): void {
    const r = tab.req;
    let child: ChildProcessWithoutNullStreams;
    try {
      // A shell reads its commands from the pipe; any other program (a sign-in) keeps the arguments it was given.
      child = spawn(r.shell, familyOf(r.shell) === 'other' ? r.args : pipeArgs(r.shell), {
        cwd: r.cwd ?? undefined,
        env: { ...this.baseEnv(), ...r.env },
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
      });
    } catch (e) {
      this.emit({ type: 'error', id: r.id, code: 'pty.spawn_failed', message: (e as Error).message });
      return;
    }
    tab.child = child;
    trackProcess(child, { name: 'terminal shell', owner: 'terminal:helper', ownerLabel: 'The terminal' });
    const out = (b: Buffer) => this.say(r.id, this.crlf(tab, b));
    child.stdout.on('data', out);
    child.stderr.on('data', out);
    child.stdin.on('error', () => undefined);
    child.on('error', (e) => {
      if (tab.child !== child) return;
      const missing = (e as NodeJS.ErrnoException).code === 'ENOENT';
      this.emit({
        type: 'error',
        id: r.id,
        code: missing && r.cwd ? 'pty.cwd_missing' : 'pty.spawn_failed',
        message: e.message,
      });
    });
    child.on('exit', (code) => {
      if (tab.child !== child) return;
      tab.child = null;
      if (tab.replacing || tab.closed) return;
      this.tabs.delete(r.id);
      this.emit({ type: 'exit', id: r.id, code: code ?? 0 });
    });
  }

  /** A terminal screen wants a carriage return before each line feed. */
  private crlf(tab: Tab, b: Buffer): string {
    const bytes: number[] = [];
    for (const byte of b) {
      if (byte === 0x0a && tab.last !== 0x0d) bytes.push(0x0d);
      bytes.push(byte);
      tab.last = byte;
    }
    return Buffer.from(bytes).toString('utf8');
  }

  input(id: string, data: Buffer): void {
    const tab = this.tabs.get(id);
    if (!tab || tab.closed) return;
    const text = data.toString('utf8');
    let echo = '';
    for (let i = 0; i < text.length; i++) {
      const c = text[i] as string;
      if (c === '\u001b') {
        // An escape sequence (an arrow key, Home, a function key): not text, so it is dropped whole.
        const next = text[i + 1];
        if (next === '[' || next === 'O') {
          i += 2;
          while (i < text.length && !/[A-Za-z~]/.test(text[i] as string)) i++;
        } else i += 1;
        continue;
      }
      if (c === '\r' || c === '\n') {
        // A line feed straight after a carriage return is the same Enter.
        if (c === '\n' && text[i - 1] === '\r') continue;
        echo += '\r\n';
        const line = tab.line;
        tab.line = '';
        if (echo) this.say(id, echo);
        echo = '';
        tab.child?.stdin.write(`${line}\n`);
        continue;
      }
      if (c === '\u007f' || c === '\b') {
        if (tab.line.length > 0) {
          tab.line = Array.from(tab.line).slice(0, -1).join('');
          echo += '\b \b';
        }
        continue;
      }
      if (c === '\u0015') {
        if (tab.line.length > 0) echo += `\r\u001b[K`;
        tab.line = '';
        continue;
      }
      if (c === '\u0003') {
        if (echo) this.say(id, echo);
        echo = '';
        tab.line = '';
        this.interrupt(tab);
        continue;
      }
      if (c === '\u0004') {
        if (tab.line === '') tab.child?.stdin.end();
        continue;
      }
      if (c < ' ') continue;
      tab.line += c;
      echo += c;
    }
    if (echo) this.say(id, echo);
  }

  /** A pipe cannot interrupt one command, so the shell is ended and a new one starts in the same folder. */
  private interrupt(tab: Tab): void {
    const id = tab.req.id;
    this.say(id, '^C\r\nInterrupted. Started a new shell in the same folder.\r\n');
    tab.replacing = true;
    const old = tab.child;
    tab.child = null;
    old?.kill();
    tab.replacing = false;
    this.spawnShell(tab);
  }

  resize(): void {
    // A pipe has no size: nothing to tell the shell.
  }

  close(id: string): void {
    const tab = this.tabs.get(id);
    if (!tab) return;
    tab.closed = true;
    this.tabs.delete(id);
    const child = tab.child;
    tab.child = null;
    child?.kill();
    log.info({ terminal_id: id }, 'a limited terminal closed');
  }

  stop(): void {
    for (const id of [...this.tabs.keys()]) this.close(id);
  }
}
