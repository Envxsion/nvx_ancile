/**
 * ------------------------------------------------------------------
 *  Title    |  Contracts: the component families
 *  Ref      |  UR3 · UO1a (§6) ·
 *           |  packages/aperture/src/{button,input,toggle,tabs}.tsx
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What each of the first four Aperture families declares:
 *           |  controls, inputs, toggles and tabs. Every screen draws
 *           |  its buttons, fields, switches and tabs from these, so
 *           |  their states are held here once.
 *  How      |  The stories aperture.controls, aperture.inputs,
 *           |  aperture.toggles and aperture.tabs draw every state
 *           |  listed; the gallery fails for any they omit. A
 *           |  control's busy look is its `loading` state and a
 *           |  field's invalid look is its `error` state, so the
 *           |  component checklist (DX5) reads them by their shared
 *           |  names.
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
    private: 'No change: a control looks and answers the same in a private notebook.',
    proAdds: 'None',
  },
} satisfies Partial<DesignContractInput>;

export const controls = defineContract({
  ...shared,
  id: 'aperture.controls',
  name: 'Buttons',
  help: 'Every button in NVX Ancile: the main action, the others, quiet ones, ones that delete, links and toolbar icons.',
  intent: { intent: 'write', layer: 2, note: 'Inside whatever holds it: a tile, a bar, a dialog or a menu.' },
  sizes: {
    fine: { min: [24, 24], ideal: '34 high; an icon button 30 square' },
    touch: { min: [44, 44], ideal: '44 high: the drawn control grows to the touch size' },
  },
  givesWay: {
    order: [
      'a long label wraps onto a second line',
      'a toolbar keeps the icon and moves the words to its tooltip',
    ],
    never: ['what the button does', 'the focus line', 'the primary action'],
  },
  states: {
    shared: ['rest', 'hover', 'press', 'focus', 'disabled', 'loading', 'hard-text'],
    own: ['forms', 'pressed'],
  },
  attention: {
    class: 'None',
    claims: 'None: the primary action is violet by its role, which is the one bold move a view spends on it.',
  },
  motion: ['respond'],
  devices: {
    tablet: 'The same.',
    touch: 'Every control is at least 44 by 44; a link keeps its line and grows its press area instead.',
    pen: 'Hover answers as it does for a pointer.',
  },
  material: {
    rest: 'A cut face lit along its top edge, with a thicker lower lip; the primary is the signal, lit from above.',
    motion:
      'Lifts 1 px under the pointer and sinks into a well when pressed; busy waxes a crescent beside the label.',
    performance: 'The same faces; nothing moves, colours change only.',
  },
  gallery: { story: 'aperture.controls', ...GALLERY },
  checklist: {
    exempt: [
      { item: 'error', reason: 'A button holds no data: what failed is said by the screen that pressed it.' },
      { item: 'empty', reason: 'A button always has a label or an icon with a name: it is never empty.' },
    ],
  },
  showcase: {
    name: 'Buttons you can feel',
    what: 'Every button lifts under the pointer and sinks when pressed, in under 50 ms.',
    how: 'One set of parts, drawn from tokens, in both worlds and every theme.',
  },
});

export const inputs = defineContract({
  ...shared,
  id: 'aperture.inputs',
  name: 'Fields',
  help: 'Every place you type or pick from a list: text, numbers, search, long text and a choice from a list.',
  intent: { intent: 'write', layer: 2, note: 'Inside a form, a dialog, a settings row or the composer.' },
  sizes: {
    fine: { min: [120, 28], ideal: 'the width of what you type; 36 high' },
    touch: { min: [160, 44], ideal: 'the full width of its row; 44 high' },
  },
  givesWay: {
    order: ['the field narrows to its container', 'a search count hides before the clear button'],
    never: ['what you typed', 'the focus line', 'the invalid edge and its message'],
  },
  states: {
    shared: ['rest', 'hover', 'focus', 'disabled', 'error', 'empty', 'hard-text'],
    own: ['forms', 'search'],
  },
  attention: {
    class: 'None',
    claims: 'None: a field claims nothing; an invalid one is marked where it sits.',
  },
  motion: ['respond'],
  devices: {
    tablet: 'The same.',
    touch: 'Every field is 44 high.',
    pen: 'Hover answers as it does for a pointer.',
  },
  material: {
    rest: 'A well cut into the surface, darker where the light cannot reach, with a hairline edge.',
    motion: 'The edge darkens under the pointer; focus draws a line inside the cut.',
    performance: 'The same well; no transition.',
  },
  gallery: { story: 'aperture.inputs', ...GALLERY },
  checklist: {
    exempt: [
      {
        item: 'press',
        reason: 'A field has no press of its own: a click puts the caret in it, which is focus.',
      },
      { item: 'loading', reason: 'A field never waits: the form around it shows that something is loading.' },
    ],
  },
  showcase: {
    name: 'Fields cut into the surface',
    what: 'Every field is a well with one focus line and a marked edge when something is wrong.',
    how: 'Never colour alone: the invalid edge comes with a notch and the words that say what to fix.',
  },
});

export const toggles = defineContract({
  ...shared,
  id: 'aperture.toggles',
  name: 'Switches and choices',
  help: 'On and off, a tick, one of a few: switches, checkboxes, radio groups and segmented choices.',
  intent: { intent: 'write', layer: 2, note: 'In settings rows, forms, dialogs and the bars of a tile.' },
  sizes: {
    fine: { min: [24, 24], ideal: 'a switch 40 by 22; a box 20 square' },
    touch: { min: [44, 44], ideal: 'the press area reaches 44 round the drawn control' },
  },
  givesWay: {
    order: ['a segmented choice wraps onto a second row', 'a label wraps under itself'],
    never: ['the state it shows', 'its name', 'the focus line'],
  },
  states: {
    shared: ['rest', 'hover', 'press', 'focus', 'disabled', 'selected', 'hard-text'],
    own: ['mixed'],
  },
  attention: { class: 'None', claims: 'None: on is ink, never violet, so a switch never claims attention.' },
  motion: ['respond', 'transform'],
  devices: {
    tablet: 'The same.',
    touch: 'The press area reaches 44 round each switch, box and ring; a labelled row is the target.',
    pen: 'Hover answers as it does for a pointer.',
  },
  material: {
    rest: 'A groove with a round thumb, a cut box and a ring cut into the surface; on is ink.',
    motion: 'The thumb travels and squashes as it is pressed; a segmented plate slides to the choice.',
    performance: 'The same shapes; the thumb and the plate jump.',
  },
  gallery: { story: 'aperture.toggles', ...GALLERY },
  checklist: {
    exempt: [
      { item: 'loading', reason: 'A toggle changes at once; the screen that saves it shows any wait.' },
      { item: 'error', reason: 'A toggle cannot be wrong on its own: the screen says what failed to save.' },
      { item: 'empty', reason: 'A switch is always on or off and a group always has its options.' },
    ],
  },
  showcase: {
    name: 'Switches that say on in ink',
    what: 'On is ink, not colour, so violet keeps meaning focus, the main action and live work.',
    how: 'Arrow keys, Home and End move every group; Space toggles.',
  },
});

export const tabs = defineContract({
  ...shared,
  id: 'aperture.tabs',
  name: 'Tabs',
  help: 'Rows of tabs along the top, down the side, or as a group of pills, with the live tab marked by a notch.',
  intent: {
    intent: 'inspect',
    layer: 2,
    note: 'At the top of a tile, a dialog or a panel, or down its side.',
  },
  sizes: {
    fine: { min: [160, 32], ideal: 'each tab as wide as its words; 32 high' },
    touch: { min: [200, 44], ideal: '44 high' },
  },
  givesWay: {
    order: ['the row scrolls inside itself', 'in a narrow panel the other tabs keep only their icon'],
    never: ['the live tab and its name', 'the focus line'],
  },
  states: {
    shared: ['rest', 'hover', 'press', 'focus', 'disabled', 'selected', 'hard-text'],
    own: ['forms', 'overflow'],
  },
  attention: {
    class: 'None',
    claims: 'None: the live tab spends the signal on a line and a notch, nothing that moves.',
  },
  motion: ['respond'],
  devices: {
    tablet: 'The same; a long row scrolls sideways inside itself.',
    touch: 'Every tab is 44 high.',
    pen: 'Hover answers as it does for a pointer.',
  },
  material: {
    rest: 'Tabs hang from a hairline; the live one is raised, lit along its top in violet, with a notch under it.',
    motion: 'A tab under the pointer takes a faint wash; pressing it deepens.',
    performance: 'The same; no transition.',
  },
  gallery: { story: 'aperture.tabs', ...GALLERY },
  checklist: {
    exempt: [
      { item: 'loading', reason: 'A tab row is drawn at once; the panel under it shows its own loading.' },
      { item: 'error', reason: 'A tab cannot fail: the panel it opens says what went wrong.' },
      { item: 'empty', reason: 'A tab row always has at least one tab, or it is not drawn.' },
    ],
  },
  showcase: {
    name: 'The live tab, notched',
    what: 'The open tab is raised and notched, so you can see it from across the room.',
    how: 'Arrow keys move along the row and the choice follows the focus.',
  },
});
