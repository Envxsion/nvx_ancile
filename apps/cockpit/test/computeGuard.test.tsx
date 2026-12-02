/**
 * ------------------------------------------------------------------
 *  Title    |  Tests: this computer's guards in the Cockpit
 *  Ref      |  0.2.0 row C2 (shell/GuardSegment, compute/ThisComputer)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The status bar segment is not drawn while all is well
 *           |  and says each state in plain words; Stop and Allow
 *           |  starting anyway call what they say; the Compute screen
 *           |  section says Unknown for a reading it could not take;
 *           |  the rule notes say which cap wins.
 * ------------------------------------------------------------------
 */

import { GB, type GuardState } from '@nvx/contracts';
import type { Rule } from '@nvx/contracts/controller';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ruleNotes } from '../src/compute/ruleNotes';
import { eventLine, ThisComputerView } from '../src/compute/ThisComputer';
import { GuardSegmentView, guardReason } from '../src/shell/GuardSegment';

const state = (over: Partial<GuardState> = {}): GuardState => ({
  enabled: true,
  at: '2026-11-13T04:30:00.000Z',
  memory: {
    level: 'ok',
    free_bytes: 9 * GB,
    total_bytes: 16 * GB,
    low_line_bytes: 2.4 * GB,
    critical_line_bytes: 1.28 * GB,
  },
  cpu_percent: 10,
  disks: [{ drive: 'C:', holds: 'Your data', free_bytes: 100 * GB, level: 'ok' }],
  disk_level: 'ok',
  disk_lines: { warn_bytes: 5 * GB, pause_bytes: 2 * GB },
  waiting: [],
  strays: [],
  start_anyway_until: null,
  ...over,
});

const stray = {
  id: 'stray_1',
  name: 'esbuild',
  pid: 9,
  reason: 'idle_burn' as const,
  owner: 'A terminal',
  since: '2026-11-13T04:00:00.000Z',
  cpu_percent: 88,
};

// The segment's "Open Compute" is a router link; these tests do not need a router, only that it says what it does.
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, className }: { children: ReactNode; className?: string }) => (
    <a href="/settings/models" className={className}>
      {children}
    </a>
  ),
  useNavigate: () => () => undefined,
}));

describe('the status bar segment', () => {
  it('is not drawn while all is well, when the guard is off, or when nothing could be read', () => {
    for (const s of [
      state(),
      state({ enabled: false, memory: { ...state().memory, level: 'critical' } }),
      undefined,
    ]) {
      const { container, unmount } = render(<GuardSegmentView state={s} />);
      expect(container.textContent).toBe('');
      unmount();
    }
  });

  it('says low memory with what waits, and offers Open Compute', () => {
    render(
      <GuardSegmentView
        defaultOpen
        state={state({
          memory: { ...state().memory, level: 'low', free_bytes: 2 * GB },
          waiting: [{ kind: 'backup', label: 'Memory backup', since: '', resource: 'memory' }],
        })}
      />,
    );
    expect(screen.getAllByText('Low memory: 1 background job waiting').length).toBeGreaterThan(0);
    expect(screen.getByText('Memory backup')).toBeTruthy();
    expect(screen.getByText('Open Compute')).toBeTruthy();
    // a turn you are watching is said not to be stopped
    expect(
      guardReason(state({ memory: { ...state().memory, level: 'low', free_bytes: 2 * GB } }))[0],
    ).toMatch(/never stopped/);
  });

  it('at very low memory offers Allow starting anyway, and it calls what it says', () => {
    const onStartAnyway = vi.fn();
    render(
      <GuardSegmentView
        defaultOpen
        onStartAnyway={onStartAnyway}
        state={state({ memory: { ...state().memory, level: 'critical', free_bytes: 0.9 * GB } })}
      />,
    );
    fireEvent.click(screen.getByText('Allow starting anyway'));
    expect(onStartAnyway).toHaveBeenCalledTimes(1);
  });

  it('names stray processes by program and Stop strays calls what it says', () => {
    const onStop = vi.fn();
    render(<GuardSegmentView defaultOpen onStopStrays={onStop} state={state({ strays: [stray] })} />);
    expect(screen.getAllByText('1 stray process').length).toBeGreaterThan(0);
    expect(screen.getByText(/esbuild, from a terminal/)).toBeTruthy();
    fireEvent.click(screen.getByText('Stop strays'));
    expect(onStop).toHaveBeenCalledTimes(1);
  });

  it('names the drive when the disk is nearly full', () => {
    render(
      <GuardSegmentView
        state={state({
          disk_level: 'warn',
          disks: [{ drive: 'C:', holds: 'Your data', free_bytes: 4 * GB, level: 'warn' }],
        })}
      />,
    );
    expect(screen.getAllByText('Disk almost full (C:)').length).toBeGreaterThan(0);
  });
});

