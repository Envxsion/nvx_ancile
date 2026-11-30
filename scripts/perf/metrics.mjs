/**
 * ------------------------------------------------------------------
 *  Title    |  Metrics and budgets
 *  Ref      |  EF1 §1, §2 · docs/testing.md (Efficiency budgets)
 *  ID       |  scripts/perf
 * ------------------------------------------------------------------
 *  Purpose  |  One list of the numbers in a report, each with an id
 *           |  and a unit, so the same list serves the table, the
 *           |  absolute budgets and the comparison with an earlier
 *           |  report.
 *  How      |  flatten(report) walks a report and answers
 *           |  { id, label, value, unit } for every number a budget
 *           |  or a regression could be about. Lower is better for
 *           |  every one of them. evaluateBudgets() sets them against
 *           |  budgets.json.
 * ------------------------------------------------------------------
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const BUDGETS_FILE = join(dirname(fileURLToPath(import.meta.url)), 'budgets.json');

export const loadBudgets = (file = BUDGETS_FILE) => JSON.parse(readFileSync(file, 'utf8'));

const PROCESS_LABELS = {
  core: 'Core',
  knowledge: 'Knowledge',
  postgres: 'Postgres',
  cockpitDevServer: 'Cockpit dev server',
  cockpitRenderer: 'Cockpit renderer',
};

/** The numbers of a report, one per id. Missing parts of a report (a skipped measurement) simply have none. */
export function flatten(report) {
  const out = [];
  const add = (id, label, value, unit) => {
    if (typeof value === 'number' && Number.isFinite(value)) out.push({ id, label, value, unit });
  };
  const rest = report.rest;
  if (rest) {
    for (const [key, name] of Object.entries(PROCESS_LABELS)) {
      const p = rest.processes?.[key];
      if (!p) continue;
      add(`rest.cpu.${key}`, `${name} CPU at rest`, p.cpuPercent, 'percent');
      add(`memory.${key}`, `${name} memory`, p.memoryMB, 'MB');
      add(`rest.writes.${key}`, `${name} bytes written at rest`, p.writeBytesNet, 'bytes');
    }
    add(
      'rest.cpu.cockpitMainThread',
      'Cockpit main thread at rest',
      rest.cockpit?.mainThreadCpuPercent,
      'percent',
    );
    add('rest.cpu.gpu', 'GPU process at rest', rest.cockpit?.gpuCpuPercent, 'percent');
    add('memory.total', 'Total memory', rest.totalMemoryMB, 'MB');
    add('rest.writes.total', 'Bytes written at rest (all processes)', rest.totalWriteBytes, 'bytes');
    add(
      'rest.db.statements',
      'Database statements at rest, per minute',
      rest.database?.statementsPerMinute,
      'count',
    );
    add('rest.db.writes', 'Database writes at rest, per minute', rest.database?.writesPerMinute, 'count');
  }
  if (report.timers)
    add('rest.timers.tooFast', 'Timers firing more than once a minute', report.timers.tooFast, 'count');
  const start = report.startup;
  if (start) {
    // The budget is about the window a person gets, which is the built Cockpit; the dev server is kept beside it.
    const main = start.built ?? start.dev;
    add('startup.cold', 'Usable window, cold', main?.cold?.usableMs, 'ms');
    add('startup.warm', 'Usable window, warm', main?.warm?.usableMs, 'ms');
    if (start.built) {
      add('startup.dev.cold', 'Usable window, cold (dev server)', start.dev?.cold?.usableMs, 'ms');
      add('startup.dev.warm', 'Usable window, warm (dev server)', start.dev?.warm?.usableMs, 'ms');
    }
  }
  // Motion intents (D11, DX4; motion.mjs): the worst of Day and Night, Balanced and Beautiful, per intent.
  const intents = report.motion?.intents;
  if (intents)
    for (const [name, by] of Object.entries(intents)) {
      const runs = Object.values(by ?? {});
      if (!runs.length) continue;
      const label = name[0].toUpperCase() + name.slice(1);
      add(
        `motion.${name}.slowFramePct`,
        `${label}: slow frames while it plays`,
        Math.max(...runs.map((r) => r.slowFramePct)),
        'percent',
      );
      add(
        `motion.${name}.mainMsPerFrame`,
        `${label}: main thread per frame`,
        Math.max(...runs.map((r) => r.mainMsPerFrame)),
        'ms',
      );
    }
  const q = report.queries;
  if (q) {
    for (const r of q.routes ?? [])
      add(
        `queries.route.${r.id}`,
        `Statements for ${r.path}`,
        r.large?.statements ?? r.small?.statements,
        'count',
      );
    add('queries.n1', 'Routes that grow with the data', q.n1?.length, 'count');
  }
  return out;
}

const matches = (pattern, id) =>
  pattern.endsWith('.*') ? id.startsWith(pattern.slice(0, -1)) : pattern === id;

/**
 * Every budget in budgets.json set against a report. A budget with a `*` gives one row per metric it covers.
 * status: pass, fail, or n/a (not measured here, with the reason).
 */
export function evaluateBudgets(report, budgets = loadBudgets()) {
  const metrics = flatten(report);
  const rows = [];
  for (const b of budgets.absolute) {
    if (b.measured === false) {
      rows.push({
        id: b.id,
        label: b.label,
        unit: b.unit,
        max: b.max,
        value: null,
        status: 'n/a',
        note: b.why ?? 'Not measured here.',
      });
      continue;
    }
    const hits = metrics.filter((m) => matches(b.id, m.id));
    if (!hits.length) {
      rows.push({
        id: b.id,
        label: b.label,
        unit: b.unit,
        max: b.max,
        value: null,
        status: 'n/a',
        note: 'Not measured in this run.',
      });
      continue;
    }
    for (const m of hits)
      rows.push({
        id: m.id,
        label: b.id.endsWith('.*') ? m.label : b.label,
        unit: m.unit,
        max: b.max,
        value: m.value,
        status: m.value <= b.max ? 'pass' : 'fail',
        note: null,
      });
  }
  return rows;
}
