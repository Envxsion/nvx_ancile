/**
 * ------------------------------------------------------------------
 *  Title    |  Contracts: the raised layers
 *  Ref      |  UR3 · UO1b (§6) ·
 *           |  packages/aperture/src/{dialog,menu,popover,tooltip,toast}.tsx
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What each Aperture family that floats above the page
 *           |  declares: dialogs, menus, popovers and hover cards,
 *           |  tooltips, toasts. Every screen opens its layers from
 *           |  these, so their states are held here once.
 *  How      |  The stories aperture.dialogs, .menus, .popovers, .tips
 *           |  and .toasts draw every state listed; the gallery fails
 *           |  for any they omit. Layers come from DX1 §05: dialogs on
 *           |  the gate (5), menus, popovers and toasts raised (4),
 *           |  tooltips in the hand (6).
 * ------------------------------------------------------------------
 */

import type { DesignContractInput } from '@nvx/contracts/design-contract';
import { defineContract } from './define';

const GALLERY: { widths: number[]; worlds: ('day' | 'night')[]; inputs: ('fine' | 'touch')[] } = {
  widths: [240, 560],
  worlds: ['day', 'night'],
  inputs: ['fine', 'touch'],
};

const shared = {
  signals: { emits: 'None', uses: 'None', proposed: 'None' },
  actions: 'None',
  settings: 'None',
  privacy: {
    private: 'No change: a layer looks and answers the same in a private notebook.',
    proAdds: 'None',
  },
} satisfies Partial<DesignContractInput>;

const noData = (what: string) => [
  {
    item: 'loading' as const,
    reason: `${what} opens with what it shows already known; the screen inside draws any wait.`,
  },
  {
    item: 'error' as const,
    reason: `${what} cannot fail on its own: the screen inside says what went wrong.`,
  },
];

export const dialogs = defineContract({
  ...shared,
  id: 'aperture.dialogs',
  name: 'Dialogs',
  help: 'A question or a small task that needs you before anything else: it dims the page and keeps the keys inside it.',
  intent: {
    intent: 'transient',
    layer: 5,
    note: 'The gate: nothing covers it, and the page beneath dims and quietens.',
  },
  sizes: {
    fine: { min: [280, 160], ideal: '560 wide (small 400, large 760, a sheet 440 from the edge)' },
    touch: { min: [280, 200], ideal: 'the window less 16 px a side; its answers 44 high' },
  },
  givesWay: {
    order: ['the body scrolls inside the dialog', 'the answers wrap onto a second row'],
    never: ['the title', 'the answers at its foot', 'the way out (Escape, the close mark, Cancel)'],
  },
  states: {
    shared: ['rest', 'hover', 'press', 'focus', 'hard-text'],
    own: ['sizes', 'sheet', 'confirm', 'closing'],
  },
  attention: {
    class: 'None',
    claims:
      'None of its own: the screen that opens it decides; an approval claims as safety through the gate.',
  },
  motion: ['arrive', 'withdraw'],
  devices: {
    tablet: 'The same, centred; a sheet comes from the right edge.',
    touch: 'The close mark and every answer are 44 high.',
    pen: 'Hover answers as it does for a pointer.',
  },
  material: {
    rest: 'A solid slab lifted to the gate: a cut corner, a lit rim, a hairline and the deepest shadow, over a dimmed page.',
    motion: 'It rises a few pixels as it fades in and settles back as it goes.',
    performance: 'The same face with only its contact shadow.',
  },
  gallery: { story: 'aperture.dialogs', ...GALLERY },
  checklist: {
    exempt: [
      ...noData('A dialog'),
      { item: 'disabled', reason: 'A dialog is never disabled: an answer inside it can be, and says why.' },
      { item: 'empty', reason: 'A dialog always has a title and a way out: it is never empty.' },
    ],
  },
  showcase: {
    name: 'A gate you can feel',
    what: 'Every dialog is one solid slab over a dimmed page, with its answers always in reach.',
    how: 'Focus stays inside and comes back where it was; Escape always closes.',
  },
});

