/**
 * ------------------------------------------------------------------
 *  Title    |  Every timer in the Cockpit, and why it may run
 *  Ref      |  EF1 §1 (Rest: no timer more often than once a minute)
 *           |  · IB1 part a · docs/testing.md
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A timer that asks Core again, or redraws a clock, on
 *           |  a short beat keeps the page awake. The pollers the
 *           |  stream replaced are gone; what is left runs only while
 *           |  its condition holds (a panel open, a node running, a
 *           |  download going). This list is every one of them, with
 *           |  its condition. A new interval or refetchInterval that
 *           |  is not on it fails here, and so does an entry whose
 *           |  code has gone, so the list stays true.
 *  How      |  A scan of src for setInterval and refetchInterval,
 *           |  without the comments; the clock the status bar shows
 *           |  is also run against a fake clock.
 * ------------------------------------------------------------------
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Clock } from '../src/shell/StatusBar';

const SRC = join(import.meta.dirname, '..', 'src');

/** Every file of src, as a path with forward slashes. */
function files(dir = SRC): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.(ts|tsx)$/.test(name) && !/\.(stories|test)\./.test(name)
      ? [relative(SRC, path).replace(/\\/g, '/')]
      : [];
  });
}

const code = (file: string) =>
  readFileSync(join(SRC, file), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');

/** What each timer is for, and the one condition under which it runs. Nothing here runs on Home at rest. */
const INTERVALS: Record<string, string> = {
  'activity/ActivityPanel.tsx': 'redraws "3 s ago" every second, only while the Activity panel is open',
  'activity/runs/RunsPanel.tsx':
    'moves the times on the Runs list every 30 s, only while the Runs view is open',
  'approvals/useHold.ts':
    'fills the button while A is held on a critical request, only while the key is down',
  'app/protected.ts':
    'checks every second that a permission dialog can still be seen, only while one is open',
  'compute/WakingNotice.tsx': 'counts seconds, only while a node is waking up',
  'interpreter/PythonBody.tsx': 'counts seconds, only while a Python run is going',
  'lib/paletteInput.ts': 'reads what is typed every 250 ms, only while the palette is open',
  'lib/windows.ts': 'repeats "I am here" every 10 s, only while another window is known',
  'models/cacheState.ts': 'counts down a warm cache, only on a thread that has one',
  'ops/AutomationsScreen.tsx':
    'redraws "in 4 min" every 15 s, only while Automations is open; fetches nothing',
  'routes/Setup.tsx': 'looks for Ollama, only on the setup step that asks for it',
  'shell/ConnectionBanner.tsx': 'redraws "for 2 min" every 30 s, only while Core is not answering',
  'thread/Teamwork.tsx': 'counts a team of agents working, only while one is',
  'thread/ToolSteps.tsx': 'one shared beat for steps that are running, only while one is',
  'usage/PlanLimits.tsx': 'redraws "resets in 2 h", only while the limits are on screen',
};

/** The same, for the ones that ask Core again. */
const REFETCHES: Record<string, string> = {
  'activity/api.ts': 'every few seconds, only while something is counted as running',
  'claudecode/api.ts': 'every 2.5 s, only while Claude Code installs or a sign-in is awaited',
  'claudecode/live.ts':
    'every 2 to 2.5 s, only while a session works, starts, waits on a message or is open in a terminal; the "/" list while it is partial',
  'compute/data.ts': 'every 30 s, only while a node is running, because spend grows with the clock',
  'compute/guard.ts':
    'every 15 s, only while the Compute screen is open (the status bar segment waits for guard.changed and polls nothing)',
  'compute/wake.ts': 'every 20 s, only while a node you woke is still starting',
  'lib/data.ts': 'every 4 s, only while a source in the notebook is still being read',
  'lib/factcheck.ts': 'every 1.5 s, only while a check is running',
  'lib/portability.ts': 'every 1 s, only while an export or import is running',
  'lib/recovery.ts': 'every 2 s, only while a test restore of a backup is running',
  'models/LoadedNow.tsx':
    'every 10 s, only while the loaded-models list is on screen and the page is visible',
  'models/LocalModels.tsx': 'every second, only while a model is downloading',
  'setup/ChatImport.tsx': 'every second, only while an import is running',
  'sources/embedder.ts': 'every 30 s, only while a re-embed runs or is paused',
  'terminal/api.ts':
    'every 2 s while the terminal tile is open, so a new agent tab or a question shows quickly; every 5 s while it is hidden after it has been opened and a tab is running, so a program waiting on you is noticed (EH1b)',
  'app/StartupScreen.tsx': 'every 2 s, only while Core is restoring a backup',
  'app/StartingGate.tsx':
    'every 1.5 s, only while a service is coming online, and only in the first minute after the window opened (PX1)',
  'engines/cards.ts': 'every 2 s, only while an engine signs in in a terminal tab (EH1b)',
  'codeintel/CodeServers.tsx':
    'every 2 s, only while a code server is being fetched or started, and the card is open (CD1a)',
  'notes/api.ts':
    'every 5 s, only while a note is open (its suggestions and briefing) or the Notes panel is open (the Inbox), and not in a hidden tab (NK2a)',
  'surfaces/SurfaceBlock.tsx':
    'every 4 s, only while the question it shows is waiting for an answer, and not in a hidden tab (DI3a)',
  'worktrees/WorktreeCard.tsx':
    'every 4 s, only while a run in the card is still working in its own folder, and not in a hidden tab (RP2a)',
};

describe('every timer that can keep the page awake', () => {
  const all = files();

  it('setInterval is used only where this list says, and the list names only real ones', () => {
    const found = all.filter((f) => /\bsetInterval\(/.test(code(f))).filter((f) => f !== 'lib/perfTimers.ts');
    expect(found.sort()).toEqual(Object.keys(INTERVALS).sort());
  });

  it('refetchInterval is used only where this list says, and the list names only real ones', () => {
    const found = all.filter((f) => /\brefetchInterval\b/.test(code(f)));
    expect(found.sort()).toEqual(Object.keys(REFETCHES).sort());
  });

  it('a refetchInterval is always a function of the data, never a bare number that runs for ever', () => {
    for (const file of Object.keys(REFETCHES)) {
      const src = code(file);
      for (const m of src.matchAll(/refetchInterval:\s*([^\n]+)/g)) {
        const rest = m[1] ?? '';
        expect(rest, `${file}: ${rest}`).not.toMatch(/^\d[\d_]*,?\s*$/);
      }
    }
  });

  it('the idle poll of a Claude Code session is gone (it ran for nothing, every 20 s)', () => {
    expect(code('claudecode/live.ts')).not.toMatch(/return 20_000/);
  });
});

describe('the status bar clock', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('is redrawn when the minute changes, once a minute, and not every 15 seconds', () => {
    vi.setSystemTime(new Date('2026-10-26T12:00:50Z'));
    const view = render(<Clock />);
    const shown = () => view.container.textContent;
    const first = shown();
    // One timer, set for the next minute.
    expect(vi.getTimerCount()).toBe(1);
    act(() => {
      vi.advanceTimersByTime(9_000);
    });
    expect(shown()).toBe(first);
    act(() => {
      vi.advanceTimersByTime(2_000);
    });
    expect(shown()).not.toBe(first);
    // Then every minute: no more often.
    const calls = vi.getTimerCount();
    expect(calls).toBe(1);
    const before = shown();
    act(() => {
      vi.advanceTimersByTime(59_000);
    });
    expect(shown()).toBe(before);
    view.unmount();
    expect(vi.getTimerCount()).toBe(0);
    expect(screen.queryByText(/\d\d:\d\d/)).toBeNull();
  });
});
