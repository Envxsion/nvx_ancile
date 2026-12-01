/**
 * ------------------------------------------------------------------
 *  Title    |  The terminal tile
 *  Ref      |  WS2 · docs/terminal.md
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The tile's states, tabs and the question; the touch key
 *           |  row; typing batched every 16 ms and in order; command
 *           |  blocks from the shell's marks; the reattach (the stream
 *           |  opened again after a drop, from the last seq it saw);
 *           |  and that xterm.js is a chunk of its own, never in the
 *           |  entry.
 *  How      |  The screen is replaced by a small stand-in, so no
 *           |  browser canvas is needed; the real screen is drawn in
 *           |  the gallery (terminal.tile).
 * ------------------------------------------------------------------
 */

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { TerminalAsk, TerminalInfo, TerminalList } from '@nvx/contracts';
import { TooltipProvider } from '@radix-ui/react-tooltip';
import { fireEvent, render, screen } from '@testing-library/react';
import { useImperativeHandle } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { applyMark, type Block, describeBlock, formatDuration, readMark } from '../src/terminal/blocks';
import { midTruncate, TerminalTile, type TerminalTileProps } from '../src/terminal/TerminalTile';
import { InputBatcher, type TerminalTransport } from '../src/terminal/transport';
import type { XtermViewProps } from '../src/terminal/XtermView';

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/** jsdom has no layout: say how wide the tile's pane is, so the size class (and what gives way) is the one under test. */
function paneWidth(w: number) {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
    width: w,
    height: 300,
    top: 0,
    left: 0,
    right: w,
    bottom: 300,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  } as DOMRect);
}

const info = (o: Partial<TerminalInfo> = {}): TerminalInfo => ({
  id: 'term_shell',
  kind: 'shell',
  title: 'Your shell',
  cwd: 'C:\\Users\\ed\\code\\nvx-gauges',
  read_only: false,
  run_id: null,
  state: 'running',
  exit_code: null,
  failure: null,
  running: null,
  asks: [],
  seq: 4,
  created_at: '2026-11-06T00:00:00.000Z',
  ...o,
});
const agent = (o: Partial<TerminalInfo> = {}) =>
  info({
    id: 'term_agent',
    kind: 'agent',
    title: 'Haiku, run 7d2e',
    read_only: true,
    run_id: 'run_7d2e',
    cwd: null,
    ...o,
  });
const list = (
  items: TerminalInfo[],
  helper: TerminalList['helper'] = { state: 'ok', hint: null },
): TerminalList => ({
  items,
  helper,
});
const ask = (o: Partial<TerminalAsk> = {}): TerminalAsk => ({
  id: 'ask_1',
  agent: 'Haiku',
  run_id: 'run_7d2e',
  text: 'git push --force\n',
  created_at: '2026-11-06T00:00:00.000Z',
  ...o,
});

const transport: TerminalTransport = {
  open: () => () => undefined,
  input: async () => undefined,
  resize: async () => undefined,
};

/** A screen that records what the tile asks of it, and draws nothing. */
const calls: string[] = [];
function Screen(p: XtermViewProps) {
  useImperativeHandle(p.handle, () => ({
    send: (d) => void calls.push(`send:${JSON.stringify(d)}`),
    key: (k) => void calls.push(`key:${k}`),
    armCtrl: (on) => void calls.push(`ctrl:${on}`),
    focus: () => undefined,
    selection: () => '',
  }));
  return <div data-testid="screen" data-id={p.id} data-readonly={p.readOnly}></div>;
}

const tile = (o: Partial<TerminalTileProps> = {}, w = 900) => {
  paneWidth(w);
  const props: TerminalTileProps = {
    list: list([info()]),
    activeId: null,
    onActive: vi.fn(),
    onNewShell: vi.fn(),
    onClose: vi.fn(),
    onHide: vi.fn(),
    onAnswer: vi.fn(),
    transport,
    Screen,
    ...o,
  };
  return {
    props,
    ...render(
      <TooltipProvider>
        <TerminalTile {...props} />
      </TooltipProvider>,
    ),
  };
};

