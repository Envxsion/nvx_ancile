/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: this computer's guards
 *  Ref      |  UR3 · 0.2.0 row C2 · contracts/computeGuard.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every state the contract declares: all well, low
 *           |  memory, very low memory, disk low, stray processes,
 *           |  readings that cannot be taken, a read that is still
 *           |  loading or failed, hard text, and the whole Compute
 *           |  screen with and without nodes.
 *  How      |  The section and the bar's segment are drawn from plain
 *           |  data (ThisComputerView, GuardSegmentView). The two
 *           |  screen states draw ComputeScreen against fixed answers.
 * ------------------------------------------------------------------
 */

import { GB, type GuardEvent, type GuardState } from '@nvx/contracts';
import type { ReactNode } from 'react';
import { quietCore } from '../../testbed/gallery/core';
import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { computeGuard } from '../contracts/computeGuard';
import { GuardSegmentView } from '../shell/GuardSegment';
import { ComputeScreen } from './ComputeScreen';
import { ThisComputerView } from './ThisComputer';

const NOW = '2026-11-13T04:30:00.000Z';

/** The tile scrolls when the section is taller than it, as the Compute panel does in Settings. */
const FIT = {
  minWidth: 0,
  height: '100%',
  boxSizing: 'border-box',
  overflow: 'auto',
  overscrollBehavior: 'contain',
  scrollPadding: 16,
} as const;

const screen = (c: StoryCtx, nodes: unknown[]) => {
  seedScreen(c, nodes);
  return (
    <div style={{ ...FIT, padding: 12 }}>
      <ComputeScreen />
    </div>
  );
};

const state = (over: Partial<GuardState> = {}): GuardState => ({
  enabled: true,
  at: NOW,
  memory: {
    level: 'ok',
    free_bytes: 9.4 * GB,
    total_bytes: 16 * GB,
    low_line_bytes: 2.4 * GB,
    critical_line_bytes: 1.28 * GB,
  },
  cpu_percent: 14,
  disks: [{ drive: 'C:', holds: 'Your data and the database', free_bytes: 212 * GB, level: 'ok' }],
  disk_level: 'ok',
  disk_lines: { warn_bytes: 5 * GB, pause_bytes: 2 * GB },
  waiting: [],
  strays: [],
  start_anyway_until: null,
  ...over,
});

const stray = (id: string, name: string, over: Partial<GuardState['strays'][number]> = {}) => ({
  id,
  name,
  pid: 4000 + id.length,
  reason: 'owner_ended' as const,
  owner: 'A terminal',
  since: NOW,
  cpu_percent: null,
  ...over,
});

const events = (): GuardEvent[] => [
  {
    id: 'e1',
    at: '2026-11-13T04:12:00.000Z',
    resource: 'memory',
    kind: 'level',
    level: 'low',
    label: null,
    count: 2,
  },
  {
    id: 'e2',
    at: '2026-11-13T04:12:01.000Z',
    resource: 'memory',
    kind: 'wait',
    level: null,
    label: 'Memory backup',
    count: 1,
  },
  {
    id: 'e3',
    at: '2026-11-13T04:20:00.000Z',
    resource: 'memory',
    kind: 'level',
    level: 'ok',
    label: null,
    count: 0,
  },
];

function show(
  s: GuardState | undefined,
  o: { loading?: boolean; events?: GuardEvent[]; open?: boolean } = {},
): ReactNode {
  return (
    <div style={{ ...FIT, display: 'grid', gridTemplateColumns: 'minmax(0, 1fr)', gap: 12, padding: 12 }}>
      <div
        role="group"
        className="statusbar"
        style={{ gridArea: 'auto', position: 'static', minWidth: 0, width: '100%' }}
        aria-label="Status"
      >
        <span className="ap-bar__spacer" />
        <GuardSegmentView state={s} defaultOpen={o.open ?? false} />
      </div>
      <ThisComputerView
        state={s}
        loading={o.loading ?? false}
        events={o.events ?? []}
        onStopStrays={() => undefined}
        onStartAnyway={() => undefined}
        onOpenSettings={() => undefined}
      />
    </div>
  );
}

const lowMemory = () =>
  state({
    memory: { ...state().memory, level: 'low', free_bytes: 2.1 * GB },
    waiting: [
      { kind: 'backup', label: 'Memory backup', since: NOW, resource: 'memory' },
      { kind: 'automation', label: 'Weekly review', since: NOW, resource: 'memory' },
    ],
  });

