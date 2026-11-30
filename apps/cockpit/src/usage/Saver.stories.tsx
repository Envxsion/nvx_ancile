/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the Saver setting and its notice
 *  Ref      |  TX1 · LI1 (docs/testing.md, States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The Saver row in Models › Spend and limits in its three
 *           |  values, and the one quiet line a thread shows when the
 *           |  Saver stops folding a tool because the model kept
 *           |  opening its full output.
 *  How      |  The row is drawn by the same RowControl Settings uses,
 *           |  from the registry entry, so the story cannot drift from
 *           |  the real control. The notice is the thread's context
 *           |  notice, filled from its store; the hard data brings a
 *           |  long tool name.
 * ------------------------------------------------------------------
 */

import { entryById } from '@nvx/contracts/settings-registry';
import { defineStories, na } from '../../testbed/gallery/define';
import { ContextNotice } from '../engines/ContextNotice';
import { useContextNotices } from '../engines/notice';
import { RowControl } from '../routes/settings/RowControl';
import '../styles/settings.css';

const entry = entryById('models.saver');

function Row({ value }: { value: 'off' | 'balanced' | 'max' }) {
  if (!entry) return null;
  return (
    <div className="st-panel">
      <div className="u-card m-raised" style={{ width: '100%' }}>
        <div
          className="st-row"
          style={{ display: 'grid', gap: 8, minWidth: 0, gridTemplateColumns: 'minmax(0, 1fr)' }}
        >
          <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
            <strong>{entry.label}</strong>
            <p className="mute">{entry.line}</p>
          </div>
          <RowControl entry={entry} value={value} onChange={() => undefined} />
        </div>
      </div>
    </div>
  );
}

function Notice({ tool }: { tool: string }) {
  useContextNotices.setState({
    byThread: {
      thr_saver: {
        text: `Saver is off for ${tool} in this thread: the model kept opening its full output, so it now gets it whole.`,
        messageId: null,
      },
    },
    seen: {},
  });
  return (
    <div className="st-panel">
      <ContextNotice threadId="thr_saver" />
    </div>
  );
}

export default defineStories({
  id: 'usage.saver',
  title: 'Saver setting and notice',
  minTile: [320, 200],
  maturity: 'draft',
  meta: { layer: 2, intent: 'write', attention: 'low' },
  states: {
    loading: na('The row reads a setting this window already holds; nothing in it waits on Core.'),
    empty: na('The row always has a value; Off is the value until the person chooses another.'),
    error: na('A change that does not reach Core is a notice, and the control keeps its old value.'),
    partial: na('The Saver folds some results and leaves others whole; that shows in Usage, not here.'),
    cancelled: na('Choosing a value is one click; there is nothing to cancel part way.'),
    offline: na('The row shows its saved value and a change waits for Core, as in Settings.'),
    private: na('A private notebook folds on this computer; nothing leaves, so the row reads the same.'),
    noKey: na('Folding is local and needs no key.'),
    overBudget: na('Folding spends nothing; it is how a budget lasts longer.'),
    modelUnavailable: na('Folding is done by fixed parsers, never by a model.'),

    // The three values of the toggle.
    off: () => <Row value="off" />,
    balanced: () => <Row value="balanced" />,
    max: () => <Row value="max" />,
    // The one line a thread shows after three full opens of one tool in a turn.
    backoffNotice: (c) => <Notice tool={c.hard ? 'connector_long_tool_name_that_wraps' : 'fs_read'} />,
  },
});
