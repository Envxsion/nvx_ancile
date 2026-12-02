/**
 * ------------------------------------------------------------------
 *  Title    |  Contracts: autonomy tiers and Auto review
 *  Ref      |  UR3 · R1 §6
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What the tier chip and field, and the Auto review panel,
 *           |  declare: their states (a tier set narrower than the
 *           |  global one, Inherit, a private notebook; a reviewer off,
 *           |  a chosen model, a rule previewed, a rule that would stop
 *           |  everything) and what gives way first.
 *  How      |  The stories `auto.tiers` and `auto.review-settings` draw
 *           |  every state listed here; the gallery fails for any it
 *           |  omits.
 *  Note     |  `autonomy.changed` is proposed: today the chip reads on
 *           |  open and after a change in this window.
 *           |  TODO(phase-5): subscribe when the bus carries it.
 * ------------------------------------------------------------------
 */

import { defineContract } from './define';

const CONTROLS_EXEMPT = [
  {
    item: 'rest' as const,
    reason: 'It rests in one of the states it declares; it has no separate neutral state.',
  },
  {
    item: 'hover' as const,
    reason:
      "Its controls are Aperture's, whose hover, press and focus are drawn by aperture.materials; this component adds no look of its own to them.",
  },
  {
    item: 'press' as const,
    reason:
      "Its controls are Aperture's, whose hover, press and focus are drawn by aperture.materials; this component adds no look of its own to them.",
  },
  {
    item: 'focus' as const,
    reason:
      "Its controls are Aperture's, whose hover, press and focus are drawn by aperture.materials; this component adds no look of its own to them.",
  },
  {
    item: 'disabled' as const,
    reason: 'TODO(phase-6): the story does not draw a disabled look yet; draw it, then declare it.',
  },
];

export const tierChip = defineContract({
  id: 'auto.tiers',
  name: 'Autonomy tier',
  help: 'Which tier a thread runs under and why, and the Tier field in a notebook’s or thread’s scope.',
  intent: {
    intent: 'inspect',
    layer: 1,
    note: 'A chip in the thread’s header beside the scope chip; a field in the scope editor; a row in Settings.',
  },
  sizes: {
    fine: { min: [48, 24], ideal: 'the chip at its words; the field the scope editor’s width' },
    touch: { min: [64, 44], ideal: 'the same, with 44 px targets' },
  },
  givesWay: {
    order: ['the field’s hint line wraps under the choices', 'the chip hides below 320 px wide'],
    never: ['the tier’s name', 'Inherit'],
  },
  states: {
    shared: ['loading', 'error', 'core-away', 'private-notebook'],
    own: ['chip-manual', 'chip-auto', 'field-inherit', 'field-set'],
  },
  signals: { emits: ['setting.changed'], uses: ['autonomy.changed'], proposed: ['autonomy.changed'] },
  attention: { class: 'None', claims: 'None: a quiet chip claims nothing.' },
  motion: ['respond', 'acknowledge'],
  actions: 'None',
  settings: [
    { row: 'privacy.preset', views: ['page'] },
    { row: 'privacy.privateTier', views: ['page'] },
    { row: 'privacy.notebookTier', views: ['page'] },
    { row: 'privacy.threadTier', views: ['page'] },
  ],
  privacy: {
    private:
      'Every private notebook can have its own tier; its reviewers stay on this computer whatever the tier.',
    proAdds: 'None. Tiers are never paywalled.',
  },
  devices: {
    tablet: 'The same chip and field.',
    touch: 'The chip and each choice at 44 px.',
    pen: 'None',
  },
  material: {
    rest: 'The scope chip’s hairline pill on the thread surface; no shadow.',
    motion: 'A change responds, then a toast acknowledges it.',
    performance: 'The same, without the toast’s rise.',
  },
  gallery: {
    story: 'auto.tiers',
    widths: [360, 640, 1024],
    worlds: ['day', 'night'],
    inputs: ['fine', 'touch'],
  },
  checklist: {
    exempt: [
      ...CONTROLS_EXEMPT,
      { item: 'empty', reason: 'A tier always has a value: Inherit follows the wider setting.' },
    ],
  },
  showcase: {
    name: 'One dial for how much happens on its own',
    what: 'Manual, Balanced or Auto, for everywhere, a notebook, a thread or every private notebook.',
    how: 'The narrowest setting wins; the floors never move.',
  },
});

