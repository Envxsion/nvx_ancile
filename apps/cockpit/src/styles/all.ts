/**
 * ------------------------------------------------------------------
 *  Title    |  Global stylesheets
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every stylesheet the shell loads up front, in cascade
 *           |  order: the family tokens, then Ancile's identity, then
 *           |  the preference layer, the Pro layer and the app styles.
 *  How      |  main.tsx imports this one file; so does the states
 *           |  gallery (testbed/gallery.tsx), so what it draws is
 *           |  styled exactly as the app is. Add a global stylesheet
 *           |  here, never in main.tsx.
 * ------------------------------------------------------------------
 */

import '@nvx/aperture/tokens.css';
import '@nvx/aperture/ancile.css';
import '@nvx/aperture/prefs.css';
import '@nvx/aperture/pro.css';
import '@nvx/aperture/materials.css';
import '@nvx/aperture/fidelity.css';
import '@nvx/aperture/access.css';
import '@nvx/aperture/context.css';
import './base.css';
// UO1a: the component families. After base.css, so a family recipe wins over the old element defaults.
import '@nvx/aperture/button.css';
import '@nvx/aperture/input.css';
import '@nvx/aperture/toggle.css';
import '@nvx/aperture/tabs.css';
import '@nvx/aperture/section.css';
// UO1b: the raised layers (dialogs, menus, popovers and hover cards, tooltips, toasts).
import '@nvx/aperture/dialog.css';
import '@nvx/aperture/menu.css';
import '@nvx/aperture/popover.css';
import '@nvx/aperture/tooltip.css';
import '@nvx/aperture/toast.css';
// UO1d: bars, lists and tables.
import '@nvx/aperture/bar.css';
import '@nvx/aperture/list.css';
import '@nvx/aperture/table.css';
// UO1c: tiles as slabs.
import '@nvx/aperture/tile.css';
// UO1e: the tab strip in a tile's head.
import '@nvx/aperture/tiletabs.css';
import './shell.css';
import './terminal.css';
import './workspace.css';
import './thread.css';
import './identity.css';
import './keyboard.css';
import './overlays.css';
import './pages.css';
import './kit.css';
import './icons.css';
import './menus.css';
import './press.css';
import './window.css';
import './bulk.css';
import './filepick.css';
import './tags.css';
import './storage.css';
// CC1: calm chrome (the sidebar's sections and rows, the start card, the status bar's lamps).
import './calm.css';
import './history.css';
import './undo.css';
import './worktrees.css';
import './newtext.css';
import './qol.css';
import './quick.css';
import './source-meta.css';
import './viewer.css';
import './composer.css';
import './spaces.css';
import './memory.css';
import './models.css';
import './trust.css';
import './selcheck.css';
import './answers.css';
import './branching.css';
import './compute.css';
import './wake.css';
import './ops.css';
import './repos.css';
import './engines.css';
import './auto.css';
import './code.css';
import './artifacts.css';
import './artifact-windows.css';
import './edge.css';
import './interpreter.css';
import './images.css';
import './receipt.css';
import './taskstate.css';
import './repotree.css';
// NK2a: reviewing an agent's changes to notes.
import './notes-review.css';
import './diagrams.css';
// W3: prompts, personas and transformations.
import './prompts.css';
// CC5: handoff packs.
import './handoff.css';
// LB46: the lab composer's strip.
import './lab46.css';
// B2: Beam results folded under the fused answer.
import './beam-results.css';
// H5a: the What is new page in the guide.
import './news.css';
// M13a: learned skills.
import './skills.css';
// DI3 part A: surfaces (questions, forms, comparisons, action cards).
import './surfaces.css';
// AB1: the agents board and the status bar's usage roster.
import './fleet.css';
// XP7a: A2UI from outside and a surface's own menu.
import './a2ui.css';
// DI3e: the plan and changes surfaces (work in progress).
import './surfaces-work.css';
// DI3f: the schedule and memory cards.
import './surfaces-lasting.css';
// DI3 part B: surface views (charts, tables, timelines, figures).
import './surface-views.css';
// CMP1: the building blocks of a compose card.
import './compose.css';
// CMP1c: the sketch block's drawing (solids, callouts, gradients), apart from the other blocks.
import './compose-sketch.css';
// CMP1b: a live page on a card (canvas), and the gap between cards in one answer.
import './canvas.css';
// VB1: surfaces answer a hand and grow their marks (played by surfaces/motion.ts).
import './surfaces-motion.css';
