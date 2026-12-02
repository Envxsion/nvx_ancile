/**
 * ------------------------------------------------------------------
 *  Title    |  Gallery reporter
 *  Ref      |  LI1 · docs/testing.md (States gallery, The report)
 *  ID       |  tests/gallery
 * ------------------------------------------------------------------
 *  Purpose  |  Judge a run. The specs only measure; this reads what
 *           |  they measured, sets it against the baseline and says
 *           |  what is wrong in words, with the fix, in the console,
 *           |  in GitHub annotations and in gallery-report/.
 *  How      |  A fault that is not in tests/gallery/baseline/ fails the run, and
 *           |  so does a baseline entry that no longer reproduces, so
 *           |  the baseline can only shrink. Advisory variants
 *           |  (config.mjs) are listed and never fail. A story that
 *           |  threw, a call nobody declared, a Playwright test that
 *           |  failed, a run that measured nothing, too many opt-outs
 *           |  or a run past its time all fail it too.
 *           |  GALLERY_UPDATE_BASELINE=1 rewrites baseline.json from
 *           |  what the run found (the way to start it, and the way to
 *           |  take an intended change in).
 *  Note     |  Output: gallery-report/index.html (a contact sheet,
 *           |  failures first), results.json and summary.md (also the
 *           |  job summary on GitHub).
 * ------------------------------------------------------------------
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, relative, resolve } from 'node:path';
import type {
  FullConfig,
  FullResult,
  Reporter,
  Suite,
  TestCase,
  TestResult,
} from '@playwright/test/reporter';
import {
  ADVISORY,
  ADVISORY_RULES,
  DEFAULT_OWNER,
  INHERITS_BASELINE,
  RUN_FAILS_AFTER_MINUTES,
  RUN_TARGET_MINUTES,
} from './config.mjs';
import { readBaseline, writeBaseline } from './lib/baselineStore';
import { annotation, faultFinding, groupFaults, pickFindings, summaryMarkdown } from './lib/groups.mjs';
import { compare, merge, type Seen } from './lib/judge';
import { type BaselineEntry, type CellResult, type Fault, fingerprint } from './lib/types';

/** Terminal colour codes, stripped from Playwright's messages. */
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g');
const ROOT = process.cwd();
const REPORT = resolve(ROOT, process.env.GALLERY_REPORT_DIR ?? 'gallery-report');
const BASELINE = resolve(ROOT, 'tests/gallery/baseline');
const OWNERS = resolve(ROOT, 'tests/gallery/owners.json');
const BUDGET = resolve(ROOT, 'tests/gallery/budget.json');
const MANIFEST = resolve(ROOT, 'tests/gallery/.cache/manifest.json');

interface Owners {
  default?: string;
  byRule?: Record<string, string>;
  byId?: Record<string, string>;
  byVariant?: Record<string, string>;
}

const readJson = <T>(path: string, fallback: T): T =>
  existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as T) : fallback;

/** One entry to a line: a baseline of thousands reads, and diffs, line by line. */
export function baselineText(entries: BaselineEntry[]): string {
  const note =
    'Known faults. A fault not listed here fails the gallery; a listed one that no longer shows fails it too, so this list only shrinks. Each entry names the row that fixes it. Rewrite with `pnpm test:gallery --update-baseline` only to take in an intended change.';
  const lines = entries.map((e) => `  ${JSON.stringify(e)}`).join(',\n');
  return `{\n "version": 1,\n "note": ${JSON.stringify(note)},\n "entries": [\n${lines}\n ]\n}\n`;
}

const pretty = (ms: number) => {
  const s = Math.round(ms / 1000);
  return s >= 60 ? `${Math.floor(s / 60)}m${String(s % 60).padStart(2, '0')}s` : `${s}s`;
};
const esc = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);