export const menus = defineContract({
  ...shared,
  id: 'aperture.menus',
  name: 'Menus',
  help: 'The menu behind a "more" button and a right click: actions, a tick or a choice, a submenu, the keys.',
  intent: {
    intent: 'transient',
    layer: 4,
    note: 'Raised from its trigger, above tiles and bars, below the gate.',
  },
  sizes: {
    fine: { min: [200, 40], ideal: 'as wide as its longest item, up to 320; rows 32 high' },
    touch: { min: [200, 52], ideal: 'rows 44 high' },
  },
  givesWay: {
    order: [
      'a long menu scrolls inside itself',
      'an item cuts its words with an ellipsis',
      'the detail hides',
    ],
    never: ['what an item does', 'the focus line', 'a danger item’s colour'],
  },
  states: {
    shared: ['rest', 'hover', 'press', 'focus', 'disabled', 'selected', 'hard-text'],
    own: ['danger', 'submenu', 'closing'],
  },
  attention: { class: 'None', claims: 'None: a menu opens because you asked for it.' },
  motion: ['arrive', 'withdraw', 'respond'],
  devices: {
    tablet: 'The same; it flips to stay on screen.',
    touch: 'Every row is 44 high; a long press opens a right-click menu.',
    pen: 'Hover answers as it does for a pointer.',
  },
  material: {
    rest: 'A raised face with a cut corner and a lit rim; the item under the hand takes an ink wash.',
    motion: 'It grows from its trigger in under 150 ms; a pressed item sinks into a well.',
    performance: 'The same face with only its contact shadow; colours change, nothing moves.',
  },
  gallery: { story: 'aperture.menus', ...GALLERY },
  checklist: {
    exempt: [
      ...noData('A menu'),
      {
        item: 'empty',
        reason: 'A menu always has at least one item; one that cannot run is disabled with its reason.',
      },
    ],
  },
  showcase: {
    name: 'One menu everywhere',
    what: 'Every menu has the same rows, ticks, submenus, keys and danger colour.',
    how: 'Arrow keys, Home, End and typing a letter move through it; Escape closes.',
  },
});

export const popovers = defineContract({
  ...shared,
  id: 'aperture.popovers',
  name: 'Popovers and hover cards',
  help: 'A small panel opened from a control, or a card shown while the pointer rests on a link, with an arrow when it points.',
  intent: {
    intent: 'transient',
    layer: 4,
    note: 'Raised beside what opened it; it flips to stay on screen.',
  },
  sizes: {
    fine: { min: [160, 48], ideal: 'up to 360 wide' },
    touch: { min: [200, 56], ideal: 'up to the window less 16 px' },
  },
  givesWay: {
    order: ['long words wrap', 'it flips to the other side'],
    never: ['what it says', 'its way out (Escape, a press outside)'],
  },
  states: {
    shared: ['rest', 'hover', 'press', 'focus', 'hard-text'],
    own: ['arrow', 'card', 'closing'],
  },
  attention: { class: 'None', claims: 'None: it opens because you asked or rested on something.' },
  motion: ['arrive', 'withdraw'],
  devices: {
    tablet: 'The same.',
    touch: 'A hover card opens on a press instead; its controls are 44 high.',
    pen: 'Hover answers as it does for a pointer.',
  },
  material: {
    rest: 'The menus’ raised face, with an arrow cut from the same surface when it points at something small.',
    motion: 'It grows from the side it opens from and fades as it goes.',
    performance: 'The same face with only its contact shadow.',
  },
  gallery: { story: 'aperture.popovers', ...GALLERY },
  checklist: {
    exempt: [
      ...noData('A popover'),
      { item: 'disabled', reason: 'A popover is never disabled: its trigger is, and does not open it.' },
      { item: 'empty', reason: 'A popover with nothing to say is not drawn at all.' },
    ],
  },
  showcase: {
    name: 'Panels that stay on screen',
    what: 'Every popover and hover card is one raised face that flips and keeps 8 px from the edge.',
    how: 'Escape closes it and focus goes back to what opened it.',
  },
});

