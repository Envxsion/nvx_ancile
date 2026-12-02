/**
 * ------------------------------------------------------------------
 *  Title    |  Gallery faults, grouped for the CI report
 *  Ref      |  GL1 · docs/testing.md (States gallery, In CI)
 *  ID       |  tests/gallery
 * ------------------------------------------------------------------
 *  Purpose  |  GitHub shows at most 10 annotations a step, so a run
 *           |  with 56 faults used to show a sample of 10 and hide the
 *           |  rest. This gathers the faults outside the baseline from
 *           |  every part, groups them by story and check (the rule),
 *           |  and writes them two ways: at most 10 annotations, one
 *           |  per group with its count and an example, and the full
 *           |  list as Markdown for the job summary.
 *  How      |  Pure functions over what a part leaves in its
 *           |  gallery-report/results.json (`fresh`), so the merge job
 *           |  (merge-shards.mjs), which reads files only, and a test
 *           |  (apps/cockpit/test/galleryMerge.test.ts) use the same
 *           |  code. Plain ESM, no TypeScript, no imports.
 *  Note     |  A workflow command is one line: its text is escaped as
 *           |  GitHub reads it (%, CR and LF in the message; also : and
 *           |  , in a title).
 * ------------------------------------------------------------------
 */

/** GitHub shows 10 annotations of one kind per step; the rest are dropped without a word. */
export const MAX_ANNOTATIONS = 10;

/** The job summary may hold 1 MiB; stay well under it so the head of the page always renders. */
export const SUMMARY_LIMIT = 900_000;

/**
 * One fault as a part's results.json lists it under `fresh`.
 * @typedef {{ id: string, state: string, variant: string, rule: string, target: string, message: string,
 *   hint: string, where: string[], engines: string[] }} Fault
 * @typedef {{ key: string, id: string, rule: string, faults: Fault[], states: string[], engines: string[],
 *   example: Fault }} Group
 * @typedef {{ title: string, message: string, count: number, level?: 'error' }} Finding
 */

/** The same fault in two parts or two engines is one fault. */
export const faultKey = (f) => `${f.id}|${f.state}|${f.variant}|${f.rule}|${f.target}`;

/**
 * Every fault outside the baseline, from every part's results.json, once each. A fault seen in both engines keeps
 * both names; the places it was seen are joined.
 * @param {{ fresh?: Fault[] }[]} results
 * @returns {Fault[]}
 */
export function mergeFresh(results) {
  /** @type {Map<string, { f: Fault, where: Set<string>, engines: Set<string> }>} */
  const byKey = new Map();
  for (const r of results)
    for (const f of r.fresh ?? []) {
      const k = faultKey(f);
      const cur = byKey.get(k) ?? { f, where: new Set(), engines: new Set() };
      for (const w of f.where ?? []) cur.where.add(w);
      for (const e of f.engines ?? []) cur.engines.add(e);
      byKey.set(k, cur);
    }
  return [...byKey.values()]
    .map(({ f, where, engines }) => ({ ...f, where: [...where].sort(), engines: [...engines].sort() }))
    .sort((a, b) => faultKey(a).localeCompare(faultKey(b)));
}

/**
 * Faults grouped by story and check, the biggest group first. The example is the fault seen in the most places (the
 * one that is easiest to reproduce), the first by name when they tie.
 * @param {Fault[]} faults
 * @returns {Group[]}
 */
export function groupFaults(faults) {
  /** @type {Map<string, Group>} */
  const groups = new Map();
  for (const f of faults) {
    const key = `${f.id} / ${f.rule}`;
    const g = groups.get(key) ?? {
      key,
      id: f.id,
      rule: f.rule,
      faults: [],
      states: [],
      engines: [],
      example: f,
    };
    g.faults.push(f);
    if (!g.states.includes(f.state)) g.states.push(f.state);
    for (const e of f.engines) if (!g.engines.includes(e)) g.engines.push(e);
    if (f.where.length > g.example.where.length) g.example = f;
    groups.set(key, g);
  }
  return [...groups.values()]
    .map((g) => ({ ...g, states: [...g.states].sort(), engines: [...g.engines].sort() }))
    .sort((a, b) => b.faults.length - a.faults.length || a.key.localeCompare(b.key));
}

/** `1 fault`, `2 faults`. */
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const say = (list, most) =>
  list.length <= most ? list.join(', ') : `${list.slice(0, most).join(', ')} and ${list.length - most} more`;

/**
 * One finding for a group of new faults: its count, the states it shows in, and one example with the fix.
 * @param {Group} g
 * @returns {Finding}
 */
export function faultFinding(g) {
  const ex = g.example;
  const where = ex.where.length ? ` Seen at ${say(ex.where, 3)}.` : '';
  const variant = ex.variant === 'base' ? '' : ` [${ex.variant}]`;
  return {
    title: `Gallery ${g.key}: ${plural(g.faults.length, 'new fault')}`,
    message: `${plural(g.faults.length, 'fault')} in ${plural(g.states.length, 'state')} (${say(g.states, 4)}; ${g.engines.join(', ') || 'no engine named'}). Example, ${ex.state}${variant}: ${ex.message}.${where} Fix: ${ex.hint}`,
    count: g.faults.length,
  };
}

