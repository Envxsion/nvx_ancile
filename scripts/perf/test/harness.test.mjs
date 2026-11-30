/**
 * ------------------------------------------------------------------
 *  Title    |  The rest figures, the printed report, options, ports
 *  Ref      |  EF1 §1, §2 · docs/testing.md (Efficiency budgets)
 *  ID       |  scripts/perf
 * ------------------------------------------------------------------
 *  Purpose  |  The rest figures are worked out right (a log line is
 *           |  not a disk write, Postgres' memory is what it owns),
 *           |  the options are read as written, the ports stay clear
 *           |  of every stack and of the gallery, and the table and
 *           |  the Markdown name the timers by site and the N+1 by
 *           |  route.
 * ------------------------------------------------------------------
 */

import { createServer } from 'node:net';
import { describe, expect, it } from 'vitest';
import { parseArgs } from '../args.mjs';
import { evaluateBudgets, loadBudgets } from '../metrics.mjs';
import { pickPorts, portIsFree, RESERVED } from '../ports.mjs';
import { renderMarkdown, renderTable } from '../render.mjs';
import { buildDatabase, buildProcesses, buildTimers, totals } from '../rest.mjs';
import { makeReport, timer } from './reports.mjs';

describe('the rest figures', () => {
  const MB = 1048576;
  const proc = (pid, cpu, rss, writes, priv = null) => ({
    pid,
    ppid: 0,
    name: 'p',
    cmd: '',
    cpuSeconds: cpu,
    rssBytes: rss,
    privateBytes: priv,
    writeBytes: writes,
    readBytes: 0,
  });
  const at = (sec, groups) => ({ at: sec * 1000, groups });
  const g = (procs) => totals0(procs);
  // The sampler's own totals() under another name, to build a series by hand.
  const totals0 = (procs) => ({
    pids: procs.map((p) => p.pid),
    cpuSeconds: 0,
    rssBytes: procs.reduce((n, p) => n + p.rssBytes, 0),
    privateBytes: procs.every((p) => p.privateBytes !== null)
      ? procs.reduce((n, p) => n + p.privateBytes, 0)
      : null,
    writeBytes: procs.reduce((n, p) => n + p.writeBytes, 0),
    readBytes: 0,
    perProcess: procs.map((p) => ({
      pid: p.pid,
      name: p.name,
      cpuSeconds: p.cpuSeconds,
      rssBytes: p.rssBytes,
      writeBytes: p.writeBytes,
    })),
  });
  const series = [
    at(0, {
      core: g([proc(1, 0, 200 * MB, 100_000)]),
      postgres: g([proc(2, 0, 400 * MB, 0, 100 * MB), proc(3, 0, 400 * MB, 0, 50 * MB)]),
    }),
    at(60, {
      core: g([proc(1, 0.3, 210 * MB, 100_000 + 6000)]),
      postgres: g([proc(2, 0.6, 400 * MB, 20_000, 100 * MB), proc(3, 0.6, 400 * MB, 30_000, 50 * MB)]),
    }),
  ];

  it('a log line is not a disk write where pipes count as writes, and is one where they do not', () => {
    const windows = buildProcesses({
      series,
      io: { available: true, pipesIncluded: true },
      logBytes: { core: 6000 },
    });
    expect(windows.core).toMatchObject({ writeBytes: 6000, logBytes: 6000, writeBytesNet: 0 });
    const linux = buildProcesses({
      series,
      io: { available: true, pipesIncluded: false },
      logBytes: { core: 6000 },
    });
    expect(linux.core.writeBytesNet).toBe(6000);
  });

  it('writes are null when the platform has no counter', () => {
    const p = buildProcesses({ series, io: { available: false, pipesIncluded: false }, logBytes: {} });
    expect(p.core.writeBytesNet).toBeNull();
    expect(totals(p).totalWriteBytes).toBeNull();
  });

  it('Postgres memory is what its processes own, not their shared buffers counted again', () => {
    const p = buildProcesses({ series, io: { available: true, pipesIncluded: false }, logBytes: {} });
    expect(p.postgres.memoryMB).toBe(150);
    expect(p.postgres.residentMB).toBe(800);
    expect(p.core.memoryMB).toBe(205);
    expect(p.postgres.cpuPercent).toBeCloseTo(2, 1);
  });

  it('totals count the product, not the dev server', () => {
    const t = totals({
      core: { memoryMB: 200, writeBytesNet: 10, product: true },
      cockpitDevServer: { memoryMB: 999, writeBytesNet: 99, product: false },
      cockpitRenderer: { memoryMB: 300, writeBytesNet: 5, product: true },
    });
    expect(t.totalMemoryMB).toBe(500);
    expect(t.totalWriteBytes).toBe(15);
  });

  it('timers carry a key and the database work is per minute', () => {
    const raw = { windowMs: 60_000, timers: [timer('src/a.ts:1:2 in f', 5000)] };
    const t = buildTimers(raw);
    expect(t).toMatchObject({ available: true, found: 1, tooFast: 1 });
    expect(t.list[0].key).toBe('interval|src/a.ts in f');
    expect(buildTimers(null).available).toBe(false);
    expect(buildDatabase({ statements: 30, writes: 10, dbMs: 4, top: [] }, 30)).toMatchObject({
      statementsPerMinute: 60,
      writesPerMinute: 20,
    });
  });
});