function seedScreen(c: StoryCtx, nodes: unknown[]) {
  quietCore(c);
  c.api('GET', '/guard', state());
  c.api('GET', '/guard/events', { items: [] });
  c.api('GET', '/compute/status', { configured: true, reachable: true, sample: false, provider: 'runpod' });
  c.api('GET', '/compute/provider', {
    kind: 'runpod',
    connected: true,
    detail: 'Connected',
    key_saved: true,
  });
  c.api('GET', '/compute/nodes', { items: nodes });
  c.api('GET', '/compute/costs', {
    month: '2026-11',
    nodes: [],
    total_to_date: nodes.length ? 12.4 : 0,
    projected_total: nodes.length ? 31 : 0,
    cap: 100,
  });
  c.api('GET', '/compute/rules', { items: [] });
}

export default defineStories({
  id: 'compute.guard',
  title: 'This computer’s guards',
  minTile: [320, 160],
  maturity: 'draft',
  meta: { layer: 2, intent: 'monitor', attention: 'low' },
  contract: computeGuard,
  states: {
    loading: () => show(undefined, { loading: true }),
    empty: (c) => screen(c, []),
    error: () => show(undefined),
    partial: na(
      'The three readings come whole from Core, or each says Unknown (the unknown readings state).',
    ),
    cancelled: na(
      'Waiting work resumes by itself; nothing here is started by a click that could be cancelled.',
    ),
    offline: () => show(undefined),
    private: na('Nothing here is about a notebook: the guards read numbers about this computer.'),
    noKey: na('No key is needed: the guards call no model.'),
    overBudget: na('Nothing here spends; costs and caps are the section below it.'),
    modelUnavailable: na('No model is called.'),
    aLotOfData: na(
      'At most a few drives and a handful of strays are listed; the hard text story draws long ones.',
    ),
    hardText: (c) =>
      show(
        state({
          strays: [
            stray('s1', `${c.str.model.replace(/\s/g, '-')}-with-a-very-long-program-name`, {
              owner: `${c.str.title} terminal`,
            }),
            stray('s2', 'esbuild', { reason: 'idle_burn', cpu_percent: 187 }),
          ],
          disks: [
            {
              drive: 'D:',
              holds: `${c.str.label} and the database`,
              free_bytes: 4.2 * GB,
              level: 'warn',
            },
          ],
          disk_level: 'warn',
        }),
      ),

    normal: () => show(state()),
    lowMemory: () => show(lowMemory(), { events: events() }),
    criticalMemory: () =>
      show(
        state({
          memory: { ...state().memory, level: 'critical', free_bytes: 0.9 * GB },
          waiting: [{ kind: 'automation', label: 'Weekly review', since: NOW, resource: 'memory' }],
        }),
      ),
    diskLow: () =>
      show(
        state({
          disks: [{ drive: 'C:', holds: 'Your data and the database', free_bytes: 3.8 * GB, level: 'warn' }],
          disk_level: 'warn',
        }),
      ),
    strays: () =>
      show(
        state({
          strays: [
            stray('s1', 'node', { owner: 'The Claude Code bridge' }),
            stray('s2', 'bash'),
            stray('s3', 'esbuild', { reason: 'idle_burn', cpu_percent: 92 }),
          ],
        }),
      ),
    unknownReadings: () =>
      show(
        state({
          memory: { ...state().memory, level: 'unknown', free_bytes: null, total_bytes: null },
          cpu_percent: null,
          disks: [{ drive: 'C:', holds: 'Your data', free_bytes: null, level: 'unknown' }],
          disk_level: 'unknown',
        }),
      ),
    nodes: (c) =>
      screen(c, [
        {
          id: 'n1',
          provider: 'runpod',
          provider_ref: 'abc123',
          name: 'Studio A100',
          gpu_type: 'NVIDIA A100 80GB',
          region: 'EU-RO-1',
          observed_state: 'running',
          desired_state: 'running',
          endpoint_url: 'https://example.invalid/v1',
          served_models: ['llama-3.3-70b-instruct'],
          hourly_rate: 1.19,
          storage_rate_month: 10,
          healthy: true,
          last_activity_at: c.ago(4 * 60_000),
        },
      ]),
  },
});
