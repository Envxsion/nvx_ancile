/**
 * ------------------------------------------------------------------
 *  Title    |  Node schedules through a clock change
 *  Ref      |  ROADMAP SD1 · services/controller/src/rules/schedule.ts
 *  ID       |  controller
 * ------------------------------------------------------------------
 *  Purpose  |  A node schedule fires once through the spring jump and
 *           |  the fall back, with a fake clock and no nodes.
 *  How      |  evaluateSchedule is called as the runner calls it, minute
 *           |  by minute, passing the last fire time each time.
 * ------------------------------------------------------------------
 */
import { describe, expect, it } from 'vitest';
import { evaluateSchedule } from '../../src/rules/schedule';
import type { NodeView } from '../../src/rules/types';

const node: NodeView = {
  id: 'n1',
  name: 'A100 box',
  state: 'running',
  lastActivityAt: null,
  runningSince: null,
  hasLiveOperation: false,
};

/** Every instant the rule fires, evaluated once a minute from `from` for `hours`. */
function fires(cron: string, tz: string, from: string, hours: number): string[] {
  const rule = {
    id: 'r',
    kind: 'schedule' as const,
    enabled: true,
    config: { node_ids: '*' as const, cron, action: 'stop' as const, tz },
  };
  const out: string[] = [];
  let last: Date | null = new Date(from);
  for (let m = 5; m <= hours * 60; m += 5) {
    const now = new Date(new Date(from).getTime() + m * 60_000);
    const r = evaluateSchedule(rule, [node], last, now);
    if (r.firedAt) {
      out.push(r.firedAt.toISOString());
      last = r.firedAt;
    }
  }
  return out;
}

describe('a node schedule through a clock change', () => {
  it('stops nodes at 02:30 once on the day the clock jumps forward (New York, 8 March 2026)', () => {
    const got = fires('30 2 * * *', 'America/New_York', '2026-03-07T12:00:00Z', 72);
    // 07 Mar 02:30 EST is 07:30Z; on the 8th there is no 02:30, so it fires at the jump, 07:00Z (03:00 EDT).
    expect(got).toEqual(['2026-03-08T07:00:00.000Z', '2026-03-09T06:30:00.000Z', '2026-03-10T06:30:00.000Z']);
  });

  it('stops nodes at 01:30 once on the day the clock falls back (New York, 1 November 2026)', () => {
    const got = fires('30 1 * * *', 'America/New_York', '2026-10-31T12:00:00Z', 72);
    // The 01:30 on 1 Nov happens twice (05:30Z and 06:30Z): only the first fires.
    expect(got).toEqual(['2026-11-01T05:30:00.000Z', '2026-11-02T06:30:00.000Z', '2026-11-03T06:30:00.000Z']);
  });

  it('fires a schedule at an hour that exists every day, once a day, through both', () => {
    for (const [from, tz] of [
      ['2026-03-06T12:00:00Z', 'America/New_York'],
      ['2026-10-31T12:00:00Z', 'America/New_York'],
      ['2026-10-02T12:00:00Z', 'Australia/Melbourne'],
      ['2026-04-02T12:00:00Z', 'Australia/Melbourne'],
    ] as const) {
      const got = fires('0 19 * * *', tz, from, 96);
      expect(got).toHaveLength(4);
    }
  });
});
