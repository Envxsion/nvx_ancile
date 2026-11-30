/**
 * ------------------------------------------------------------------
 *  Title    |  Contracts: the need-to-know ask and trim cards
 *  Ref      |  UR3 · SC4 · SC34.md §6 · contracts/approvalCard.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What the two cards of the need-to-know check declare.
 *           |  The ask section lives inside the approval card and
 *           |  shares its layer and its safety claim; the trim line is
 *           |  a quiet report in a run's step.
 *  How      |  Drawn by safety.need-to-know-ask and
 *           |  safety.need-to-know-trim (safety/*.stories.tsx).
 * ------------------------------------------------------------------
 */

import { defineContract } from './define';

export const needToKnowAsk = defineContract({
  id: 'safety.need-to-know-ask',
  name: 'Need-to-know ask',
  help: 'What the check found in text leaving a Sensitive notebook: the kinds of detail, never the text.',
  intent: {
    intent: 'transient',
    layer: 5,
    note: 'A section of the approval card, on its layer: nothing covers or restyles it.',
  },
  sizes: {
    fine: { min: [320, 120], ideal: 'the approval card’s width, as tall as the kinds need' },
    touch: { min: [320, 160], ideal: 'the full width of the sheet' },
  },
  givesWay: {
    order: ['the line saying what settled it', 'the counts beside each kind'],
    never: ['the kinds of detail found', 'where it is going', 'what it is for, or the field to say it'],
  },
  states: {
    shared: ['loading', 'error', 'core-away', 'hard-text', 'fine', 'touch'],
    own: ['kinds-found', 'no-purpose', 'unsure', 'rules-only', 'purpose-saved'],
  },
  signals: {
    emits: ['approval.answered'],
    uses: ['approval.requested', 'privacy'],
    proposed: 'None',
  },
  attention: {
    class: 'safety',
    claims:
      'Through the approval card it sits in: that card holds the view’s bold move until it is answered.',
  },
  motion: ['arrive', 'acknowledge'],
  actions: [{ id: 'answer-approval', where: ['now', 'menu'] }],
  settings: 'None',
  privacy: {
    private: 'Never shown: nothing leaves a private notebook, so there is nothing to check.',
    proAdds: 'None',
  },
  devices: {
    tablet: 'Inside the approval sheet.',
    touch: 'The purpose field and its button are at least 44 px high.',
    pen: 'None',
  },
  material: {
    rest: 'A tinted inset on the approval slab, edged with a hairline; the kinds sit as small flat tiles.',
    motion: 'It arrives with the card; saving a purpose is acknowledged with a check.',
    performance: 'The same inset and hairline.',
  },
  gallery: {
    story: 'safety.need-to-know-ask',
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
          'The story marks it not applicable: it is only drawn when the check found something or needs a purpose.',
      },
    ],
  },
  showcase: {
    name: 'Only what it needs leaves',
    what: 'Text from a Sensitive notebook is checked on its way out, every time.',
    how: 'Allow, trim or ask, and you see the kinds of detail, never the text in a toast.',
  },
});

export const needToKnowTrim = defineContract({
  id: 'safety.need-to-know-trim',
  name: 'Need-to-know trim',
  help: 'The agent was asked to take detail out before a message left; only the rewritten text goes.',
  intent: {
    intent: 'inspect',
    layer: 2,
    note: 'Inside the run’s step, on layer 2.',
  },
  sizes: {
    fine: { min: [240, 60], ideal: 'the step’s width' },
    touch: { min: [240, 72], ideal: 'the step’s width' },
  },
  givesWay: {
    order: ['the closing sentence', 'the counts beside each kind'],
    never: ['"Trimmed before it left"', 'the kinds of detail removed'],
  },
  states: {
    shared: ['hard-text', 'fine', 'touch'],
    own: ['trimmed', 'counted'],
  },
  signals: {
    emits: 'None',
    uses: ['privacy'],
    proposed: 'None',
  },
  attention: {
    class: 'other',
    claims: 'Nothing bold: a quiet line in the step, read when the step is opened.',
  },
  motion: ['respond'],
  actions: 'None',
  settings: 'None',
  privacy: {
    private: 'Never shown: nothing leaves a private notebook.',
    proAdds: 'None',
  },
  devices: {
    tablet: 'The step’s own width.',
    touch: 'None',
    pen: 'None',
  },
  material: {
    rest: 'A hairline inset with no tint, quieter than the ask.',
    motion: 'It opens with the step.',
    performance: 'The same hairline.',
  },
  gallery: {
    story: 'safety.need-to-know-trim',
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
        item: 'loading',
        reason:
          'The story marks it not applicable: the line is drawn from the step’s own result; there is nothing to load.',
      },
      {
        item: 'error',
        reason:
          'The story marks it not applicable: a trim is a result, not a request; it cannot fail on its own.',
      },
      {
        item: 'empty',
        reason: 'The story marks it not applicable: a step that was not trimmed has no line.',
      },
    ],
  },
  showcase: {
    name: 'Trimmed, not leaked',
    what: 'An agent sending from a Sensitive notebook is told which details to take out.',
    how: 'One rewrite, then it asks you.',
  },
});
