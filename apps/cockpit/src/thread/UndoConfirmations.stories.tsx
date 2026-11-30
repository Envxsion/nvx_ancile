/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the two undo confirmations
 *  Ref      |  SB17 (item 2, the states SB16 left) · SB16 item 2 · LI1 (docs/testing.md, States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What "Undo this file" (a lab run) and "Rewind files to
 *           |  here" (a Claude Code prompt) ask before they move
 *           |  anything: the title names the file or the count, the
 *           |  body says what becomes of it, and the button says it
 *           |  again. A long path and a long list are drawn too.
 *  How      |  The shared confirm dialog open over the stage, with
 *           |  the copy each flow builds (undoFileCopy, rewindCopy).
 *           |  The dialogs are portalled, so they are drawn in the
 *           |  window, not a tile.
 * ------------------------------------------------------------------
 */

import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { ConfirmDialog } from '../ui/Confirm';
import { undoFileCopy } from './LabChanges';
import { rewindCopy } from './rewindCopy';

const noop = () => undefined;
const stage = { fill: true, at: ['tl'] } as const;

const undoOne = (file: string, status: 'added' | 'modified' | 'deleted') => (
  <ConfirmDialog
    copy={undoFileCopy({ file, status, additions: 1, deletions: 1 })}
    onConfirm={noop}
    onClose={noop}
  />
);

const rewind = (files: string[]) => (
  <ConfirmDialog copy={rewindCopy(files)} onConfirm={noop} onClose={noop} />
);

const path = (c: StoryCtx, plain: string) => (c.hard ? c.str.path.replaceAll('\\', '/') : plain);

export default defineStories({
  id: 'thread.undo-confirmations',
  title: 'Undo this file and Rewind files',
  minTile: [320, 200],
  maturity: 'draft',
  meta: { layer: 4, intent: 'write', attention: 'high' },
  states: {
    loading: na('The files are known before the question is asked; the dialog never waits on data.'),
    empty: na('With no file there is nothing to put back, so no question.'),
    error: na('A failed undo or rewind is a notice after the question, and the dialog has closed.'),
    partial: na('The question lists the files it will move, or none; there is no half.'),
    cancelled: na('Keep closes the dialog and changes nothing.'),
    offline: na('Without Core the buttons that open these questions do not run.'),
    private: na('The dialogs name files, not their content, so a private thread reads the same.'),
    noKey: na('Putting files back uses no provider key.'),
    overBudget: na('Putting files back spends nothing.'),
    modelUnavailable: na('Putting files back does not call a model.'),

    undoChanged: { render: (c) => undoOne(path(c, 'src/login.ts'), 'modified'), stage },
    undoAdded: { render: (c) => undoOne(path(c, 'src/session.ts'), 'added'), stage },
    undoDeleted: { render: (c) => undoOne(path(c, 'old/helpers.ts'), 'deleted'), stage },
    rewindOne: { render: (c) => rewind([path(c, 'src/login.ts')]), stage },
    rewindFew: {
      render: (c) => rewind([path(c, 'src/login.ts'), 'src/session.ts', 'docs/notes.md']),
      stage,
    },
    // More than the dialog lists: the first few, then a count.
    rewindMany: {
      render: (c) =>
        rewind(
          Array.from({ length: 14 }, (_, i) => (i === 0 ? path(c, 'src/file-0.ts') : `src/file-${i}.ts`)),
        ),
      stage,
    },
  },
});
