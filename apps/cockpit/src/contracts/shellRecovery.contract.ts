/**
 * ------------------------------------------------------------------
 *  Title    |  Contract: the way back for every panel
 *  Ref      |  docs/ux.md (Nothing can be lost) · QU1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What the shell declares about hiding its panels, so the
 *           |  gallery holds it to every state: the grip a hidden
 *           |  sidebar, side panel or status bar leaves on its edge,
 *           |  the way out of focus mode, and a saved arrangement that
 *           |  was repaired on the way in.
 *  How      |  Its own file. The story `shell.recovery` draws each
 *           |  state with the real handles and the real repair; the
 *           |  check fails for any it omits.
 *  Note     |  The keys, Ctrl+K, Settings and the title bar's More
 *           |  menu all call the same functions as the grips
 *           |  (state/layoutActions.ts); they are tested there.
 * ------------------------------------------------------------------
 */

import { defineContract } from './define';

export default defineContract({
  id: 'shell.recovery',
  name: 'The way back for every panel',
  help: 'Anything you hide leaves a grip where it was. Ctrl+K, a key and the title bar’s More menu bring it back too, and Reset layout puts everything where a new install has it.',
  intent: {
    intent: 'inspect',
    layer: 1,
    note: 'A grip is a hairline-weight mark on the edge of the main area, not a raised layer: nothing casts a shadow.',
  },
  sizes: {
    fine: { min: [24, 72], ideal: 'a 24 by 72 px strip with a 4 by 36 px mark' },
    touch: { min: [44, 72], ideal: 'a 44 by 72 px strip with a 4 by 36 px mark' },
  },
  givesWay: {
    order: [
      'the grip is a mark only, its name is in the tooltip',
      'the side panel’s grip appears only where a side panel could be',
    ],
    never: ['the title bar’s More menu', 'the way out of focus mode', 'Settings'],
  },
  states: {
    shared: ['rest', 'touch', 'reduced-motion', 'size-class'],
    own: ['sidebar-hidden', 'side-panel-hidden', 'status-bar-hidden', 'focus-mode', 'repaired'],
  },
  signals: { emits: 'None', uses: 'None', proposed: 'None' },
  attention: {
    class: 'other',
    claims: 'A repaired layout says what it did once, in one quiet notice; a grip claims nothing.',
  },
  motion: 'None',
  actions: 'None',
  settings: [{ row: 'look.resetLayout', views: ['page'] }],
  privacy: {
    private: 'The arrangement is a device setting; it is never sent to Core.',
    proAdds: 'None',
  },
  devices: {
    tablet:
      'The grips stay on a tablet; the status bar’s has a band of its own under the main area so it sits on nothing.',
    touch: 'Each grip is a 44 px target; the mark stays 4 px.',
    pen: 'As touch.',
  },
  material: {
    rest: 'A hairline mark in the hairline colour; it darkens a step when hovered or focused.',
    motion: 'None: a grip changes colour only.',
    performance: 'Nothing moves.',
  },
  gallery: {
    story: 'shell.recovery',
    widths: [768, 1280],
    worlds: ['day', 'night'],
    inputs: ['fine', 'touch'],
  },
  checklist: {
    exempt: [
      {
        item: 'hover',
        reason: 'A grip darkens a step on hover; the story cannot hold a hover, and the change is one token.',
      },
      {
        item: 'press',
        reason:
          'A press on a grip changes the arrangement and the grip goes: there is no pressed look to draw.',
      },
      {
        item: 'focus',
        reason:
          "Its focus ring is Aperture's, drawn by aperture.materials; this component adds no look of its own.",
      },
      {
        item: 'disabled',
        reason: 'A grip is never disabled: it is drawn only where it can be pressed.',
      },
      {
        item: 'loading',
        reason: 'The story marks it not applicable: a grip reads local state and never waits.',
      },
      {
        item: 'error',
        reason: 'The story marks it not applicable: a grip reads local state and cannot fail.',
      },
      {
        item: 'empty',
        reason:
          'The story marks it not applicable: with every panel showing nothing is drawn (QU1), which is its rest.',
      },
    ],
  },
  showcase: {
    name: 'Nothing gets lost',
    what: 'Hide the sidebar, the side panel or the status bar and a grip stays where it was.',
    how: 'Press the grip, a key, Ctrl+K or More in the title bar. Reset layout puts everything back.',
  },
});
