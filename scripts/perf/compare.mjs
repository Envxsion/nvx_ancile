/**
 * ------------------------------------------------------------------
 *  Title    |  Compare two reports
 *  Ref      |  EF1 §2 (CI), §6 · docs/testing.md (Efficiency budgets)
 *  ID       |  scripts/perf
 * ------------------------------------------------------------------
 *  Purpose  |  Say whether a build got worse than the one before it:
 *           |  any number more than 10% worse, or a timer at rest
 *           |  that the earlier report did not have.
 *  How      |  compareReports(previous, current) takes two reports
 *           |  (perf-report.json files) and answers every change, and
 *           |  the ones that fail. A number fails when it is more than
 *           |  maxWorsePercent worse AND worse by more than the noise
 *           |  floor for its unit (budgets.json), so a CPU reading of
 *           |  0.20% going to 0.23% is not a regression. Lower is
 *           |  better for every number. A timer is the same timer when
 *           |  its kind, file and function match; the line number is
 *           |  ignored, because it moves with every edit.
 *  Note     |  Only timers that break the once-a-minute budget are
 *           |  compared; a slow timer appearing is listed, not failed.
 *           |  Reports from different machines are not comparable;
 *           |  the answer says so.
 * ------------------------------------------------------------------
 */

import { flatten, loadBudgets } from './metrics.mjs';

/**
 * `kind|file in function`, without the position: what makes two timers the same. The position moves with every
 * edit, and the name of a bundled dependency (`deps/chunk-D5XFRZEO.js`) with every re-optimisation.
 */
export const timerKey = (t) =>
  `${t.kind}|${String(t.site)
    .replace(/:\d+:\d+/, '')
    .replace(/chunk-[A-Za-z0-9_-]+\.js/, 'chunk-*.js')}`;

/** The timers of a report that break the budget, by key. */
export function budgetBreakingTimers(report) {
  const out = new Map();
  for (const t of report.timers?.list ?? []) if (t.tooFast) out.set(timerKey(t), t);
  return out;
}

export function compareReports(previous, current, budgets = loadBudgets()) {
  const maxWorse = budgets.relative?.maxWorsePercent ?? 10;
  const noise = budgets.noise ?? {};
  const problems = [];
  const notes = [];

  if (previous.schema !== current.schema)
    problems.push({
      kind: 'schema',
      message: `The reports are different versions (${previous.schema} and ${current.schema}); they cannot be compared.`,
    });
  const a = previous.host ?? {};
  const b = current.host ?? {};
  if (a.platform !== b.platform || a.cpuModel !== b.cpuModel || a.runner !== b.runner)
    notes.push(
      `The reports come from different machines (${a.platform ?? '?'} / ${a.cpuModel ?? '?'} and ${b.platform ?? '?'} / ${b.cpuModel ?? '?'}). Compare reports from the same runner.`,
    );

  const before = new Map(flatten(previous).map((m) => [m.id, m]));
  const changes = [];
  for (const m of flatten(current)) {
    const old = before.get(m.id);
    if (!old) continue;
    const delta = m.value - old.value;
    const percent =
      old.value === 0 ? (m.value === 0 ? 0 : Number.POSITIVE_INFINITY) : (delta / old.value) * 100;
    const floor = noise[m.unit] ?? 0;
    const worse = delta > floor && percent > maxWorse;
    changes.push({
      id: m.id,
      label: m.label,
      unit: m.unit,
      previous: old.value,
      current: m.value,
      delta,
      percent,
      status: worse ? 'worse' : delta < -floor && percent < -maxWorse ? 'better' : 'same',
    });
    if (worse)
      problems.push({
        kind: 'number',
        id: m.id,
        message: `${m.label}: ${fmt(old.value, m.unit)} to ${fmt(m.value, m.unit)} (${Number.isFinite(percent) ? `+${percent.toFixed(0)}%` : 'from nothing'}), more than ${maxWorse}% worse.`,
      });
  }

  const known = budgetBreakingTimers(previous);
  const timers = [];
  for (const [key, t] of budgetBreakingTimers(current)) {
    const isNew = !known.has(key);
    timers.push({ key, site: t.site, periodMs: t.periodMs, status: isNew ? 'new' : 'known' });
    if (isNew && budgets.relative?.failOnNewTimer !== false)
      problems.push({
        kind: 'timer',
        id: key,
        message: `A timer appeared at rest that the earlier report did not have: ${t.kind} at ${t.site}${t.periodMs ? `, every ${(t.periodMs / 1000).toFixed(1)} s` : ''}.`,
      });
  }
  for (const key of known.keys())
    if (!budgetBreakingTimers(current).has(key)) timers.push({ key, status: 'gone' });

  return { ok: problems.length === 0, problems, notes, changes, timers };
}

export function fmt(value, unit) {
  if (unit === 'percent') return `${value.toFixed(2)}%`;
  if (unit === 'MB') return `${value.toFixed(0)} MB`;
  if (unit === 'ms') return `${value.toFixed(0)} ms`;
  if (unit === 'bytes') return value >= 1024 ? `${(value / 1024).toFixed(1)} KB` : `${value} B`;
  return String(value);
}

/** The comparison as lines for a terminal. */
export function renderComparison(result) {
  const lines = [];
  for (const n of result.notes) lines.push(`note: ${n}`);
  const moved = result.changes.filter((c) => c.status !== 'same');
  if (moved.length) {
    lines.push('', 'Changes beyond the noise floor');
    for (const c of moved)
      lines.push(
        `  ${c.status === 'worse' ? 'WORSE ' : 'better'}  ${c.label}: ${fmt(c.previous, c.unit)} to ${fmt(c.current, c.unit)}${Number.isFinite(c.percent) ? ` (${c.percent >= 0 ? '+' : ''}${c.percent.toFixed(0)}%)` : ''}`,
      );
  } else lines.push('', 'No number moved by more than the noise floor.');
  for (const t of result.timers.filter((x) => x.status !== 'known'))
    lines.push(`  ${t.status === 'new' ? 'NEW TIMER' : 'timer gone'}  ${t.site ?? t.key}`);
  lines.push(
    '',
    result.ok
      ? 'Compare: no regression.'
      : `Compare: ${result.problems.length} regression${result.problems.length === 1 ? '' : 's'}.`,
  );
  for (const p of result.problems) lines.push(`  - ${p.message}`);
  return lines.join('\n');
}
