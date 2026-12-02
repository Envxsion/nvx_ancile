/**
 * ------------------------------------------------------------------
 *  Title    |  Settings panels
 *  Ref      |  ST1 §2, §12 (spec ST1)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The screens the Cockpit had before ST1 (API keys, the
 *           |  Claude Code card, Usage, Compute, Memory, Permissions,
 *           |  Plugins, Automations, Storage, Licence, Health, and so
 *           |  on) are now sections of the group that took them. Each
 *           |  keeps its own component and its own behaviour; the
 *           |  page only decides where it sits.
 *  How      |  PanelHost draws the panel a row names (control kind
 *           |  `panel`, id from the registry's PANEL_IDS). The code of
 *           |  each is its own chunk, fetched when its section is
 *           |  opened or the row is reached, so Settings opens at
 *           |  once and the first download is untouched. One failing
 *           |  panel shows its own card and the rest of the page keeps
 *           |  working.
 *  Note     |  The panels live in panels/*.tsx, one file per group,
 *           |  and wrap what exists. A test checks every panel id has
 *           |  a component.
 * ------------------------------------------------------------------
 */

import type { PanelId } from '@nvx/contracts/settings-registry';
import { type ComponentType, type LazyExoticComponent, Suspense } from 'react';
import { ErrorBoundary } from '../../ui/ErrorBoundary';
import { lazyChunk } from '../../ui/lazyHost';
import { Skeleton } from '../../ui/primitives';
import { useSectionSeen } from './context';

const models = () => import('./panels/models');
const pro = () => import('./panels/pro');
const knowledge = () => import('./panels/knowledge');
const privacy = () => import('./panels/privacy');
const extensions = () => import('./panels/extensions');
const computer = () => import('./panels/computer');
const health = () => import('./panels/health');
// IL1a: What NVX Ancile has learned.
const learned = () => import('./panels/learned');
// RF1a: Value by model (the value map).
const valueMap = () => import('./panels/valueMap');
// RF1b: Cheaper routes (Plan, Build, Review and Budget).
const presets = () => import('./panels/presets');
const budget = () => import('./panels/budget');
// RF1c: What I’d change (the weekly card).
const retro = () => import('./panels/retro');
// FR1: Free models (the free catalogue).
const free = () => import('./panels/free');
// CD1a: Code intelligence (the language servers).
const codeServers = () => import('./panels/codeServers');
// BA1: Follow a checkout (the desktop app runs a local build).
const follow = () => import('./panels/follow');

export const PANELS: Readonly<Record<PanelId, LazyExoticComponent<ComponentType>>> = {
  accounts: lazyChunk(models, 'Accounts'),
  claudeCode: lazyChunk(models, 'ClaudeCode'),
  engines: lazyChunk(models, 'Engines'),
  models: lazyChunk(models, 'Models'),
  helperModels: lazyChunk(models, 'HelperModels'),
  routing: lazyChunk(models, 'Routing'),
  planLimits: lazyChunk(models, 'PlanLimits'),
  compute: lazyChunk(models, 'Compute'),
  proFleet: lazyChunk(pro, 'ProFleet'),
  proInsights: lazyChunk(pro, 'ProInsights'),
  proEngineInsights: lazyChunk(pro, 'ProEngineInsights'),
  proContextPacks: lazyChunk(pro, 'ProContextPacks'),
  proFlowLab: lazyChunk(pro, 'ProFlowLab'),
  proSync: lazyChunk(pro, 'ProSync'),
  proTeam: lazyChunk(pro, 'ProTeam'),
  memory: lazyChunk(knowledge, 'Memory'),
  memoryBackup: lazyChunk(knowledge, 'MemoryBackup'),
  sources: lazyChunk(knowledge, 'Sources'),
  reviewerCheck: lazyChunk(privacy, 'ReviewerCheck'),
  // R1: the tier for every private notebook, and Auto review.
  privateTier: lazyChunk(privacy, 'PrivateTier'),
  autoReview: lazyChunk(privacy, 'AutoReview'),
  safetyLimits: lazyChunk(privacy, 'SafetyLimits'),
  grants: lazyChunk(privacy, 'Grants'),
  privateNotebooks: lazyChunk(privacy, 'PrivateNotebooks'),
  leaves: lazyChunk(privacy, 'Leaves'),
  tools: lazyChunk(extensions, 'Tools'),
  mcpServers: lazyChunk(extensions, 'McpServers'),
  claudeMcp: lazyChunk(extensions, 'ClaudeMcp'),
  connectedApps: lazyChunk(extensions, 'ConnectedApps'),
  automations: lazyChunk(extensions, 'Automations'),
  licence: lazyChunk(computer, 'Licence'),
  storage: lazyChunk(computer, 'Storage'),
  trash: lazyChunk(computer, 'Trash'),
  desktop: lazyChunk(computer, 'Desktop'),
  moving: lazyChunk(computer, 'Moving'),
  lastGood: lazyChunk(computer, 'LastGood'),
  safeMode: lazyChunk(computer, 'SafeMode'),
  services: lazyChunk(health, 'Services'),
  activity: lazyChunk(health, 'Activity'),
  diagnostics: lazyChunk(health, 'Diagnostics'),
  search: lazyChunk(privacy, 'Search'),
  paymentSources: lazyChunk(models, 'PaymentSources'),
  // PV2a: the plans you pay for, each with its maker's terms first.
  plans: lazyChunk(models, 'Plans'),
  learned: lazyChunk(learned, 'Learned'),
  valueMap: lazyChunk(valueMap, 'ValueMap'),
  presets: lazyChunk(presets, 'Presets'),
  // BG1: every free allowance and spend cap, against its use.
  budget: lazyChunk(budget, 'Budget'),
  retro: lazyChunk(retro, 'Retro'),
  // FR1: the free models and plans, with their limits and data terms.
  freeModels: lazyChunk(free, 'FreeModels'),
  // CD1a: Settings › Extensions and automations › Code intelligence.
  codeServers: lazyChunk(codeServers, 'CodeServers'),
  // BA1: Settings › This computer › Desktop › Follow a checkout.
  followCheckout: lazyChunk(follow, 'FollowCheckout'),
  // Settings › This computer › Paired browsers.
  pairedBrowsers: lazyChunk(computer, 'PairedBrowsers'),
};

/** The panel a row stands for, with its own loading state and its own failure card. */
export function PanelHost({ id }: { id: PanelId }) {
  const Panel = PANELS[id];
  // A folded section loads nothing, and asks Core nothing, until it is opened.
  const seen = useSectionSeen();
  if (!seen) return <div className="st-panel" data-panel={id} />;
  return (
    <div className="st-panel" data-panel={id}>
      <ErrorBoundary scope="panel" label="This part of Settings">
        <Suspense fallback={<Skeleton lines={4} label="Loading" />}>
          <Panel />
        </Suspense>
      </ErrorBoundary>
    </div>
  );
}