export const autoReviewSettings = defineContract({
  id: 'auto.review-settings',
  name: 'Auto review',
  help: 'Which models review Auto’s steps and in what order, how sure they must be, the cap per run, and your rules.',
  intent: {
    intent: 'write',
    layer: 1,
    note: 'A panel in Settings › Privacy and permissions › How careful agents are.',
  },
  sizes: {
    fine: { min: [320, 480], ideal: 'the settings column, about 720 wide' },
    touch: { min: [360, 560], ideal: 'the full width' },
  },
  givesWay: {
    order: [
      'a reviewer’s controls wrap under its name',
      'the rule form’s fields stack one above another',
      'a model’s where-it-runs word wraps',
    ],
    never: ['each reviewer’s name and its switch', 'the rule preview line', 'Save the rule'],
  },
  states: {
    shared: ['loading', 'empty', 'error', 'core-away', 'private-notebook'],
    own: ['chain', 'chosen-model', 'rule-preview', 'rule-too-broad'],
  },
  signals: { emits: ['setting.changed'], uses: 'None', proposed: 'None' },
  attention: { class: 'None', claims: 'None: a settings panel claims nothing.' },
  motion: ['respond', 'acknowledge', 'arrive'],
  actions: 'None',
  settings: [{ row: 'privacy.autoReview', views: ['page'] }],
  privacy: {
    private: 'A model off this computer says so; it is never asked in a private notebook.',
    proAdds: 'None yet. TODO(phase-6): Pro: your rules and per-tier thresholds.',
  },
  devices: {
    tablet: 'The same rows.',
    touch: 'Up, Down, Remove and each switch at 44 px.',
    pen: 'None',
  },
  material: {
    rest: 'Hairline rows on the settings surface; no shadow.',
    motion: 'A saved change responds; the preview line arrives under the rule.',
    performance: 'The same, without the arrival.',
  },
  gallery: {
    story: 'auto.review-settings',
    widths: [360, 640, 1024],
    worlds: ['day', 'night'],
    inputs: ['fine', 'touch'],
  },
  checklist: { exempt: CONTROLS_EXEMPT },
  showcase: {
    name: 'Auto review you choose',
    what: 'Pick the reviewers and their order; add rules that only ever ask or refuse.',
    how: 'A reviewer can only make a step ask; a rule is previewed before it is saved.',
  },
});

export const similarChoice = defineContract({
  id: 'approvals.similar',
  name: 'Allow similar',
  help: 'On the approval card: what "similar" covers, said before you approve, and the choice that saves it.',
  intent: {
    intent: 'write',
    layer: 5,
    note: 'Inside the approval card, above its buttons; the card keeps the gate’s layer.',
  },
  sizes: {
    fine: { min: [280, 72], ideal: 'the card’s width' },
    touch: { min: [320, 96], ideal: 'the card’s width, buttons at 44 px' },
  },
  givesWay: {
    order: ['the line wraps under itself', 'the buttons wrap onto a second row'],
    never: ['what similar covers', 'where it applies', 'the choice itself'],
  },
  states: {
    shared: ['rest'],
    own: ['in-thread', 'primary', 'in-notebook'],
  },
  signals: { emits: ['approval.answered'], uses: ['approval.requested'], proposed: 'None' },
  attention: {
    class: 'safety',
    claims: 'None of its own: it sits inside the approval card, which holds the claim.',
  },
  motion: ['respond', 'acknowledge'],
  actions: 'None',
  settings: [{ row: 'privacy.preset', views: ['page'] }],
  privacy: {
    private: 'The same: a private notebook’s grant stays in that notebook, and its floors still apply.',
    proAdds: 'None. Permissions are never paywalled.',
  },
  devices: {
    tablet: 'The same line and buttons.',
    touch: 'Each button at 44 px.',
    pen: 'None',
  },
  material: {
    rest: 'A muted line on the card’s surface; the button is Aperture’s.',
    motion: 'The answer is acknowledged by the card’s own seal.',
    performance: 'The same.',
  },
  gallery: {
    story: 'approvals.similar',
    widths: [360, 640, 1024],
    worlds: ['day', 'night'],
    inputs: ['fine', 'touch'],
  },
  checklist: {
    exempt: [
      ...CONTROLS_EXEMPT.filter((e) => e.item !== 'rest'),
      { item: 'empty', reason: 'Nothing is drawn when the tier offers nothing; there is no empty look.' },
      { item: 'loading', reason: 'The offer arrives with the approval itself; there is nothing to load.' },
      { item: 'error', reason: 'A refused "similar" is said by the card’s own error toast.' },
    ],
  },
  showcase: {
    name: 'Allow similar, said first',
    what: 'One approval can cover the obvious follow-ups, and the card says exactly which.',
    how: 'Core works the pattern out from the real call; nothing widens after the yes.',
  },
});

