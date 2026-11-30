/**
 * ------------------------------------------------------------------
 *  Title    |  Tests: the memory guard and admission
 *  Ref      |  0.2.0 row C2 (guard/memory.ts, guard/index.ts)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Levels and hysteresis with fake readings; admission
 *           |  waits and resumes without a resend; idle sessions
 *           |  close oldest first; a watched turn is never closed or
 *           |  stopped; the question at critical memory.
 *  How      |  A fake memory reader, a fake disk reader, a fake
 *           |  process table. Nothing real is read or stopped.
 * ------------------------------------------------------------------
 */

import { GB, guardLine, memoryLevel, memoryLines } from '@nvx/contracts';
import { describe, expect, it, vi } from 'vitest';
import { DiskGuard } from '../../src/guard/disk';
import type { IdleSession } from '../../src/guard/hooks';
import { type GuardPrefs, HostGuard } from '../../src/guard/index';
import { MemoryGuardLedger } from '../../src/guard/ledger';
import { MemoryGuard } from '../../src/guard/memory';
import { OwnedProcesses, StrayWatcher } from '../../src/guard/strays';

const TOTAL = 16 * GB;

function rig(opts: { prefs?: Partial<GuardPrefs> } = {}) {
  const mem = { free: 8 * GB };
  const ledger = new MemoryGuardLedger();
  const published: unknown[] = [];
  let host: HostGuard;
  const memory = new MemoryGuard({
    read: () => ({ freeBytes: mem.free, totalBytes: TOTAL }),
    onChange: (l) => host.memoryChanged(l),
  });
  const disk = new DiskGuard({
    folders: () => [{ holds: 'Your data', path: 'C:\\data' }],
    space: async () => ({ free: disks.free, drive: 'C:' }),
    onChange: (l) => host.diskChanged(l),
  });
  const disks = { free: 100 * GB };
  const strays = new StrayWatcher({
    owned: new OwnedProcesses(),
    busy: () => false,
    readTable: async () => [],
  });
  const prefs: GuardPrefs = { enabled: true, ...opts.prefs };
  host = new HostGuard({
    memory,
    disk,
    strays,
    ledger,
    prefs: () => prefs,
    publish: (p) => published.push(p),
  });
  return { mem, disks, host, memory, disk, ledger, published, prefs };
}

describe('memory levels', () => {
  const lines = memoryLines(TOTAL); // 15% of 16 GB is 2.4 GB, lower than 3 GB: low at 2.4 GB; critical 8% = 1.28 GB
  it('takes the lower of the percentage and the line', () => {
    expect(lines.low).toBeCloseTo(2.4 * GB);
    expect(lines.critical).toBeCloseTo(1.28 * GB);
    const big = memoryLines(64 * GB);
    expect(big.low).toBe(3 * GB);
    expect(big.critical).toBe(1.5 * GB);
  });

  it('a level ends only 1 GB above its line (no flapping)', () => {
    let l = memoryLevel(2 * GB, lines, 'ok');
    expect(l).toBe('low');
    // hovering just above the line stays low
    l = memoryLevel(2.5 * GB, lines, l);
    expect(l).toBe('low');
    l = memoryLevel(3.3 * GB, lines, l);
    expect(l).toBe('low');
    // 1 GB above the line ends it
    l = memoryLevel(3.5 * GB, lines, l);
    expect(l).toBe('ok');
    // critical ends into low, then ok
    l = memoryLevel(1 * GB, lines, 'ok');
    expect(l).toBe('critical');
    l = memoryLevel(1.5 * GB, lines, l);
    expect(l).toBe('critical');
    l = memoryLevel(2.5 * GB, lines, l);
    expect(l).toBe('low');
  });

  it('a hovering reading changes the level once, not on every sample', () => {
    const r = rig();
    const changes: string[] = [];
    r.memory.sample();
    r.mem.free = 2 * GB;
    for (const f of [2, 2.6, 2.3, 2.9, 2.1, 3.0]) {
      r.mem.free = f * GB;
      const was = r.memory.current;
      r.memory.sample();
      if (r.memory.current !== was) changes.push(r.memory.current);
    }
    expect(changes).toEqual(['low']);
  });

  it('an unreadable reading says Unknown, blocks nothing and holds the last level', () => {
    let fail = false;
    const m = new MemoryGuard({
      read: () => {
        if (fail) throw new Error('no counters');
        return { freeBytes: 8 * GB, totalBytes: TOTAL };
      },
    });
    m.sample();
    fail = true;
    expect(m.sample()).toBe('ok');
    expect(m.snapshot.level).toBe('unknown');
    expect(m.unknown).toBe(true);
  });
});

