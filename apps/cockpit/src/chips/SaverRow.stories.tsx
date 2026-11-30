/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the Saver row in quick settings
 *  Ref      |  TX1 (spec TX1b) · LI1 (docs/testing.md, States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The row that switches the Saver for this thread or this
 *           |  notebook: with no thread open (the workspace default),
 *           |  a value set on the thread, one from the notebook, one
 *           |  from the default, the notebook level chosen, and the
 *           |  row read-only without the Ancile window's session.
 *  How      |  Draws SaverControl, the part of the row that takes
 *           |  plain props, inside the panel's own row grid, so the
 *           |  story cannot drift from the panel. The hard data adds
 *           |  nothing long: every word in the row is fixed.
 * ------------------------------------------------------------------
 */

import { defineStories, na } from '../../testbed/gallery/define';
import '../styles/quick.css';
import { SaverControl, type SaverControlProps } from './SaverRow';

const noop = () => undefined;
const base: SaverControlProps = {
  mode: 'off',
  level: 'everywhere',
  inThread: true,
  hasNotebook: true,
  target: 'thread',
  owns: false,
  onMode: noop,
  onTarget: noop,
  onClear: noop,
};

function Frame(p: Partial<SaverControlProps>) {
  // The panel's width, so the row is judged where it lives.
  return (
    <div className="qs" style={{ position: 'static', width: 'min(360px, 100%)', maxHeight: 'none' }}>
      <div className="qs__rows">
        <SaverControl {...base} {...p} />
      </div>
    </div>
  );
}

export default defineStories({
  id: 'chips.saver-row',
  title: 'Saver row in quick settings',
  minTile: [260, 240],
  maturity: 'draft',
  meta: { layer: 4, intent: 'write', attention: 'low' },
  states: {
    loading: na('The row shows the values this window already holds; a missing one reads as the default.'),
    empty: na('The row always has a value; Off is the value until the person chooses another.'),
    error: na('A change that does not reach Core is a notice, and the row keeps its old value.'),
    partial: na('The row has no half-loaded form; see the states below.'),
    cancelled: na('Choosing a value is one click; there is nothing to cancel part way.'),
    offline: na('A change needs Core; without it the notice above is shown and the value stays.'),
    private: na('A private notebook folds on this computer; nothing leaves, so the row reads the same.'),
    noKey: na('Folding is local and needs no key.'),
    overBudget: na('Folding spends nothing; it is how a budget lasts longer.'),
    modelUnavailable: na('Folding is done by fixed parsers, never by a model.'),

    // The thread has its own value, and the way back to the notebook's.
    threadOwn: () => <Frame mode="max" level="thread" owns />,
    // The thread follows its notebook.
    fromNotebook: () => <Frame mode="balanced" level="notebook" />,
    // Neither has one: the default applies.
    fromDefault: () => <Frame mode="off" level="everywhere" />,
    // The notebook level is chosen, and the notebook has its own value.
    notebookLevel: () => <Frame mode="max" level="notebook" target="notebook" owns />,
    // A thread outside any notebook: only the thread level is offered.
    noNotebook: () => <Frame hasNotebook={false} mode="balanced" level="thread" owns />,
    // Outside a thread the panel does not carry this row; the default is in Settings.
    readOnly: na('A normal row is editable from any window; the panel shows this row only inside a thread.'),
  },
});
