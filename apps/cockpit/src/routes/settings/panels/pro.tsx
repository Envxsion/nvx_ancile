/**
 * ------------------------------------------------------------------
 *  Title    |  Settings panels: Pro screens
 *  Ref      |  ST1 §6, SE3 (spec ST1)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Pro's screens, in the group that took them (GPU fleet,
 *           |  Insights and Engine insights in Models; Flow lab in
 *           |  Extensions and automations; Context packs in Knowledge
 *           |  and memory; Sync and Team in This computer).
 *  How      |  ProSurfaceView draws the screen when the licence has
 *           |  the feature and its locked state when it has not: what
 *           |  it is, and how to turn it on. Never a broken control.
 * ------------------------------------------------------------------
 */

import { ProSurfaceView } from '../../../pro/slot';

export const ProFleet = () => <ProSurfaceView id="fleet" />;
export const ProInsights = () => <ProSurfaceView id="insights" />;
export const ProEngineInsights = () => <ProSurfaceView id="engine-insights" />;
export const ProContextPacks = () => <ProSurfaceView id="context-packs" />;
export const ProFlowLab = () => <ProSurfaceView id="flow-lab" />;
export const ProSync = () => <ProSurfaceView id="sync" />;
export const ProTeam = () => <ProSurfaceView id="team" />;