export default class GalleryReporter implements Reporter {
  private cells: CellResult[] = [];
  private testFailures: { title: string; message: string }[] = [];
  private phases = new Map<string, { start: number; end: number; tests: number }>();
  private engines = new Set<string>();
  private selfTests = 0;
  /** Tests of the light cycle's acceptance (specs/light.spec.ts) that passed. */
  private lightTests = 0;
  private begun = 0;
  /** Worker time by step (lib/pass.ts), in ms. */
  private spent: Record<string, number> = {};
  /** Set when Playwright runs one part of the matrix (`--shard=2/4`): this run sees only that part. */
  private shard: { current: number; total: number } | null = null;

  printsToStdio() {
    return true;
  }

  onBegin(config: FullConfig, suite: Suite) {
    this.begun = Date.now();
    this.shard = config.shard ?? null;
    console.log(
      `Gallery: ${suite.allTests().length} tests${this.shard ? ` (part ${this.shard.current} of ${this.shard.total})` : ''}`,
    );
  }

  onTestEnd(test: TestCase, result: TestResult) {
    for (const a of result.attachments) {
      if (a.name === 'gallery-cells' && a.body)
        this.cells.push(...(JSON.parse(a.body.toString()) as CellResult[]));
      if (a.name === 'gallery-profile' && a.body)
        for (const [k, v] of Object.entries(JSON.parse(a.body.toString()) as Record<string, number>))
          this.spent[k] = (this.spent[k] ?? 0) + v;
    }
    this.engines.add(test.parent.project()?.name ?? 'chromium');
    if (result.status === 'failed' || result.status === 'timedOut' || result.status === 'interrupted') {
      const e = result.error?.message ?? result.status;
      this.testFailures.push({
        title: `${test.parent.project()?.name ?? ''} ${test.titlePath().slice(2).join(' > ')}`.trim(),
        message: e.replace(ANSI, '').split('\n').slice(0, 6).join('\n'),
      });
    }
    const phase = basename(test.location.file).replace('.spec.ts', '');
    if (phase === 'faults' && result.status === 'passed') this.selfTests++;
    if (phase === 'light' && result.status === 'passed') this.lightTests++;
    const p = this.phases.get(phase) ?? { start: Number.POSITIVE_INFINITY, end: 0, tests: 0 };
    p.start = Math.min(p.start, result.startTime.getTime());
    p.end = Math.max(p.end, result.startTime.getTime() + result.duration);
    p.tests++;
    this.phases.set(phase, p);
  }

