/**
 * ------------------------------------------------------------------
 *  Title    |  The terminal tile: restored tabs and the command result card (TS3)
 *  Ref      |  docs/terminal.md (Output agents can use, Tabs after a restart)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A tab that came back after a restart says so until the
 *           |  person runs a command, and says when its folder is
 *           |  gone. An agent's tab shows how its last command ended:
 *           |  a word, the exit code, one line, and the first errors
 *           |  behind Details. Text from a command is drawn as text.
 * ------------------------------------------------------------------
 */

import type { TerminalEvent, TerminalInfo, TerminalResultCard } from '@nvx/contracts';
import { TooltipProvider } from '@radix-ui/react-tooltip';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useImperativeHandle } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { resultHead } from '../src/terminal/ResultCard';
import { TerminalTile } from '../src/terminal/TerminalTile';
import type { XtermViewProps } from '../src/terminal/XtermView';

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
afterEach(() => vi.restoreAllMocks());

const info = (o: Partial<TerminalInfo> = {}): TerminalInfo => ({
  id: 'term_shell',
  kind: 'shell',
  title: 'Your shell',
  cwd: '/home/ed/code',
  read_only: false,
  run_id: null,
  state: 'running',
  exit_code: null,
  failure: null,
  running: null,
  asks: [],
  seq: 1,
  created_at: '2026-11-07T00:00:00.000Z',
  ...o,
});
const card = (o: Partial<TerminalResultCard> = {}): TerminalResultCard => ({
  status: 'failed',
  exit_code: 1,
  command: 'pnpm test',
  summary: '1 failed, 41 passed (vitest).',
  items: [{ file: 'test/a.test.ts', line: 12, text: 'math > adds: AssertionError: expected 3 to be 4' }],
  more: 0,
  prompt: null,
  ...o,
});

let fire: (e: TerminalEvent) => void = () => undefined;
function Screen(p: XtermViewProps) {
  fire = p.onEvent ?? (() => undefined);
  useImperativeHandle(p.handle, () => ({
    send: () => undefined,
    key: () => undefined,
    armCtrl: () => undefined,
    focus: () => undefined,
    selection: () => '',
  }));
  return <div data-testid="screen" />;
}

const show = (items: TerminalInfo[], activeId: string | null = null) =>
  render(
    <TooltipProvider>
      <TerminalTile
        list={{ items, helper: { state: 'ok', hint: null } }}
        activeId={activeId}
        onActive={vi.fn()}
        onNewShell={vi.fn()}
        onClose={vi.fn()}
        onHide={vi.fn()}
        onAnswer={vi.fn()}
        transport={{
          open: () => () => undefined,
          input: async () => undefined,
          resize: async () => undefined,
        }}
        Screen={Screen}
      />
    </TooltipProvider>,
  );

describe('a tab that came back after a restart', () => {
  it('says so, and says nothing was run again', () => {
    show([info({ restored: true })]);
    expect(screen.getByRole('status').textContent).toBe(
      'Restored. A fresh shell in the same folder. Nothing was run again.',
    );
  });

  it('says when the old folder is gone', () => {
    show([info({ restored: true, restored_folder_missing: true, cwd: '/home/ed' })]);
    expect(screen.getByRole('status').textContent).toContain('The old folder is gone');
    expect(screen.getByRole('status').textContent).toContain('home folder');
  });

  it('goes away when the person runs their first command', () => {
    show([info({ restored: true })]);
    act(() => fire({ seq: 2, type: 'command', phase: 'started', n: 1, exit_code: null, duration_ms: null }));
    expect(screen.queryByText(/Restored\./)).toBeNull();
  });

  it('a tab that was not restored shows no such line', () => {
    show([info()]);
    expect(screen.queryByText(/Restored\./)).toBeNull();
  });
});

describe('the command result card', () => {
  const agent = (last: TerminalResultCard | null) =>
    info({
      id: 'term_agent',
      kind: 'agent',
      title: 'Haiku, run 7d2e',
      read_only: true,
      cwd: null,
      last_result: last,
    });

  it('shows the status word, the exit code and one line, with the errors behind Details', () => {
    show([info(), agent(card())], 'term_agent');
    const region = screen.getByRole('region', { name: 'Last command result' });
    expect(region.textContent).toContain('Failed, exit 1');
    expect(region.textContent).toContain('1 failed, 41 passed (vitest).');
    expect(screen.queryByText(/AssertionError/)).toBeNull();
    const toggle = screen.getByRole('button', { name: /Details/ });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText('test/a.test.ts:12')).toBeTruthy();
    expect(screen.getByText(/AssertionError: expected 3 to be 4/)).toBeTruthy();
  });

  it('a passing run has no Details to open', () => {
    show(
      [
        info(),
        agent(card({ status: 'passed', exit_code: 0, summary: 'All 42 tests passed (vitest).', items: [] })),
      ],
      'term_agent',
    );
    expect(screen.getByRole('region', { name: 'Last command result' }).textContent).toContain('Passed');
    expect(screen.queryByRole('button', { name: /Details/ })).toBeNull();
  });

  it('says how many more there are, and what a stopped question was', () => {
    show([info(), agent(card({ more: 20 }))], 'term_agent');
    fireEvent.click(screen.getByRole('button', { name: /Details/ }));
    expect(screen.getByText(/and 20 more/)).toBeTruthy();
  });

  it('a command that stopped at a question shows it and says nothing was answered', () => {
    show(
      [
        info(),
        agent(
          card({ status: 'needs_input', exit_code: null, items: [], prompt: 'Overwrite config.json? [y/N]' }),
        ),
      ],
      'term_agent',
    );
    expect(screen.getByRole('region', { name: 'Last command result' }).textContent).toContain(
      'Stopped at a question',
    );
    fireEvent.click(screen.getByRole('button', { name: /Details/ }));
    expect(screen.getByText('Overwrite config.json? [y/N]')).toBeTruthy();
    expect(screen.getByText(/Nothing was answered/)).toBeTruthy();
  });

  it('text from a command is text, never markup', () => {
    show(
      [info(), agent(card({ items: [{ file: null, line: null, text: '<img src=x onerror=alert(1)>' }] }))],
      'term_agent',
    );
    fireEvent.click(screen.getByRole('button', { name: /Details/ }));
    expect(document.querySelector('img')).toBeNull();
    expect(screen.getByText('<img src=x onerror=alert(1)>')).toBeTruthy();
  });

  it('words: still running, stopped, and the exit code only when it failed', () => {
    expect(resultHead(card({ status: 'running', exit_code: null }))).toBe('Still running');
    expect(resultHead(card({ status: 'stopped', exit_code: 130 }))).toBe('Stopped, exit 130');
    expect(resultHead(card({ status: 'passed', exit_code: 0 }))).toBe('Passed');
  });

  it('is only drawn on an agent tab that has one', () => {
    show([info(), agent(null)], 'term_agent');
    expect(screen.queryByRole('region', { name: 'Last command result' })).toBeNull();
  });
});