export const tips = defineContract({
  ...shared,
  id: 'aperture.tips',
  name: 'Tooltips',
  help: 'A short line beside a control after a short rest, with its keys: never the only place its name is said.',
  intent: {
    intent: 'transient',
    layer: 6,
    note: 'The hand: it follows the pointer and steps aside from the gate.',
  },
  sizes: {
    fine: { min: [40, 24], ideal: 'its words, up to 320 wide' },
    touch: { min: [40, 28], ideal: 'shown by a long press, for a moment' },
  },
  givesWay: {
    order: ['long words wrap', 'it flips to the other side'],
    never: ['the control’s own name, which it never replaces'],
  },
  states: {
    shared: ['rest', 'hover', 'focus', 'hard-text'],
    own: ['keys'],
  },
  attention: { class: 'None', claims: 'None: it answers a pause, and goes when you move on.' },
  motion: ['arrive'],
  devices: {
    tablet: 'A long press shows it for a moment.',
    touch: 'A long press shows it for a moment; a tap still works the control.',
    pen: 'Hover shows it as it does for a pointer.',
  },
  material: {
    rest: 'By Day a chip of ink with the paper’s colour for words; by Night a raised face with a lit rim.',
    motion: 'It appears in under 100 ms beside the control.',
    performance: 'The same; no motion.',
  },
  gallery: { story: 'aperture.tips', ...GALLERY },
  checklist: {
    exempt: [
      ...noData('A tooltip'),
      { item: 'press', reason: 'A press works the control; the tooltip steps aside.' },
      {
        item: 'disabled',
        reason: 'A tooltip is never disabled; a disabled control says why in its own tooltip.',
      },
      { item: 'empty', reason: 'A tooltip with nothing to say is not drawn at all.' },
    ],
  },
  showcase: {
    name: 'Help that never hides a name',
    what: 'A tooltip describes; the control always has its own name, so a screen reader never needs the tooltip.',
    how: 'A short rest by pointer, at once by keyboard, a long press by touch.',
  },
});

export const toasts = defineContract({
  ...shared,
  id: 'aperture.toasts',
  name: 'Toasts',
  help: 'What just happened in the background, said quietly in a corner, with Undo where it can be taken back.',
  intent: {
    intent: 'transient',
    layer: 4,
    note: 'In the corner Settings › Notifications names, above the work.',
  },
  sizes: {
    fine: { min: [240, 48], ideal: '380 wide' },
    touch: { min: [240, 56], ideal: 'the window less 32 px; its buttons 44 high' },
  },
  givesWay: {
    order: ['its actions move under its words', 'its words wrap'],
    never: ['its title', 'Undo', 'the close button'],
  },
  states: {
    shared: ['rest', 'hover', 'press', 'focus', 'error', 'hard-text'],
    own: ['stack', 'swiping'],
  },
  attention: {
    class: 'other',
    claims:
      'A toast: safety with Undo or for an approval, waiting for an error, other for the rest (the arbiter decides; unchanged by this family).',
  },
  motion: ['arrive', 'withdraw'],
  devices: {
    tablet: 'The same.',
    touch: 'Swipe it sideways to send it away; its buttons are 44 high.',
    pen: 'Hover pauses its timer as a pointer does.',
  },
  material: {
    rest: 'A raised strip with a cut corner and a lit rim; an error carries a fail edge on its leading side.',
    motion: 'It rises into the stack and slides out; dragged sideways it follows the hand and fades.',
    performance: 'The same strip with only its contact shadow.',
  },
  gallery: { story: 'aperture.toasts', ...GALLERY },
  checklist: {
    exempt: [
      { item: 'loading', reason: 'A toast reports what happened; progress is shown in the activity panel.' },
      { item: 'disabled', reason: 'A toast is never disabled; it leaves when its time is up.' },
      { item: 'empty', reason: 'With nothing to say no toast is drawn.' },
    ],
  },
  showcase: {
    name: 'Quiet news with a way back',
    what: 'Every toast says what happened, offers Undo where it can, and goes with a swipe.',
    how: 'Which toasts show is the attention arbiter’s; the family only draws them.',
  },
});