describe('the tile', () => {
  it('rest: the head names the terminal and shows the folder with a title; the screen is Your shell', () => {
    tile();
    expect(screen.getByText('Terminal')).toBeTruthy();
    expect(screen.getByTestId('screen').getAttribute('data-id')).toBe('term_shell');
  });

  it('shows the folder middle-truncated with the whole path as its title', () => {
    expect(midTruncate('C:\\Users\\ed\\code\\nvx-gauges', 22)).toMatch(/^C:\\User.*gauges$/);
    expect(midTruncate('C:\\Users\\ed\\code\\nvx-gauges', 22)).toContain('…');
    expect(midTruncate('short', 22)).toBe('short');
    expect(midTruncate('C:\\Users\\ed\\code\\nvx-gauges', 22).length).toBeLessThanOrEqual(22);
  });

  it('running: Stop this command appears and sends Ctrl+C to the shell', () => {
    calls.length = 0;
    tile({ list: list([info({ running: { command: 'pnpm dev', since: '2026-11-06T00:00:00.000Z' } })]) });
    // The pane is measured as the window's width in jsdom (1024): the label shows.
    fireEvent.click(screen.getByRole('button', { name: 'Stop this command' }));
    expect(calls).toContain('send:"\\u0003"');
  });

  it('tabs: Your shell, an agent tab with a lock and a title, and New shell', () => {
    const onActive = vi.fn();
    const onNewShell = vi.fn();
    tile({ list: list([info(), agent()]), activeId: 'term_agent', onActive, onNewShell });
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((t) => t.getAttribute('title'))).toEqual([
      'Your shell',
      'Haiku, run 7d2e. Read-only for Haiku',
    ]);
    expect(tabs[1]?.getAttribute('aria-selected')).toBe('true');
    expect(screen.getByLabelText('Read-only for Haiku')).toBeTruthy();
    // The agent's tab is read-only on the screen.
    expect(screen.getByTestId('screen').getAttribute('data-readonly')).toBe('true');
    fireEvent.click(tabs[0] as HTMLElement);
    expect(onActive).toHaveBeenCalledWith('term_shell');
    fireEvent.click(screen.getByRole('button', { name: 'New shell' }));
    expect(onNewShell).toHaveBeenCalled();
  });

  it('gives way as it narrows: labels go to glyphs with titles and the path goes (under 560), then the tabs fold into a menu (under 360)', () => {
    const both = list([info(), agent()]);
    const wide = tile({ list: both, activeId: 'term_shell' }, 1000);
    expect(document.querySelector('.term-path')).toBeTruthy();
    expect(document.querySelectorAll('.ap-ttab__label').length).toBeGreaterThan(1);
    wide.unmount();
    const narrow = tile({ list: both, activeId: 'term_shell' }, 500);
    expect(document.querySelector('.term-path')).toBeNull();
    expect(screen.getAllByRole('tab')).toHaveLength(2);
    expect(screen.getByRole('tab', { name: /Haiku/ }).getAttribute('title')).toContain('Read-only for Haiku');
    narrow.unmount();
    tile({ list: both, activeId: 'term_shell' }, 300);
    expect(screen.getAllByRole('tab')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Tabs' })).toBeTruthy();
    // Never: the prompt, Stop, the question.
    expect(screen.getByRole('button', { name: 'Hide the terminal' })).toBeTruthy();
  });

  it('an agent tab has no Stop and no key row, even on touch', () => {
    tile({
      list: list([agent({ running: { command: 'pytest', since: '2026-11-06T00:00:00.000Z' } })]),
      activeId: 'term_agent',
      touch: true,
    });
    expect(screen.queryByRole('button', { name: 'Stop this command' })).toBeNull();
    expect(screen.queryByRole('toolbar', { name: 'Keys for the terminal' })).toBeNull();
  });

  it('an agent asking to type in Your shell: the exact text, Approve once and Decline, Decline focused', () => {
    const onAnswer = vi.fn();
    tile({ list: list([info({ asks: [ask()] })]), onAnswer });
    expect(screen.getByText('Haiku wants to type in Your shell')).toBeTruthy();
    expect(screen.getByText(/git push --force/).tagName).toBe('PRE');
    const deny = screen.getByRole('button', { name: 'Decline' });
    expect(document.activeElement).toBe(deny);
    fireEvent.click(screen.getByRole('button', { name: 'Approve once' }));
    expect(onAnswer).toHaveBeenCalledWith('term_shell', 'ask_1', 'allow');
    fireEvent.click(deny);
    expect(onAnswer).toHaveBeenLastCalledWith('term_shell', 'ask_1', 'deny');
  });

  it('the question has only those two buttons, and no remember option', () => {
    tile({ list: list([info({ asks: [ask()] })]) });
    const group = screen.getByRole('group', { name: 'Haiku wants to type in Your shell' });
    expect(Array.from(group.querySelectorAll('button')).map((b) => b.textContent)).toEqual([
      'Approve once',
      'Decline',
    ]);
    expect(group.textContent).not.toMatch(/always|remember/i);
  });

  it('folder missing: says so and how to fix it', () => {
    tile({ list: list([info({ state: 'exited', failure: 'folder_missing' })]) });
    expect(screen.getByText('The project folder is gone')).toBeTruthy();
    expect(screen.getByText('Choose it again in the notebook.')).toBeTruthy();
  });

  it('terminal helper missing: names it with the remediation and its code', () => {
    tile({ list: list([], { state: 'missing', hint: 'Build it with `cargo build -p ancile-pty`.' }) });
    expect(screen.getByText('The terminal helper is missing')).toBeTruthy();
    expect(screen.getByText(/cargo build -p ancile-pty/)).toBeTruthy();
  });

  it('UX2: no helper built, a limited shell: the shell is there, with a line that says what it cannot do', () => {
    const hint = 'Limited terminal: one line at a time, no full-screen programs.';
    tile({ list: list([info({})], { state: 'ok', hint }) });
    // Not the build-command card: the terminal is open.
    expect(screen.queryByText('The terminal helper is missing')).toBeNull();
    expect(screen.getByText(hint)).toBeTruthy();
    expect(screen.getByText(hint).hasAttribute('data-limited')).toBe(true);
  });

  it('UX2: with the helper built there is no limited line', () => {
    tile({ list: list([info({})], { state: 'ok', hint: null }) });
    expect(document.querySelector('[data-limited]')).toBeNull();
  });

  it('the shell could not start: a hint and Try again', () => {
    const onNewShell = vi.fn();
    tile({ list: list([info({ state: 'exited', exit_code: -1, failure: 'shell_failed' })]), onNewShell });
    expect(screen.getByText('The terminal could not start a shell')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Try again/ }));
    expect(onNewShell).toHaveBeenCalled();
  });

  it('shell exited: Start again', () => {
    const onNewShell = vi.fn();
    tile({ list: list([info({ state: 'exited', exit_code: 0 })]), onNewShell });
    expect(screen.getByText(/Shell ended \(exit 0\)/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Start again/ }));
    expect(onNewShell).toHaveBeenCalled();
  });

  it('Core away: what is here is kept', () => {
    tile({ away: true });
    expect(screen.getByRole('status').textContent).toBe('NVX Ancile is not answering. What is here is kept.');
  });

  it('empty, loading: a first shell is offered; a skeleton shows while the list is on its way', () => {
    const { unmount } = tile({ list: null });
    expect(document.querySelector('.term-skel')).toBeTruthy();
    unmount();
    const onNewShell = vi.fn();
    tile({ list: list([]), onNewShell });
    fireEvent.click(screen.getByRole('button', { name: 'Open Your shell' }));
    expect(onNewShell).toHaveBeenCalled();
  });

  it('closing a tab with a command running asks "Stop <command>?" first', () => {
    const onClose = vi.fn();
    tile({
      list: list([info({ running: { command: 'pnpm dev', since: '2026-11-06T00:00:00.000Z' } })]),
      activeId: 'term_shell',
      onClose,
    });
    // The tab's close button is for the pointer: it is out of the accessibility tree (Delete on the tab is the key),
    // so it is found by its tooltip.
    fireEvent.click(screen.getByTitle('Close Your shell'));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText('Stop pnpm dev?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Stop it and close' }));
    expect(onClose).toHaveBeenCalledWith('term_shell');
  });

  it('hiding the tile with a command running asks first, and keeps it open on "Keep it open"', () => {
    const onHide = vi.fn();
    tile({
      list: list([info({ running: { command: 'pnpm dev', since: '2026-11-06T00:00:00.000Z' } })]),
      onHide,
    });
    fireEvent.click(screen.getByRole('button', { name: 'Hide the terminal' }));
    expect(onHide).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Keep it open' }));
    expect(onHide).not.toHaveBeenCalled();
  });

  it('hiding with nothing running just hides', () => {
    const onHide = vi.fn();
    tile({ onHide });
    fireEvent.click(screen.getByRole('button', { name: 'Hide the terminal' }));
    expect(onHide).toHaveBeenCalled();
  });
});

