/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the way back for every panel
 *  Ref      |  LI1 · contracts/shellRecovery.contract.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every state the contract declares, drawn with the real
 *           |  grips: the sidebar hidden, the side panel hidden, the
 *           |  status bar hidden, focus mode (the grip that ends it),
 *           |  and a saved arrangement with every panel hidden that
 *           |  the real repair has put right.
 *  How      |  A box stands for the shell: a column where the sidebar
 *           |  would be, the main area with the grips on its edges and
 *           |  the strip along the bottom a hidden status bar leaves.
 *           |  The stores are seeded once with the state; the repaired
 *           |  state runs `repairShell` on a hidden-everything copy.
 * ------------------------------------------------------------------
 */

import { type ReactNode, useRef } from 'react';
import { quietCore } from '../../testbed/gallery/core';
import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import contract from '../contracts/shellRecovery.contract';
import { repairShell } from '../state/layoutHealth';
import { useUi } from '../state/ui';
import { EdgeHandles, StatusPeek } from './EdgeHandles';

const H = 300;

function Frame({
  x,
  ui,
  statusBar = true,
  sidePanel = true,
  note,
}: {
  x: StoryCtx;
  ui: { railOpen: boolean; drawerOpen: boolean; focusMode: boolean };
  statusBar?: boolean;
  sidePanel?: boolean;
  note?: ReactNode;
}) {
  const seeded = useRef(false);
  if (!seeded.current) {
    seeded.current = true;
    quietCore(x);
    useUi.setState({ ...ui, railWide: null });
  }
  const railShown = ui.railOpen && !ui.focusMode;
  return (
    <div style={{ display: 'grid', gap: 8, width: '100%', minWidth: 0 }}>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: railShown ? '30% minmax(0, 1fr)' : 'minmax(0, 1fr)',
          // A hidden status bar leaves a strip that is the grip's own height: 22px at least, so with large targets
          // it never lies over the page (the real shell gives the main sheet a margin for it, styles/edge.css).
          gridTemplateRows: statusBar
            ? `minmax(0, 1fr) var(--status-h, 30px)`
            : 'minmax(0, 1fr) max(22px, calc(var(--hit, 24px) / 2))',
          gridTemplateAreas: railShown ? `'rail main' 'status status'` : `'main' 'status'`,
          height: H,
          background: 'var(--chrome)',
          padding: '0 6px',
          minWidth: 0,
        }}
      >
        {railShown ? (
          <nav
            aria-label="Sidebar"
            style={{
              gridArea: 'rail',
              minWidth: 0,
              padding: 8,
              overflowWrap: 'anywhere',
              fontSize: 'var(--t-ui)',
              color: 'var(--fg-2)',
            }}
          >
            {x.str.title}
          </nav>
        ) : null}
        <div
          style={{
            gridArea: 'main',
            position: 'relative',
            minWidth: 0,
            borderRadius: 'var(--r-lg)',
            background: 'var(--lift)',
            boxShadow: 'inset 0 0 0 1px var(--hair)',
            overflow: 'hidden',
          }}
        >
          {/* The page: a line that fits the sheet, breaks a long word, and keeps clear of the grips on both sides
              (each is --hit wide, 44 with large targets), as a screen's own gutters do. */}
          <div
            style={{
              overflowWrap: 'anywhere',
              padding: '16px max(40px, calc(var(--hit, 24px) + 12px))',
              fontSize: 'var(--t-ui)',
            }}
          >
            {x.str.sentence}
          </div>
          <EdgeHandles sidePanel={sidePanel} />
        </div>
        {statusBar ? (
          <div
            style={{ gridArea: 'status', fontSize: 'var(--t-ui)', color: 'var(--mute)', padding: '6px 8px' }}
          >
            Status bar
          </div>
        ) : (
          <StatusPeek onShow={() => undefined} />
        )}
      </div>
      {note}
    </div>
  );
}

export default defineStories({
  id: 'shell.recovery',
  contract,
  title: 'The way back for every panel',
  minTile: [320, 380],
  maturity: 'draft',
  meta: { layer: 1, intent: 'inspect', attention: 'low', variants: ['performance'] },
  states: {
    loading: na('A grip reads local state and never waits.'),
    empty: na('With every panel showing nothing is drawn (QU1): that is the shell’s own rest.'),
    error: na('A grip reads local state and cannot fail.'),
    partial: na('A panel is shown or hidden whole; there is no half state.'),
    cancelled: na('A press on a grip does its one thing at once; there is nothing to cancel.'),
    offline: na('The arrangement is local; Core being away changes nothing here.'),
    private: na('The arrangement is a device setting and nothing on screen differs for a private notebook.'),
    noKey: na('Grips use no model and no key.'),
    overBudget: na('Grips spend nothing, so there is no limit to be over.'),
    modelUnavailable: na('Grips need no model.'),

    rest: (x) => <Frame x={x} ui={{ railOpen: true, drawerOpen: true, focusMode: false }} />,
    sidebarHidden: (x) => <Frame x={x} ui={{ railOpen: false, drawerOpen: true, focusMode: false }} />,
    sidePanelHidden: (x) => <Frame x={x} ui={{ railOpen: true, drawerOpen: false, focusMode: false }} />,
    statusBarHidden: (x) => (
      <Frame x={x} ui={{ railOpen: true, drawerOpen: true, focusMode: false }} statusBar={false} />
    ),
    focusMode: (x) => <Frame x={x} ui={{ railOpen: true, drawerOpen: true, focusMode: true }} />,
    // Everything was hidden when the window last closed, and focus mode was on: the real repair puts the sidebar back.
    repaired: (x) => {
      const fixed = repairShell(
        { railOpen: false, drawerOpen: false, focusMode: true },
        { statusBar: false },
      );
      return (
        <Frame
          x={x}
          ui={fixed}
          statusBar={false}
          note={
            <p role="status" style={{ margin: 0, fontSize: 'var(--t-small)', color: 'var(--fg-2)' }}>
              {fixed.repairs.join(' ')}
            </p>
          }
        />
      );
    },
  },
});
