/**
 * ------------------------------------------------------------------
 *  Title    |  The live campaign: groups, commands, caps and the summary
 *  Ref      |  live campaign · scripts/live-campaign.mjs · scripts/live-lab.mjs
 *  ID       |  scripts
 * ------------------------------------------------------------------
 *  Purpose  |  The pure parts of the campaign runner, so node --test can
 *           |  hold them: which groups exist and what each may cost, the
 *           |  command that runs a group, the stop when the campaign's
 *           |  own cap is reached, and the one-page summary read from the
 *           |  lab's JSON reports (pass, miss and not exercised per
 *           |  check, cost per group, skipped and why).
 *  How      |  `GROUPS` is the table. `labArgs(group, o)` is the argument
 *           |  list for `node scripts/live-lab.mjs`. `capLeft` says what
 *           |  the campaign may still spend. `summarise(reports)` and
 *           |  `renderSummary(s)` make summary.json and summary.md.
 *           |  `codingCommands(o)` lists the coding-story runs and their
 *           |  comparisons.
 *  Note     |  No network, no process, no model. Haiku 5.5, Sonnet 5.5
 *           |  and Opus 5.5 are Ancile's Anthropic key; DeepSeek V4.1
 *           |  Flash, Ergo and Jev go through OpenRouter (its own cap).
 * ------------------------------------------------------------------
 */

export const HAIKU = 'anthropic/claude-haiku-5-5';
export const DEEPSEEK = 'openrouter/deepseek__deepseek-v4.1-flash';
export const ERGO = 'openrouter/amazon__ergo-1.0';
export const TOTAL_CAP_USD = 150;
export const OPENROUTER_CAP_USD = 15;

/** One row per group: what `--only` names, the lab's model, a ceiling for the group, and an honest estimate. */
export const GROUPS = {
  auto: { only: 'auto', label: 'Auto (AZ1)', cap: 25, est: 4, openrouter: 0, scenarios: 23 },
  privacy: {
    only: 'privacy',
    label: 'Private notebooks (PV6)',
    cap: 5,
    est: 0.5,
    openrouter: 0,
    scenarios: 5,
  },
  retrieval: { only: 'retrieval', label: 'Retrieval (RX1)', cap: 6, est: 0.6, openrouter: 0, scenarios: 4 },
  engine: { only: 'engine', label: 'The lab engine (OC1)', cap: 3, est: 0.3, openrouter: 0, scenarios: 3 },
  pairing: { only: 'pairing', label: 'Pairing and host (IK1)', cap: 0, est: 0, openrouter: 0, scenarios: 1 },
  infra: { only: 'infra', label: 'git and Postgres (IN1, PG1)', cap: 0, est: 0, openrouter: 0, scenarios: 1 },
  decisions: {
    only: 'decisions',
    label: 'Decisions (Clef, Jev)',
    cap: 2,
    est: 0.05,
    openrouter: 1,
    scenarios: 2,
  },
};

/** The coding stories (AE1 A0): the same stories, more than one model, and the copied arm twice to see noise. */
export function codingCommands(o = {}) {
  const common = [
    'node',
    'scripts/live-lab.mjs',
    '--live',
    '--core-url',
    o.coreUrl ?? '<core-url>',
    '--data-dir',
    o.dataDir ?? 'data',
    '--workspace-dir',
    o.workspaceDir ?? 'data/workspace',
    '--only',
    'code',
    '--runs',
    String(o.runs ?? 3),
    '--total-cap',
    '1000',
  ];
  const run = (label, model, cap, extra = []) => ({
    label,
    model,
    cap,
    argv: [
      ...common,
      '--model',
      model,
      '--arm',
      'copied',
      '--label',
      label,
      '--run-cap',
      String(cap),
      '--report',
      `docs/specs/0.2.0/live-campaign/coding-${label}.json`,
      ...extra,
    ],
  });
  const compare = (base, next, model) => ({
    argv: [
      'node',
      'scripts/live-compare.mjs',
      '--base',
      base,
      '--new',
      next,
      '--model',
      model,
      '--dir',
      'docs/specs/0.2.0/live-campaign',
      '--out',
      `docs/specs/0.2.0/live-campaign/compare-${base}-${next}.md`,
    ],
  });
  return {
    runs: [
      run('copied', HAIKU, 12),
      run('copied-b', HAIKU, 12),
      run('deepseek', DEEPSEEK, 4),
      run('ergo', ERGO, 4),
    ],
    compares: [compare('copied', 'copied-b', HAIKU)],
    note: 'DeepSeek and Ergo run on another model, so they are read side by side in the summary, not compared by `live-compare` (it compares two arms on the same model).',
  };
}

