/**
 * ------------------------------------------------------------------
 *  Title    |  The process sampler
 *  Ref      |  EF1 §2 · docs/testing.md (Efficiency budgets)
 *  ID       |  scripts/perf
 * ------------------------------------------------------------------
 *  Purpose  |  The readings are right: each platform's text becomes the
 *           |  same process record, a tree is a process and what it
 *           |  started (without the launchers in front), and CPU %,
 *           |  memory and writes come out of a series the way a person
 *           |  would work them out. One test reads the real machine and
 *           |  finds this very process.
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import {
  ioSupport,
  parseCimJson,
  parseProcIo,
  parseProcStat,
  parsePsLines,
  parsePsTime,
  parseStatm,
  snapshotProcesses,
  summarise,
  totals,
  treeOf,
} from '../sampler.mjs';

describe('reading each platform', () => {
  it('Windows: Win32_Process rows, with times in 100 ns, one process or many', () => {
    const row = {
      ProcessId: 4242,
      ParentProcessId: 100,
      Name: 'node.exe',
      CommandLine: null,
      KernelModeTime: 10_000_000, // 1 s
      UserModeTime: 25_000_000, // 2.5 s
      WorkingSetSize: 104_857_600,
      PrivatePageCount: 52_428_800,
      WriteTransferCount: 1234,
      ReadTransferCount: 99,
    };
    const [p] = parseCimJson(JSON.stringify(row));
    expect(p).toMatchObject({
      pid: 4242,
      ppid: 100,
      name: 'node.exe',
      cpuSeconds: 3.5,
      rssBytes: 104_857_600,
      privateBytes: 52_428_800,
      writeBytes: 1234,
    });
    expect(parseCimJson(JSON.stringify([row, { ...row, ProcessId: 4243 }]))).toHaveLength(2);
    expect(parseCimJson('')).toEqual([]);
  });

  it('Linux: /proc/<pid>/stat, whose name may hold spaces and brackets', () => {
    const line =
      '812 (my (odd) name) S 1 812 812 0 -1 4194560 100 0 0 0 150 50 0 0 20 0 3 0 12345 1000000 500 18446744073709551615';
    expect(parseProcStat(line, 100)).toEqual({ pid: 812, name: 'my (odd) name', ppid: 1, cpuSeconds: 2 });
    expect(parseProcStat('garbage')).toBeNull();
  });

  it('Linux: /proc/<pid>/io and statm', () => {
    expect(
      parseProcIo('rchar: 1\nwchar: 2\nread_bytes: 4096\nwrite_bytes: 8192\ncancelled_write_bytes: 0'),
    ).toEqual({ readBytes: 4096, writeBytes: 8192 });
    expect(parseStatm('1000 250 50 10 0 100 0', 4096)).toEqual({
      rssBytes: 250 * 4096,
      privateBytes: 200 * 4096,
    });
  });

  it('macOS: ps time in every shape it prints', () => {
    expect(parsePsTime('0:12.34')).toBeCloseTo(12.34);
    expect(parsePsTime('1:02:03')).toBe(3723);
    expect(parsePsTime('2-03:04:05')).toBe(2 * 86400 + 3 * 3600 + 4 * 60 + 5);
    expect(parsePsTime('45')).toBe(45);
    expect(parsePsTime('not a time')).toBeNull();
  });

  it('macOS: ps lines', () => {
    const [p, q] = parsePsLines(
      ' 501   1  20480  0:01.50 /usr/bin/node server.js --port 1\n 502 501   1024  0:00.01 sleep 5\n',
    );
    expect(p).toMatchObject({
      pid: 501,
      ppid: 1,
      name: 'node',
      cpuSeconds: 1.5,
      rssBytes: 20480 * 1024,
      writeBytes: null,
    });
    expect(q).toMatchObject({ pid: 502, ppid: 501, name: 'sleep' });
  });

  it('says what it can tell about writes on this machine', () => {
    const io = ioSupport();
    expect(typeof io.available).toBe('boolean');
    if (process.platform === 'darwin') expect(io.available).toBe(false);
  });
});

const proc = (pid, ppid, name, cpuSeconds, rssBytes, writeBytes = 0) => ({
  pid,
  ppid,
  name,
  cmd: '',
  cpuSeconds,
  rssBytes,
  privateBytes: null,
  writeBytes,
  readBytes: 0,
});
const snapshot = (...procs) => ({ at: 0, procs: new Map(procs.map((p) => [p.pid, p])) });

describe('trees', () => {
  it('is a process and everything it started, and leaves out the launchers in front of it', () => {
    const snap = snapshot(
      proc(1, 0, 'explorer.exe', 0, 0),
      proc(10, 1, 'cmd.exe', 0.1, 1000), // launcher
      proc(11, 10, 'node.exe', 1, 5000), // the service
      proc(12, 11, 'esbuild.exe', 0.5, 3000), // its child
      proc(20, 1, 'node.exe', 9, 9000), // someone else's
    );
    expect(treeOf(snap, 10).map((p) => p.pid)).toEqual([11, 12]);
    expect(treeOf(snap, 99)).toEqual([]);
  });

  it('survives a loop in the parent links', () => {
    const snap = snapshot(proc(1, 2, 'a', 0, 0), proc(2, 1, 'b', 0, 0));
    expect(treeOf(snap, 1)).toHaveLength(2);
  });
});

/** A series of snapshots of one group, `step` seconds apart. */
function series(group, steps) {
  return steps.map(([at, procs]) => ({ at: at * 1000, groups: { [group]: totals(procs) } }));
}

