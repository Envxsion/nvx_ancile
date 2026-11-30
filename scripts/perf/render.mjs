/**
 * ------------------------------------------------------------------
 *  Title    |  Showing a report
 *  Ref      |  EF1 §2 · docs/testing.md (Efficiency budgets)
 *  ID       |  scripts/perf
 * ------------------------------------------------------------------
 *  Purpose  |  The short table `pnpm perf` prints, and the Markdown
 *           |  summary `pnpm perf --report` writes to
 *           |  read before a release.
 *  How      |  Plain text from a report and the rows
 *           |  evaluateBudgets() made; nothing is measured here.
 * ------------------------------------------------------------------
 */

import { fmt } from './compare.mjs';

const pad = (s, n) => String(s).padEnd(n);
const lpad = (s, n) => String(s).padStart(n);
const num = (v, d = 2) => (v === null || v === undefined ? 'n/a' : Number(v).toFixed(d));

const ROW_LABELS = [
  ['core', 'Core'],
  ['knowledge', 'Knowledge'],
  ['postgres', 'Postgres'],
  ['cockpitDevServer', 'Cockpit dev server'],
  ['cockpitRenderer', 'Cockpit renderer'],
  ['chromiumGpu', 'Chromium GPU'],
  ['chromiumBrowser', 'Chromium browser'],
  ['chromiumUtility', 'Chromium utility'],
];

const bytes = (n) => (n === null || n === undefined ? 'not available here' : fmt(n, 'bytes'));
const seconds = (ms) =>
  ms === null || ms === undefined
    ? 'n/a'
    : ms < 1000
      ? `${Math.round(ms)} ms`
      : `${(ms / 1000).toFixed(1)} s`;

/** Rows of a table as aligned lines. */
function table(head, rows) {
  const widths = head.map((h, i) => Math.max(h.length, ...rows.map((r) => String(r[i]).length)));
  const line = (cells) => cells.map((c, i) => (i === 0 ? pad(c, widths[i]) : lpad(c, widths[i]))).join('  ');
  return [line(head), ...rows.map(line)];
}

export function startupLines(startup) {
  const lines = [];
  for (const [name, label] of [
    ['built', 'built Cockpit (served by Core)'],
    ['dev', 'dev server'],
  ]) {
    const s = startup?.[name];
    if (!s) continue;
    lines.push(
      `${label}: cold ${seconds(s.cold.usableMs)} (shell ${seconds(s.cold.shellPaintMs)}, Core ${seconds(s.cold.coreAnswerMs)}), warm ${seconds(s.warm.usableMs)} (shell ${seconds(s.warm.shellPaintMs)}, Core ${seconds(s.warm.coreAnswerMs)})`,
    );
  }
  return lines;
}