describe('touch', () => {
  it('shows a key row with Esc, Tab, Ctrl and the four arrows, each at least 44 px by its rule', () => {
    calls.length = 0;
    tile({ touch: true });
    const row = screen.getByRole('toolbar', { name: 'Keys for the terminal' });
    expect(
      Array.from(row.querySelectorAll('button')).map((b) => b.getAttribute('aria-label') ?? b.textContent),
    ).toEqual(['Esc', 'Tab', 'Ctrl', 'Left arrow', 'Up arrow', 'Down arrow', 'Right arrow']);
    fireEvent.click(screen.getByRole('button', { name: 'Esc' }));
    fireEvent.click(screen.getByRole('button', { name: 'Up arrow' }));
    fireEvent.click(screen.getByRole('button', { name: 'Ctrl' }));
    expect(calls).toEqual(['key:esc', 'key:up', 'ctrl:true']);
    expect(screen.getByRole('button', { name: 'Ctrl' }).getAttribute('aria-pressed')).toBe('true');
  });

  it('is not shown for a mouse, or when the shell has ended', () => {
    const { unmount } = tile({ touch: false });
    expect(screen.queryByRole('toolbar')).toBeNull();
    unmount();
    tile({ touch: true, list: list([info({ state: 'exited', exit_code: 0 })]) });
    expect(screen.queryByRole('toolbar')).toBeNull();
  });

  it('the css gives every key 44 px or the hit token, whichever is more', () => {
    const css = readFileSync(join(import.meta.dirname, '../src/styles/terminal.css'), 'utf8');
    expect(css).toMatch(/\.term-key \{[^}]*min-width: max\(44px, var\(--hit, 44px\)\)/);
    expect(css).toMatch(/\.term-key \{[^}]*height: max\(44px, var\(--hit, 44px\)\)/);
  });
});