describe('the printed report', () => {
  const budgets = loadBudgets();
  const report = makeReport((r) => {
    r.queries.n1 = [
      {
        id: 'notebooks',
        path: '/notebooks',
        small: 4,
        large: 13,
        more: 9,
        repeated: { calls: 12, query: 'select * from owners where id = $1' },
      },
    ];
    r.timers.list.push(timer('src/state/prefs.ts:196:11 in tick', 16, { kind: 'raf' }));
  });
  const rows = evaluateBudgets(report, budgets);

  it('the table names the timers by site and the N+1 by route', () => {
    const text = renderTable(report, rows);
    expect(text).toMatch(/OVER .*interval .*src\/health\/useHealth\.ts:41:5 in poll/);
    expect(text).toMatch(/16 ms .*raf .*prefs\.ts/);
    expect(text).toMatch(/N\+1: \/notebooks 4 to 13 statements/);
    expect(text).toMatch(/Absolute budgets: \d+ met, \d+ over/);
  });

  it('the Markdown is something to read before a release', () => {
    const md = renderMarkdown(report, rows);
    expect(md).toMatch(/^# NVX Ancile performance report/);
    expect(md).toMatch(/## Absolute budgets/);
    expect(md).toMatch(/`src\/health\/useHealth\.ts:41:5 in poll`/);
    expect(md).toMatch(/## Database statements per route/);
  });
});

describe('options', () => {
  it('reads --name value and --name=value', () => {
    expect(parseArgs(['--compare', 'old.json', '--duration=30', '--report'])).toMatchObject({
      compare: 'old.json',
      duration: 30,
      report: true,
    });
    expect(parseArgs(['--skip=queries,startup']).skip).toEqual(new Set(['queries', 'startup']));
    expect(parseArgs(['--compare=old.json', '--current', 'now.json'])).toMatchObject({
      compare: 'old.json',
      current: 'now.json',
    });
  });

  it('stops on an option it does not know', () => {
    expect(() => parseArgs(['--fast'])).toThrow(/Unknown option --fast/);
  });
});

describe('ports', () => {
  it('stays above 7900, avoids 7911 and every stack port, and skips one that is taken', async () => {
    // Hold the first free port from 7940 up, then ask from there: the held one must not come back.
    const [held] = await pickPorts(1, 7940);
    const taken = createServer();
    await new Promise((resolve) => taken.listen(held, '127.0.0.1', resolve));
    try {
      const ports = await pickPorts(3, held);
      expect(ports.every((p) => p > 7900)).toBe(true);
      expect(ports).not.toContain(7911);
      expect(ports).not.toContain(held);
      expect(ports.some((p) => RESERVED.has(p))).toBe(false);
      expect(await portIsFree(held)).toBe(false);
    } finally {
      taken.close();
    }
    // Starting the search at the gallery's port skips it and the reserved ones around it.
    const near = await pickPorts(3, 7909);
    expect(near).not.toContain(7911);
    expect(near).not.toContain(7912);
  });
});
