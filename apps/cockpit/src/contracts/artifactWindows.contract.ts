/**
 * ------------------------------------------------------------------
 *  Title    |  Contract: artifact windows
 *  Ref      |  docs/artifacts.md (Windows) · docs/ux.md · DESIGN §13.11
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What an artifact's window declares, so the gallery
 *           |  holds it to every state it names: docked at an edge,
 *           |  floating, a tab in the main area, maximised, put away
 *           |  as a chip, held at an edge, and kept inside a room that
 *           |  shrinks.
 *  How      |  Its own file. The story `artifacts.windows` draws each
 *           |  state in a room of its own; the check fails for any it
 *           |  omits.
 *  Note     |  Windows across monitors with the desktop app, and
 *           |  window rules, are not built here, so not declared.
 * ------------------------------------------------------------------
 */

import { defineContract } from './define';

export default defineContract({
  id: 'artifacts.windows',
  name: 'Artifact windows',
  help: 'An artifact opens in a window you can place: drag it by its head, size it from any edge, dock it left, right or at the bottom, make it a tab, put it away as a chip, or pop it out.',
  intent: {
    intent: 'read',
    layer: 3,
    note: 'A floating window is a raised layer over the work; a docked or tabbed one is part of the main area and separates by a hairline.',
  },
  sizes: {
    fine: { min: [320, 240], ideal: 'half the main area, docked at the right' },
    touch: { min: [320, 240], ideal: 'half the main area, docked at the right' },
  },
  givesWay: {
    order: [
      'copy and download move into the Place menu below 440 px',
      'a window that cannot float or dock in a small room fills it',
      'a floating window is clamped into the room, and comes back to its own place with the room',
    ],
    never: ['the close button', 'the Place menu', 'the window’s head inside the room'],
  },
  states: {
    shared: ['rest', 'dragging', 'touch', 'reduced-motion', 'size-class'],
    own: [
      'floating',
      'two-windows',
      'held-at-edge',
      'tab-in-main-area',
      'maximised',
      'minimised-chip',
      'small-room',
      'repaired',
    ],
  },
  signals: { emits: 'None', uses: 'None', proposed: 'None' },
  attention: {
    class: 'other',
    claims:
      'The live region says what a key did (moved, sized, docked, minimised); nothing is bold or moving. A chip in the tray is the only mark a put-away window leaves.',
  },
  motion: ['arrive', 'lift'],
  actions: 'None',
  settings: [{ row: 'look.resetLayout', views: ['page'] }],
  privacy: {
    private:
      'A private notebook’s artifact windows are never sent anywhere: placement is kept on this computer, per kind, as fractions of the room.',
    proAdds: 'None',
  },
  devices: {
    tablet:
      'Windows float, dock and tab at 768 px; below 640 px a window fills the main area, and the tab strip grows to 48 px for a finger.',
    touch:
      'The head holds a window by touch; its grip, controls and the tab strip are 44 px targets and edges are 14 px wide.',
    pen: 'As touch.',
  },
  material: {
    rest: 'A floating window is a raised sheet with a shadow; docked and tabbed windows are flat, separated by a hairline and a surface tint.',
    motion:
      'A window arrives with a short fade and scale; it does not travel, and a dock or float changes place at once.',
    performance: 'No arrival animation; the held window’s outline stays, it carries meaning.',
  },
  gallery: {
    story: 'artifacts.windows',
    widths: [768, 1280],
    worlds: ['day', 'night'],
    inputs: ['fine', 'touch'],
  },
  checklist: {
    exempt: [
      {
        item: 'hover',
        reason:
          "Its controls are Aperture's, whose hover, press and focus are drawn by aperture.materials; this component adds no look of its own to them.",
      },
      {
        item: 'press',
        reason:
          "Its controls are Aperture's, whose hover, press and focus are drawn by aperture.materials; this component adds no look of its own to them.",
      },
      {
        item: 'focus',
        reason:
          "Its controls are Aperture's, whose hover, press and focus are drawn by aperture.materials; this component adds no look of its own to them.",
      },
      {
        item: 'disabled',
        reason: 'TODO(phase-6): the story does not draw a disabled look yet; draw it, then declare it.',
      },
      {
        item: 'loading',
        reason:
          'The story marks it not applicable: the artifact shows its own loading inside the window; the frame only places it.',
      },
      {
        item: 'error',
        reason:
          'The story marks it not applicable: an artifact that fails shows its own error inside the window, as in a pane.',
      },
      {
        item: 'empty',
        reason:
          'The story marks it not applicable: with no artifact open nothing is drawn (QU1), which is the window layer’s own rest.',
      },
    ],
  },
  showcase: {
    name: 'Artifact windows',
    what: 'Open a diagram or a page, drag it where you want it, dock it, make it a tab, or put it away as a chip.',
    how: 'Every window is kept inside the main area, remembers where its kind went, and is moved and sized from the keyboard too.',
  },
});
