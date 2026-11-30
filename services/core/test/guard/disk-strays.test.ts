/**
 * ------------------------------------------------------------------
 *  Title    |  Tests: the disk lines and stray processes
 *  Ref      |  0.2.0 row C2 (guard/disk.ts, guard/strays.ts)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Disk lines with a fake statfs: warn once per episode,
 *           |  pause and resume with their margins, the drive named.
 *           |  Strays with a fake process table and a fake kill:
 *           |  detection, Stop only for processes Ancile started,
 *           |  nothing else touched.
 *  How      |  No real process is read, signalled or stopped.
 * ------------------------------------------------------------------
 */

import { diskLevel, diskLines, GB } from '@nvx/contracts';
import { describe, expect, it, vi } from 'vitest';
import { DiskGuard } from '../../src/guard/disk';
import {
  OWNER_END_GRACE_MS,
  OwnedProcesses,
  type ProcRow,
  parseCim,
  parsePs,
  StrayWatcher,
  type TrackableChild,
} from '../../src/guard/strays';
import type { StatFs } from '../../src/system/disk';

describe('disk lines', () => {
  const lines = diskLines();
  it('warns below 5 GB (ends above 6), pauses below 2 GB (ends above 2.5)', () => {
    expect(diskLevel(4.9 * GB, lines, 'ok')).toBe('warn');
    expect(diskLevel(5.5 * GB, lines, 'warn')).toBe('warn');
    expect(diskLevel(6.1 * GB, lines, 'warn')).toBe('ok');
    expect(diskLevel(1.9 * GB, lines, 'warn')).toBe('paused');
    expect(diskLevel(2.3 * GB, lines, 'paused')).toBe('paused');
    expect(diskLevel(2.6 * GB, lines, 'paused')).toBe('warn');
  });

  it('measures the data folder and the database folder with statfs and names the drive', async () => {
    const free: Record<string, number> = { 'C:\\ancile\\data': 4 * GB, 'D:\\pg': 50 * GB };
    const statfs: StatFs = async (p) => {
      const key = Object.keys(free).find((k) => p.toLowerCase().startsWith(k.toLowerCase()));
      if (!key) throw Object.assign(new Error('nope'), { code: 'ENOENT' });
      return { bavail: Math.floor((free[key] as number) / 4096), bsize: 4096 };
    };
    const g = new DiskGuard({
      folders: () => [
        { holds: 'Your data', path: 'C:\\ancile\\data' },
        { holds: 'The database', path: 'D:\\pg' },
      ],
      statfs,
      platform: 'win32',
    });
    await g.sample();
    const snap = g.snapshot;
    expect(snap.level).toBe('warn');
    expect(snap.disks.map((d) => [d.drive, d.level])).toEqual([
      ['C:', 'warn'],
      ['D:', 'ok'],
    ]);
  });

  it('warns once per episode: a reading that hovers between 5 and 6 GB does not warn again', async () => {
    let free = 8 * GB;
    const episodes: boolean[] = [];
    const g = new DiskGuard({
      folders: () => [{ holds: 'Your data', path: '/data' }],
      space: async () => ({ free, drive: '/data' }),
      onChange: (_l, _was, start) => episodes.push(start),
    });
    for (const f of [8, 4.5, 5.4, 4.8, 5.9, 4.9, 6.5, 4]) {
      free = f * GB;
      await g.sample();
    }
    // 8 -> 4.5 (warn, starts) ... stays warn through 5.9 ... 6.5 ends ... 4 starts again
    expect(episodes).toEqual([true, false, true]);
  });

  it('a failed reading says Unknown, logs once and changes nothing', async () => {
    const g = new DiskGuard({
      folders: () => [{ holds: 'Your data', path: '/data' }],
      space: async () => {
        throw new Error('statfs missing');
      },
    });
    await g.sample();
    expect(g.snapshot.disks[0]?.level).toBe('unknown');
    expect(g.current).toBe('ok');
  });
});

/* ---- strays ----------------------------------------------------------------------- */

function child(pid: number): TrackableChild & { exit(): void } {
  const cbs: (() => void)[] = [];
  const c = {
    pid,
    exitCode: null as number | null,
    on(_e: 'exit', cb: () => void) {
      cbs.push(cb);
    },
    exit() {
      c.exitCode = 0;
      for (const cb of cbs) cb();
    },
  };
  return c;
}

function rig(table: () => ProcRow[], platform: NodeJS.Platform = 'linux') {
  const clock = { t: 1_000_000 };
  const owned = new OwnedProcesses({
    now: () => clock.t,
    platform,
    writeOom: async () => undefined,
  });
  const killed: number[] = [];
  const busy = { v: false };
  const w = new StrayWatcher({
    owned,
    readTable: async () => table(),
    busy: () => busy.v,
    kill: (pid) => void killed.push(pid),
    now: () => clock.t,
    platform,
  });
  return { clock, owned, w, killed, busy };
}

