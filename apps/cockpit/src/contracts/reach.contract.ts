/**
 * ------------------------------------------------------------------
 *  Title    |  Contract: the folders a notebook can reach
 *  Ref      |  UR3 · LT2 · RP2b
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What the folders view and the link card declare: the
 *           |  project folder, linked folders (read only or read and
 *           |  write), the one-tap card ("I can't reach payments-api
 *           |  yet. Link it?") and the scratch note.
 *  How      |  The story `reach.folders` draws every state listed
 *           |  here; the gallery fails for any it omits.
 * ------------------------------------------------------------------
 */

import { defineContract } from './define';

const ARIA =
  "Its controls are Aperture's, whose hover, press and focus are drawn by aperture.materials; this component adds no look of its own to them.";

export default defineContract({
  id: 'reach.folders',
  name: 'Notebook folders and the link card',
  help: 'The folders a notebook can reach: its project folder and the folders linked beside it, each read only or read and write; and the one-tap card that asks "Link it?" when NVX Ancile works out a notebook needs another folder.',
  intent: {
    intent: 'write',
    layer: 2,
    note: 'A quiet list in the notebook’s settings, and a card only while an offer is waiting. Nothing shows when there is nothing to say.',
  },
  sizes: {
    fine: { min: [260, 56], ideal: 'the settings column, a folder per row with its mode beside it' },
    touch: { min: [320, 72], ideal: 'the full column, with 44 px targets' },
  },
  givesWay: {
    order: [
      'the mode control wraps under the folder name',
      'the card’s buttons wrap under its words',
      'a long folder name is cut at the end, with the full path in its tooltip',
    ],
    never: ['the folder’s name', 'Link it', 'Not now', 'the words Read only'],
  },
  states: {
    shared: ['empty', 'partial'],
    own: ['card', 'card-write', 'blocked', 'no-project', 'many'],
  },
  signals: { emits: 'None', uses: 'None', proposed: 'None' },
  attention: {
    class: 'other',
    claims:
      'None: the card sits where it is asked about and waits; it does not interrupt. A blocked reach is shown under the answer that hit it.',
  },
  motion: ['arrive', 'withdraw'],
  actions: 'None',
  settings: 'None',
  privacy: {
    private:
      'A private notebook’s folders never link into another notebook (Core refuses it); the paths stay on this computer and are not shown, only the folder names.',
    proAdds: 'None. Reach is never paywalled.',
  },
  devices: {
    tablet: 'The same list and card.',
    touch: 'Link it, Read and write, Not now and Unlink at 44 px.',
    pen: 'None',
  },
  material: {
    rest: 'A hairline and a surface tint; no shadow. The card is a tinted strip, not a raised layer.',
    motion: 'The card arrives and withdraws with the list family.',
    performance: 'The same, without the arrival.',
  },
  gallery: {
    story: 'reach.folders',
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
      { item: 'hover', reason: ARIA },
      { item: 'press', reason: ARIA },
      { item: 'focus', reason: ARIA },
      {
        item: 'disabled',
        reason:
          'TODO(phase-6): the card dims while an answer is on its way; the story does not draw that yet.',
      },
      {
        item: 'loading',
        reason: 'One plain line, "Reading the folders…", while Core answers.',
      },
      {
        item: 'error',
        reason:
          'A refused folder (the home folder, a system folder) is a notice from the notification centre.',
      },
    ],
  },
  showcase: {
    name: 'Folders found from what you do',
    what: 'Name a project, drop a file or open a folder, and the notebook can reach it, read only unless you say more.',
    how: 'NVX Ancile matches what you did to folders you already use and links them; the home folder, system folders and key folders are never linked.',
  },
});
