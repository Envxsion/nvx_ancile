/**
 * ------------------------------------------------------------------
 *  Title    |  Contract: a plan card
 *  Ref      |  UR3 · PV2a (spec PV2a §6)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What a plan's card in Settings › Models › Accounts and
 *           |  plans declares: every place a plan can stand (asking you
 *           |  to confirm its maker's terms, needing its tool,
 *           |  connected, nearly used, out, waiting for the maker's
 *           |  next report, signed out, not allowed, off by default),
 *           |  so the gallery holds the card to each.
 *  How      |  Its own file. The story `plans.cards` draws every state
 *           |  listed here, and the check fails for any it omits.
 *  Note     |  Nearly used and out are the value class: the status bar
 *           |  instrument tells them; the card itself never pulses.
 * ------------------------------------------------------------------
 */

import { defineContract } from './define';

export const planCard = defineContract({
  id: 'plans.cards',
  name: 'Plan card',
  help: 'A plan you already pay for, used through its maker’s own tool: its terms first, then its allowance.',
  intent: {
    intent: 'write',
    layer: 2,
    note: 'A card in Settings, Models, Accounts and plans, after Engines. One primary action at a time.',
  },
  sizes: {
    fine: { min: [320, 120], ideal: '560 wide, as tall as it needs' },
    touch: { min: [360, 160], ideal: 'the full width of the settings page' },
  },
  givesWay: {
    order: [
      'Terms and limits (stays closed)',
      'the maker’s name beside the title',
      'the reading’s origin (to the line’s hover)',
    ],
    never: ['the state word', 'the maker’s words while it asks you to confirm', 'the one primary action'],
  },
  states: {
    shared: ['loading', 'partial'],
    own: [
      'connecting',
      'confirm-second-step',
      'needs-tool',
      'connected',
      'approaching',
      'exhausted',
      'waiting',
      'signed-out',
      'not-allowed',
      'unclear',
      'queued',
      'model-unavailable',
      'counted',
      'unclear-use-anyway',
      'terms-open',
    ],
  },
  signals: { emits: 'None', uses: ['plan.allowance.changed', 'plan.signed_out'], proposed: 'None' },
  attention: {
    class: 'value',
    claims:
      'Nothing on the card: nearly used and out are told by the status bar instrument, in the value class.',
  },
  motion: ['respond', 'arrive'],
  actions: 'None',
  settings: [{ row: 'models.plans', views: ['page'] }],
  privacy: {
    private:
      'Nothing on the card changes; a private notebook never uses a plan (plans are cloud), except a local engine.',
    proAdds:
      'Routing across plans by allowance left, quality and price; plans in Beam and flows; holding work until off-peak.',
  },
  devices: {
    tablet: 'Full-width cards in the settings sheet.',
    touch: 'Every button at least 44 px high with large targets on.',
    pen: 'As a mouse: hover on the line says whether a figure is the maker’s or NVX Ancile’s own count.',
  },
  material: {
    rest: 'A raised slab separated by a hairline and a surface tint; no cast.',
    motion: 'By Night its rim brightens on hover; nothing else moves.',
    performance: 'A flat slab and a hairline.',
  },
  gallery: {
    story: 'plans.cards',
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
        item: 'error',
        reason:
          'The story marks it not applicable: a failed read is the shared LoadFailed, drawn and checked in the state kit; this group adds nothing to it.',
      },
      {
        item: 'empty',
        reason:
          'The story marks it not applicable: the built-in list always names the plans NVX Ancile knows; Core never sends a list with none.',
      },
    ],
  },
  showcase: {
    name: 'Plans you already pay for',
    what: 'Claude, ChatGPT, Copilot, Kimi and more, each with its maker’s own terms line before you connect.',
    how: 'Allowances come only from the maker’s own reports, or say they are NVX Ancile’s own count.',
  },
});
