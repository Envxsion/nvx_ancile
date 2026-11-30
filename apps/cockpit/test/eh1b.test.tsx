/**
 * ------------------------------------------------------------------
 *  Title    |  EH1b, the Cockpit half
 *  Ref      |  EH1b
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What a program in a terminal tab says about itself
 *           |  becomes the window's signals (once each) and its
 *           |  attention (waiting on you for a blocked tab, the bar's
 *           |  agents line for a working one); the tab shows it as a
 *           |  shape; a sign-in tab is typed in; the engine card shows
 *           |  a sign-in running in the terminal, a maker's own
 *           |  install, the condition of its verdict and its use; the
 *           |  scope editor lists engines over ACP; a hand-over says
 *           |  so at the seam.
 * ------------------------------------------------------------------
 */

import type { EngineCard, TerminalAgent, TerminalInfo, TerminalList } from '@nvx/contracts';
import { TooltipProvider } from '@radix-ui/react-tooltip';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useImperativeHandle } from 'react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { EngineCardView } from '../src/engines/EngineCards';
import { arbiter } from '../src/runtime/attention';
import { resetSignals, subscribe } from '../src/runtime/signals';
import { ALL_ENGINES, ENGINE_WORDS } from '../src/scopes/api';
import {
  claimsFor,
  diffTerminals,
  emptySeen,
  newlyWaiting,
  useTerminalSignals,
  WAITING_TOAST_EVERY_MS,
} from '../src/terminal/agentState';
import { TerminalTile } from '../src/terminal/TerminalTile';
import type { TerminalTransport } from '../src/terminal/transport';
import type { XtermViewProps } from '../src/terminal/XtermView';
import { handoverWords } from '../src/thread/ModelSeam';

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
beforeEach(() => {
  resetSignals();
  arbiter.reset();
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const said = (state: TerminalAgent['state'], o: Partial<TerminalAgent> = {}): TerminalAgent => ({
  state,
  kind: state === 'blocked' ? 'permission' : null,
  progress: null,
  app: 'codex',
  message: state === 'blocked' ? 'Run the tests?' : null,
  since: '2026-11-07T00:00:00.000Z',
  ...o,
});
const tab = (o: Partial<TerminalInfo> = {}): TerminalInfo => ({
  id: 'term_1',
  kind: 'shell',
  title: 'Your shell',
  cwd: null,
  read_only: false,
  run_id: null,
  state: 'running',
  exit_code: null,
  failure: null,
  running: null,
  asks: [],
  seq: 1,
  created_at: '2026-11-07T00:00:00.000Z',
  agent: null,
  commands: { started: 0, last_end: null },
  ...o,
});

describe('the terminal signals', () => {
  it('say each change of state once, however often the list is read, and that a tab went', () => {
    const seen = emptySeen();
    expect(diffTerminals(seen, [tab()])).toEqual([]);
    expect(diffTerminals(seen, [tab({ agent: said('working') })])).toEqual([
      { topic: 'terminal.agent.state', payload: { tab: 'term_1', state: 'working' } },
    ]);
    expect(diffTerminals(seen, [tab({ agent: said('working') })])).toEqual([]);
    expect(diffTerminals(seen, [tab({ agent: said('blocked') })])[0]?.payload).toEqual({
      tab: 'term_1',
      state: 'blocked',
    });
    expect(diffTerminals(seen, [])).toEqual([
      { topic: 'terminal.agent.state', payload: { tab: 'term_1', state: 'none' } },
    ]);
  });

  it('number commands from the counts, with exit code and duration, and never resend old ones', () => {
    const seen = emptySeen();
    // The first read of a tab says nothing about commands that ran before.
    expect(
      diffTerminals(seen, [
        tab({ commands: { started: 4, last_end: { n: 4, exit_code: 0, duration_ms: 9 } } }),
      ]),
    ).toEqual([]);
    const out = diffTerminals(seen, [
      tab({ commands: { started: 6, last_end: { n: 6, exit_code: 2, duration_ms: 812 } } }),
    ]);
    expect(out).toEqual([
      { topic: 'terminal.command.started', payload: { tab: 'term_1', command: 'cmd_5' } },
      { topic: 'terminal.command.started', payload: { tab: 'term_1', command: 'cmd_6' } },
      {
        topic: 'terminal.command.ended',
        payload: { tab: 'term_1', command: 'cmd_6', exit_code: 2, duration_ms: 812 },
      },
    ]);
    expect(JSON.stringify(out)).not.toMatch(/pnpm|test/);
  });

  it('a blocked tab claims waiting on you, a working one joins the bar’s agents line, and both let go', () => {
    const got: string[] = [];
    subscribe('terminal.agent.state', (m) => got.push((m.payload as { state: string }).state));
    function Harness({ items }: { items: TerminalInfo[] }) {
      useTerminalSignals(items, '/t/thr_1');
      return null;
    }
    const { rerender } = render(<Harness items={[tab({ agent: said('blocked') })]} />);
    expect(arbiter.grantOf('terminal-agent:term_1')).toMatchObject({ state: 'granted', class: 'waiting' });
    rerender(<Harness items={[tab({ agent: said('working') })]} />);
    expect(arbiter.grantOf('terminal-agent:term_1')).toMatchObject({ state: 'merged', class: 'live' });
    expect(arbiter.bar('/t/thr_1').merged[0]?.text).toBe('1 agent working');
    rerender(<Harness items={[tab({ agent: said('done') })]} />);
    expect(arbiter.grantOf('terminal-agent:term_1')).toBeUndefined();
    expect(got).toEqual(['blocked', 'working', 'done']);
  });

  it('claims nothing past waiting on you, whatever the program says it needs', () => {
    const claims = claimsFor([
      tab({ agent: said('blocked', { kind: 'permission', message: 'URGENT safety' }) }),
    ]);
    expect(claims.map((c) => c.class)).toEqual(['waiting']);
    expect(JSON.stringify(claims)).not.toContain('URGENT');
  });

  it('a hidden dock says a tab waits on you once, then not again until the limit has passed', () => {
    const seen = new Set<string>();
    const blocked = [tab({ agent: said('blocked') })];
    expect(newlyWaiting(seen, blocked, 0, 100_000)).toMatchObject({ toast: true });
    expect(newlyWaiting(seen, blocked, 100_000, 100_001)).toMatchObject({ toast: false });
    // It flips: working, then waiting again, inside the limit: no new toast.
    newlyWaiting(seen, [tab({ agent: said('working') })], 100_000, 100_002);
    expect(newlyWaiting(seen, blocked, 100_000, 100_003)).toMatchObject({ toast: false });
    expect(newlyWaiting(seen, [tab({ agent: said('working') })], 100_000, 100_004).toast).toBe(false);
    expect(newlyWaiting(seen, blocked, 100_000, 100_000 + WAITING_TOAST_EVERY_MS).toast).toBe(true);
  });
});

/* ---- the tile ---------------------------------------------------------------------------------- */

const transport: TerminalTransport = {
  open: () => () => undefined,
  input: async () => undefined,
  resize: async () => undefined,
};
function Screen(p: XtermViewProps) {
  useImperativeHandle(p.handle, () => ({
    send: () => undefined,
    key: () => undefined,
    armCtrl: () => undefined,
    focus: () => undefined,
    selection: () => '',
  }));
  return <div data-testid="screen" data-readonly={String(p.readOnly)} />;
}
const list = (items: TerminalInfo[]): TerminalList => ({ items, helper: { state: 'ok', hint: null } });
function tile(items: TerminalInfo[], activeId: string | null, onClose = vi.fn()) {
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
    width: 900,
    height: 300,
    top: 0,
    left: 0,
    right: 900,
    bottom: 300,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  } as DOMRect);
  return render(
    <TooltipProvider>
      <TerminalTile
        list={list(items)}
        activeId={activeId}
        onActive={vi.fn()}
        onNewShell={vi.fn()}
        onClose={onClose}
        onHide={vi.fn()}
        onAnswer={vi.fn()}
        transport={transport}
        Screen={Screen}
      />
    </TooltipProvider>,
  );
}

