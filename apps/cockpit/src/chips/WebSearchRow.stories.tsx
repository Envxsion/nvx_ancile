/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the Web search row in quick settings
 *  Ref      |  NW1 · LI1 (docs/testing.md, States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The row that chooses who searches the web for this
 *           |  thread or this notebook: a value set on the thread, one
 *           |  from the notebook, one from the default, the notebook
 *           |  level chosen, a thread outside any notebook, the model's
 *           |  own search chosen in a private scope, and the row
 *           |  read-only without the Ancile window's session.
 *  How      |  Draws WebSearchControl, the part of the row that takes
 *           |  plain props, inside the panel's own row grid, so the
 *           |  story cannot drift from the panel.
 * ------------------------------------------------------------------
 */

import { defineStories, na } from '../../testbed/gallery/define';
import '../styles/quick.css';
import { WebSearchControl, type WebSearchControlProps } from './WebSearchRow';

const noop = () => undefined;
const base: WebSearchControlProps = {
  mode: 'native',
  level: 'everywhere',
  inThread: true,
  hasNotebook: true,
  target: 'thread',
  owns: false,
  nativeBlocked: false,
  onMode: noop,
  onTarget: noop,
  onClear: noop,
};

function Frame(p: Partial<WebSearchControlProps>) {
  // The panel's width, so the row is judged where it lives.
  return (
    <div className="qs" style={{ position: 'static', width: 'min(360px, 100%)', maxHeight: 'none' }}>
      <div className="qs__rows">
        <WebSearchControl {...base} {...p} />
      </div>
    </div>
  );
}

export default defineStories({
  id: 'chips.web-search-row',
  title: 'Web search row in quick settings',
  minTile: [260, 240],
  maturity: 'draft',
  meta: { layer: 4, intent: 'write', attention: 'low' },
  states: {
    loading: na('The row shows the values this window already holds; a missing one reads as the default.'),
    empty: na('The row always has a value; the model searches itself until the person chooses another.'),
    error: na('A change that does not reach Core is a notice, and the row keeps its old value.'),
    partial: na('The row has no half-loaded form; see the states below.'),
    cancelled: na('Choosing a value is one click; there is nothing to cancel part way.'),
    offline: na('A change needs Core; without it the notice above is shown and the value stays.'),
    private: () => <Frame mode="native" level="everywhere" nativeBlocked />,
    noKey: na('NVX Ancile’s search needs no key; the model’s own search uses the model’s own key.'),
    overBudget: na(
      'A search the model makes itself is billed on its own key and shown in the answer’s cost.',
    ),
    modelUnavailable: na('A model with no search of its own uses NVX Ancile’s, whatever this says.'),

    // The thread has its own value, and the way back to the notebook's.
    threadOwn: () => <Frame mode="off" level="thread" owns />,
    // The thread follows its notebook.
    fromNotebook: () => <Frame mode="ancile" level="notebook" />,
    // Neither has one: the default applies.
    fromDefault: () => <Frame mode="native" level="everywhere" />,
    // The notebook level is chosen, and the notebook has its own value.
    notebookLevel: () => <Frame mode="ancile" level="notebook" target="notebook" owns />,
    // A thread outside any notebook: only the thread level is offered.
    noNotebook: () => <Frame hasNotebook={false} mode="off" level="thread" owns />,
    // A privacy row: this window may not change it without the paired browser's session.
    readOnly: () => <Frame reason="Only the Ancile window, paired with this computer, can change this." />,
  },
});
