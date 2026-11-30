/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: quick settings
 *  Ref      |  CX1 §3 · ST1 §5.9 · LI1 (docs/testing.md, States gallery) · CX1b
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The quick settings panel with all its rows, the notebook
 *           |  line when a private notebook is open, and the rows that
 *           |  are read-only without the Ancile window's session.
 *  How      |  The panel is opened by its button, as in the title bar.
 * ------------------------------------------------------------------
 */

import { IconButton } from '@nvx/aperture';
import { useRef } from 'react';
import { defineStories, na } from '../../testbed/gallery/define';
import { useConnectGate } from '../app/connect-state';
import { usePrivateOpen } from '../settings/privateOpen';
import { useUi } from '../state/ui';
import { Icon } from '../ui/Icon';
import { QuickSettings } from './QuickSettings';

const open = [{ do: 'click' as const, target: 'button' }];
// The button lives in the title bar, at the top: the panel hangs below it, so it is placed at the top corners only.
const everywhere = { width: 200, at: ['tl', 'tr'] as const };

/** The title bar's button and the panel it opens. */
function Panel() {
  const ref = useRef<HTMLButtonElement>(null);
  const isOpen = useUi((s) => s.quickOpen);
  return (
    <>
      <IconButton
        ref={ref}
        type="button"
        // Big enough for a finger, as the title bar's own button is when targets are large.
        style={{ minWidth: 44, minHeight: 44 }}
        label="Quick settings"
        aria-expanded={isOpen}
        onClick={() => useUi.getState().setQuick(!isOpen)}
      >
        <Icon name="settings" />
      </IconButton>
      {isOpen ? <QuickSettings anchor={ref} /> : null}
    </>
  );
}

const panel = (o: { session: boolean; privateNotebook?: boolean }) => {
  useUi.setState({ quickOpen: false, demo: false });
  useConnectGate.setState({ needed: !o.session });
  usePrivateOpen.setState({
    open: Boolean(o.privateNotebook),
    notebookId: o.privateNotebook ? 'nbk_story' : null,
  });
  return <Panel />;
};

export default defineStories({
  id: 'chips.quick',
  title: 'Quick settings',
  minTile: [240, 80],
  maturity: 'draft',
  meta: { layer: 4, intent: 'write', attention: 'low' },
  states: {
    loading: na('The panel reads settings this window already holds; nothing in it waits on Core.'),
    empty: na('The panel always holds its five controls and the notebook line.'),
    error: na('A change that does not reach Core is a notice, and the control keeps its old value.'),
    // Every row, as it opens.
    partial: { render: () => panel({ session: true }), play: open, stage: everywhere },
    cancelled: na('Escape closes the panel and changes nothing.'),
    offline: na('Rows show their saved values and a change waits for Core, as in Settings.'),
    // A private notebook is open: the panel says so, and does not change it.
    private: {
      render: () => panel({ session: true, privateNotebook: true }),
      play: open,
      stage: everywhere,
    },
    noKey: na('The panel holds settings, not provider keys.'),
    overBudget: na('The panel does not spend anything.'),
    modelUnavailable: na('The panel does not call a model.'),

    // Without the Ancile window's session: Presentation mode is read-only, with the reason on hover.
    readOnly: { render: () => panel({ session: false }), play: open, stage: everywhere },
  },
});
