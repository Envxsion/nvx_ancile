/**
 * ------------------------------------------------------------------
 *  Title    |  Motion frame budgets
 *  Ref      |  D11, DX4 · EF1 §1 · docs/motion.md
 *  ID       |  scripts/perf
 * ------------------------------------------------------------------
 *  Purpose  |  One number list: every motion intent's frame budget in
 *           |  aperture (motion/intents.ts) is the one in budgets.json,
 *           |  a report's motion figures are read as the worst of its
 *           |  worlds and modes, and an intent over budget is caught.
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import { INTENT_NAMES, INTENTS } from '../../../packages/aperture/src/motion/intents.ts';
import { evaluateBudgets, flatten, loadBudgets } from '../metrics.mjs';
import { bundleMotion, INTENTS as MEASURED } from '../motion.mjs';

const run = (slowFramePct, mainMsPerFrame) => ({ frames: 60, displayMs: 16.6, slowFramePct, mainMsPerFrame });

describe('motion frame budgets', () => {
  const budgets = loadBudgets();
  const byId = new Map(budgets.absolute.map((b) => [b.id, b]));

  it('are the numbers aperture declares, one per intent, and every intent is measured', () => {
    expect([...MEASURED]).toEqual([...INTENT_NAMES]);
    for (const n of INTENT_NAMES) {
      expect(byId.get(`motion.${n}.slowFramePct`)?.max, n).toBe(INTENTS[n].budget.slowFramePct);
      expect(byId.get(`motion.${n}.mainMsPerFrame`)?.max, n).toBe(INTENTS[n].budget.mainMsPerFrame);
    }
    expect(budgets.absolute.filter((b) => b.id.startsWith('motion.'))).toHaveLength(INTENT_NAMES.length * 2);
  });

  it('a report is read as the worst of Day and Night, Balanced and Beautiful', () => {
    const report = {
      motion: {
        intents: {
          arrive: { 'day.balanced': run(0, 0.8), 'night.beautiful': run(1.5, 1.4) },
        },
      },
    };
    const m = Object.fromEntries(flatten(report).map((x) => [x.id, x.value]));
    expect(m['motion.arrive.slowFramePct']).toBe(1.5);
    expect(m['motion.arrive.mainMsPerFrame']).toBe(1.4);
  });

  it('an intent over its budget fails, with its budget', () => {
    const report = {
      motion: {
        intents: { respond: { 'day.balanced': run(9, 4) }, stream: { 'night.balanced': run(0, 1) } },
      },
    };
    const rows = evaluateBudgets(report, budgets);
    const row = (id) => rows.find((r) => r.id === id);
    expect(row('motion.respond.slowFramePct')).toMatchObject({ status: 'fail', value: 9, max: 2 });
    expect(row('motion.respond.mainMsPerFrame')).toMatchObject({ status: 'fail', value: 4 });
    expect(row('motion.stream.mainMsPerFrame')).toMatchObject({ status: 'pass' });
    expect(row('motion.lift.slowFramePct')?.status).toBe('n/a');
  });

  it('bundles the motion modules for the page, without React', async () => {
    const js = await bundleMotion();
    expect(js).toMatch(/var Motion = /);
    expect(js).toContain('playIntent');
    expect(js).toContain('handoffPath');
    expect(js).not.toMatch(/react-dom|__SECRET_INTERNALS/);
  });
});
