/**
 * DR1: telling a clean stop from a crash, and safe mode after two crashes in ten minutes. No database: the
 * marker and the state are files in the data folder.
 */
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  beginSession,
  CLEAN_EXIT_FILE,
  CRASH_WINDOW_MS,
  dismissState,
  heartbeat,
  isSafeMode,
  isWatchedRun,
  markCleanExit,
  readState,
  setSafeMode,
} from '../../src/system/recovery';

const dirs: string[] = [];
const tmp = () => {
  const d = mkdtempSync(join(tmpdir(), 'ancile-recovery-'));
  dirs.push(d);
  return d;
};
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

const at = (ms: number) => new Date(Date.UTC(2026, 10, 13, 6, 0, 0) + ms);

describe('unclean-shutdown detection', () => {
  it('the very first start is not a crash', () => {
    const dir = tmp();
    const s = beginSession(dir, at(0));
    expect(s.unclean).toBe(false);
    expect(s.safeMode).toEqual({ active: false, offered: false });
  });

  it('a clean exit leaves the marker, and the next start reads and removes it', () => {
    const dir = tmp();
    beginSession(dir, at(0));
    markCleanExit(dir, at(1000));
    expect(existsSync(join(dir, CLEAN_EXIT_FILE))).toBe(true);
    const s = beginSession(dir, at(2000));
    expect(s.unclean).toBe(false);
    // the marker is gone, so a crash from here on is seen
    expect(existsSync(join(dir, CLEAN_EXIT_FILE))).toBe(false);
  });

  it('a missing marker at start is an unclean stop', () => {
    const dir = tmp();
    beginSession(dir, at(0));
    // ... Ancile runs, then the power goes: nothing writes the marker
    const s = beginSession(dir, at(60_000));
    expect(s.unclean).toBe(true);
    expect(s.noticedAt).toBe(at(60_000).toISOString());
    expect(s.dismissed).toBe(false);
    expect(readState(dir)?.unclean_starts).toEqual([at(60_000).toISOString()]);
  });

  it('keeps the time Core was last alive, for "drafts from the last session"', () => {
    const dir = tmp();
    beginSession(dir, at(0));
    heartbeat(dir, at(5 * 60_000));
    const s = beginSession(dir, at(30 * 60_000));
    expect(s.previousSeen).toBe(at(5 * 60_000).toISOString());
  });

  it('a state file that is damaged is read as a first start, never an error', () => {
    const dir = tmp();
    beginSession(dir, at(0));
    writeFileSync(join(dir, 'recovery', 'state.json'), '{ not json');
    expect(beginSession(dir, at(1000)).unclean).toBe(false);
  });
});

describe('safe mode after two crashes', () => {
  const crash = (dir: string, ms: number) => beginSession(dir, at(ms));

  it('is not offered after one crash', () => {
    const dir = tmp();
    crash(dir, 0);
    expect(crash(dir, 60_000).safeMode.offered).toBe(false);
  });

  it('is offered when it crashed twice within ten minutes', () => {
    const dir = tmp();
    crash(dir, 0);
    crash(dir, 60_000);
    const s = crash(dir, 3 * 60_000);
    expect(s.unclean).toBe(true);
    expect(s.safeMode).toEqual({ active: false, offered: true });
  });

  it('is not offered when the two crashes are further apart than ten minutes', () => {
    const dir = tmp();
    crash(dir, 0);
    crash(dir, 60_000);
    expect(crash(dir, 60_000 + CRASH_WINDOW_MS + 1000).safeMode.offered).toBe(false);
  });

  it('a clean stop between two crashes does not hide the loop: only unclean starts count', () => {
    const dir = tmp();
    crash(dir, 0);
    crash(dir, 60_000);
    markCleanExit(dir, at(90_000));
    // a clean start: not unclean, and the earlier crash is the only one in the window
    const s = beginSession(dir, at(120_000));
    expect(s.unclean).toBe(false);
  });

  it('safe mode stays on until Start normally, which forgets the crashes', () => {
    const dir = tmp();
    crash(dir, 0);
    crash(dir, 60_000);
    setSafeMode(dir, true);
    expect(isSafeMode(dir)).toBe(true);
    markCleanExit(dir, at(100_000));
    const s = beginSession(dir, at(110_000));
    expect(s.safeMode).toEqual({ active: true, offered: false });
    setSafeMode(dir, false);
    expect(isSafeMode(dir)).toBe(false);
    expect(readState(dir)?.unclean_starts).toEqual([]);
  });

  it('keeps no more than ten crashes in its file', () => {
    const dir = tmp();
    beginSession(dir, at(0));
    for (let i = 1; i <= 15; i++) beginSession(dir, at(i * 20 * 60_000));
    const s = JSON.parse(readFileSync(join(dir, 'recovery', 'state.json'), 'utf8')) as {
      unclean_starts: string[];
    };
    expect(s.unclean_starts).toHaveLength(10);
  });
});

describe('a stop the launcher or a file watcher caused (PX3)', () => {
  it('knows a watched run, and never a production one', () => {
    expect(
      isWatchedRun({ npm_lifecycle_script: 'tsx watch --env-file-if-exists=../../.env src/main.ts' }),
    ).toBe(true);
    expect(isWatchedRun({ ANCILE_WATCHED: '1' })).toBe(true);
    expect(isWatchedRun({ NODE_ENV: 'production', npm_lifecycle_script: 'tsx watch src/main.ts' })).toBe(
      false,
    );
    expect(isWatchedRun({ npm_lifecycle_script: 'node dist/main.js' })).toBe(false);
  });

  it('is not a crash: any number of reloads never offers safe mode', () => {
    const dir = tmp();
    beginSession(dir, at(0), true);
    for (let k = 1; k <= 5; k++) {
      // The watcher ended the process with no word at all, and the next one starts at once.
      rmSync(join(dir, CLEAN_EXIT_FILE), { force: true });
      const s = beginSession(dir, at(k * 20_000), true);
      expect(s.unclean).toBe(false);
      expect(s.safeMode).toEqual({ active: false, offered: false });
    }
    expect(readState(dir)?.unclean_starts).toEqual([]);
  });

  it('Start normally forgets the crashes that offered safe mode, so a restart inside the window does not offer it again', () => {
    const dir = tmp();
    beginSession(dir, at(0), false);
    beginSession(dir, at(60_000), false);
    const offered = beginSession(dir, at(120_000), false);
    expect(offered.safeMode.offered).toBe(true);
    dismissState(dir, offered.safeMode.offered, at(125_000));
    expect(readState(dir)?.unclean_starts).toEqual([]);
    expect(readState(dir)?.dismissed_at).not.toBeNull();
    markCleanExit(dir, at(130_000));
    expect(beginSession(dir, at(140_000), false).safeMode).toEqual({ active: false, offered: false });
  });

  it('a real crash is still counted, and Start normally dismisses it under a watcher', () => {
    const dir = tmp();
    beginSession(dir, at(0), false);
    beginSession(dir, at(60_000), false);
    expect(beginSession(dir, at(120_000), false).safeMode.offered).toBe(true);
    setSafeMode(dir, false);
    beginSession(dir, at(130_000), true);
    expect(beginSession(dir, at(140_000), true).safeMode).toEqual({ active: false, offered: false });
  });
});