describe('stray processes', () => {
  it('a process still running 15 s after its owner ended is a stray, with its descendants, by program name', async () => {
    const table: ProcRow[] = [
      { pid: 100, ppid: 1, name: 'codex', cpuSeconds: 1 },
      { pid: 101, ppid: 100, name: 'node', cpuSeconds: 1 },
      { pid: 555, ppid: 1, name: 'someone-elses', cpuSeconds: 900 },
    ];
    const r = rig(() => table);
    r.owned.track(child(100), { name: 'codex', owner: 'acp:thr_1', ownerLabel: 'Codex session' });
    r.owned.endOwner('acp:thr_1');
    expect(await r.w.scan()).toEqual([]); // inside the grace
    r.clock.t += OWNER_END_GRACE_MS + 1;
    const strays = await r.w.scan();
    expect(strays.map((s) => [s.name, s.reason])).toEqual([
      ['codex', 'owner_ended'],
      ['node', 'owner_ended'],
    ]);
    // a process that is not Ancile's is never listed
    expect(strays.some((s) => s.pid === 555)).toBe(false);
  });

  it('a process whose owner is still running is never a stray', async () => {
    const r = rig(() => []);
    r.owned.track(child(100), { name: 'codex', owner: 'acp:thr_1', ownerLabel: 'Codex session' });
    r.clock.t += 10 * 60_000;
    expect(await r.w.scan()).toEqual([]);
  });

  it('a process that exited by itself is forgotten', async () => {
    const r = rig(() => []);
    const c = child(100);
    r.owned.track(c, { name: 'codex', owner: 'acp:thr_1', ownerLabel: 'Codex session' });
    r.owned.endOwner('acp:thr_1');
    c.exit();
    r.clock.t += OWNER_END_GRACE_MS + 1;
    expect(await r.w.scan()).toEqual([]);
  });

  it('Stop stops only strays Ancile started, children first, and refuses anything else', async () => {
    const table: ProcRow[] = [
      { pid: 100, ppid: 1, name: 'codex', cpuSeconds: 1 },
      { pid: 101, ppid: 100, name: 'node', cpuSeconds: 1 },
      { pid: 555, ppid: 1, name: 'game', cpuSeconds: 9000 },
    ];
    const r = rig(() => table);
    r.owned.track(child(100), { name: 'codex', owner: 'acp:thr_1', ownerLabel: 'Codex session' });
    r.owned.endOwner('acp:thr_1');
    r.clock.t += OWNER_END_GRACE_MS + 1;
    await r.w.scan();
    // an id for a process that was never ours, and one that is made up
    const out = await r.w.stop(['stray_100', 'stray_101', 'stray_555', 'rm -rf']);
    expect(out.stopped).toBe(2);
    expect(r.killed).toEqual([101, 100]);
    expect(out.refused.sort()).toEqual(['rm -rf', 'stray_555']);
    expect(r.killed).not.toContain(555);
  });

  it('a pid reused by another program after the scan is refused (the table is read again)', async () => {
    let table: ProcRow[] = [
      { pid: 100, ppid: 1, name: 'codex', cpuSeconds: 1 },
      { pid: 101, ppid: 100, name: 'node', cpuSeconds: 1 },
    ];
    const r = rig(() => table);
    r.owned.track(child(100), { name: 'codex', owner: 'acp:thr_1', ownerLabel: 'Codex session' });
    r.owned.endOwner('acp:thr_1');
    r.clock.t += OWNER_END_GRACE_MS + 1;
    await r.w.scan();
    // 101 died and its number now belongs to something unrelated under another parent
    table = [
      { pid: 100, ppid: 1, name: 'codex', cpuSeconds: 1 },
      { pid: 101, ppid: 7, name: 'unrelated', cpuSeconds: 1 },
    ];
    const out = await r.w.stop();
    expect(r.killed).toEqual([100]);
    expect(out.refused).toEqual(['stray_101']);
  });

  it('on Windows an older process whose dead parent had our number is never ours, listed or stopped', async () => {
    // Windows keeps a dead parent's id; pid 100 once belonged to whatever started explorer, long before codex.
    const table: ProcRow[] = [
      { pid: 100, ppid: 4, name: 'codex', cpuSeconds: 1, started: 5_000 },
      { pid: 101, ppid: 100, name: 'node', cpuSeconds: 1, started: 6_000 },
      { pid: 200, ppid: 100, name: 'explorer', cpuSeconds: 50, started: 1_000 },
      { pid: 201, ppid: 200, name: 'notepad', cpuSeconds: 1, started: 7_000 },
      { pid: 300, ppid: 100, name: 'unknown-start', cpuSeconds: 1, started: null },
    ];
    const r = rig(() => table, 'win32');
    r.owned.track(child(100), { name: 'codex', owner: 'acp:thr_1', ownerLabel: 'Codex session' });
    r.owned.endOwner('acp:thr_1');
    r.clock.t += OWNER_END_GRACE_MS + 1;
    const strays = await r.w.scan();
    expect(strays.map((s) => s.pid)).toEqual([100, 101]);
    const out = await r.w.stop(['stray_100', 'stray_101', 'stray_200', 'stray_201', 'stray_300']);
    expect(r.killed).toEqual([101, 100]);
    expect(out.refused.sort()).toEqual(['stray_200', 'stray_201', 'stray_300']);
  });

  it('idle burn: more than half a CPU for a minute while nothing in Ancile works', async () => {
    let cpu = 10;
    const r = rig(() => [
      { pid: 100, ppid: 1, name: 'codex', cpuSeconds: 1 },
      { pid: 101, ppid: 100, name: 'esbuild', cpuSeconds: cpu },
    ]);
    r.owned.track(child(100), { name: 'codex', owner: 'acp:thr_1', ownerLabel: 'Codex session' });
    expect(await r.w.scan()).toEqual([]); // first read: the start of the window
    r.clock.t += 60_000;
    cpu += 45; // 0.75 of a CPU
    const strays = await r.w.scan();
    expect(strays).toHaveLength(1);
    expect(strays[0]).toMatchObject({ name: 'esbuild', reason: 'idle_burn', cpu_percent: 75 });
  });

  it('no idle burn while something in Ancile is working, or under half a CPU', async () => {
    let cpu = 10;
    const r = rig(() => [{ pid: 100, ppid: 1, name: 'codex', cpuSeconds: cpu }]);
    r.owned.track(child(100), { name: 'codex', owner: 'acp:thr_1', ownerLabel: 'Codex session' });
    r.busy.v = true;
    await r.w.scan();
    r.clock.t += 60_000;
    cpu += 59;
    expect(await r.w.scan()).toEqual([]);
    r.busy.v = false;
    await r.w.scan();
    r.clock.t += 60_000;
    cpu += 20; // a third of a CPU
    expect(await r.w.scan()).toEqual([]);
  });

  it('on Windows the table is read at most once a minute, and only while something may be burning', async () => {
    const read = vi.fn(async (): Promise<ProcRow[]> => []);
    const clock = { t: 1_000_000 };
    const owned = new OwnedProcesses({ now: () => clock.t, platform: 'win32' });
    owned.track(child(100), { name: 'codex', owner: 'acp:thr_1', ownerLabel: 'Codex session' });
    let suspect = false;
    const w = new StrayWatcher({
      owned,
      readTable: read,
      busy: () => false,
      cpuSuspect: () => suspect,
      now: () => clock.t,
      platform: 'win32',
    });
    await w.scan();
    expect(read).not.toHaveBeenCalled(); // nothing suspected: no process-table read at all
    suspect = true;
    await w.scan();
    clock.t += 20_000;
    await w.scan();
    clock.t += 20_000;
    await w.scan();
    expect(read).toHaveBeenCalledTimes(1); // once, whatever the scan rate
    clock.t += 60_000;
    await w.scan();
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('on Linux a tool command is given oom_score_adj 500, and only there', () => {
    const writeOom = vi.fn(async () => undefined);
    const linux = new OwnedProcesses({ platform: 'linux', writeOom });
    linux.track(child(42), { name: 'bash', owner: 'acp:t', ownerLabel: 'A tool command', oomAdj: 500 });
    expect(writeOom).toHaveBeenCalledWith(42, 500);
    const win = new OwnedProcesses({ platform: 'win32', writeOom });
    win.track(child(43), { name: 'bash', owner: 'acp:t', ownerLabel: 'A tool command', oomAdj: 500 });
    expect(writeOom).toHaveBeenCalledTimes(1);
  });
});

describe('reading the process table', () => {
  it('parses ps output: pid, ppid, cputime and the program name only', () => {
    const rows = parsePs(' 100     1 00:01:05 /usr/bin/node\n 101   100 1-02:00:00.50 codex\nbad line\n');
    expect(rows).toEqual([
      { pid: 100, ppid: 1, cpuSeconds: 65, name: 'node' },
      { pid: 101, ppid: 100, cpuSeconds: 93600.5, name: 'codex' },
    ]);
  });

  it('parses the Windows CIM listing and never asks for a command line', () => {
    const rows = parseCim(
      JSON.stringify([
        {
          Name: 'node.exe',
          ProcessId: 10,
          ParentProcessId: 4,
          KernelModeTime: 10_000_000,
          UserModeTime: 20_000_000,
          Started: 116_444_736_000_000_000 + 15_000_000, // FILETIME of 1970-01-01 00:00:01.5 UTC
        },
        { Name: 'System Idle Process', ProcessId: 0, ParentProcessId: 0, Started: null },
      ]),
    );
    expect(rows).toEqual([
      { pid: 10, ppid: 4, name: 'node', cpuSeconds: 3, started: 1_500 },
      { pid: 0, ppid: 0, name: 'System Idle Process', cpuSeconds: null, started: null },
    ]);
    expect(parseCim('not json')).toEqual([]);
  });
});