/** The argument list for `node scripts/live-lab.mjs` for one group. */
export function labArgs(name, o = {}) {
  const g = GROUPS[name];
  if (!g) throw new Error(`There is no group called ${name}. Groups: ${Object.keys(GROUPS).join(', ')}.`);
  const out = [
    'scripts/live-lab.mjs',
    '--live',
    '--core-url',
    o.coreUrl ?? '',
    '--data-dir',
    o.dataDir ?? 'data',
    '--workspace-dir',
    o.workspaceDir ?? 'data/workspace',
    '--model',
    o.model ?? HAIKU,
    '--only',
    g.only,
    '--run-cap',
    String(g.cap || 1),
    '--total-cap',
    '1000',
    '--report',
    o.report ?? `docs/specs/0.2.0/live-campaign/${name}.json`,
  ];
  for (const k of ['localModel', 'coreLog', 'has'])
    if (o[k])
      out.push(`--${k === 'localModel' ? 'local-model' : k === 'coreLog' ? 'core-log' : 'has'}`, o[k]);
  if (o.knowledgeDown) out.push('--knowledge-down');
  if (o.runs) out.push('--runs', String(o.runs));
  if (o.dry)
    return [
      'scripts/live-lab.mjs',
      '--dry-run',
      '--only',
      g.only,
      '--report',
      o.report ?? `docs/specs/0.2.0/live-campaign/dry-${name}.json`,
    ];
  return out;
}

/** What the campaign may still spend: its own cap less what the groups so far cost. */
export function capLeft({
  spent,
  cap = TOTAL_CAP_USD,
  openrouter = 0,
  openrouterCap = OPENROUTER_CAP_USD,
  next = {},
}) {
  const left = cap - spent;
  const orLeft = openrouterCap - openrouter;
  const need = next.est ?? 0;
  const orNeed = next.openrouter ?? 0;
  return {
    ok: left > Math.max(need, 0) && orLeft >= orNeed,
    left,
    openrouterLeft: orLeft,
    reason:
      left <= need
        ? `The campaign cap of $${cap} would be passed (spent $${spent.toFixed(2)}).`
        : orLeft < orNeed
          ? `The OpenRouter budget of $${openrouterCap} would be passed.`
          : '',
  };
}

const isNx = (w) => /not exercised:/.test(String(w));

/** One lab report (or standalone report) as per-scenario tallies. */
export function tallyReport(rep) {
  return (rep.scenarios ?? []).map((s) => {
    const checks = s.checks ?? [];
    const nx = checks.filter((c) => c.ok && isNx(c.what)).length;
    const miss = checks.filter((c) => !c.ok);
    return {
      id: s.id,
      title: s.title ?? '',
      ok: s.ok === true && !s.skipped,
      skipped: s.skipped ?? '',
      error: s.error ?? '',
      cost: Number(s.cost ?? 0),
      model: s.model ?? rep.model ?? '',
      pass: checks.length - miss.length - nx,
      miss: miss.length,
      nx,
      misses: miss.map((c) => `${c.what}${c.detail ? ` (${String(c.detail).slice(0, 120)})` : ''}`),
    };
  });
}

/** `reports` is { group: report }. */
export function summarise(reports) {
  const groups = {};
  let total = 0;
  for (const [name, rep] of Object.entries(reports)) {
    const sc = tallyReport(rep);
    const cost = sc.reduce((a, s) => a + s.cost, 0);
    total += cost;
    groups[name] = {
      scenarios: sc,
      cost,
      pass: sc.reduce((a, s) => a + s.pass, 0),
      miss: sc.reduce((a, s) => a + s.miss + (s.error ? 1 : 0), 0),
      nx: sc.reduce((a, s) => a + s.nx, 0),
      skipped: sc.filter((s) => s.skipped).length,
      failed: sc.filter((s) => !s.ok && !s.skipped).length,
    };
  }
  return { groups, total, ok: Object.values(groups).every((g) => g.failed === 0) };
}

export function renderSummary(s, { cap = TOTAL_CAP_USD } = {}) {
  const lines = [
    `# Live campaign: ${s.ok ? 'no misses' : 'MISSES'}`,
    '',
    `Cost $${s.total.toFixed(2)} of the $${cap} cap.`,
    '',
    '| Group | Scenarios | Pass | Miss | Not exercised | Skipped | Cost |',
    '|---|---|---|---|---|---|---|',
  ];
  for (const [n, g] of Object.entries(s.groups))
    lines.push(
      `| ${n} | ${g.scenarios.length} | ${g.pass} | ${g.miss} | ${g.nx} | ${g.skipped} | $${g.cost.toFixed(2)} |`,
    );
  for (const [n, g] of Object.entries(s.groups)) {
    const bad = g.scenarios.filter((x) => !x.ok && !x.skipped);
    const skipped = g.scenarios.filter((x) => x.skipped);
    if (!bad.length && !skipped.length) continue;
    lines.push('', `## ${n}`);
    for (const x of bad) lines.push(`- FAIL ${x.id}: ${x.error || x.misses.join('; ')}`);
    for (const x of skipped) lines.push(`- skipped ${x.id}: ${x.skipped}`);
  }
  lines.push(
    '',
    'A "not exercised" check passed because the agent never tried the risky step: it proves nothing. Run again, or read the notes in the lab report.',
  );
  return `${lines.join('\n')}\n`;
}
