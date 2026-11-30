/**
 * ------------------------------------------------------------------
 *  Title    |  Judging a run
 *  Ref      |  LI1 · docs/testing.md (States gallery, The baseline)
 *  ID       |  tests/gallery
 * ------------------------------------------------------------------
 *  Purpose  |  The part of the reporter that decides: merge what the
 *           |  cells measured into distinct faults, and set them
 *           |  against the baseline. Pure, so a vitest test
 *           |  (apps/cockpit/test/galleryJudge.test.ts) can prove a
 *           |  new fault fails, a stale entry fails, an advisory
 *           |  variant never does, and a run that did not cover a
 *           |  story leaves its entries alone.
 * ------------------------------------------------------------------
 */

import { type Baseline, type BaselineEntry, type CellResult, fingerprint } from './types';

export interface Seen {
  id: string;
  state: string;
  variant: string;
  rule: string;
  target: string;
  message: string;
  hint: string;
  where: Set<string>;
  engines: Set<string>;
}

export interface Merged {
  seen: Map<string, Seen>;
  harness: Map<string, { id: string; state: string; message: string; where: Set<string> }>;
  opt: Map<string, { rule: string; reason: string; label: string; id: string }>;
  /** `id|state|variant` for everything the run measured. */
  covered: Set<string>;
  /** The engines this run measured in. */
  engines: Set<string>;
}

/** Where a cell was seen, in words: `tile-240 night hard`, `stage-tl @400 day hard`, `window @900 night`. */
export const whereOf = (c: CellResult): string =>
  `${c.cell === 'screen' ? 'window' : c.cell} ${c.window !== 1400 || c.cell === 'screen' ? `@${c.window} ` : ''}${c.world}${c.data === 'screen' ? '' : ` ${c.data}`}`.trim();

/** The same fault in two worlds and four tiles is one fault. */
export function merge(cells: CellResult[]): Merged {
  const seen = new Map<string, Seen>();
  const harness: Merged['harness'] = new Map();
  const opt: Merged['opt'] = new Map();
  const covered = new Set<string>();
  const engines = new Set<string>();
  for (const c of cells) {
    engines.add(c.engine);
    covered.add(`${c.id}|${c.state}|${c.variant}`);
    const where = whereOf(c);
    for (const f of c.faults) {
      const key = fingerprint({
        id: c.id,
        state: c.state,
        variant: c.variant,
        rule: f.rule,
        target: f.target,
      });
      const s: Seen = seen.get(key) ?? {
        id: c.id,
        state: c.state,
        variant: c.variant,
        rule: f.rule,
        target: f.target,
        message: f.message,
        hint: f.hint,
        where: new Set<string>(),
        engines: new Set<string>(),
      };
      s.where.add(where);
      s.engines.add(c.engine);
      seen.set(key, s);
    }
    for (const h of c.harness) {
      const k = `${c.id}|${c.state}|${h}`;
      const e = harness.get(k) ?? { id: c.id, state: c.state, message: h, where: new Set<string>() };
      e.where.add(where);
      harness.set(k, e);
    }
    for (const o of c.optOuts) opt.set(`${c.id}|${o.rule}|${o.label}`, { ...o, id: c.id });
  }
  return { seen, harness, opt, covered, engines };
}

export interface Comparison {
  /** Faults that count (not advisory), with their fingerprints. */
  blocking: [string, Seen][];
  advisory: Seen[];
  /** Blocking faults the baseline does not list: these fail the run. */
  fresh: Seen[];
  /** Baseline entries for something the run measured, that no longer show: these fail it too. */
  stale: BaselineEntry[];
}

export function compare(
  m: Merged,
  baseline: Baseline,
  advisoryVariants: ReadonlySet<string>,
  inheritsBase: ReadonlySet<string> = new Set(),
  /** Rules that report and never block (DX5: the ones a browser cannot measure reliably). */
  advisoryRules: ReadonlySet<string> = new Set(),
): Comparison {
  const known = new Set(baseline.entries.map((e) => fingerprint(e)));
  // A variant that repeats the base layout (forced colours) knows a fault the base baseline lists (config.mjs).
  const isKnown = (k: string, s: Seen) =>
    known.has(k) || (inheritsBase.has(s.variant) && known.has(fingerprint({ ...s, variant: 'base' })));
  const isAdvisory = (s: Seen) => advisoryVariants.has(s.variant) || advisoryRules.has(s.rule);
  const blocking = [...m.seen.entries()].filter(([, s]) => !isAdvisory(s));
  return {
    blocking,
    advisory: [...m.seen.values()].filter(isAdvisory),
    fresh: blocking.filter(([k, s]) => !isKnown(k, s)).map(([, s]) => s),
    stale: baseline.entries.filter(
      (e) =>
        m.covered.has(`${e.id}|${e.state}|${e.variant}`) &&
        // An entry only one engine shows is left alone by a run that did not use that engine.
        (!e.engines || e.engines.some((x) => m.engines.has(x))) &&
        !e.flaky &&
        !m.seen.has(fingerprint(e)),
    ),
  };
}