export const autoDecided = defineContract({
  id: 'auto.decided',
  name: 'What Auto decided',
  help: 'What Auto did, declined or refused for you, and why, with Undo where it still applies. Closed, and drawn only when it has something to say.',
  intent: {
    intent: 'inspect',
    layer: 1,
    note: 'A closed line under Auto review in Settings › Privacy and permissions; the morning notice opens the page.',
  },
  sizes: {
    fine: { min: [320, 32], ideal: 'the settings column, about 720 wide' },
    touch: { min: [360, 48], ideal: 'the full width' },
  },
  givesWay: {
    order: [
      'an address or command breaks anywhere',
      'the why wraps under the address',
      'the undo hint wraps under the why',
    ],
    never: ['the count in the closed line', 'the group names'],
  },
  states: {
    shared: ['rest'],
    own: ['open', 'undo-offered'],
  },
  signals: { emits: 'None', uses: 'None', proposed: 'None' },
  attention: {
    class: 'None',
    claims: 'None: a closed list claims nothing; the morning notice is the only word.',
  },
  motion: 'None',
  actions: 'None',
  settings: [{ row: 'privacy.autoReview', views: ['page'] }],
  privacy: {
    private:
      'It lists addresses and reasons, never arguments; an address that holds a secret is masked before it is stored.',
    proAdds: 'None. What Auto did for you is never paywalled.',
  },
  devices: {
    tablet: 'The same list.',
    touch: 'The closed line at 48 px.',
    pen: 'None',
  },
  material: {
    rest: 'A hairline above a quiet line on the settings surface; no shadow.',
    motion: 'None',
    performance: 'The same.',
  },
  gallery: {
    story: 'auto.decided',
    widths: [360, 640, 1024],
    worlds: ['day', 'night'],
    inputs: ['fine', 'touch'],
  },
  checklist: {
    exempt: [
      { item: 'hover', reason: 'It is a native disclosure; the browser draws its hover, press and focus.' },
      { item: 'press', reason: 'It is a native disclosure; the browser draws its hover, press and focus.' },
      { item: 'focus', reason: 'It is a native disclosure; the browser draws its hover, press and focus.' },
      { item: 'disabled', reason: 'There is nothing to disable: it is a closed list to open or leave shut.' },
      {
        item: 'loading',
        reason: 'It draws nothing until it has read: no skeleton, no placeholder words (QU1).',
      },
      {
        item: 'error',
        reason: 'A failed read draws nothing: a quiet list has no message to show for itself.',
      },
      {
        item: 'empty',
        reason: 'When Auto decided nothing it draws nothing at all: that is its empty state.',
      },
    ],
  },
  showcase: {
    name: 'Auto, with the receipts',
    what: 'One morning notice and one closed list: what Auto did, declined and refused for you, and why.',
    how: 'Undo stays on the run’s card; the list only says where.',
  },
});
