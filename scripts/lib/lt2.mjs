/**
 * ------------------------------------------------------------------
 *  Title    |  LT2 pure parts: chunk plans, the summary, the cost cap, docs fragments
 *  Ref      |  LT2
 *  ID       |  scripts
 * ------------------------------------------------------------------
 *  Purpose  |  The logic of scripts/verify-batch.mjs, scripts/live-lab.mjs
 *           |  and scripts/docs-compile.mjs that needs no process, port
 *           |  or network, so node --test can hold it.
 *  How      |  planChunks packs test files into chunks under a time
 *           |  budget from the last run's timings. summaryText writes
 *           |  the one-page SUMMARY.md. costGate decides whether a live
 *           |  run may start or continue. compileFragments rebuilds the
 *           |  generated region of docs/api.md and docs/errors.md from
 *           |  docs/fragments/<doc>/*.md.
 *  Note     |  No dependencies on purpose.
 * ------------------------------------------------------------------
 */

/**
 * Pack files into chunks no longer than `budgetS` seconds each. `files` is [{ file, seconds? }]; a file
 * with no recorded time gets `defaultS`. Longest first, then each goes where it fits best (first fit
 * decreasing), so the number of chunks stays small and a chunk is never over budget unless one file is.
 */
export function planChunks(files, { budgetS = 400, defaultS = 8 } = {}) {
  const items = files
    .map((f) => ({
      file: f.file,
      seconds: Number.isFinite(f.seconds) && f.seconds > 0 ? f.seconds : defaultS,
    }))
    .sort((a, b) => b.seconds - a.seconds || a.file.localeCompare(b.file));
  const chunks = [];
  for (const it of items) {
    const home = chunks.find((c) => c.seconds + it.seconds <= budgetS);
    if (home) {
      home.files.push(it.file);
      home.seconds += it.seconds;
    } else chunks.push({ files: [it.file], seconds: it.seconds });
  }
  return chunks.map((c, i) => ({ id: i + 1, files: c.files.sort(), seconds: Math.round(c.seconds) }));
}

/**
 * Split each chunk so its file list fits on one command line (`maxChars` of joined paths). On Windows
 * pnpm.cmd runs through cmd.exe, which refuses a line over 8,191 characters, so a chunk of many short
 * test files must go in several calls. Ids stay stable: 2 becomes 2a, 2b, … only when it splits.
 */
export function splitByLength(chunks, maxChars = 6000) {
  const out = [];
  for (const c of chunks) {
    const parts = [[]];
    let len = 0;
    for (const f of c.files) {
      if (len + f.length + 1 > maxChars && parts[parts.length - 1].length) {
        parts.push([]);
        len = 0;
      }
      parts[parts.length - 1].push(f);
      len += f.length + 1;
    }
    if (parts.length === 1) out.push(c);
    else
      for (const [i, files] of parts.entries())
        out.push({ ...c, id: `${c.id}${String.fromCharCode(97 + i)}`, files });
  }
  return out;
}