describe('admission', () => {
  it('lets everything start while memory is fine', () => {
    const r = rig();
    r.memory.sample();
    expect(r.host.decide('automation').ok).toBe(true);
    expect(r.host.decide('engine_session', 'you').ok).toBe(true);
  });

  it('at low, background work waits with a plain reason and a ledger line; a turn you start does not', () => {
    const r = rig();
    r.mem.free = 2 * GB;
    r.memory.sample();
    const d = r.host.admit('automation', 'Weekly review');
    expect(d.ok).toBe(false);
    expect(d.ok === false && d.reason).toBe('Memory is low, so this automation waits.');
    expect(r.host.decide('engine_session', 'you').ok).toBe(true);
    expect(r.host.decide('engine_session', 'background').ok).toBe(false);
    expect(r.ledger.events.some((e) => e.kind === 'wait' && e.label === 'Weekly review')).toBe(true);
    expect(r.host.state().waiting).toHaveLength(1);
    expect(guardLine(r.host.state())?.text).toBe('Low memory: 1 background job waiting');
  });

  it('a held engine turn resumes by itself when memory recovers, and is not run twice', async () => {
    const r = rig();
    r.mem.free = 2 * GB;
    r.memory.sample();
    const started = vi.fn();
    const turn = r.host
      .admitTurn({ engineId: 'codex', threadId: 'thr_1', origin: 'background' })
      .then(started);
    await Promise.resolve();
    expect(started).not.toHaveBeenCalled();
    expect(r.host.state().waiting.map((w) => w.kind)).toEqual(['engine_session']);
    r.mem.free = 8 * GB;
    r.memory.sample();
    await turn;
    expect(started).toHaveBeenCalledTimes(1);
    expect(r.host.state().waiting).toHaveLength(0);
    expect(r.ledger.events.filter((e) => e.kind === 'resume')).toHaveLength(1);
  });

  it('skipped jobs try again by themselves when the level ends', () => {
    const r = rig();
    r.mem.free = 2 * GB;
    r.memory.sample();
    const again = vi.fn();
    r.host.onResume(again);
    r.host.admit('automation', 'A');
    r.host.admit('memory_learning', 'B');
    r.mem.free = 8 * GB;
    r.memory.sample();
    expect(again).toHaveBeenCalledTimes(1);
    expect(r.host.state().waiting).toHaveLength(0);
    expect(r.ledger.events.find((e) => e.kind === 'resume')?.count).toBe(2);
  });

  it('at critical, a turn you start asks first; the same turn goes after "start anyway"', async () => {
    const r = rig();
    r.mem.free = 1 * GB;
    r.memory.sample();
    await expect(r.host.admitTurn({ engineId: 'codex', threadId: 't', origin: 'you' })).rejects.toMatchObject(
      {
        code: 'guard.memory_critical',
        title: 'Memory is very low. Start anyway?',
      },
    );
    // nothing waits: the question is the answer
    expect(r.host.state().waiting).toHaveLength(0);
    r.host.startAnyway();
    await expect(
      r.host.admitTurn({ engineId: 'codex', threadId: 't', origin: 'you' }),
    ).resolves.toBeUndefined();
    // background work never gets that
    expect(r.host.decide('engine_session', 'background').ok).toBe(false);
    expect(guardLine(r.host.state())?.text).toBe('Very low memory');
  });

  it('a level change is a ledger line and a bus message', () => {
    const r = rig();
    r.mem.free = 2 * GB;
    r.memory.sample();
    expect(r.ledger.events.some((e) => e.kind === 'level' && e.level === 'low')).toBe(true);
    expect(r.published).toContainEqual({ resource: 'memory', level: 'low', count: 0 });
  });

  it('switched off, nothing waits and nothing closes', () => {
    const r = rig({ prefs: { enabled: false } });
    r.mem.free = 0.5 * GB;
    r.memory.sample();
    expect(r.host.decide('automation').ok).toBe(true);
    expect(r.host.closeIdle()).toBe(0);
    expect(guardLine(r.host.state())).toBeNull();
  });
});

