/**
 * ------------------------------------------------------------------
 *  Title    |  Settings panels: Health
 *  Ref      |  ST1 §2, SE4 (spec ST1)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Health is a page in the Settings shell, for when
 *           |  something is wrong: each service lit or dark with its
 *           |  reason, Activity (approvals, runs and traces, logs)
 *           |  and the self-check.
 *  How      |  Wraps what was Admin › Health, Decisions, Traces, Logs
 *           |  and Diagnostics.
 * ------------------------------------------------------------------
 */

import { DiagnosticsScreen } from '../../../ops/DiagnosticsScreen';
import { HealthScreen } from '../../../ops/HealthScreen';
import { Activity as ActivityTabs } from './Activity';
import { DemoOr } from './DemoOr';
import { DemoHealth } from './demo';

export const Services = () => <DemoOr sample={DemoHealth} real={HealthScreen} />;
export const Activity = ActivityTabs;
export const Diagnostics = DiagnosticsScreen;
