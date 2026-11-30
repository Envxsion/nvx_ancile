/**
 * ------------------------------------------------------------------
 *  Title    |  Comparing perf reports
 *  Ref      |  EF1 §2 (CI), §6 · docs/testing.md (Efficiency budgets)
 *  ID       |  scripts/perf
 * ------------------------------------------------------------------
 *  Purpose  |  The comparison that CI runs can fail: a number 15%
 *           |  worse fails and one 5% worse passes; a timer at rest
 *           |  that the earlier report did not have fails, and the
 *           |  same timer on another line does not; noise below the
 *           |  floor of its unit never fails; reports of different
 *           |  versions are refused.
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import { compareReports, renderComparison } from '../compare.mjs';
import { makeReport, timer } from './reports.mjs';

describe('comparing two reports', () => {
  it('passes a report against itself', () => {
    const r = makeReport();
    const result = compareReports(r, structuredClone(r));
    expect(result.ok).toBe(true);
    expect(result.problems).toEqual([]);
  });

  it('fails when a number is 15% worse', () => {
    const before = makeReport();
    const after = makeReport((r) => {
      r.rest.processes.core.memoryMB = 230; // 200 to 230 MB
    });
    const result = compareReports(before, after);
    expect(result.ok).toBe(false);
    expect(result.problems).toHaveLength(1);
    expect(result.problems[0].message).toMatch(/Core memory: 200 MB to 230 MB \(\+15%\)/);
    expect(renderComparison(result)).toMatch(/WORSE .*Core memory/);
  });

  it('passes when a number is 5% worse', () => {
    const before = makeReport();
    const after = makeReport((r) => {
      r.rest.processes.core.memoryMB = 210;
    });
    expect(compareReports(before, after).ok).toBe(true);
  });

  it('fails a start-up that is 15% slower and passes one that is 5% slower', () => {
    const before = makeReport();
    const slower = (ms) =>
      makeReport((r) => {
        r.startup.dev.warm.usableMs = ms;
      });
    expect(compareReports(before, slower(1725)).ok).toBe(false); // 1500 to 1725
    expect(compareReports(before, slower(1575)).ok).toBe(true);
  });

  it('counts statements per route: three more on twenty is 15%', () => {
    const before = makeReport();
    const more = (n) =>
      makeReport((r) => {
        r.queries.routes[1].large.statements = n;
      });
    expect(compareReports(before, more(23)).ok).toBe(false);
    expect(compareReports(before, more(21)).ok).toBe(true);
  });

  it('does not call noise a regression: 0.20% CPU going to 0.23% is 15% worse but below the floor', () => {
    const before = makeReport((r) => {
      r.rest.processes.core.cpuPercent = 0.2;
    });
    const after = makeReport((r) => {
      r.rest.processes.core.cpuPercent = 0.23;
    });
    const result = compareReports(before, after);
    expect(result.ok).toBe(true);
    // And a real jump in the same number is caught.
    const jumped = makeReport((r) => {
      r.rest.processes.core.cpuPercent = 0.9;
    });
    expect(compareReports(before, jumped).ok).toBe(false);
  });

  it('a number that got better is reported and does not fail', () => {
    const before = makeReport();
    const after = makeReport((r) => {
      r.rest.processes.core.memoryMB = 100;
    });
    const result = compareReports(before, after);
    expect(result.ok).toBe(true);
    expect(result.changes.find((c) => c.id === 'memory.core')?.status).toBe('better');
  });

  it('something that was zero and is not fails once it is past the floor', () => {
    const before = makeReport((r) => {
      r.rest.processes.core.writeBytesNet = 0;
    });
    const small = makeReport((r) => {
      r.rest.processes.core.writeBytesNet = 2000; // under 8 KB: noise
    });
    const big = makeReport((r) => {
      r.rest.processes.core.writeBytesNet = 200_000;
    });
    expect(compareReports(before, small).ok).toBe(true);
    expect(compareReports(before, big).ok).toBe(false);
  });
});

describe('timers at rest', () => {
  it('fails when a timer appears that the earlier report did not have', () => {
    const before = makeReport();
    const after = makeReport((r) => {
      r.timers.list.push(timer('src/automations/useRuns.ts:12:3 in refetch', 5000));
      r.timers.found = 2;
      r.timers.tooFast = 2;
    });
    const result = compareReports(before, after);
    expect(result.ok).toBe(false);
    const timerProblem = result.problems.find((p) => p.kind === 'timer');
    expect(timerProblem?.message).toMatch(/useRuns\.ts.*every 5\.0 s/);
    expect(renderComparison(result)).toMatch(/NEW TIMER .*useRuns\.ts/);
  });

  it('the same timer on another line is the same timer', () => {
    const before = makeReport();
    const after = makeReport((r) => {
      r.timers.list = [timer('src/health/useHealth.ts:97:12 in poll', 15_000)];
    });
    expect(compareReports(before, after).problems.filter((p) => p.kind === 'timer')).toEqual([]);
  });

  it('the same library timer after the dependencies were re-bundled is the same timer', () => {
    const before = makeReport((r) => {
      r.timers.list = [timer('deps/chunk-D5XFRZEO.js:1756:46 in #updateRefetchInterval', 15_000)];
    });
    const after = makeReport((r) => {
      r.timers.list = [timer('deps/chunk-Q7LMN2AB.js:1802:46 in #updateRefetchInterval', 15_000)];
    });
    expect(compareReports(before, after).problems.filter((p) => p.kind === 'timer')).toEqual([]);
  });

  it('a timer that went away is noted and does not fail', () => {
    const before = makeReport();
    const after = makeReport((r) => {
      r.timers.list = [];
      r.timers.found = 0;
      r.timers.tooFast = 0;
    });
    const result = compareReports(before, after);
    expect(result.ok).toBe(true);
    expect(result.timers.map((t) => t.status)).toContain('gone');
  });

  it('a new timer that stays within a minute is listed by the report and is not a regression', () => {
    const before = makeReport();
    const after = makeReport((r) => {
      r.timers.list.push(timer('src/lib/telemetry.ts:151:17 in startTelemetry', 60_000));
    });
    expect(compareReports(before, after).ok).toBe(true);
  });
});

describe('reports that cannot be compared', () => {
  it('refuses reports of different versions', () => {
    const result = compareReports(
      makeReport(),
      makeReport((r) => {
        r.schema = 2;
      }),
    );
    expect(result.ok).toBe(false);
    expect(result.problems[0].kind).toBe('schema');
  });

  it('says so when they come from different machines', () => {
    const result = compareReports(
      makeReport(),
      makeReport((r) => {
        r.host.platform = 'win32';
        r.host.cpuModel = 'Another CPU';
      }),
    );
    expect(result.notes.join(' ')).toMatch(/different machines/);
  });
});