describe('typing is batched every 16 ms, in order', () => {
  it('joins keys typed together into one request, and sends the next batch after the first', async () => {
    vi.useFakeTimers();
    const sent: string[] = [];
    const b = new InputBatcher(async (d) => void sent.push(d), 16);
    b.push('l');
    b.push('s');
    b.push('\r');
    expect(sent).toEqual([]);
    await vi.advanceTimersByTimeAsync(15);
    expect(sent).toEqual([]);
    await vi.advanceTimersByTimeAsync(2);
    expect(sent).toEqual(['ls\r']);
    b.push('a');
    await vi.advanceTimersByTimeAsync(20);
    expect(sent).toEqual(['ls\r', 'a']);
  });

  it('keeps order when a send is slow, and splits a huge paste', async () => {
    vi.useFakeTimers();
    const sent: string[] = [];
    let release: () => void = () => undefined;
    const b = new InputBatcher((d) => {
      sent.push(d);
      return sent.length === 1 ? new Promise<void>((r) => (release = r)) : Promise.resolve();
    }, 16);
    b.push('one');
    await vi.advanceTimersByTimeAsync(17);
    b.push('two');
    await vi.advanceTimersByTimeAsync(17);
    expect(sent).toEqual(['one']);
    release();
    await vi.advanceTimersByTimeAsync(1);
    expect(sent).toEqual(['one', 'two']);
    b.push('x'.repeat(40_000));
    b.flush();
    await vi.advanceTimersByTimeAsync(1);
    expect(sent.slice(2).every((p) => p.length <= 16 * 1024)).toBe(true);
    expect(sent.slice(2).join('')).toBe('x'.repeat(40_000));
  });

  it('flushes on dispose, and a failed send does not stop the next', async () => {
    const errors: unknown[] = [];
    const sent: string[] = [];
    const b = new InputBatcher(
      async (d) => {
        sent.push(d);
        if (d === 'bad') throw new Error('no');
      },
      16,
      (e) => errors.push(e),
    );
    b.push('bad');
    b.flush();
    b.push('good');
    b.dispose();
    await b.idle();
    expect(sent).toEqual(['bad', 'good']);
    expect(errors).toHaveLength(1);
  });
});

