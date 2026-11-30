/**
 * ------------------------------------------------------------------
 *  Title    |  Tour: Notes as files, with suggestions
 *  Ref      |  H5a (spec H5a) · NK1a, NK2a
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Notes as files in git, what agents suggest, and the Inbox.
 *  How      |  One guided walk, as data. help/tours.ts collects it;
 *           |  the engine (TourOverlay) runs it. test/tours.test.ts
 *           |  checks every target is drawn by the screen the step is
 *           |  on; the What is new page (help/whatsNew.ts) lists it.
 * ------------------------------------------------------------------
 */

import type { Tour } from '../tourTypes';

export const notesFiles: Tour = {
  id: 'notes-files',
  title: 'Notes as files, with suggestions',
  minutes: 2,
  start: { route: '/n/$notebookId', needs: 'notebook' },
  steps: [
    {
      target: 'drawer-notes',
      tab: 'notes',
      title: 'Every note is a file',
      body: 'Each note is a markdown file kept in git, in a folder for its notebook. Open that folder in Obsidian or any editor. Every change says who made it: you, or which agent and model.',
      placement: 'left',
    },
    {
      target: 'notes-inbox',
      tab: 'notes',
      absent:
        'A note an agent makes shows here, in the notes list of its notebook. There is none at the moment.',
      title: 'Notes agents make wait in the Inbox',
      body: 'Keep here makes the note yours. File in another notebook moves it. An agent can go on writing a note it made until you write in it yourself.',
      placement: 'left',
    },
    {
      target: 'note-about',
      tab: 'notes',
      absent: 'Open a note from the list to see this button.',
      title: 'About this note',
      body: 'Comments, what links to the note and what it links to, its history, and where its file is kept. A number shows on the button only when something is waiting for you.',
      placement: 'bottom',
    },
    {
      target: 'note-suggestions',
      tab: 'notes',
      absent: 'When an agent suggests a change to a note you have open, this line says how many wait.',
      title: 'Agents suggest, you decide',
      body: 'By default an agent’s change is stored as a suggestion and the note is not touched. Review them, then accept or reject each part, or everything one run suggested.',
      placement: 'bottom',
    },
    {
      title: 'Notes can answer, too',
      body: 'In a notebook’s own threads its notes are read like sources, and an answer cites “Note title, ¶3”, which opens the note at that paragraph. Keystone can capture, add to and find in notes, and Propose as memory only proposes.',
    },
  ],
};
