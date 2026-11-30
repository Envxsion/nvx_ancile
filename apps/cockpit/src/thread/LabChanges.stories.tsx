/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: what the lab changed
 *  Ref      |  SB16 (item 2) · LI1 (docs/testing.md, States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The list of files a lab run changed, with "Undo this
 *           |  file" beside each one, so the bounds check walks it at
 *           |  every width and in both worlds, including a very long
 *           |  path and a run already undone.
 *  How      |  The list is read from the run's diff; the stories seed
 *           |  that query. The confirmation is a dialog (ui/Confirm)
 *           |  and has its own story.
 * ------------------------------------------------------------------
 */

import { quietCore } from '../../testbed/gallery/core';
import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import type { LabChange } from '../lib/turns';
import { LabChanges } from './LabChanges';

const RUN = 'run_gallery';

function list(c: StoryCtx, items: LabChange[], o: { undo?: boolean; undone?: boolean } = {}) {
  quietCore(c);
  c.query(['lab-changes', RUN], { items, undo: o.undo ?? true });
  return (
    <div className="thread" style={{ padding: 8 }}>
      <LabChanges runId={RUN} undone={o.undone ?? false} threadId="thr_gallery" />
    </div>
  );
}

const files = (c: StoryCtx): LabChange[] => [
  // No patch: a closed details still has boxes the layout check measures.
  { file: 'src/login.ts', additions: 12, deletions: 3, status: 'modified' },
  {
    file: c.hard ? c.str.path.replaceAll('\\', '/') : 'src/session.ts',
    additions: 40,
    deletions: 0,
    status: 'added',
  },
  { file: 'old/helpers.ts', additions: 0, deletions: 22, status: 'deleted' },
];

export default defineStories({
  id: 'thread.lab-changes',
  title: 'What the lab changed',
  minTile: [260, 220],
  maturity: 'draft',
  meta: { layer: 2, intent: 'write', attention: 'low' },
  states: {
    loading: na('The list is drawn once the diff has loaded; until then nothing shows.'),
    empty: na('A run that changed nothing draws no list.'),
    error: na('A failed undo is reported as a notice, not drawn in the list.'),
    partial: na('The diff is whole or absent.'),
    cancelled: na('Stopping a run does not change a list that is already drawn.'),
    offline: na('The list works from the loaded diff; undo reports its own error.'),
    private: na('A private notebook changes what is sent, not how the list looks.'),
    noKey: na('Undo needs no model or key.'),
    overBudget: na('The list does not show spend.'),
    modelUnavailable: na('Undo needs no model.'),

    changes: (c) => list(c, files(c)),
    // The folder was too large to copy before the run: the diff is shown, nothing can be undone.
    noUndo: (c) => list(c, files(c), { undo: false }),
    undone: (c) => list(c, files(c), { undone: true }),
  },
});