  async onEnd(result: FullResult): Promise<{ status: 'passed' | 'failed' } | undefined> {
    const owners = readJson<Owners>(OWNERS, {});
    const baseline = readBaseline(BASELINE);
    const budget = readJson<{ optOuts: number }>(BUDGET, { optOuts: 0 });
    const ownerOf = (e: { id: string; rule: string; variant: string }) =>
      owners.byId?.[e.id] ??
      owners.byVariant?.[e.variant] ??
      owners.byRule?.[e.rule] ??
      owners.default ??
      DEFAULT_OWNER;

    // 1 and 2. What was seen, merged, and set against the baseline (lib/judge.ts).
    const merged = merge(this.cells);
    const { seen, harness, opt, covered, engines } = merged;
    const known = new Map(baseline.entries.map((e) => [fingerprint(e), e]));
    const { blocking, advisory, fresh, stale } = compare(
      merged,
      baseline,
      ADVISORY,
      INHERITS_BASELINE,
      ADVISORY_RULES,
    );

    // 3. Taking the run in as the baseline.
    let updated = false;
    if (process.env.GALLERY_UPDATE_BASELINE === '1') {
      const entries: BaselineEntry[] = blocking
        // A fault a variant only repeats from the base (forced colours) is not listed twice (config.mjs).
        .filter(
          ([k, s]) =>
            known.has(k) ||
            !INHERITS_BASELINE.has(s.variant) ||
            !known.has(fingerprint({ ...s, variant: 'base' })),
        )
        .map(([, s]) => ({
          id: s.id,
          state: s.state,
          variant: s.variant,
          rule: s.rule,
          target: s.target,
          row: known.get(fingerprint(s))?.row ?? ownerOf(s),
          // Only some engines show it: say which, so a run in the others does not call it stale.
          ...(engines.size > 1 && s.engines.size < engines.size ? { engines: [...s.engines].sort() } : {}),
        }))
        // Entries for what this run did not cover stay as they were.
        .concat(baseline.entries.filter((e) => !covered.has(`${e.id}|${e.state}|${e.variant}`)))
        .sort((a, b) => fingerprint(a).localeCompare(fingerprint(b)));
      writeBaseline(BASELINE, entries);
      updated = true;
      console.log(`\nBaseline rewritten: ${entries.length} entries (tests/gallery/baseline/).`);
    }

    // 4. Verdict.
    const wall = Date.now() - this.begun;
    const problems: string[] = [];
    if (this.cells.length === 0 && this.selfTests === 0 && this.lightTests === 0)
      problems.push('No cell was measured: an empty gallery cannot pass');
    if (harness.size)
      problems.push(`${harness.size} story or harness problem${harness.size === 1 ? '' : 's'}`);
    if (!updated && fresh.length)
      problems.push(`${fresh.length} new fault${fresh.length === 1 ? '' : 's'} (not in baseline.json)`);
    // One part of a sharded run cannot say an entry no longer shows: another part may show it (the cells of one
    // story are spread over the parts). tests/gallery/merge-shards.mjs judges that on every part together.
    if (!updated && stale.length && !this.shard)
      problems.push(
        `${stale.length} baseline entr${stale.length === 1 ? 'y' : 'ies'} no longer reproduce (remove them)`,
      );
    if (this.testFailures.length)
      problems.push(
        `${this.testFailures.length} Playwright test${this.testFailures.length === 1 ? '' : 's'} failed`,
      );
    if (opt.size > budget.optOuts)
      problems.push(`${opt.size} opt-outs; the budget in tests/gallery/budget.json is ${budget.optOuts}`);
    if (wall > RUN_FAILS_AFTER_MINUTES * 60_000)
      problems.push(`the run took ${pretty(wall)}; the limit is ${RUN_FAILS_AFTER_MINUTES} minutes`);
    // A story marked `finished` promises no fault and no baseline entry (DX5 builds its gate on this).
    const finished = readJson<{ id: string; maturity: string }[]>(MANIFEST, []).filter(
      (s) => s.maturity === 'finished',
    );
    for (const s of finished) {
      const faulty =
        [...seen.values()].some(
          (f) => f.id === s.id && !ADVISORY.has(f.variant) && !ADVISORY_RULES.has(f.rule),
        ) || baseline.entries.some((e) => e.id === s.id);
      if (faulty) problems.push(`${s.id} is marked finished but still has faults or baseline entries`);
    }
    const ok = problems.length === 0 && result.status !== 'interrupted';

    // 5. Say it.
    const out: string[] = [];
    const lines = (s: Seen, tag: string) => {
      const where = [...s.where];
      const shown = where.slice(0, 6).join(', ') + (where.length > 6 ? `, +${where.length - 6} more` : '');
      const engines = [...s.engines].join(', ');
      const variant = s.variant === 'base' ? '' : ` [${s.variant}]`;
      return [
        `${tag} ${s.id} / ${s.state} / ${s.rule}${variant}: ${s.message}`,
        `     at: ${shown} (${engines})`,
        `     fix: ${s.hint}`,
      ];
    };
    for (const h of harness.values())
      out.push(
        `HARNESS ${h.id} / ${h.state}: ${h.message}`,
        `     at: ${[...h.where].slice(0, 4).join(', ')}`,
      );
    for (const s of fresh) out.push(...lines(s, 'FAIL'));
    if (!this.shard)
      for (const e of stale)
        out.push(
          `STALE ${e.id} / ${e.state} / ${e.rule}: "${e.target}" no longer shows. Delete it from tests/gallery/baseline/ (row ${e.row}).`,
        );
    else
      out.push(
        `Part ${this.shard.current} of ${this.shard.total}: stale baseline entries are judged on all parts together.`,
      );
    for (const t of this.testFailures)
      out.push(`TEST FAILED ${t.title}`, ...t.message.split('\n').map((l) => `     ${l}`));
    if (advisory.length) {
      out.push(
        `\nAdvisory (${[...ADVISORY, ...ADVISORY_RULES].join(', ')}; reported, not blocking): ${advisory.length} faults`,
      );
      const byRule = new Map<string, number>();
      for (const s of advisory) byRule.set(s.rule, (byRule.get(s.rule) ?? 0) + 1);
      out.push(`     by rule: ${[...byRule].map(([r, n]) => `${r} ${n}`).join(', ')}`);
    }
    const byRule = new Map<string, number>();
    for (const [, s] of blocking) byRule.set(s.rule, (byRule.get(s.rule) ?? 0) + 1);
    const phases = [...this.phases.entries()]
      .map(([n, p]) => `${n} ${pretty(p.end - p.start)} (${p.tests})`)
      .join(' · ');
    out.push(
      '',
      `Gallery ${ok ? 'passed' : 'FAILED'}: ${this.cells.length} cell passes, ${this.selfTests} self-tests passed, ${seen.size} distinct faults seen (${blocking.length} blocking, ${advisory.length} advisory), baseline ${baseline.entries.length}, ${opt.size} opt-outs.`,
      `Faults by rule: ${[...byRule].map(([r, n]) => `${r} ${n}`).join(', ') || 'none'}.`,
      `Time ${pretty(wall)} (target ${RUN_TARGET_MINUTES} min): ${phases}.`,
      `Worker time by step: ${
        Object.entries(this.spent)
          .sort((a, b) => b[1] - a[1])
          .map(([k, v]) => (k.startsWith('n:') ? `${k.slice(2)} ${v}` : `${k} ${pretty(v)}`))
          .join(' · ') || 'none recorded'
      }.`,
      ...problems.map((p) => `Problem: ${p}.`),
    );
    console.log(out.join('\n'));

    // 6. Files.
    mkdirSync(REPORT, { recursive: true });
    // What this part measured, for merge-shards.mjs: the cells it covered and the faults it saw.
    writeFileSync(
      resolve(REPORT, 'shard.json'),
      JSON.stringify({
        shard: this.shard,
        engines: [...engines],
        covered: [...covered],
        seen: [...seen.keys()],
      }),
    );
    writeFileSync(
      resolve(REPORT, 'results.json'),
      JSON.stringify(
        {
          ok,
          problems,
          wallMs: wall,
          engines: [...this.engines],
          fresh: fresh.map(({ where, engines, ...r }) => ({
            ...r,
            where: [...where],
            engines: [...engines],
          })),
          stale,
          advisory: advisory.map(({ where, engines, ...r }) => ({
            ...r,
            where: [...where],
            engines: [...engines],
          })),
          cells: this.cells.map(({ faults, ...c }) => ({ ...c, faults: faults.length })),
        },
        null,
        1,
      ),
    );
    // Every fault outside the baseline, grouped by story and check (lib/groups.mjs): GitHub keeps ten annotations a
    // step, so the annotations are one line a group and the summary lists every fault (GL1).
    const faults = fresh.map(({ where, engines, ...f }) => ({
      ...f,
      where: [...where],
      engines: [...engines],
    }));
    const md = [
      `## Gallery ${ok ? 'passed' : 'failed'}`,
      '',
      `${this.cells.length} cell passes in ${pretty(wall)}. ${blocking.length} blocking faults seen (baseline ${baseline.entries.length}), ${advisory.length} advisory, ${opt.size} opt-outs.`,
      '',
      ...problems.map((p) => `- ${p}`),
      '',
      faults.length
        ? summaryMarkdown({ title: 'New faults', parts: 0, problems: [], faults, stale: [] })
        : '',
    ].join('\n');
    writeFileSync(resolve(REPORT, 'summary.md'), md);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${md}\n`);
    if (process.env.GITHUB_ACTIONS)
      for (const f of pickFindings([], groupFaults(faults).map(faultFinding))) console.log(annotation(f));
    writeFileSync(resolve(REPORT, 'index.html'), this.sheet(fresh, advisory, ok, problems));
    console.log(`Report: ${relative(ROOT, resolve(REPORT, 'index.html'))}`);
    return { status: ok ? 'passed' : 'failed' };
  }

  /** A contact sheet: every cell that was drawn, failures first. */
  private sheet(fresh: Seen[], advisory: Seen[], ok: boolean, problems: string[]): string {
    const bad = new Set(fresh.map((f) => `${f.id}|${f.state}`));
    const groups = new Map<string, CellResult[]>();
    for (const c of this.cells) {
      if (!c.shot && !c.failShot) continue;
      const k = `${c.id} / ${c.state}`;
      groups.set(k, [...(groups.get(k) ?? []), c]);
    }
    const ordered = [...groups.entries()].sort(([a], [b]) => {
      const fa = bad.has(a.replace(' / ', '|')) ? 0 : 1;
      const fb = bad.has(b.replace(' / ', '|')) ? 0 : 1;
      return fa - fb || a.localeCompare(b);
    });
    const img = (c: CellResult) => {
      const file = c.failShot ?? c.shot;
      if (!file) return '';
      const label = `${c.data} ${c.world} ${c.cell}${c.cell.startsWith('stage') || c.cell === 'screen' ? ` @${c.window}` : ''}`;
      return `<figure data-bad="${c.faults.length ? 1 : 0}"><img loading="lazy" src="${esc(relative(REPORT, file).replace(/\\/g, '/'))}" alt="${esc(`${c.id} ${c.state} ${label}`)}"><figcaption>${esc(label)}${c.faults.length ? ` · ${c.faults.length} fault${c.faults.length === 1 ? '' : 's'}` : ''}</figcaption></figure>`;
    };
    const sections = ordered
      .map(([k, cs]) => {
        const faults = new Map<string, Fault>();
        for (const c of cs) for (const f of c.faults) faults.set(`${f.rule}|${f.target}`, f);
        return `<section data-bad="${bad.has(k.replace(' / ', '|')) ? 1 : 0}"><h2>${esc(k)}</h2>${[...faults.values()].map((f) => `<p class="f"><b>${esc(f.rule)}</b> ${esc(f.message)}<br><small>${esc(f.hint)}</small></p>`).join('')}<div class="row">${cs.map(img).join('')}</div></section>`;
      })
      .join('\n');
    return `<!doctype html><html lang="en-GB"><meta charset="utf-8"><title>Gallery report</title>
<style>
body{font:14px/1.45 system-ui,sans-serif;margin:24px;background:#12151b;color:#eff0ea}
h1{font-size:20px}h2{font-size:15px;margin:24px 0 6px}section{border-top:1px solid #333;padding-top:4px}
.row{display:flex;flex-wrap:wrap;gap:12px;align-items:flex-start}figure{margin:0}img{max-width:420px;border:1px solid #333;background:#fff}
figure[data-bad="1"] img{border-color:#ff1f3d}figcaption{font-size:13px;color:#9aa0a6}.f{margin:4px 0;font-size:13px}.f small{color:#9aa0a6}
.ok{color:#7bd88f}.no{color:#ff6b81}label{margin-right:12px}
</style>
<h1>Gallery report <span class="${ok ? 'ok' : 'no'}">${ok ? 'passed' : 'failed'}</span></h1>
<p>${this.cells.length} cell passes. ${fresh.length} new fault${fresh.length === 1 ? '' : 's'}, ${advisory.length} advisory.${problems.map((p) => ` ${esc(p)}.`).join('')}</p>
<p><label><input type="checkbox" id="only"> Failures only</label> <input id="q" placeholder="Filter by name" aria-label="Filter by name"></p>
${sections}
<script>
const only=document.getElementById('only'),q=document.getElementById('q');
function apply(){for(const s of document.querySelectorAll('section')){const t=s.querySelector('h2').textContent.toLowerCase();s.hidden=(only.checked&&s.dataset.bad!=='1')||(q.value&&!t.includes(q.value.toLowerCase()))}}
only.onchange=apply;q.oninput=apply;
</script></html>`;
  }
}
