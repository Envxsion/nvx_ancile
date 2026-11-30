/**
 * ------------------------------------------------------------------
 *  Title    |  Tests: the one rule model for caps and schedules
 *  Ref      |  0.2.0 row C2 (compute-rules.ts)
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Stored fleet rules read through one shape; conflicting
 *           |  caps name a winner and say why the others lose; a
 *           |  start and a stop at the same time are flagged.
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import { capWinners, readRules, scheduleClashes } from '../src/compute-rules';
import type { Rule } from '../src/controller';

const cap = (
  id: string,
  usd: number,
  on_reach: 'stop_nodes' | 'block_routing' | 'notify_only',
  nodes?: string[],
): Rule => ({
  id,
  kind: 'cost_cap',
  enabled: true,
  config: { monthly_usd: usd, on_reach, ...(nodes && { node_ids: nodes }) },
});
const sched = (
  id: string,
  action: 'start' | 'stop',
  cron = '0 18 * * *',
  nodes: string[] | '*' = '*',
): Rule => ({
  id,
  kind: 'schedule',
  enabled: true,
  config: { node_ids: nodes, cron, action, tz: 'Australia/Sydney' },
});

describe('readRules', () => {
  it('reads all three stored kinds through one shape', () => {
    const lines = readRules([
      cap('c', 100, 'stop_nodes'),
      sched('s', 'stop'),
      { id: 'i', kind: 'idle_timeout', enabled: true, config: { node_ids: '*', idle_minutes: 15 } },
    ]);
    expect(lines.map((l) => [l.family, l.effect, l.limit])).toEqual([
      ['cap', 'stop_nodes', 100],
      ['schedule', 'stop', null],
      ['idle', 'stop_idle', 15],
    ]);
    expect(lines[1]?.when).toEqual({ cron: '0 18 * * *', tz: 'Australia/Sydney', weekdays: null });
  });
});

describe('conflicting caps', () => {
  it('the lowest limit that covers a node wins, and the others say why they lose', () => {
    const lines = readRules([cap('all', 200, 'notify_only'), cap('gpu', 50, 'stop_nodes', ['n1'])]);
    const w = capWinners(lines, ['n1', 'n2']);
    expect(w.get('n1')?.winner.id).toBe('gpu');
    expect(w.get('n1')?.overridden[0]?.rule.id).toBe('all');
    expect(w.get('n1')?.overridden[0]?.why).toMatch(/reached later/);
    // n2 is only covered by the cap that covers every node
    expect(w.get('n2')?.winner.id).toBe('all');
    expect(w.get('n2')?.overridden).toEqual([]);
  });

  it('with the same limit the stricter effect wins', () => {
    const w = capWinners(readRules([cap('a', 100, 'notify_only'), cap('b', 100, 'block_routing')]), ['n1']);
    expect(w.get('n1')?.winner.id).toBe('b');
    expect(w.get('n1')?.overridden[0]?.why).toMatch(/more strictly/);
  });

  it('a disabled cap decides nothing', () => {
    const off = { ...cap('a', 10, 'stop_nodes'), enabled: false } as Rule;
    expect(capWinners(readRules([off]), ['n1']).size).toBe(0);
  });
});

describe('schedule clashes', () => {
  it('flags a start and a stop at the same time on a shared node', () => {
    const lines = readRules([sched('a', 'start'), sched('b', 'stop', '0 18 * * *', ['n1'])]);
    expect(scheduleClashes(lines)).toHaveLength(1);
  });
  it('does not flag different times or different nodes', () => {
    expect(scheduleClashes(readRules([sched('a', 'start', '0 8 * * *'), sched('b', 'stop')]))).toHaveLength(
      0,
    );
    expect(
      scheduleClashes(
        readRules([sched('a', 'start', '0 8 * * *', ['n1']), sched('b', 'stop', '0 8 * * *', ['n2'])]),
      ),
    ).toHaveLength(0);
  });
});
