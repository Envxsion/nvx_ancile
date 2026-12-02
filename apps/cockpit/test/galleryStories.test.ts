/**
 * ------------------------------------------------------------------
 *  Title    |  The components that must have stories
 *  Ref      |  LI1 · docs/testing.md (States gallery, Registering)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A ratchet: the components below have a story beside
 *           |  them, with every standard state present (or `na` with a
 *           |  reason), and a story that goes missing fails the build.
 *           |  A new UI component joins the list in the change that
 *           |  adds it; the list only grows.
 *  How      |  Importing a story file runs defineStories(), which
 *           |  throws for a missing state or a short reason, so a
 *           |  broken story fails here too, long before the gallery.
 * ------------------------------------------------------------------
 */

import { describe, expect, it } from 'vitest';
import { MIN_NA_REASON, STANDARD_STATES } from '../testbed/gallery/dims';
import type { Story } from '../testbed/gallery/types';

const modules = import.meta.glob<Story>('../src/**/*.stories.tsx', { eager: true, import: 'default' });
const stories = Object.values(modules);
const byId = new Map(stories.map((s) => [s.id, s]));

/** Component id → where its story lives. */
const REQUIRED: Record<string, string> = {
  'thread.composer': 'thread/Composer.stories.tsx',
  'thread.message': 'thread/Message.stories.tsx',
  'approvals.card': 'approvals/ApprovalDialog.stories.tsx',
  'engines.model-chip': 'engines/ModelChip.stories.tsx',
  'shell.status-bar': 'shell/StatusBar.stories.tsx',
  // CC1: the sidebar as a status board, and the start card on Home
  'shell.rail': 'shell/Rail.stories.tsx',
  'help.start-card': 'help/StartCard.stories.tsx',
  'shell.link-gone': 'shell/LinkGone.stories.tsx',
  'sources.card': 'sources/SourceCard.stories.tsx',
  'memory.entry': 'memory/MemoryBrowser.stories.tsx',
  'settings.row': 'routes/settings/SettingRow.stories.tsx',
  'settings.screen': 'routes/settings/Settings.stories.tsx',
  'settings.jobs': 'routes/settings/Jobs.stories.tsx',
  'notify.toast': 'notify/Toast.stories.tsx',
  'worktrees.card': 'worktrees/Worktrees.stories.tsx',
  // AB1
  'fleet.board': 'fleet/Board.stories.tsx',
  'ui.menu': 'ui/Menu.stories.tsx',
  'menus.object': 'menus/ObjectMenu.stories.tsx',
  'chips.quick': 'chips/QuickSettings.stories.tsx',
  'notebooks.stop-runs': 'notebooks/StopRunsDialog.stories.tsx',
  'ui.popover': 'ui/Popover.stories.tsx',
  'ui.state-kit': 'ui/StateKit.stories.tsx',
  'palette.command': 'palette/Command.stories.tsx',
  'aperture.materials': 'ui/Materials.stories.tsx',
  // UO1b: the raised layers
  'aperture.dialogs': 'ui/Dialogs.stories.tsx',
  'aperture.menus': 'ui/Menus.stories.tsx',
  'aperture.popovers': 'ui/Popovers.stories.tsx',
  'aperture.tips': 'ui/Tips.stories.tsx',
  'aperture.toasts': 'ui/Toasts.stories.tsx',
  // UO1d: bars, lists and tables
  'aperture.bars': 'ui/Bars.stories.tsx',
  'aperture.lists': 'ui/Lists.stories.tsx',
  'aperture.tables': 'ui/Tables.stories.tsx',
  // UO1c: tiles as slabs
  'aperture.tiles': 'ui/Tiles.stories.tsx',
  // UO1e: the tab strip in a tile's head
  'aperture.tiletabs': 'ui/TileTabs.stories.tsx',
  'light.cycle': 'light/Light.stories.tsx',
  'activity.runs': 'activity/runs/RunsList.stories.tsx',
  'thread.verdict': 'thread/Verdict.stories.tsx',
  'contracts.card': 'contracts/ContractCard.stories.tsx',
  'runtime.attention-ledger': 'runtime/AttentionLedger.stories.tsx',
  'fabric.sources': 'fabric/PaymentSources.stories.tsx',
  'fabric.instrument': 'fabric/FabricInstrument.stories.tsx',
  'fabric.seam': 'fabric/SeamNote.stories.tsx',
  'workspace.tiler': 'workspace/Workspace.stories.tsx',
  'workspace.sidespace': 'workspace/SideSpace.stories.tsx',
  // WS5a
  'workspace.windows': 'workspace/Windows.stories.tsx',
  // PX1
  'workspace.back': 'workspace/TileBack.stories.tsx',
  'shell.lamps': 'shell/Lamps.stories.tsx',
  'app.starting': 'app/StartingLights.stories.tsx',
  'plans.cards': 'fabric/PlanCards.stories.tsx',
  // R1
  'auto.tiers': 'auto/Tiers.stories.tsx',
  'auto.review-settings': 'auto/AutoReviewSettings.stories.tsx',
  // AZ1
  'auto.decided': 'auto/AutoDecided.stories.tsx',
  'approvals.similar': 'approvals/SimilarChoice.stories.tsx',
  // RP1a
  'repos.workspace': 'repos/RepoWorkspace.stories.tsx',
  // M11
  'receipt.context': 'receipt/ContextReceipt.stories.tsx',
  'sources.test-search': 'sources/TestSearch.stories.tsx',
  // RP1bc
  'repos.tree': 'repos/BranchTree.stories.tsx',
  'repos.conflicts': 'repos/Conflicts.stories.tsx',
  // NK2a
  'notes.review': 'notes/Review.stories.tsx',
  'notes.inbox': 'notes/Inbox.stories.tsx',
  'notes.comments': 'notes/Comments.stories.tsx',
  'notes.timeline': 'notes/Timeline.stories.tsx',
  // CC5
  'handoff.dialog': 'handoff/HandoffDialog.stories.tsx',
  // NK2b
  'notes.source': 'notes/Source.stories.tsx',
  'keystone.notes': 'keystone/NoteActions.stories.tsx',
  // H5a
  'help.whats-new': 'help/WhatsNewPage.stories.tsx',
  // DI3e
  'surfaces.plan': 'surfaces/kinds/Plan.stories.tsx',
  'surfaces.changes': 'surfaces/kinds/Changes.stories.tsx',
  // CMP1b
  'surfaces.canvas': 'surfaces/kinds/Canvas.stories.tsx',
};