describe('this computer, on the Compute screen', () => {
  it('says Unknown for readings it could not take, and holds nothing back', () => {
    render(
      <ThisComputerView
        state={state({
          memory: { ...state().memory, level: 'unknown', free_bytes: null, total_bytes: null },
          cpu_percent: null,
          disks: [{ drive: 'C:', holds: 'Your data', free_bytes: null, level: 'unknown' }],
        })}
      />,
    );
    expect(screen.getAllByText('Unknown').length).toBe(3);
  });

  it('lists a stray with Stop, and Stop asks for that one process only', () => {
    const onStop = vi.fn();
    render(<ThisComputerView state={state({ strays: [stray] })} onStopStrays={onStop} />);
    fireEvent.click(screen.getByText('Stop'));
    expect(onStop).toHaveBeenCalledWith(['stray_1']);
  });

  it('puts the ledger in plain words with times in 12-hour form', () => {
    expect(
      eventLine({
        id: 'a',
        at: '',
        resource: 'memory',
        kind: 'wait',
        level: null,
        label: 'Memory backup',
        count: 1,
      }),
    ).toBe('Memory backup waited');
    expect(
      eventLine({
        id: 'b',
        at: '',
        resource: 'disk',
        kind: 'level',
        level: 'paused',
        label: null,
        count: null,
      }),
    ).toBe('Disk space is very low on space');
    // What the lab's guards notice reads as plainly as the rest.
    expect(
      eventLine({
        id: 'd',
        at: '',
        resource: 'lab',
        kind: 'foreign_answer',
        level: null,
        label: 'once: bash',
        count: 1,
      }),
    ).toBe('The lab was answered by something else (once: bash) and was stopped');
    expect(
      eventLine({
        id: 'e',
        at: '',
        resource: 'lab',
        kind: 'unmatched_call',
        level: null,
        label: null,
        count: 1,
      }),
    ).toBe('Refused a model call that matched no lab run');
    // Who was paired, who was taken off, and sign-ins of the old kind that were refused.
    const session = { at: '', level: null, count: 1 } as const;
    expect(
      eventLine({ id: 'p', resource: 'session', kind: 'paired', label: 'Chrome on Windows', ...session }),
    ).toBe('Chrome on Windows was paired');
    expect(eventLine({ id: 'q', resource: 'session', kind: 'unpaired', label: null, ...session })).toBe(
      'A browser was removed',
    );
    expect(eventLine({ id: 'r', resource: 'session', kind: 'old_cookie', label: null, ...session })).toBe(
      'Refused a sign-in of the old kind',
    );
    expect(
      eventLine({
        id: 's',
        resource: 'session',
        kind: 'old_cookie',
        label: null,
        at: '',
        level: null,
        count: 3,
      }),
    ).toBe('Refused 3 sign-ins of the old kind');
    render(
      <ThisComputerView
        state={state()}
        events={[
          {
            id: 'c',
            at: '2026-11-13T15:42:00.000Z',
            resource: 'memory',
            kind: 'level',
            level: 'low',
            label: null,
            count: 0,
          },
        ]}
      />,
    );
    expect(screen.getByText(/\b[ap]m: Memory is low/i)).toBeTruthy();
  });
});

describe('what the rules decide when they disagree', () => {
  const cap = (id: string, usd: number, on_reach: 'stop_nodes' | 'notify_only', nodes?: string[]): Rule => ({
    id,
    kind: 'cost_cap',
    enabled: true,
    config: { monthly_usd: usd, on_reach, ...(nodes && { node_ids: nodes }) },
  });
  it('says nothing when they agree, and names the winner when two caps cover a node', () => {
    const nodes = [{ id: 'n1', name: 'Studio A100' }];
    expect(ruleNotes([cap('a', 100, 'stop_nodes')], nodes)).toEqual([]);
    const [note] = ruleNotes([cap('a', 200, 'notify_only'), cap('b', 50, 'stop_nodes', ['n1'])], nodes);
    expect(note).toMatch(/On Studio A100, the \$50 cap \(stops nodes\) decides/);
    expect(note).toMatch(/\$200 cap \(only tells you\) does not/);
  });
});
