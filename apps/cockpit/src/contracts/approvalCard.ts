/**
 * ------------------------------------------------------------------
 *  Title    |  Contract: the approval card
 *  Ref      |  UR3
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What the card that asks before a tool runs declares.
 *  How      |  Drawn by approvals.card (approvals/ApprovalDialog
 *           |  .stories.tsx). It claims safety, so it is always
 *           |  granted and nothing covers it.
 * ------------------------------------------------------------------
 */

import { defineContract } from './define';

export const approvalCard = defineContract({
  id: 'approvals.card',
  name: 'Approval card',
  help: 'The question before a tool runs, on the real arguments, with the answer one press away.',
  intent: {
    intent: 'transient',
    layer: 5,
    note: 'Layer 5: it cannot be covered or restyled by anything.',
  },
  sizes: {
    fine: { min: [360, 320], ideal: '480 wide, as tall as the request needs' },
    touch: { min: [360, 360], ideal: 'the full width of the window' },
  },
  givesWay: {
    order: [
      'the other waiting requests (to a count)',
      'the argument preview (to a disclosure)',
      'Remember this (to a disclosure)',
    ],
    never: ['the tool and what it touches', 'Approve once', 'Decline'],
  },
  states: {
    shared: ['loading', 'error', 'partial', 'core-away'],
    own: ['gated', 'critical', 'editable'],
  },
  signals: {
    emits: ['approval.answered'],
    uses: ['approval.requested', 'privacy'],
    proposed: 'None',
  },
  attention: {
    class: 'safety',
    claims: "An approval waiting claims the view's bold move; answering it is acknowledged with a seal.",
  },
  motion: ['alert', 'acknowledge', 'arrive'],
  actions: [{ id: 'answer-approval', where: ['now', 'menu'] }],
  settings: [{ row: 'notifications.sound', views: ['page'] }],
  privacy: {
    private: 'Nothing: the card shows the same request in a private notebook.',
    proAdds: 'None',
  },
  devices: {
    tablet: 'A sheet over the thread.',
    touch: 'Both answers are at least 44 px high.',
    pen: 'None',
  },
  material: {
    rest: 'A raised slab with the gate mark; amber edge for a critical request.',
    motion: 'The gate turns in over the thread; a seal presses in when it is answered.',
    performance: 'A solid slab and a hairline, with no cast.',
  },
  gallery: {
    story: 'approvals.card',
    widths: [360, 560, 900],
    worlds: ['day', 'night'],
    inputs: ['fine', 'touch'],
  },
  checklist: {
    exempt: [
      {
        item: 'rest',
        reason: 'It rests in one of the states it declares; it has no separate neutral state.',
      },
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
        item: 'empty',
        reason:
          'The story marks it not applicable: a request always names its tool, action and resource; there is no empty card.',
      },
    ],
  },
  showcase: {
    name: 'Approvals that mean it',
    what: 'Every tool call is checked on its real arguments, at the moment it runs.',
    how: 'Critical actions never remember an answer.',
  },
});