describe('stories', () => {
  it('exist for every component on the list, where the list says', () => {
    for (const [id, file] of Object.entries(REQUIRED)) {
      expect(byId.has(id), `${id} has no story: add apps/cockpit/src/${file}`).toBe(true);
      expect(
        Object.keys(modules).some((p) => p.endsWith(file)),
        `${id} should live in ${file}`,
      ).toBe(true);
    }
  });

  it('have unique ids', () => {
    expect(new Set(stories.map((s) => s.id)).size).toBe(stories.length);
  });

  it('cover every standard state, as a state or na with a reason', () => {
    for (const s of stories)
      for (const name of STANDARD_STATES) {
        const state = s.states[name];
        expect(state, `${s.id} is missing ${name}`).toBeDefined();
        if (state && 'na' in state)
          expect(
            state.na.trim().length,
            `${s.id} / ${name}: say why in ${MIN_NA_REASON}+ characters`,
          ).toBeGreaterThanOrEqual(MIN_NA_REASON);
      }
  });

  it('give each story at least one state of its own, drawn', () => {
    for (const s of stories) {
      const drawn = Object.entries(s.states).filter(([, v]) => !('na' in v));
      expect(drawn.length, `${s.id} draws no state`).toBeGreaterThan(0);
    }
  });

  it('keep the minimum tile a real size', () => {
    for (const s of stories) {
      expect(s.minTile[0], `${s.id} minTile width`).toBeGreaterThanOrEqual(240);
      expect(s.minTile[1], `${s.id} minTile height`).toBeGreaterThan(0);
    }
  });
});