/** The report as the terminal table. */
export function renderTable(report, budgetRows) {
  const out = [];
  const h = report.host;
  out.push(
    `NVX Ancile performance · ${h.platform} ${h.arch} · ${h.cores} cores · ${report.git?.commit ?? 'no commit'}${report.label ? ` · ${report.label}` : ''}`,
  );
  const rest = report.rest;
  if (rest) {
    out.push(
      '',
      `At rest for ${rest.seconds} s on Home, ${rest.cockpit?.build ?? 'dev'} Cockpit (CPU is a % of one core, memory is resident)`,
    );
    const rows = ROW_LABELS.filter(([k]) => rest.processes[k]).map(([k, label]) => {
      const p = rest.processes[k];
      return [
        label,
        num(p.cpuPercent),
        num(p.peakCpuPercent),
        num(p.memoryMB, 0),
        num(p.privateMB, 0),
        bytes(p.writeBytesNet),
      ];
    });
    if (rest.cockpit)
      rows.push(['Cockpit main thread', num(rest.cockpit.mainThreadCpuPercent), '', '', '', '']);
    rows.push(['Total (product)', '', '', num(rest.totalMemoryMB, 0), '', bytes(rest.totalWriteBytes)]);
    out.push(
      ...table(['process', 'CPU %', 'peak %', 'resident MB', 'private MB', 'written'], rows).map(
        (l) => `  ${l}`,
      ),
    );
    if (rest.database)
      out.push(
        `  database: ${rest.database.statementsPerMinute} statements a minute, ${rest.database.writesPerMinute} of them writes${rest.postgresSharedBuffers ? `; Postgres shared_buffers ${rest.postgresSharedBuffers}` : ''}`,
      );
    if (!rest.io.available) out.push(`  disk writes: not available here (${rest.io.caveat})`);
    else if (rest.io.caveat) out.push(`  disk writes: ${rest.io.caveat}`);
  }
  const t = report.timers;
  out.push('', 'Timers at rest');
  if (!t?.available) out.push(`  ${t?.note ?? 'not measured'}`);
  else if (!t.list.length) out.push('  none');
  else
    for (const x of t.list)
      out.push(
        `  ${x.tooFast ? 'OVER ' : 'ok   '} ${lpad(x.periodMs === null ? '?' : seconds(x.periodMs), 8)}  ${pad(x.kind, 8)} ${x.site}${x.via ? `  (via ${x.via})` : ''}`,
      );
  if (report.startup) {
    out.push('', 'Start-up (usable window: shell painted and Core has answered)');
    out.push(...startupLines(report.startup).map((l) => `  ${l}`));
  }
  const q = report.queries;
  if (q) {
    const worst = [...q.routes]
      .filter((r) => r.large || r.small)
      .sort((a, b) => (b.large ?? b.small).statements - (a.large ?? a.small).statements)
      .slice(0, 8);
    out.push('', `Database statements per route (worst 8 of ${q.routes.length}; small fixture to large)`);
    out.push(
      ...table(
        ['route', 'small', 'large', 'grows'],
        worst.map((r) => [
          r.path,
          r.small?.statements ?? '',
          r.large?.statements ?? '',
          q.n1.some((x) => x.id === r.id) ? 'N+1' : '',
        ]),
      ).map((l) => `  ${l}`),
    );
    for (const n of q.n1)
      out.push(
        `  N+1: ${n.path} ${n.small} to ${n.large} statements${n.repeated ? ` (${n.repeated.calls}x ${n.repeated.query.slice(0, 80)})` : ''}`,
      );
  }
  if (budgetRows) {
    const fail = budgetRows.filter((r) => r.status === 'fail');
    const na = budgetRows.filter((r) => r.status === 'n/a');
    out.push(
      '',
      `Absolute budgets: ${budgetRows.filter((r) => r.status === 'pass').length} met, ${fail.length} over, ${na.length} not measured here`,
    );
    for (const r of fail)
      out.push(`  OVER  ${r.label}: ${fmt(r.value, r.unit)} (budget ${fmt(r.max, r.unit)})`);
    for (const r of na) out.push(`  n/a   ${r.label}: ${r.note}`);
  }
  for (const n of report.notes ?? []) out.push('', `note: ${n}`);
  return out.join('\n');
}

