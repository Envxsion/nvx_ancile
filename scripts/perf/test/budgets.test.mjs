/**
 * ------------------------------------------------------------------
 *  Title    |  The budgets
 *  Ref      |  EF1 §1 · docs/testing.md (Efficiency budgets)
 *  ID       |  scripts/perf
 * ------------------------------------------------------------------
 *  Purpose  |  budgets.json holds EF1 §1's numbers and a report can
 *           |  break them: a planted breach is reported with its
 *           |  budget; a budget the harness cannot see says so
 *           |  instead of being left out; a budget with a star covers
 *           |  every route.
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import { evaluateBudgets, flatten, loadBudgets } from '../metrics.mjs';
import { makeReport } from './reports.mjs';

describe('budgets.json', () => {
  const budgets = loadBudgets();
  const byId = new Map(budgets.absolute.map((b) => [b.id, b]));

  it('holds the numbers of EF1 §1', () => {
    expect(byId.get('rest.cpu.cockpitMainThread')?.max).toBe(1);
    expect(byId.get('rest.cpu.core')?.max).toBe(0.5);
    expect(byId.get('rest.cpu.knowledge')?.max).toBe(0.5);
    expect(byId.get('rest.timers.tooFast')?.max).toBe(0);
    expect(byId.get('rest.writes.total')?.max).toBe(0);
    expect(byId.get('memory.core')?.max).toBe(250);
    expect(byId.get('memory.knowledge')?.max).toBe(400);
    expect(byId.get('memory.cockpitRenderer')?.max).toBe(350);
    expect(byId.get('memory.desktopShell')?.max).toBe(80);
    expect(byId.get('memory.total')?.max).toBe(1200);
    expect(byId.get('startup.warm')?.max).toBe(2000);
    expect(byId.get('startup.cold')?.max).toBe(5000);
    expect(byId.get('queries.n1')?.max).toBe(0);
    expect(budgets.relative.maxWorsePercent).toBe(10);
  });

  it('is checked against a report: a breach is reported with its budget', () => {
    const report = makeReport((r) => {
      r.rest.cockpit.mainThreadCpuPercent = 2.4;
      r.rest.processes.core.memoryMB = 260;
    });
    const rows = evaluateBudgets(report, budgets);
    const row = (id) => rows.find((x) => x.id === id);
    expect(row('rest.cpu.cockpitMainThread')).toMatchObject({ status: 'fail', value: 2.4, max: 1 });
    expect(row('memory.core')).toMatchObject({ status: 'fail', value: 260, max: 250 });
    expect(row('memory.knowledge')).toMatchObject({ status: 'pass' });
    expect(row('rest.timers.tooFast')).toMatchObject({ status: 'fail', value: 1 });
  });

  it('says so for a budget it cannot see, instead of leaving it out', () => {
    const row = evaluateBudgets(makeReport(), budgets).find((x) => x.id === 'memory.desktopShell');
    expect(row?.status).toBe('n/a');
    expect(row?.note).toMatch(/desktop shell/i);
  });

  it('a budget with a star covers every route', () => {
    const report = makeReport((r) => {
      r.queries.routes[0].large.statements = 33;
    });
    const rows = evaluateBudgets(report, budgets).filter((x) => x.id.startsWith('queries.route.'));
    expect(rows.map((x) => [x.id, x.status])).toEqual([
      ['queries.route.notebooks', 'fail'],
      ['queries.route.threads', 'pass'],
    ]);
  });

  it('uses the built Cockpit for start-up when there is one, and keeps the dev server beside it', () => {
    const report = makeReport((r) => {
      r.startup.built = { cold: { usableMs: 900 }, warm: { usableMs: 400 } };
    });
    const m = Object.fromEntries(flatten(report).map((x) => [x.id, x.value]));
    expect(m['startup.warm']).toBe(400);
    expect(m['startup.dev.warm']).toBe(1500);
  });
});
