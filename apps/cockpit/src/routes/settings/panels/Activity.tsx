/**
 * ------------------------------------------------------------------
 *  Title    |  Activity
 *  Ref      |  ST1 §2 (spec ST1) · SE4
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Three views of one record under Health: Approvals (what
 *           |  agents asked and how it was answered; it was called
 *           |  Decisions), Runs (the run ledger, RL1c) and Logs. Traces
 *           |  are one step further in: a run's record opens its trace.
 *  How      |  One tab shows at a time. The tab is in the address
 *           |  (?tab=logs), so a reload, Back and a link land on the
 *           |  same view. Showing one at a time also keeps the filters
 *           |  each view keeps in the address (?level=error on Logs,
 *           |  ?status=error on Traces) from meeting.
 * ------------------------------------------------------------------
 */

import { Segmented } from '@nvx/aperture';
import { lazy, Suspense } from 'react';
import { useFilters } from '../../../lib/useFilters';
import { oneOf } from '../../../lib/viewState';
import { LogsScreen } from '../../../ops/LogsScreen';
import { TracesScreen } from '../../../ops/TracesScreen';
import { Skeleton } from '../../../ui/primitives';
import { LiveDecisions } from '../../admin/live';
import { DemoOr } from './DemoOr';
import { DemoDecisions, DemoLogs } from './demo';

const TABS = [
  { value: 'approvals', label: 'Approvals' },
  { value: 'runs', label: 'Runs' },
  { value: 'logs', label: 'Logs' },
] as const;
// 'traces' is not a tab of its own: a run's record opens it (?tab=traces&trace=...), and old links still land there.
type Tab = (typeof TABS)[number]['value'] | 'traces';
const IDS = [...TABS.map((t) => t.value), 'traces'] as const;

// RL1c: the Runs view is its own chunk, loaded when the tab is opened.
const RunsPanel = lazy(() => import('../../../activity/runs/RunsPanel'));
const Runs = () => (
  <Suspense fallback={<Skeleton lines={5} label="Loading runs" />}>
    <RunsPanel />
  </Suspense>
);

const Approvals = () => <DemoOr sample={DemoDecisions} real={LiveDecisions} />;
const Logs = () => <DemoOr sample={DemoLogs} real={LogsScreen} />;

export function Activity() {
  const { filters, set } = useFilters();
  const tab = oneOf(filters.tab, IDS, 'approvals');
  return (
    <div className="st-activity">
      <Segmented<Tab>
        label="Activity"
        size="sm"
        value={tab === 'traces' ? 'runs' : tab}
        // Leaving a view leaves its filters behind: they mean nothing to the next.
        onChange={(next) =>
          set({
            tab: next === 'approvals' ? undefined : next,
            level: undefined,
            service: undefined,
            component: undefined,
            since: undefined,
            follow: undefined,
            trace: undefined,
            status: undefined,
            find: undefined,
          })
        }
        options={TABS.map((t) => ({ value: t.value, label: t.label }))}
      />
      <div
        className="st-activity__body"
        role="tabpanel"
        aria-label={tab === 'traces' ? 'Traces' : TABS.find((t) => t.value === tab)?.label}
      >
        {tab === 'approvals' ? (
          <Approvals />
        ) : tab === 'runs' ? (
          <Runs />
        ) : tab === 'traces' ? (
          <TracesScreen />
        ) : (
          <Logs />
        )}
      </div>
    </div>
  );
}
