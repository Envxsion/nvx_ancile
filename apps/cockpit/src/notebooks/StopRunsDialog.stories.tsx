/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: a notebook with a run going
 *  Ref      |  CX1 §1 (undo-first) · LI1 (docs/testing.md, States gallery) · CX1b
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The one question deleting a notebook can ask: a thread
 *           |  in it is answering. It names the threads and offers to
 *           |  stop them first. Nothing is deleted under a live run.
 *  How      |  The dialog open over the stage, with one thread, and
 *           |  with several and long names.
 * ------------------------------------------------------------------
 */

import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { StopRunsDialog } from './StopRunsDialog';

const noop = () => undefined;
const stage = { fill: true, at: ['tl'] } as const;

const dialog = (c: StoryCtx, titles: string[]) => (
  <StopRunsDialog
    title={c.hard ? c.str.title : 'Pumps'}
    runs={titles.map((t, i) => ({ run_id: `run_${i}`, thread_id: `thr_${i}`, title: t }))}
    stop={async () => true}
    onClose={noop}
    onStopped={noop}
  />
);

export default defineStories({
  id: 'notebooks.stop-runs',
  title: 'Notebook with a run going',
  minTile: [320, 200],
  maturity: 'draft',
  meta: { layer: 4, intent: 'write', attention: 'high' },
  states: {
    loading: na('Core listed the runs before the question was asked; the dialog never waits on data.'),
    empty: na('With no run going there is no question: the notebook is deleted with Undo.'),
    error: na('A run that cannot be stopped is a notice from the run, and the dialog stays.'),
    partial: {
      render: (c) => dialog(c, [c.hard ? c.str.title : 'Pump curves', c.hard ? c.str.label : 'Seal wear']),
      stage,
    },
    cancelled: na('Keep working closes the dialog and changes nothing.'),
    offline: na('Without Core there is no list of runs; Core refuses the delete itself while one is going.'),
    private: na('The dialog names threads, not their content, so a private notebook reads the same.'),
    noKey: na('Stopping a run does not use a provider key.'),
    overBudget: na('Stopping a run does not spend anything.'),
    modelUnavailable: na('Stopping a run does not call a model.'),

    oneThread: { render: (c) => dialog(c, [c.hard ? c.str.paragraph : 'Pump curves']), stage },
    manyThreads: {
      render: (c) => dialog(c, ['Pump curves', 'Seal wear', c.str.title, c.str.unbroken, 'Bearing notes']),
      stage,
    },
  },
});