describe('closing idle sessions early', () => {
  const session = (label: string, idleSince: number, log: string[]): IdleSession => ({
    label,
    idleSince,
    close: () => log.push(label),
  });

  it('at low closes the longest idle first, one per reading; at critical all of them, oldest first', () => {
    const r = rig();
    const closed: string[] = [];
    r.host.registerSessions(() => [session('c', 300, closed), session('a', 100, closed)]);
    r.host.registerSessions(() => [session('b', 200, closed)]);
    r.mem.free = 2 * GB;
    r.memory.sample();
    expect(r.host.closeIdle()).toBe(1);
    expect(closed).toEqual(['a']);
    r.mem.free = 1 * GB;
    r.memory.sample();
    closed.length = 0;
    expect(r.host.closeIdle()).toBe(3);
    expect(closed).toEqual(['a', 'b', 'c']);
    expect(r.ledger.events.filter((e) => e.kind === 'closed_early').length).toBe(4);
  });

  it('never closes a session that has a turn running: its layer does not offer it', () => {
    const r = rig();
    const closed: string[] = [];
    // The layers only list idle sessions (acp: no turn; claude code: no turn and no question waiting).
    const busy = { turn: true };
    r.host.registerSessions(() => (busy.turn ? [] : [session('watched', 1, closed)]));
    r.mem.free = 1 * GB;
    r.memory.sample();
    expect(r.host.closeIdle()).toBe(0);
    expect(closed).toEqual([]);
  });

  it('closes nothing while memory is fine', () => {
    const r = rig();
    const closed: string[] = [];
    r.host.registerSessions(() => [session('a', 1, closed)]);
    r.memory.sample();
    expect(r.host.closeIdle()).toBe(0);
  });
});

describe('disk lines in the host guard', () => {
  it('holds back backups, downloads and sources below 2 GB, and resumes above 2.5 GB', async () => {
    const r = rig();
    r.disks.free = 1.9 * GB;
    await r.disk.sample();
    expect(r.host.decide('backup').ok).toBe(false);
    expect(r.host.decide('download').ok).toBe(false);
    expect(r.host.decide('source').ok).toBe(false);
    // an engine turn you start is not refused by the disk; it pauses at a step
    expect(r.host.decide('engine_session', 'you').ok).toBe(true);
    const again = vi.fn();
    r.host.onResume(again);
    r.host.admit('backup', 'Memory backup');
    r.disks.free = 2.3 * GB;
    await r.disk.sample();
    expect(r.host.decide('backup').ok).toBe(false);
    r.disks.free = 2.6 * GB;
    await r.disk.sample();
    expect(r.host.decide('backup').ok).toBe(true);
    expect(again).toHaveBeenCalledTimes(1);
  });

  it('an engine turn waits at its next step while the disk is nearly full, then goes on', async () => {
    const r = rig();
    r.disks.free = 1 * GB;
    await r.disk.sample();
    const through = vi.fn();
    const gate = r.host.stepGate().then(through);
    await Promise.resolve();
    expect(through).not.toHaveBeenCalled();
    r.disks.free = 3 * GB;
    await r.disk.sample();
    await gate;
    expect(through).toHaveBeenCalledTimes(1);
  });
});