describe('working out CPU, memory and writes', () => {
  it('CPU % is CPU time over wall time: 3 s of CPU in 60 s is 5%', () => {
    const s = summarise(
      series('core', [
        [0, [proc(1, 0, 'node', 10, 100 * 1048576, 0)]],
        [30, [proc(1, 0, 'node', 11, 120 * 1048576, 1000)]],
        [60, [proc(1, 0, 'node', 13, 110 * 1048576, 5000)]],
      ]),
      'core',
    );
    expect(s.cpuPercent).toBe(5);
    expect(s.peakCpuPercent).toBeCloseTo((2 / 30) * 100, 1);
    expect(s.rssBytes).toBe(110 * 1048576);
    expect(s.peakRssBytes).toBe(120 * 1048576);
    expect(s.writeBytes).toBe(5000);
    expect(s.windowSeconds).toBe(60);
  });

  it('counts a process that started during the window for all it used, and one that ended for what it did', () => {
    const s = summarise(
      series('svc', [
        [0, [proc(1, 0, 'a', 10, 1), proc(2, 0, 'b', 5, 1)]],
        [30, [proc(1, 0, 'a', 11, 1), proc(3, 0, 'c', 2, 1)]], // b ended; c is new
        [60, [proc(1, 0, 'a', 12, 1), proc(3, 0, 'c', 3, 1)]],
      ]),
      'svc',
    );
    // a: 1 + 1, c: 2 + 1 (all it used), b: nothing after its last sample
    expect(s.cpuPercent).toBeCloseTo(((2 + 3) / 60) * 100, 1);
  });

  it('writes are null where the platform has no counter', () => {
    const noIo = (p) => ({ ...p, writeBytes: null });
    const s = summarise(
      series('x', [
        [0, [noIo(proc(1, 0, 'a', 0, 1))]],
        [10, [noIo(proc(1, 0, 'a', 1, 1))]],
      ]),
      'x',
    );
    expect(s.writeBytes).toBeNull();
    expect(s.cpuPercent).toBe(10);
  });

  it('says nothing for a group that was never seen, or seen once', () => {
    expect(summarise([], 'nothing').cpuPercent).toBeNull();
    expect(summarise(series('one', [[0, [proc(1, 0, 'a', 0, 1)]]]), 'one').cpuPercent).toBeNull();
  });
});

describe('the real machine', () => {
  it('finds this very process, with a plausible size and some CPU time', async () => {
    const snap = await snapshotProcesses();
    const me = snap.procs.get(process.pid);
    expect(me).toBeDefined();
    expect(me.rssBytes).toBeGreaterThan(20 * 1048576);
    expect(me.cpuSeconds).toBeGreaterThan(0);
    // The process that started the test run is its parent, one way or another.
    expect(treeOf(snap, process.pid).map((p) => p.pid)).toContain(process.pid);
  }, 60_000);
});