const clean = (s) => String(s).replace(new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g'), '');

/** Pull the counts and failing test lines out of a vitest log. */
export function parseVitest(log) {
  const text = clean(log);
  const num = (re) => Number(text.match(re)?.[1] ?? 0);
  const failedLines = text
    .split('\n')
    .filter((l) => /^\s*(FAIL|×)\s/.test(l))
    .map((l) => l.trim());
  return {
    files:
      num(/Test Files\s+(?:\d+ failed \| )?(?:\d+ skipped \| )?(\d+) passed/) +
      num(/Test Files\s+(\d+) failed/),
    passed: num(/Tests\s+(?:\d+ failed \| )?(\d+) passed/),
    failed: num(/Tests\s+(\d+) failed/),
    failures: [...new Set(failedLines)],
  };
}

/** The first `n` lines of a log that mention a failure, for the summary. */
export const firstLines = (log, n = 20) => clean(log).split('\n').slice(0, n).join('\n');

/** results: [{ name, ok, seconds, passed?, failed?, note?, failures?, head? }] */
export function summaryText({ results, startedAt, branch, head, extra = [] }) {
  const ok = results.every((r) => r.ok);
  const lines = [`# Batch verification: ${ok ? 'PASSED' : 'FAILED'}`, ''];
  lines.push(`Branch ${branch ?? '?'} at ${head ?? '?'}, started ${startedAt}.`, '');
  lines.push('| Step | Result | Time | Tests |', '|---|---|---|---|');
  for (const r of results)
    lines.push(
      `| ${r.name} | ${r.skipped ? 'skipped' : r.ok ? 'ok' : 'FAILED'} | ${Math.round(r.seconds ?? 0)} s | ${
        r.passed !== undefined ? `${r.passed} passed, ${r.failed ?? 0} failed` : (r.note ?? '')
      } |`,
    );
  const bad = results.filter((r) => !r.ok && !r.skipped);
  if (bad.length) {
    lines.push('', '## Failures');
    for (const r of bad) {
      lines.push(
        '',
        `### ${r.name}`,
        '```',
        (r.head ?? (r.failures ?? []).slice(0, 20).join('\n')) || 'No output captured.',
        '```',
      );
    }
    lines.push('', 'Resume from the first failed step with `--from <step>`.');
  }
  for (const e of extra) lines.push('', `## ${e.title}`, ...(e.lines.length ? e.lines : ['None.']));
  return `${lines.join('\n')}\n`;
}

/**
 * May a live run start, or go on? `spentTotal` is everything the log holds; `spentRun` is this run so far.
 * Caps in USD: `totalCap` for all testing (25) and `runCap` per run (2, unless a scenario raises it).
 */
export function costGate({ spentTotal, spentRun, totalCap = 25, runCap = 2, nextEstimate = 0 }) {
  if (spentTotal + nextEstimate > totalCap)
    return {
      ok: false,
      reason: `The total testing cap of $${totalCap} would be passed (spent $${spentTotal.toFixed(2)}).`,
    };
  if (spentRun + nextEstimate > runCap)
    return {
      ok: false,
      reason: `This run's cap of $${runCap} would be passed (spent $${spentRun.toFixed(2)}).`,
    };
  return { ok: true, reason: '' };
}

/** Sum the cost column of live-lab-log.md rows: `| date | run | models | $cost | notes |`. */
export function sumLog(text) {
  let total = 0;
  for (const l of text.split('\n')) {
    const m = l.match(/^\|[^|]*\|[^|]*\|[^|]*\|\s*\$([0-9]+(?:\.[0-9]+)?)\s*\|/);
    if (m) total += Number(m[1]);
  }
  return total;
}

export const logRow = ({ when, run, models, cost, notes = '' }) =>
  `| ${when} | ${run} | ${models.join(', ') || 'offline'} | $${cost.toFixed(2)} | ${notes} |`;

export const FRAGMENT_BEGIN =
  '<!-- fragments:begin (generated by scripts/docs-compile.mjs; edit docs/fragments, not this) -->';
export const FRAGMENT_END = '<!-- fragments:end -->';

/** Replace the generated region at the end of `doc` with the fragments, in file-name order. */
export function compileFragments(doc, fragments) {
  const at = doc.indexOf(FRAGMENT_BEGIN);
  const base = (at === -1 ? doc : doc.slice(0, at)).replace(/\s+$/, '\n');
  if (!fragments.length) return at === -1 ? doc : base;
  const body = [...fragments]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((f) => f.text.replace(/\s+$/, ''))
    .join('\n\n');
  return `${base}\n${FRAGMENT_BEGIN}\n\n${body}\n\n${FRAGMENT_END}\n`;
}

/**
 * The story ids a `*.stories.tsx` file defines: an `id:` that starts its line and has a dot (`ops.automation-events`).
 * Fixture rows (`{ id: 'nbk_1', ... }`) start with a brace or have no dot, so they are not mistaken for a story.
 */
export function storyIds(text) {
  return [...text.matchAll(/^\s*id:\s*['"]([a-z0-9-]+\.[a-z0-9.-]+)['"]/gm)].map((m) => m[1]);
}
