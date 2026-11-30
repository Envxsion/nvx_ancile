/**
 * ------------------------------------------------------------------
 *  Title    |  Tests: the guard's lines and wording
 *  Ref      |  0.2.0 row C2 (guard.ts)
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  The status bar's words for each state, the guard's
 *           |  topic, and its settings rows against the defaults.
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import { TOPICS } from '../src/bus';
import { GB, type GuardState, guardLine } from '../src/guard';
import { PREF_DEFAULTS } from '../src/pref-defaults';
import { entryById } from '../src/settings-registry';

const base = (over: Partial<GuardState> = {}): GuardState => ({
  enabled: true,
  at: '2026-11-13T00:00:00.000Z',
  memory: {
    level: 'ok',
    free_bytes: 8 * GB,
    total_bytes: 16 * GB,
    low_line_bytes: 2.4 * GB,
    critical_line_bytes: 1.28 * GB,
  },
  cpu_percent: 12,
  disks: [{ drive: 'C:', holds: 'Your data', free_bytes: 100 * GB, level: 'ok' }],
  disk_level: 'ok',
  disk_lines: { warn_bytes: 5 * GB, pause_bytes: 2 * GB },
  waiting: [],
  strays: [],
  start_anyway_until: null,
  ...over,
});

const stray = {
  id: 's',
  name: 'node',
  pid: 1,
  reason: 'owner_ended' as const,
  owner: 'x',
  since: '',
  cpu_percent: null,
};

describe('guardLine', () => {
  it('says nothing while nothing is wrong', () => {
    expect(guardLine(base())).toBeNull();
  });
  it('names each state in plain words', () => {
    expect(
      guardLine(
        base({
          memory: { ...base().memory, level: 'low' },
          waiting: [
            { kind: 'automation', label: 'a', since: '', resource: 'memory' },
            { kind: 'backup', label: 'b', since: '', resource: 'memory' },
          ],
        }),
      )?.text,
    ).toBe('Low memory: 2 background jobs waiting');
    expect(guardLine(base({ memory: { ...base().memory, level: 'critical' } }))?.text).toBe(
      'Very low memory',
    );
    expect(
      guardLine(
        base({
          disk_level: 'warn',
          disks: [{ drive: 'C:', holds: 'Your data', free_bytes: 4 * GB, level: 'warn' }],
        }),
      )?.text,
    ).toBe('Disk almost full (C:)');
    expect(guardLine(base({ strays: [stray, { ...stray, id: 't' }, { ...stray, id: 'u' }] }))?.text).toBe(
      '3 stray processes',
    );
    expect(guardLine(base({ strays: [stray] }))?.text).toBe('1 stray process');
  });
  it('shows nothing when the guard is switched off', () => {
    expect(guardLine(base({ enabled: false, memory: { ...base().memory, level: 'critical' } }))).toBeNull();
  });
});

describe('registration', () => {
  it('guard.changed is a declared bus topic', () => {
    expect(Object.keys(TOPICS)).toContain('guard.changed');
  });
  it('each setting row has a default and a home in This computer', () => {
    for (const id of ['hostGuard', 'memoryLow', 'memoryCritical', 'diskWarn', 'diskPause']) {
      const e = entryById(`computer.${id}`);
      expect(e?.group).toBe('computer');
      expect(e?.section).toBe('Memory and disk');
      expect(e?.default).not.toBeUndefined();
    }
    expect(PREF_DEFAULTS.advanced.memoryLowGb).toBe(3);
    expect(PREF_DEFAULTS.advanced.memoryCriticalGb).toBe(1.5);
    expect(PREF_DEFAULTS.advanced.diskWarnGb).toBe(5);
    expect(PREF_DEFAULTS.advanced.diskPauseGb).toBe(2);
  });
});
