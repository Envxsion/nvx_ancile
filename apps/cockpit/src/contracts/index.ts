/**
 * ------------------------------------------------------------------
 *  Title    |  The design contracts
 *  Ref      |  UR3 · packages/contracts/src/design-contract.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every contract there is, in one list, and which of
 *           |  them may have no story yet.
 *  How      |  CONTRACTS is read by the gallery check, the showcase
 *           |  export and the tests. PENDING names a contract whose
 *           |  story cannot exist yet, with the TODO that ends it;
 *           |  the check reports it as pending, never failing, and
 *           |  only while the story is truly absent.
 * ------------------------------------------------------------------
 */

import type { DesignContract } from '@nvx/contracts/design-contract';
import { approvalCard } from './approvalCard';
import { autoDecided, autoReviewSettings, similarChoice, tierChip } from './autonomy';
import { bars, lists, tables } from './barsListsTables';
import { budgetSettings } from './budget';
import { casesIntake } from './cases';
import { composer } from './composer';
import { computeGuard } from './computeGuard';
import { correctThis } from './correctThis';
import { engineCard } from './engineCard';
import { factcheckVerdict } from './factcheckVerdict';
import { controls, inputs, tabs, toggles } from './families';
import { flowNode } from './flowNode';
import { settingsJobs } from './jobs';
import { keystone } from './keystone';
import { dialogs, menus, popovers, tips, toasts } from './layers';
import { leanContextField } from './leanContext';
import { learnedSettings } from './learned';
import { mcpPool } from './mcpPool';
import { needToKnowAsk, needToKnowTrim } from './needToKnow';
import { fabricInstrument, paymentSources } from './paymentSources';
import { planCard } from './planCard';
import { portabilitySettings } from './portability';
import { presetsSettings } from './presets';
import { lamps, starting, tileBack } from './pxDetails';
import { backupsStatus, recoveredStrip } from './recovered';
import { retroSettings } from './retro';
import { searchLook, searchSettings } from './searchLook';
import { sidespace } from './sidespace';
import { terminal } from './terminal';
import { textEditor } from './textEditor';
import { tiles } from './tiles';
import { tileTabs } from './tiletabs';
import { valueMapSettings } from './valueMap';
import { workspace } from './workspace';

/**
 * LT2: a new contract is a file named `<name>.contract.ts` in this folder whose default export is one
 * DesignContract or an array of them. It is found here by name, so nobody edits this list; the lines
 * below are the contracts that came before the rule. Order: the lines below, then files by name.
 */
const found = import.meta.glob<DesignContract | readonly DesignContract[]>('./*.contract.ts', {
  eager: true,
  import: 'default',
});
const discovered: DesignContract[] = Object.keys(found)
  .sort()
  .flatMap((k) => {
    const v = found[k] as DesignContract | readonly DesignContract[];
    return Array.isArray(v) ? [...v] : [v as DesignContract];
  });

const LISTED: readonly DesignContract[] = [
  factcheckVerdict,
  approvalCard,
  composer,
  terminal,
  // EH1b
  engineCard,
  // WB2a: the search layer's look and its Settings panel.
  searchLook,
  searchSettings,
  // FW3: a flow node on the canvas, in each state a run puts it in.
  flowNode,
  // K2a
  keystone,
  paymentSources,
  fabricInstrument,
  workspace,
  // UX1a: the side space beside the thread.
  sidespace,
  // SC4: the need-to-know check's ask (inside the approval card) and trim (in a run's step).
  needToKnowAsk,
  needToKnowTrim,
  // PV2a: a plan you pay for, its maker's terms first.
  planCard,
  // IL1a: Settings › Models › What NVX Ancile has learned.
  learnedSettings,
  // PX1: the tile's back, the lamps beside the clock, the start as light.
  tileBack,
  lamps,
  starting,
  // SK1: Settings › Models › Background jobs.
  settingsJobs,
  // EH1e, MC4: the MCP servers list (lean view, Show all, servers found in other apps).
  mcpPool,
  // R1: the autonomy tier (chip, field, Settings row) and Auto review.
  tierChip,
  autoReviewSettings,
  autoDecided,
  similarChoice,
  // RF1a: Settings › Models › Spend and limits › Value by model; a notebook's tools nobody uses.
  valueMapSettings,
  leanContextField,
  // RF1b: Settings › Models › Spend and limits › Cheaper routes.
  presetsSettings,
  budgetSettings,
  retroSettings,
  // SC11: "This was wrong" on a decision, and the cases it makes.
  casesIntake,
  // C2: this computer's guards: the Compute screen's first section and the status bar segment.
  computeGuard,
  // UO1a: the first four component families in Aperture.
  controls,
  inputs,
  toggles,
  tabs,
  // DR1: what was recovered after a crash, and the tested backup row.
  recoveredStrip,
  backupsStatus,
  // UO1b: the raised layers in Aperture.
  dialogs,
  menus,
  popovers,
  tips,
  toasts,
  // UO1d: bars, lists and tables in Aperture.
  bars,
  lists,
  tables,
  // UO1c: tiles as slabs.
  tiles,
  // UO1e: the tab strip in a tile's head.
  tileTabs,
  // S5, FC5: edit a text source, and Correct this.
  textEditor,
  correctThis,
  // EX1: Settings › Storage and history › Export and import.
  portabilitySettings,
];

export const CONTRACTS: readonly DesignContract[] = [...LISTED, ...discovered];

/** A contract with no story yet, and why. Each entry ends with the row that removes it. */
export const PENDING: Readonly<Record<string, string>> = {};

export {
  approvalCard,
  autoDecided,
  autoReviewSettings,
  backupsStatus,
  bars,
  budgetSettings,
  casesIntake,
  composer,
  computeGuard,
  controls,
  dialogs,
  engineCard,
  fabricInstrument,
  factcheckVerdict,
  flowNode,
  inputs,
  keystone,
  lamps,
  leanContextField,
  learnedSettings,
  lists,
  mcpPool,
  menus,
  needToKnowAsk,
  needToKnowTrim,
  paymentSources,
  planCard,
  popovers,
  presetsSettings,
  recoveredStrip,
  retroSettings,
  searchLook,
  searchSettings,
  sidespace,
  similarChoice,
  starting,
  tables,
  tabs,
  terminal,
  tierChip,
  tileBack,
  tiles,
  tileTabs,
  tips,
  toasts,
  toggles,
  valueMapSettings,
  workspace,
};
