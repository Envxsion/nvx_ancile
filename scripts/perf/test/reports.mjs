/**
 * ------------------------------------------------------------------
 *  Title    |  A report to test with
 *  Ref      |  EF1 §2 · docs/testing.md (Efficiency budgets)
 *  ID       |  scripts/perf
 * ------------------------------------------------------------------
 *  Purpose  |  A small, believable perf-report.json for the tests of
 *           |  the comparison, the budgets and the rendering, with a
 *           |  hook to change what a test is about.
 * ------------------------------------------------------------------
 */

const proc = (cpu, mem, writes = 0) => ({
  cpuPercent: cpu,
  peakCpuPercent: cpu * 2,
  memoryMB: mem,
  peakMemoryMB: mem + 10,
  residentMB: mem,
  writeBytes: writes,
  logBytes: 0,
  writeBytesNet: writes,
  processes: 1,
  product: true,
});

/** A timer as the page's counter reports it, with the key the harness gives it. */
export const timer = (site, periodMs, over = {}) => ({
  kind: 'interval',
  site,
  via: null,
  stack: [site],
  delayMs: periodMs,
  scheduled: 1,
  fired: Math.floor(60_000 / periodMs),
  perMinute: 60_000 / periodMs,
  periodMs,
  repeating: true,
  tooFast: periodMs < 60_000,
  active: true,
  key: `interval|${site.replace(/:\d+:\d+/, '')}`,
  ...over,
});

/** A report; `edit` changes it in place before it is returned. */
export function makeReport(edit = () => {}) {
  const r = {
    schema: 1,
    tool: 'pnpm perf',
    version: '0.1.2',
    generatedAt: '2026-10-26T10:00:00.000Z',
    label: null,
    host: {
      platform: 'linux',
      arch: 'x64',
      release: '6',
      cpuModel: 'Test CPU',
      cores: 4,
      memoryGB: 16,
      node: 'v22',
      runner: 'ci',
      power: 'mains (no battery)',
    },
    git: { commit: 'abc1234', branch: 'main' },
    fixture: { small: { notebooks: 3 }, large: { notebooks: 9 } },
    rest: {
      seconds: 60,
      processes: {
        core: proc(0.4, 200),
        knowledge: proc(0.3, 300),
        postgres: proc(0.5, 150, 40_000),
        cockpitDevServer: proc(0.2, 150),
        cockpitRenderer: proc(1.5, 300),
      },
      cockpit: { mainThreadCpuPercent: 0.8, gpuCpuPercent: null },
      totalMemoryMB: 950,
      totalWriteBytes: 40_000,
      database: { statementsPerMinute: 200, writesPerMinute: 100, top: [] },
      io: { available: true, source: '/proc', caveat: null },
    },
    timers: {
      available: true,
      windowMs: 60_000,
      found: 1,
      tooFast: 1,
      list: [timer('src/health/useHealth.ts:41:5 in poll', 15_000)],
    },
    startup: {
      dev: {
        cold: { usableMs: 3000, shellPaintMs: 2500, coreAnswerMs: 2800 },
        warm: { usableMs: 1500, shellPaintMs: 1200, coreAnswerMs: 1400 },
      },
    },
    queries: {
      source: 'pg_stat_statements',
      routes: [
        {
          id: 'notebooks',
          path: '/notebooks',
          small: { status: 200, statements: 4, ms: 10 },
          large: { status: 200, statements: 4, ms: 12 },
          top: [],
        },
        {
          id: 'threads',
          path: '/threads',
          small: { status: 200, statements: 20, ms: 10 },
          large: { status: 200, statements: 20, ms: 12 },
          top: [],
        },
      ],
      n1: [],
    },
    notes: [],
  };
  edit(r);
  return r;
}
