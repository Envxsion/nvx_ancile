/**
 * ------------------------------------------------------------------
 *  Title    |  Contract: export and import
 *  Ref      |  UR3 · 0.2.0 row EX1 §6
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What the Settings › Storage and history › Export and
 *           |  import block declares: its states and what gives way
 *           |  first.
 *  How      |  The story `portability.settings` draws every state
 *           |  listed here; the gallery fails for any it omits.
 *  Note     |  TODO(phase-6): Pro seam.
 * ------------------------------------------------------------------
 */

import { defineContract } from './define';

const OWN_CONTROLS =
  "Its controls are Aperture's, whose hover, press and focus are drawn by aperture.materials; this component adds no look of its own to them.";

export const portabilitySettings = defineContract({
  id: 'portability.settings',
  name: 'Export and import',
  help: 'Take your notebooks, threads, notes, sources and settings out in open formats, or one notebook, and bring such an export back.',
  intent: {
    intent: 'write',
    layer: 1,
    note: 'Two rows in Settings › Storage and history, beside Backups. Nothing here runs by itself.',
  },
  sizes: {
    fine: { min: [320, 120], ideal: 'the settings column, about 720 wide' },
    touch: { min: [360, 160], ideal: 'the full width' },
  },
  givesWay: {
    order: [
      'the lists behind "What was left out" and "What was skipped"',
      'the picker of exports on this computer',
      'the buttons wrap under the words',
      'the folder path wraps',
    ],
    never: ['the progress bar and its words while a job runs', 'Stop', 'what was left out, one click away'],
  },
  states: {
    shared: ['empty', 'partial', 'error', 'private-notebook'],
    own: ['exporting', 'exported', 'cancelled', 'import-checked', 'importing', 'imported', 'refused'],
  },
  signals: { emits: 'None', uses: 'None', proposed: 'None' },
  attention: {
    class: 'None',
    claims: 'None: a settings row claims nothing. A job runs where you started it.',
  },
  motion: ['respond', 'acknowledge'],
  actions: 'None',
  settings: 'None',
  privacy: {
    private:
      'Private notebooks are left out unless the switch is on, and the result says how many were left out. An export that includes one stays on this computer, in a folder you choose to keep private.',
    proAdds: 'None. Exporting your data is never paywalled.',
  },
  devices: {
    tablet: 'The same two rows.',
    touch: 'Export, Import, Check and Stop at 44 px.',
    pen: 'None',
  },
  material: {
    rest: 'Hairline rows on the settings surface; no shadow. The bar is a thin track that fills.',
    motion: 'The bar fills as threads are written; a finished job replaces its words.',
    performance: 'The same, without the fill easing.',
  },
  gallery: {
    story: 'portability.settings',
    widths: [360, 640, 1024],
    worlds: ['day', 'night'],
    inputs: ['fine', 'touch'],
  },
  checklist: {
    exempt: [
      {
        item: 'rest',
        reason: 'It rests in one of the states it declares; it has no separate neutral state.',
      },
      { item: 'hover', reason: OWN_CONTROLS },
      { item: 'press', reason: OWN_CONTROLS },
      { item: 'focus', reason: OWN_CONTROLS },
      {
        item: 'disabled',
        reason: 'TODO(phase-6): the story does not draw a disabled look yet; draw it, then declare it.',
      },
      { item: 'loading', reason: 'The Settings block shows the shared skeleton until Core answers.' },
    ],
  },
  showcase: {
    name: 'Your data, in plain files',
    what: 'Export everything or one notebook as Markdown, JSON, mbox and your original files, and bring it back.',
    how: 'Keys never leave, private notebooks stay out unless you choose them, and a file that does not match its checksum is skipped and named.',
  },
});
