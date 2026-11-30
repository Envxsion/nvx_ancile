/**
 * ------------------------------------------------------------------
 *  Title    |  The rest window, as numbers
 *  Ref      |  EF1 §1 (Rest, Memory at rest), §2 · docs/testing.md
 *  ID       |  scripts/perf
 * ------------------------------------------------------------------
 *  Purpose  |  Turn what the sampler, the browser and the database
 *           |  counter saw during the rest window into the figures of
 *           |  the report: CPU % and memory per process, bytes written,
 *           |  database statements, and the timers by site.
 *  How      |  Pure functions over plain data, so tests can feed them a
 *           |  made-up window.
 * ------------------------------------------------------------------
 */

import { timerKey } from './compare.mjs';
import { summarise } from './sampler.mjs';

const MB = 1048576;
const r1 = (n) => (n === null || n === undefined ? null : Math.round(n * 10) / 10);

/** Sampler group name to report name, and whether the process is part of the product (counts in totals). */
const GROUPS = {
  core: { as: 'core', product: true, logged: true },
  knowledge: { as: 'knowledge', product: true, logged: true },
  postgres: { as: 'postgres', product: true, logged: false },
  cockpitDevServer: { as: 'cockpitDevServer', product: false, logged: true },
  renderer: { as: 'cockpitRenderer', product: true, logged: false },
  gpu: { as: 'chromiumGpu', product: false, logged: false },
  browser: { as: 'chromiumBrowser', product: false, logged: false },
  utility: { as: 'chromiumUtility', product: false, logged: false },
};

/**
 * @param {object} p
 * @param {ReturnType<import('./sampler.mjs').Sampler['stop']>} p.series
 * @param {{ pipesIncluded: boolean, available: boolean }} p.io  whether writes are counted, and whether pipes are in them
 * @param {Record<string, number>} p.logBytes  bytes each service printed during the window
 */
export function buildProcesses({ series, io, logBytes }) {
  const processes = {};
  for (const [group, meta] of Object.entries(GROUPS)) {
    const s = summarise(series, group);
    // No such process in this run (headless Chromium starts no GPU process): there is nothing to report.
    if (s.cpuPercent === null || !s.processes) continue;
    const log = meta.logged ? (logBytes[group] ?? 0) : 0;
    const raw = io.available ? s.writeBytes : null;
    processes[meta.as] = {
      cpuPercent: s.cpuPercent,
      peakCpuPercent: s.peakCpuPercent,
      // Postgres' backends share its buffers, so each one's resident size counts them again: its own memory is what is private.
      memoryMB: r1((group === 'postgres' ? (s.privateBytes ?? s.rssBytes) : s.rssBytes) / MB),
      peakMemoryMB: r1(s.peakRssBytes / MB),
      residentMB: r1(s.rssBytes / MB),
      // Memory that is this process's alone, when the OS says: Windows' private bytes (committed, so it can far
      // exceed the working set) or Linux's private resident pages. Unlike the working set it is not trimmed while
      // a process idles.
      privateMB: s.privateBytes === null ? null : r1(s.privateBytes / MB),
      writeBytes: raw,
      logBytes: meta.logged ? log : null,
      // Where pipes count as writes (Windows), what the service printed is taken off: a log line is not a disk write.
      writeBytesNet: raw === null ? null : io.pipesIncluded && meta.logged ? Math.max(0, raw - log) : raw,
      processes: s.processes,
      product: meta.product,
    };
  }
  return processes;
}

/** The sum of the numbers there are; null when there are none (the counter does not exist here). */
const sumKnown = (list, pick) => {
  const xs = list.map(pick).filter((x) => typeof x === 'number');
  return xs.length ? xs.reduce((n, x) => n + x, 0) : null;
};

/** Totals over the processes that are part of the product (the dev server and the test browser's helpers are not). */
export function totals(processes) {
  const product = Object.values(processes).filter((p) => p.product);
  const written = Object.entries(processes)
    .filter(([name]) => name !== 'cockpitDevServer')
    .map(([, p]) => p);
  return {
    totalMemoryMB: r1(product.reduce((n, p) => n + p.memoryMB, 0)),
    totalWriteBytes: sumKnown(written, (p) => p.writeBytesNet),
  };
}

/** The timer counter's report, as the report keeps it: every repeating timer with its key, fastest first. */
export function buildTimers(raw) {
  if (!raw)
    return {
      available: false,
      note: 'The timer counter was not on the page. The Cockpit dev server must start with VITE_ANCILE_PERF=1 (pnpm perf does that).',
      tooFast: null,
      list: [],
    };
  const list = raw.timers.map((t) => ({ ...t, key: timerKey(t) }));
  return {
    available: true,
    windowMs: raw.windowMs,
    found: list.length,
    tooFast: list.filter((t) => t.tooFast).length,
    list,
  };
}

/** Database work during the window, per minute. */
export function buildDatabase(read, seconds) {
  const perMinute = (n) => Math.round((n / seconds) * 60 * 10) / 10;
  return {
    seconds,
    statements: read.statements,
    writes: read.writes,
    statementsPerMinute: perMinute(read.statements),
    writesPerMinute: perMinute(read.writes),
    dbMs: read.dbMs,
    top: read.top,
  };
}