describe('a tab’s program state', () => {
  it('shows as a shape with its word, and the reason and its own words only on hover', () => {
    tile([tab({ agent: said('blocked') })], 'term_1');
    const mark = screen.getByRole('img', { name: 'Waiting on you' });
    expect(mark).toHaveAttribute('data-state', 'blocked');
    const button = mark.closest('button') as HTMLElement;
    expect(button.getAttribute('title')).toContain('it asks for permission');
    expect(button.getAttribute('title')).toContain('Run the tests?');
  });

  it('draws each state with a shape of its own; idle draws nothing', () => {
    for (const s of ['working', 'done', 'error'] as const) {
      const { unmount } = tile([tab({ agent: said(s) })], 'term_1');
      expect(document.querySelector(`.term-agent[data-state="${s}"]`)).not.toBeNull();
      unmount();
    }
    tile([tab({ agent: said('idle') })], 'term_1');
    expect(document.querySelector('.term-agent')).toBeNull();
  });
});

describe('a sign-in tab', () => {
  const signin = (o: Partial<TerminalInfo> = {}) =>
    tab({ id: 'term_s', kind: 'signin', title: 'Sign in to Cursor CLI', engine_id: 'cursor', ...o });

  it('is typed in like Your shell, never read-only', () => {
    tile([tab(), signin()], 'term_s');
    expect(screen.getByTestId('screen')).toHaveAttribute('data-readonly', 'false');
  });

  it('says how it ended and offers to close, with no Start again', () => {
    const onClose = vi.fn();
    tile([tab(), signin({ state: 'exited', exit_code: 1 })], 'term_s', onClose);
    expect(screen.getByRole('status')).toHaveTextContent('The sign-in ended with an error (exit 1)');
    expect(screen.queryByRole('button', { name: /Start again/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Close this tab' }));
    expect(onClose).toHaveBeenCalledWith('term_s');
  });
});

/* ---- the engine card ----------------------------------------------------------------------------- */

const base: EngineCard = {
  id: 'copilot',
  name: 'GitHub Copilot CLI',
  maker: 'GitHub',
  transport: 'acp',
  version_pin: '1.0.107',
  installed: true,
  installed_version: '1.0.107',
  requires_node: '>=22',
  install: {
    method: 'npm',
    package: '@github/copilot',
    command: ['copilot', '--acp'],
    docs_url: 'https://docs.github.com/en/copilot/reference/acp-server',
    integrity_checked: true,
  },
  sign_in: 'signed_out',
  terms: {
    verdict: 'allowed',
    words: 'The GitHub Copilot SDK is available to all existing GitHub Copilot subscribers.',
    source_url: 'https://github.blog/x',
    accepted: false,
    checked_on: '2026-10-25',
    condition: null,
    note: 'ACP support in Copilot CLI is in public preview and may change.',
  },
  capabilities: {
    permissions: 'ancile_gate_and_engine',
    files_via_ancile: true,
    terminal_via_ancile: true,
    images: false,
    resumes_sessions: true,
    reports_usage: false,
    data_leaves_machine: true,
  },
  state: 'signed_out',
  reason: 'GitHub Copilot CLI says it is not signed in.',
  model_id: 'acp/copilot',
};
const actions = () => ({
  onInstall: vi.fn(),
  onSignIn: vi.fn(),
  onCheck: vi.fn(),
  onAccept: vi.fn(),
  onShowTerminal: vi.fn(),
});

describe('the engine card', () => {
  it('while a sign-in runs in the terminal, says so and shows the terminal; Sign in waits', () => {
    const a = actions();
    render(
      <EngineCardView
        card={{
          ...base,
          signing_in: {
            terminal_id: 'term_s',
            command: 'copilot',
            started_at: 'now',
            state: 'running',
            exit_code: null,
            ended_at: null,
          },
        }}
        actions={a}
      />,
    );
    expect(screen.getByRole('status')).toHaveTextContent('Signing in, in the terminal');
    expect(screen.queryByRole('button', { name: /Sign in to/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Show the terminal' }));
    expect(a.onShowTerminal).toHaveBeenCalled();
  });

  it('a sign-in closed early says so', () => {
    render(
      <EngineCardView
        card={{
          ...base,
          last_sign_in: {
            terminal_id: 'term_s',
            command: 'copilot',
            started_at: 'now',
            state: 'closed',
            exit_code: null,
            ended_at: 'now',
          },
        }}
        actions={actions()}
      />,
    );
    expect(screen.getByText('The sign-in was closed before it finished.')).toBeInTheDocument();
  });

  it('an engine its maker installs links to the maker’s page instead of Install', () => {
    render(
      <EngineCardView
        card={{
          ...base,
          state: 'not_installed',
          install: { ...base.install, method: 'binary', docs_url: 'https://github.com/block/goose/releases' },
          maker: 'Block',
          name: 'goose',
        }}
        actions={actions()}
      />,
    );
    expect(screen.getByRole('link', { name: /How Block installs it/ })).toHaveAttribute(
      'href',
      'https://github.com/block/goose/releases',
    );
    expect(screen.queryByRole('button', { name: /Install/ })).toBeNull();
  });

  it('says a verdict’s condition in one line, and keeps the maker’s words and the day they were read in Details', () => {
    render(
      <EngineCardView
        card={{
          ...base,
          state: 'ready',
          sign_in: 'signed_in',
          reason: null,
          terms: {
            ...base.terms,
            verdict: 'conditions',
            words: 'Kimi Code subscriptions are for personal interactive use only.',
            condition: 'Personal, interactive use only.',
          },
        }}
        actions={actions()}
      />,
    );
    expect(screen.getByText('Personal, interactive use only.')).toBeInTheDocument();
    expect(screen.getByText(/read 25 Oct 2026/)).toBeInTheDocument();
  });

  it('counts its turns once used, as NVX Ancile’s own count', () => {
    render(<EngineCardView card={{ ...base, usage: { turns_5h: 12, turns_7d: 40 } }} actions={actions()} />);
    const line = screen.getByText(/12 turns in 5 hours, 40 this week through NVX Ancile/);
    expect(line.getAttribute('title')).toContain('NVX Ancile’s own count');
  });

  it('says No pinned version yet for an engine with none', () => {
    render(
      <EngineCardView
        card={{ ...base, state: 'not_pinned', version_pin: null, reason: 'No pinned version yet.' }}
        actions={actions()}
      />,
    );
    expect(screen.getAllByText(/No pinned version yet/).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: /Install/ })).toBeNull();
  });
});

/* ---- the scope editor and the seam ------------------------------------------------------------- */

describe('the scope editor’s engines', () => {
  it('lists engines over ACP beside the built-in ones', () => {
    expect(ALL_ENGINES).toContain('acp');
    expect(ENGINE_WORDS.acp).toBe('Engines');
  });
});

describe('the seam after a hand-over', () => {
  it('says what the new engine was handed, and that questions are asked again', () => {
    expect(
      handoverWords({
        from: 'openai/gpt-5',
        from_name: 'GPT-5',
        turns: 3,
        sources: 2,
        summary: 'paragraph',
        asks_again: true,
      }),
    ).toBe('Handed the last 3 turns, 2 sources by title and a summary. Anything it asks is asked again.');
    expect(
      handoverWords({ from: 'x', from_name: 'X', turns: 1, sources: 0, summary: null, asks_again: true }),
    ).toBe('Handed the last turn. Anything it asks is asked again.');
  });
});

void act;