describe('command blocks from the shell marks', () => {
  const cmd = (s: string) => btoa(s);
  it('reads the marks', () => {
    expect(readMark('A')).toEqual({ kind: 'prompt' });
    expect(readMark('B')).toEqual({ kind: 'input' });
    expect(readMark(`C;${cmd('uv sync')}`)).toEqual({ kind: 'start', command: 'uv sync' });
    expect(readMark('D;1;812')).toEqual({ kind: 'end', code: 1, ms: 812 });
    expect(readMark('D')).toEqual({ kind: 'end', code: null, ms: null });
    expect(readMark('Z')).toBeNull();
  });

  it('a command opens a block that runs, then ticks (exit 0) or cracks (anything else), with the hover line', () => {
    let b: Block[] = [];
    b = applyMark(b, { kind: 'start', command: 'uv sync' }, 1);
    expect(b[0]).toMatchObject({ state: 'run' });
    expect(describeBlock(b[0] as Block)).toBe('Running');
    b = applyMark(b, { kind: 'end', code: 0, ms: 3200 }, 0);
    expect(b[0]).toMatchObject({ state: 'ok' });
    expect(describeBlock(b[0] as Block)).toBe('Exit 0, 3.2 s');
    b = applyMark(b, { kind: 'start', command: 'uv run pytest' }, 2);
    b = applyMark(b, { kind: 'end', code: 1, ms: 800 }, 0);
    expect(b[1]).toMatchObject({ state: 'fail', code: 1 });
    expect(describeBlock(b[1] as Block)).toBe('Exit 1, 0.8 s');
  });

  it('an end with nothing running changes nothing, and durations read plainly', () => {
    expect(applyMark([], { kind: 'end', code: 1, ms: 5 }, 0)).toEqual([]);
    expect(formatDuration(45_000)).toBe('45 s');
    expect(formatDuration(64_000)).toBe('1 min 4 s');
    expect(formatDuration(3_720_000)).toBe('1 h 2 min');
  });
});

describe('the reattach', () => {
  it('opens the stream again from the last seq it saw, and a reload starts from 0', async () => {
    const opened: string[] = [];
    class FakeES {
      static all: FakeES[] = [];
      onopen: (() => void) | null = null;
      onmessage: ((m: { data: string }) => void) | null = null;
      onerror: (() => void) | null = null;
      constructor(public url: string) {
        opened.push(url);
        FakeES.all.push(this);
      }
      close() {}
    }
    vi.stubGlobal('EventSource', FakeES);
    vi.useFakeTimers();
    const { httpTransport } = await import('../src/terminal/transport');
    const seen: string[] = [];
    const close = httpTransport.open('term_1', 0, { onEvent: (e) => void seen.push(`${e.type}:${e.seq}`) });
    const first = FakeES.all[0] as FakeES;
    first.onmessage?.({ data: JSON.stringify({ seq: 7, type: 'output', data: 'aGk=' }) });
    first.onmessage?.({ data: JSON.stringify({ seq: 9, type: 'live' }) });
    first.onerror?.();
    await vi.advanceTimersByTimeAsync(600);
    expect(opened).toEqual([
      '/api/v1/terminals/term_1/stream?after=0',
      '/api/v1/terminals/term_1/stream?after=9',
    ]);
    expect(seen).toEqual(['output:7', 'live:9']);
    close();
    vi.unstubAllGlobals();
  });
});

describe('xterm.js is a chunk of its own', () => {
  const SRC = join(import.meta.dirname, '../src');
  const files = (dir: string, out: string[] = []): string[] => {
    for (const f of readdirSync(dir)) {
      const p = join(dir, f);
      if (statSync(p).isDirectory()) files(p, out);
      else if (/\.(tsx?|css)$/.test(f)) out.push(p);
    }
    return out;
  };

  it('only the screen imports it, and only by a dynamic import', () => {
    for (const f of files(SRC)) {
      const text = readFileSync(f, 'utf8');
      if (!/@xterm\//.test(text)) continue;
      expect(f.replace(/\\/g, '/').endsWith('terminal/XtermView.tsx'), `${f} imports xterm`).toBe(true);
      // Static imports of the library: types and the stylesheet only (the stylesheet rides in the chunk).
      for (const m of text.matchAll(/^import (?!type)[^;]*from '(@xterm\/[^']+)'/gm))
        throw new Error(`static runtime import of ${m[1]}`);
    }
  });

  it('the shell loads the terminal host lazily, and the tile loads the screen lazily', () => {
    const shell = readFileSync(join(SRC, 'app/AppShell.tsx'), 'utf8');
    expect(shell).toMatch(/lazyHost\(\(\) => import\('\.\.\/terminal\/TerminalHost'\)/);
    expect(shell).not.toMatch(/from '\.\.\/terminal\/(TerminalHost|TerminalTile|XtermView)'/);
    const t = readFileSync(join(SRC, 'terminal/TerminalTile.tsx'), 'utf8');
    expect(t).toMatch(/lazy\(\(\) => import\('\.\/XtermView'\)/);
    expect(t).not.toMatch(/^import \{[^}]*\} from '\.\/XtermView'/m);
  });
});
