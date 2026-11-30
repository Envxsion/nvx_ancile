/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the Output setting
 *  Ref      |  ROADMAP AU1 · LI1 (docs/testing.md, States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Where an automation's answer goes, in each choice: a new
 *           |  thread each time, one thread, a note in a notebook, and
 *           |  "Only tell me if it changed" switched on; with a long
 *           |  notebook name and no notebooks at all.
 *  How      |  Drawn controlled, in a small harness.
 * ------------------------------------------------------------------
 */

import type { AutomationOutput } from '@nvx/contracts';
import { useState } from 'react';
import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { OutputSetting } from './OutputSetting';

function Demo({
  start,
  only = false,
  notebooks,
}: {
  start: AutomationOutput;
  only?: boolean;
  notebooks: { id: string; title: string }[];
}) {
  const [output, setOutput] = useState(start);
  const [changed, setChanged] = useState(only);
  return (
    <OutputSetting
      output={output}
      onOutput={setOutput}
      onlyIfChanged={changed}
      onOnlyIfChanged={setChanged}
      notebooks={notebooks}
    />
  );
}

const books = (c: StoryCtx) => [
  { id: 'nbk_1', title: c.hard ? c.str.title : 'Pumps' },
  { id: 'nbk_2', title: 'Clients' },
];

export default defineStories({
  id: 'ops.automation-output',
  title: 'Automation output',
  minTile: [360, 380],
  maturity: 'draft',
  meta: { layer: 3, intent: 'write', attention: 'medium' },
  states: {
    loading: na('The notebooks come from a list the dialog has already loaded.'),
    empty: { render: (c) => <Demo start={{ kind: 'new_thread' }} notebooks={books(c)} /> },
    error: {
      render: () => <Demo start={{ kind: 'notebook_note', notebook_id: '' }} notebooks={[]} />,
    },
    partial: { render: (c) => <Demo start={{ kind: 'one_thread', thread_id: null }} notebooks={books(c)} /> },
    cancelled: na('The dialog around it holds Cancel; nothing is saved from here.'),
    offline: na('The choice is made on this screen; saving it is the dialog.'),
    private: na(
      'Which notebook a note goes to is a choice here; the words already say a private one keeps its limits.',
    ),
    noKey: na('Choosing where an answer goes does not use a provider key.'),
    overBudget: na('Choosing where an answer goes spends nothing.'),
    modelUnavailable: na('No model is called to make this choice.'),

    note: {
      render: (c) => <Demo start={{ kind: 'notebook_note', notebook_id: 'nbk_1' }} notebooks={books(c)} />,
    },
    onlyIfChanged: {
      render: (c) => <Demo start={{ kind: 'new_thread' }} only notebooks={books(c)} />,
    },
  },
});