/** The Markdown summary. */
export function renderMarkdown(report, budgetRows) {
  const h = report.host;
  const md = [];
  md.push(`# NVX Ancile performance report${report.label ? `: ${report.label}` : ''}`, '');
  md.push(
    `Run on ${report.generatedAt} · ${h.platform} ${h.arch} · ${h.cpuModel} · ${h.cores} logical cores · ${h.memoryGB} GB memory · power: ${h.power} · commit ${report.git?.commit ?? 'unknown'} (${report.git?.branch ?? '?'})`,
    '',
  );
  const over = budgetRows.filter((r) => r.status === 'fail');
  md.push(
    over.length
      ? `**${over.length} absolute budget${over.length === 1 ? ' is' : 's are'} over.**`
      : '**Every absolute budget that could be measured is met.**',
    '',
  );
  md.push('## Absolute budgets (EF1 §1)', '', '| Budget | Measured | Budget | |', '|---|---:|---:|---|');
  for (const r of budgetRows)
    md.push(
      `| ${r.label} | ${r.value === null ? 'not measured' : fmt(r.value, r.unit)} | ${r.max === undefined ? '' : fmt(r.max, r.unit)} | ${r.status === 'pass' ? 'met' : r.status === 'fail' ? '**over**' : (r.note ?? 'n/a')} |`,
    );
  const rest = report.rest;
  if (rest) {
    md.push(
      '',
      `## At rest for ${rest.seconds} s (${rest.cockpit?.build ?? 'dev'} Cockpit)`,
      '',
      'CPU is a percentage of one core, averaged over the window. The budgets use resident memory (Postgres: its private memory).',
      '',
    );
    md.push(
      '| Process | CPU % | Peak CPU % | Resident MB | Private MB | Written at rest |',
      '|---|---:|---:|---:|---:|---:|',
    );
    for (const [k, label] of ROW_LABELS) {
      const p = rest.processes[k];
      if (p)
        md.push(
          `| ${label} | ${num(p.cpuPercent)} | ${num(p.peakCpuPercent)} | ${num(p.memoryMB, 0)} | ${num(p.privateMB, 0)} | ${bytes(p.writeBytesNet)} |`,
        );
    }
    if (rest.cockpit) md.push(`| Cockpit main thread | ${num(rest.cockpit.mainThreadCpuPercent)} | | | | |`);
    md.push(`| **Total (product)** | | | ${num(rest.totalMemoryMB, 0)} | | ${bytes(rest.totalWriteBytes)} |`);
    if (rest.database)
      md.push(
        '',
        `Database at rest: ${rest.database.statementsPerMinute} statements a minute, ${rest.database.writesPerMinute} writes a minute.`,
      );
    if (rest.database?.top?.length) {
      md.push('', 'Most repeated statements at rest:', '');
      for (const t of rest.database.top.slice(0, 5))
        md.push(`- ${t.calls} times: \`${t.query.slice(0, 120)}\``);
    }
  }
  md.push('', '## Timers at rest', '');
  const t = report.timers;
  if (!t?.available) md.push(t?.note ?? 'Not measured.');
  else if (!t.list.length) md.push('No timer was running.');
  else {
    md.push('| Period | Kind | Site | Fired | |', '|---:|---|---|---:|---|');
    for (const x of t.list)
      md.push(
        `| ${x.periodMs === null ? '?' : seconds(x.periodMs)} | ${x.kind} | \`${x.site}\`${x.via ? ` via \`${x.via}\`` : ''} | ${x.fired} | ${x.tooFast ? '**over**' : 'ok'} |`,
      );
  }
  if (report.startup) {
    md.push('', '## Start-up', '', 'Usable window = the later of the shell painted and Core answering.', '');
    for (const l of startupLines(report.startup)) md.push(`- ${l}`);
  }
  const q = report.queries;
  if (q) {
    md.push('', '## Database statements per route', '');
    md.push(
      q.n1.length
        ? `${q.n1.length} route${q.n1.length === 1 ? '' : 's'} ask the database more as the data grows:`
        : 'No route grows with the data.',
      '',
    );
    for (const n of q.n1)
      md.push(
        `- \`${n.path}\`: ${n.small} to ${n.large} statements${n.repeated ? `, ${n.repeated.calls} times \`${n.repeated.query.slice(0, 100)}\`` : ''}`,
      );
    md.push('', '| Route | Small | Large | Time ms |', '|---|---:|---:|---:|');
    for (const r of [...q.routes].sort(
      (a, b) => (b.large ?? b.small).statements - (a.large ?? a.small).statements,
    ))
      md.push(
        `| \`${r.path}\` | ${r.small?.statements ?? ''} | ${r.large?.statements ?? ''} | ${r.large?.ms ?? r.small?.ms ?? ''} |`,
      );
  }
  if (report.fixture)
    md.push(
      '',
      '## Fixture',
      '',
      `Small: ${JSON.stringify(report.fixture.small)}. Large: ${JSON.stringify(report.fixture.large)}.`,
    );
  if (report.notes?.length)
    md.push('', '## What this run could not measure, and caveats', '', ...report.notes.map((n) => `- ${n}`));
  return `${md.join('\n')}\n`;
}