/**
 * One finding for the baseline entries of a story that no part shows.
 * @param {{ id: string, state: string, rule: string, target: string, row?: string }[]} stale
 * @returns {Finding[]}
 */
export function staleFindings(stale) {
  /** @type {Map<string, typeof stale>} */
  const byId = new Map();
  for (const e of stale) byId.set(e.id, [...(byId.get(e.id) ?? []), e]);
  return [...byId.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, list]) => {
      const ex = list[0];
      return {
        title: `Gallery baseline: ${plural(list.length, 'stale entry', 'stale entries')} for ${id}`,
        message: `${plural(list.length, 'baseline entry', 'baseline entries')} for ${id} no longer show in any part, so the fault is gone. Delete them from tests/gallery/baseline/${id}.json (row ${ex.row ?? 'UO1'}). Example: ${ex.state} / ${ex.rule}: "${ex.target}".`,
        count: list.length,
      };
    });
}

/**
 * At most `limit` findings to annotate. Those that come first in the list (the run's own problems) keep their place;
 * the rest, biggest first. When there are more than fit, the last annotation says how many were left out and where
 * to read them, so no run looks like a sample.
 * @param {Finding[]} first findings that always show, in order
 * @param {Finding[]} rest findings that show biggest first
 * @param {number} [limit]
 * @returns {Finding[]}
 */
export function pickFindings(first, rest, limit = MAX_ANNOTATIONS) {
  const ordered = [...first, ...[...rest].sort((a, b) => b.count - a.count)];
  if (ordered.length <= limit) return ordered;
  const shown = ordered.slice(0, limit - 1);
  const left = ordered.slice(limit - 1);
  const items = left.reduce((n, f) => n + f.count, 0);
  shown.push({
    title: `Gallery: ${plural(left.length, 'more group')} not shown here`,
    message: `${plural(left.length, 'more group')}, ${plural(items, 'item')} in all, do not fit in GitHub's ten annotations. Every fault is listed in the job summary of this step.`,
    count: items,
  });
  return shown;
}

/** Text of a workflow command's message: GitHub reads these three. */
export const escapeData = (s) => String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
/** Text of a workflow command's property (the title): the same, and the two characters that end one. */
export const escapeProperty = (s) => escapeData(s).replace(/:/g, '%3A').replace(/,/g, '%2C');

/** @param {Finding} f */
export const annotation = (f) =>
  `::${f.level ?? 'error'} title=${escapeProperty(f.title)}::${escapeData(f.message)}`;

const cell = (s) => String(s).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
const code = (s) => `\`${String(s).replace(/`/g, "'")}\``;

/**
 * The whole report as Markdown for $GITHUB_STEP_SUMMARY: the run's problems, a table of the groups, then every new
 * fault and every stale entry. Cut at SUMMARY_LIMIT with a line that says so.
 * @param {{ title: string, parts: number, problems: string[], faults: Fault[], stale: { id: string, state: string,
 *   rule: string, target: string, row?: string }[] }} r
 * @returns {string}
 */
export function summaryMarkdown(r) {
  const groups = groupFaults(r.faults);
  const out = [`## ${r.title}`, ''];
  if (r.parts) out.push(`${plural(r.parts, 'part')} read.`);
  if (r.problems.length) out.push('', ...r.problems.map((p) => `- **Problem:** ${p}`));
  out.push(
    '',
    `${plural(r.faults.length, 'fault')} outside the baseline in ${plural(groups.length, 'group')}${r.stale.length ? `, and ${plural(r.stale.length, 'baseline entry', 'baseline entries')} that no longer ${r.stale.length === 1 ? 'shows' : 'show'}` : ''}.`,
  );
  if (groups.length) {
    out.push(
      '',
      '### New faults by story and check',
      '',
      '| Story / check | Faults | States | Engines | Example |',
      '| --- | ---: | --- | --- | --- |',
    );
    for (const g of groups)
      out.push(
        `| ${cell(g.key)} | ${g.faults.length} | ${cell(say(g.states, 6))} | ${cell(g.engines.join(', '))} | ${cell(g.example.message)} |`,
      );
    out.push('', '### Every new fault');
    for (const g of groups) {
      out.push('', `#### ${g.key} (${g.faults.length})`, '');
      for (const f of g.faults) {
        const variant = f.variant === 'base' ? '' : ` [${f.variant}]`;
        out.push(
          `- ${code(f.state)}${variant} ${code(f.target)}: ${cell(f.message)} (${cell(say(f.where, 4))}; ${f.engines.join(', ')}). Fix: ${cell(f.hint)}`,
        );
      }
    }
  }
  if (r.stale.length) {
    out.push(
      '',
      '### Baseline entries that no longer show',
      '',
      'Delete these from tests/gallery/baseline/.',
      '',
    );
    for (const e of r.stale)
      out.push(`- ${code(e.id)} / ${code(e.state)} / ${e.rule}: ${code(e.target)} (row ${e.row ?? 'UO1'})`);
  }
  let text = `${out.join('\n')}\n`;
  if (text.length > SUMMARY_LIMIT)
    text = `${text.slice(0, SUMMARY_LIMIT).replace(/\n[^\n]*$/, '')}\n\n_The list is cut at the summary's size limit. Each part's results.json, in the gallery artifacts, holds every fault._\n`;
  return text;
}
