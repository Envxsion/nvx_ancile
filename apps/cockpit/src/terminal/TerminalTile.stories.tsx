/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the terminal tile
 *  Ref      |  LI1 · docs/testing.md (States gallery) · WS2 (the states)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every state the brief names, drawn with the real screen
 *           |  (xterm.js) on a scripted stream: rest, running, a failed
 *           |  command, an agent asking to type in Your shell, folder
 *           |  missing, terminal helper missing, shell exited ("Start
 *           |  again"), a long-running server, 100,000 lines, ANSI colour
 *           |  and art. Then the inputs (touch's key row, pen, the
 *           |  tablet's sheet with its grabber).
 *  How      |  `scripted()` is a TerminalTransport that sends fixed
 *           |  bytes and then says live; nothing here opens a stream to
 *           |  Core. Marks (OSC 133) carry the exit codes and times, so
 *           |  the gutter's pendants are the real ones.
 * ------------------------------------------------------------------
 */

import type {
  TerminalAgent,
  TerminalAsk,
  TerminalInfo,
  TerminalList,
  TerminalResultCard,
} from '@nvx/contracts';
import { quietCore } from '../../testbed/gallery/core';
import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { terminal as terminalContract } from '../contracts/terminal';
import { Icon } from '../ui/Icon';
import { TerminalTile, type TerminalTileProps } from './TerminalTile';
import type { TerminalTransport } from './transport';

const ESC = '\u001b';
const BEL = '\u0007';
const osc = (body: string) => `${ESC}]133;${body}${BEL}`;
const b64 = (s: string) => btoa(s);
const c = (code: number | string, s: string) => `${ESC}[${code}m${s}${ESC}[0m`;
const PROMPT = (path: string) => `${osc('A')}${c(90, `PS ${path}>`)} ${osc('B')}`;

const FOLDER = 'C:\\Users\\ed\\code\\nvx-gauges';

/** A command as the shell marks it: prompt, what was typed, its output, and its end (exit code and ms). */
function command(
  path: string,
  text: string,
  out: string[],
  end: { code: number; ms: number } | null,
): string {
  return (
    `${PROMPT(path)}${text}\r\n${osc(`C;${b64(text)}`)}` +
    out.map((l) => `${l}\r\n`).join('') +
    (end ? osc(`D;${end.code};${end.ms}`) : '')
  );
}

const SYNC = command(
  FOLDER,
  'uv sync',
  [
    `${c(90, 'Resolved')} ${c(36, '42')} ${c(90, 'packages in')} ${c(36, '12ms')}`,
    `${c(90, 'Audited')} ${c(36, '42')} ${c(90, 'packages in')} ${c(36, '3.18s')}`,
  ],
  { code: 0, ms: 3200 },
);
const TEST_FAIL = command(
  FOLDER,
  'uv run pytest tests/test_drift.py',
  [
    `collected ${c(36, '3')} items`,
    `${c(34, 'tests/test_drift.py')} ${c(32, '..')}${c(31, 'F')}                                   ${c(90, '[100%]')}`,
    `${c(31, 'FAILED')} ${c(34, 'tests/test_drift.py')}::test_drift_tolerance`,
    c(31, 'E   AssertionError: drift 0.0213 exceeds tolerance 0.02'),
    `${c(31, '1 failed')}, ${c(32, '2 passed')} in ${c(36, '0.81s')}`,
  ],
  { code: 1, ms: 800 },
);
const REST = `${SYNC}${PROMPT(FOLDER)}`;
const AFTER_FAIL = `${SYNC}${TEST_FAIL}${PROMPT(FOLDER)}`;
const RUNNING = `${SYNC}${command(
  FOLDER,
  'pnpm dev',
  [
    c(90, '> nvx-gauges@0.3.0 dev'),
    `  ${c(32, 'VITE')} v7.1.0  ready in ${c(36, '412 ms')}`,
    `  ${c(32, '➜')}  Local:   ${c(36, 'http://localhost:5173/')}`,
    `  ${c(32, '➜')}  Network: ${c(90, 'use --host to expose')}`,
    c(90, '12:04:11 [vite] hmr update /src/App.tsx'),
  ],
  null,
)}`;

const AGENT_TAB = `${c(90, '$')} uv sync\r\n${c(90, 'Resolved')} ${c(36, '42')} ${c(90, 'packages in')} ${c(36, '12ms')}\r\n${c(90, '$')} uv run pytest tests/test_drift.py\r\ncollected ${c(36, '3')} items\r\n${c(34, 'tests/test_drift.py')} ${c(32, '..')}${c(31, 'F')}\r\n${c(31, '1 failed')}, ${c(32, '2 passed')} in ${c(36, '0.81s')}\r\n`;

const ANSI_ART = [
  ...Array.from({ length: 6 }, (_, y) =>
    Array.from({ length: 48 }, (_, x) => {
      const r = Math.round(40 + (x / 48) * 200);
      const g = Math.round(60 + (y / 6) * 150);
      return `${ESC}[48;2;${r};${g};${200 - Math.round((x / 48) * 120)}m ${ESC}[0m`;
    }).join(''),
  ),
  '',
  `${c('1;36', '  ╔══════════════════════════════╗')}`,
  `${c('1;36', '  ║')}  ${c('1;33', 'NVX')} ${c('1;35', 'Ancile')}  ${c(90, 'terminal check')}   ${c('1;36', '║')}`,
  `${c('1;36', '  ╚══════════════════════════════╝')}`,
  `  ${c(31, '■')} ${c(32, '■')} ${c(33, '■')} ${c(34, '■')} ${c(35, '■')} ${c(36, '■')} ${c(37, '■')}   ${c(91, '■')} ${c(92, '■')} ${c(93, '■')} ${c(94, '■')} ${c(95, '■')} ${c(96, '■')}`,
  `  ${ESC}[1mbold${ESC}[0m ${ESC}[3mitalic${ESC}[0m ${ESC}[4munderline${ESC}[0m ${ESC}[7mreverse${ESC}[0m ${ESC}[9mstrike${ESC}[0m`,
  '  日本語の出力  देवनागरी  ꯃꯤꯇꯩ  ✓ ✗ → ░▒▓█',
].map((l) => `${l}\r\n`);
const ART = `${command(
  FOLDER,
  'show-banner',
  ANSI_ART.map((l) => l.replace(/\r\n$/, '')),
  { code: 0, ms: 90 },
)}${PROMPT(FOLDER)}`;

const HUNDRED_K = (() => {
  const chunks: string[] = [];
  for (let i = 0; i < 100_000; i += 5000) {
    let s = '';
    for (let j = i; j < i + 5000; j++)
      s += `line ${String(j + 1).padStart(6, '0')}  ${'.'.repeat(j % 40)}\r\n`;
    chunks.push(s);
  }
  return chunks;
})();

/** A transport that plays fixed bytes, then says live. Nothing reaches Core. */
function scripted(chunks: string[]): TerminalTransport {
  return {
    open: (_id, _after, h) => {
      let seq = 0;
      const enc = new TextEncoder();
      for (const s of chunks) {
        let bin = '';
        for (const byte of enc.encode(s)) bin += String.fromCharCode(byte);
        h.onEvent({ seq: ++seq, type: 'output', data: btoa(bin) });
      }
      h.onEvent({ seq: ++seq, type: 'live' });
      return () => undefined;
    },
    input: async () => undefined,
    resize: async () => undefined,
  };
}

const shell = (o: Partial<TerminalInfo> = {}): TerminalInfo => ({
  id: 'term_shell',
  kind: 'shell',
  title: 'Your shell',
  cwd: FOLDER,
  read_only: false,
  run_id: null,
  state: 'running',
  exit_code: null,
  failure: null,
  running: null,
  asks: [],
  seq: 8,
  created_at: '2026-11-06T00:00:00.000Z',
  ...o,
});
const agent = (name: string, o: Partial<TerminalInfo> = {}): TerminalInfo => ({
  id: 'term_agent',
  kind: 'agent',
  title: `${name}, run 7d2e`,
  cwd: null,
  read_only: true,
  run_id: 'run_7d2e',
  state: 'running',
  exit_code: null,
  failure: null,
  running: null,
  asks: [],
  seq: 3,
  created_at: '2026-11-06T00:00:00.000Z',
  ...o,
});
const list = (
  items: TerminalInfo[],
  helper: TerminalList['helper'] = { state: 'ok', hint: null },
): TerminalList => ({
  items,
  helper,
});
/** EH1b: what a program in Your shell says about itself (OSC 7501), as Core reports it on the tab. */
const said = (state: TerminalAgent['state'], o: Partial<TerminalAgent> = {}): TerminalAgent => ({
  state,
  kind: state === 'blocked' ? 'permission' : null,
  progress: state === 'working' ? 40 : null,
  app: 'codex',
  message: state === 'blocked' ? 'Run the test suite?' : null,
  since: '2026-11-07T00:00:00.000Z',
  ...o,
});
/** Two shells, the second running an agent the person started themselves. */
const withAgent = (x: StoryCtx, state: TerminalAgent['state']) =>
  list([
    shell(),
    shell({
      id: 'term_codex',
      title: x.hard ? x.str.title : 'Codex, in your shell',
      agent: said(state, x.hard ? { message: x.str.paragraph.slice(0, 120) } : {}),
    }),
  ]);
const CODEX_SCREEN = `${PROMPT(FOLDER)}codex\r\n${c(90, '› Reading tests/test_drift.py')}\r\n${c(90, '› Planning a fix for the tolerance check')}\r\n`;
const SIGN_IN_SCREEN = `${c(1, 'Welcome to GitHub Copilot CLI')}\r\n${c(90, 'You are not signed in.')}\r\n\r\n> /login\r\n${c(90, 'Open https://github.com/login/device and enter the code shown there.')}\r\n`;
const signInTab = (x: StoryCtx, o: Partial<TerminalInfo> = {}) =>
  shell({
    id: 'term_signin',
    kind: 'signin',
    title: x.hard ? `Sign in to ${x.str.model}` : 'Sign in to GitHub Copilot CLI',
    cwd: null,
    engine_id: 'copilot',
    ...o,
  });

/** TS3: how the last command an agent ran in a tab ended. */
const resultOf = (o: Partial<TerminalResultCard>): TerminalResultCard => ({
  status: 'failed',
  exit_code: 1,
  command: 'pnpm test',
  summary: '1 failed, 41 passed (vitest).',
  items: [
    {
      file: 'test/drift.test.ts',
      line: 12,
      text: 'drift > stays inside tolerance: AssertionError: expected 0.0213 to be less than 0.02',
    },
  ],
  more: 0,
  prompt: null,
  ...o,
});
/** An agent's tab with a result under it. The details are opened so the card is drawn in full. */
const withResult = (x: StoryCtx, o: Partial<TerminalResultCard>) =>
  list([
    shell(),
    agent(x.hard ? x.str.model : 'Haiku', { state: 'exited', exit_code: 0, last_result: resultOf(o) }),
  ]);

const askOf = (agentName: string): TerminalAsk => ({
  id: 'ask_1',
  agent: agentName,
  run_id: 'run_7d2e',
  text: 'git push --force origin main\n',
  created_at: '2026-11-06T00:00:00.000Z',
});

interface Opts {
  list: TerminalList | null;
  chunks?: string[];
  away?: boolean;
  touch?: boolean;
  activeId?: string | null;
  openError?: TerminalTileProps['openError'];
  resultOpen?: boolean;
}

/** The tile fills a box 300 px tall, as the dock gives it. */
function tile(ctx: StoryCtx, o: Opts) {
  quietCore(ctx);
  return (
    <div className="term-story" style={{ height: 300, minWidth: 0 }}>
      <TerminalTile
        list={o.list}
        away={o.away ?? false}
        openError={o.openError ?? null}
        activeId={o.activeId ?? null}
        onActive={() => undefined}
        onNewShell={() => undefined}
        onClose={() => undefined}
        onHide={() => undefined}
        onAnswer={() => undefined}
        transport={scripted(o.chunks ?? [REST])}
        touch={o.touch ?? false}
        resultOpen={o.resultOpen ?? false}
      />
    </div>
  );
}

/** A tablet: the terminal is a sheet that has slid up from a grabber, over the thread. */
function tablet(ctx: StoryCtx) {
  quietCore(ctx);
  return (
    <div className="term-story" style={{ position: 'relative', height: 380, minWidth: 0 }}>
      <p style={{ margin: 12, color: 'var(--fg-2)' }}>
        <Icon name="terminal" size={14} /> Fix the flaky drift test
      </p>
      <aside
        className="term-dock"
        data-sheet=""
        style={{ position: 'absolute', left: 6, right: 6, bottom: 0, height: 270, margin: 0 }}
        aria-label="Terminal"
      >
        <TerminalTile
          list={list([shell()])}
          activeId={null}
          onActive={() => undefined}
          onNewShell={() => undefined}
          onClose={() => undefined}
          onHide={() => undefined}
          onAnswer={() => undefined}
          transport={scripted([AFTER_FAIL])}
          grabber={
            <button
              type="button"
              className="term-grab"
              aria-label="Slide the terminal down"
              title="Slide the terminal down"
            >
              <span aria-hidden="true" />
            </button>
          }
        />
      </aside>
    </div>
  );
}

export default defineStories({
  id: 'terminal.tile',
  contract: terminalContract,
  title: 'Terminal',
  minTile: [240, 300],
  maturity: 'draft',
  meta: {
    layer: 2,
    intent: 'monitor',
    attention: 'medium',
    signals: { emits: ['terminal.command.ended'], consumes: ['approval.requested'] },
    variants: ['performance', 'beautiful'],
  },
  states: {
    loading: { render: (x) => tile(x, { list: null }) },
    empty: { render: (x) => tile(x, { list: list([]) }) },
    error: {
      render: (x) =>
        tile(x, {
          list: list([shell({ state: 'exited', exit_code: -1, failure: 'shell_failed' })]),
          chunks: [],
        }),
    },
    shellFailedToStart: {
      render: (x) =>
        tile(x, {
          list: list([shell({ state: 'exited', exit_code: -1, failure: 'shell_failed' })]),
          chunks: [],
        }),
    },
    partial: {
      render: (x) =>
        tile(x, {
          list: list([
            shell(),
            agent(x.hard ? x.str.model : 'Haiku', {
              running: { command: 'uv run pytest', since: x.ago(4000) },
            }),
          ]),
          activeId: 'term_agent',
          chunks: [AGENT_TAB],
        }),
    },
    agentTabRunning: {
      render: (x) =>
        tile(x, {
          list: list([
            shell(),
            agent(x.hard ? x.str.model : 'Haiku', {
              running: { command: 'uv run pytest', since: x.ago(4000) },
            }),
          ]),
          activeId: 'term_agent',
          chunks: [AGENT_TAB],
        }),
    },
    cancelled: na(
      'Stop this command is the program’s own Ctrl+C, answered by the shell; the tile keeps nothing to undo.',
    ),
    offline: { render: (x) => tile(x, { list: list([shell()]), away: true, chunks: [AFTER_FAIL] }) },
    private: na(
      'A terminal’s output never reaches a model, memory or a log, so a private notebook changes nothing in this tile.',
    ),
    noKey: na('The terminal uses no model and no key, so there is no missing key to show.'),
    overBudget: na('The terminal spends nothing, so there is no limit for it to be over.'),
    modelUnavailable: na(
      'The terminal needs no model; an agent’s tab shows what the agent ran, whichever model it is.',
    ),

    rest: { render: (x) => tile(x, { list: list([shell()]), chunks: [REST] }) },
    running: {
      render: (x) =>
        tile(x, {
          list: list([shell({ running: { command: 'pnpm dev', since: x.ago(8000) } })]),
          chunks: [RUNNING],
        }),
    },
    exitNonZero: { render: (x) => tile(x, { list: list([shell()]), chunks: [AFTER_FAIL] }) },
    agentAskingToType: {
      render: (x) =>
        tile(x, {
          list: list([shell({ asks: [askOf(x.hard ? x.str.model : 'Haiku')] })]),
          chunks: [AFTER_FAIL],
        }),
    },
    folderMissing: {
      render: (x) =>
        tile(x, {
          list: list([
            shell({
              state: 'exited',
              exit_code: -1,
              failure: 'folder_missing',
              cwd: x.hard ? x.str.path : FOLDER,
            }),
          ]),
          chunks: [],
        }),
    },
    helperMissing: {
      render: (x) =>
        tile(x, {
          list: list([], {
            state: 'missing',
            hint: 'Build it with `cargo build -p ancile-pty` in apps/desktop/src-tauri, or reinstall the desktop app.',
          }),
        }),
    },
    shellExited: {
      render: (x) =>
        tile(x, { list: list([shell({ state: 'exited', exit_code: 0 })]), chunks: [AFTER_FAIL] }),
    },
    longRunningServer: {
      render: (x) =>
        tile(x, {
          list: list([shell({ running: { command: 'pnpm dev', since: x.ago(3_600_000) } })]),
          chunks: [RUNNING],
        }),
    },
    aLotOfOutput: {
      render: (x) =>
        tile(x, {
          list: list([shell({ running: { command: 'seq 100000', since: x.ago(2000) } })]),
          chunks: HUNDRED_K,
        }),
    },
    ansiArt: { render: (x) => tile(x, { list: list([shell()]), chunks: [ART] }) },

    exit0: { render: (x) => tile(x, { list: list([shell()]), chunks: [REST] }) },
    focus: {
      render: (x) => tile(x, { list: list([shell()]), chunks: [REST] }),
      play: [{ do: 'focus', target: '.xterm-helper-textarea' }],
    },
    selection: {
      render: (x) => tile(x, { list: list([shell()]), chunks: [AFTER_FAIL] }),
      play: [{ do: 'dblclick', target: '.xterm-screen' }],
    },

    // EH1b: an agent the person started in a tab, as it reports itself (OSC 7501), and an engine's sign-in tab.
    agentWorking: {
      render: (x) =>
        tile(x, { list: withAgent(x, 'working'), activeId: 'term_codex', chunks: [CODEX_SCREEN] }),
    },
    agentBlocked: {
      render: (x) =>
        tile(x, { list: withAgent(x, 'blocked'), activeId: 'term_codex', chunks: [CODEX_SCREEN] }),
    },
    agentDone: {
      render: (x) => tile(x, { list: withAgent(x, 'done'), activeId: 'term_codex', chunks: [CODEX_SCREEN] }),
    },
    agentError: {
      render: (x) => tile(x, { list: withAgent(x, 'error'), activeId: 'term_codex', chunks: [CODEX_SCREEN] }),
    },
    agentIdle: {
      render: (x) => tile(x, { list: withAgent(x, 'idle'), activeId: 'term_codex', chunks: [CODEX_SCREEN] }),
    },
    signInTab: {
      render: (x) =>
        tile(x, {
          list: list([shell(), signInTab(x)]),
          activeId: 'term_signin',
          chunks: [SIGN_IN_SCREEN],
        }),
    },
    signInTabEnded: {
      render: (x) =>
        tile(x, {
          list: list([shell(), signInTab(x, { state: 'exited', exit_code: 1 })]),
          activeId: 'term_signin',
          chunks: [SIGN_IN_SCREEN],
        }),
    },

    // TS3: a tab that came back after a restart, and the card under an agent's tab.
    restored: {
      render: (x) =>
        tile(x, {
          list: list([shell({ restored: true, cwd: x.hard ? x.str.path : FOLDER })]),
          chunks: [REST],
        }),
    },
    restoredFolderMissing: {
      render: (x) =>
        tile(x, {
          list: list([
            shell({ restored: true, restored_folder_missing: true, cwd: x.hard ? x.str.path : '/home/ed' }),
          ]),
          chunks: [REST],
        }),
    },
    resultPassed: {
      render: (x) =>
        tile(x, {
          list: withResult(x, {
            status: 'passed',
            exit_code: 0,
            summary: x.hard ? x.str.paragraph.slice(0, 160) : 'All 42 tests passed (vitest).',
            items: [],
          }),
          activeId: 'term_agent',
          chunks: [AGENT_TAB],
        }),
    },
    resultFailed: {
      render: (x) =>
        tile(x, {
          list: withResult(
            x,
            x.hard ? { items: [{ file: x.str.path, line: 1204, text: x.str.paragraph.slice(0, 200) }] } : {},
          ),
          activeId: 'term_agent',
          chunks: [AGENT_TAB],
          resultOpen: true,
        }),
    },
    resultRunning: {
      render: (x) =>
        tile(x, {
          list: withResult(x, {
            status: 'running',
            exit_code: null,
            summary: 'Still running. The command has not finished.',
            items: [],
          }),
          activeId: 'term_agent',
          chunks: [AGENT_TAB],
        }),
    },
    resultNeedsInput: {
      render: (x) =>
        tile(x, {
          list: withResult(x, {
            status: 'needs_input',
            exit_code: null,
            command: 'pnpm dlx create-thing',
            summary: 'Stopped at a question. Nothing was answered.',
            items: [],
            prompt: x.hard ? x.str.paragraph.slice(0, 120) : 'Overwrite config.json? [y/N]',
          }),
          activeId: 'term_agent',
          chunks: [AGENT_TAB],
          resultOpen: true,
        }),
    },
    resultManyErrors: {
      render: (x) =>
        tile(x, {
          list: withResult(x, {
            summary: '25 errors in 6 files (tsc).',
            command: 'pnpm typecheck',
            items: Array.from({ length: 5 }, (_, i) => ({
              file: `src/components/deep/folder/File${i + 1}.tsx`,
              line: 10 + i,
              text: `TS2322: Type 'string' is not assignable to type 'number'.`,
            })),
            more: 20,
          }),
          activeId: 'term_agent',
          chunks: [AGENT_TAB],
          resultOpen: true,
        }),
    },

    touch: { render: (x) => tile(x, { list: list([shell()]), chunks: [AFTER_FAIL], touch: true }) },
    pen: { render: (x) => tile(x, { list: list([shell()]), chunks: [ART] }) },
    tablet: { render: tablet, stage: { fill: true, at: ['bl'] } },
  },
});
