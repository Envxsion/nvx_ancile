/**
 * ------------------------------------------------------------------
 *  Title    |  Contract: the fact-check verdict
 *  Ref      |  UR3
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What the verdict under a claim declares, so the
 *           |  gallery draws every state and the site can show it.
 *  How      |  Drawn by thread.verdict (thread/Verdict.stories.tsx).
 *           |  "Checking" is the crescent, "holds" the seal, "partly
 *           |  holds" the half seal, "doesn't hold" an amber or red
 *           |  notch, "can't tell" the open ring.
 * ------------------------------------------------------------------
 */

import { defineContract } from './define';

export const factcheckVerdict = defineContract({
  id: 'thread.verdict',
  name: 'Fact-check verdict',
  help: 'What a checked claim says about itself: held, partly held, not held, or unknown.',
  intent: {
    intent: 'inspect',
    layer: 2,
    note: 'Inline on layer 2; opens the Evidence tile.',
  },
  sizes: {
    fine: { min: [120, 24], ideal: 'seal, verdict word and the start of the claim on one line' },
    touch: { min: [120, 44], ideal: 'the same, in a 44 px row' },
  },
  givesWay: {
    order: ['the claim text (truncates first)', 'the source count (hides next)'],
    never: ['the seal', 'the verdict word'],
  },
  states: {
    shared: ['error', 'core-away', 'private-notebook'],
    own: ['checking', 'holds', 'partly-holds', 'does-not-hold', 'cannot-tell'],
  },
  signals: {
    emits: ['factcheck.started', 'factcheck.verdict', 'spend'],
    uses: ['privacy', 'web.available', 'critical.mode'],
    proposed: ['web.available', 'critical.mode'],
  },
  attention: {
    class: 'other',
    claims: 'Low. A claim that does not hold claims medium: an amber or red notch.',
  },
  motion: ['think', 'acknowledge', 'transform'],
  actions: [{ id: 'fact-check', where: ['menu', 'key'] }],
  settings: 'None',
  privacy: {
    private: 'Local sources only, and the chip says so.',
    proAdds: 'None',
  },
  devices: {
    tablet: 'The Evidence panel slides over instead of tiling.',
    touch: 'The chip is at least 44 px high.',
    pen: 'None',
  },
  material: {
    rest: 'A seal, a half seal, an open ring or a notch, inked by Day and lit from within by Night.',
    motion: 'The crescent waxes a step at a time while it checks.',
    performance: 'The same shapes with no glow.',
  },
  gallery: {
    story: 'thread.verdict',
    widths: [240, 360, 560, 900],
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
          'The story marks it not applicable: a check that is still running is the "checking" state, drawn below.',
      },
      {
        item: 'empty',
        reason: 'The story marks it not applicable: a claim with no check has no verdict to draw.',
      },
    ],
  },
  showcase: {
    name: 'Fact-check',
    what: "Every claim wears a verdict: it holds, it partly holds, or it doesn't.",
    how: 'Each verdict opens the exact passage it rests on.',
  },
});
