/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the side space
 *  Ref      |  UX1a · UR3 (contracts/sidespace.ts)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every state the contract declares, drawn with the real
 *           |  tiler: the side space empty, one pane, two panes, the
 *           |  panes folded with the note that says so, each display
 *           |  class's layout, compact density, and 200% zoom.
 *  How      |  The real Workspace, store and fit, seeded with the
 *           |  layout a state names. Surfaces are stand-ins: the
 *           |  thread is a column at its measure with its composer
 *           |  under it, so "the composer is never covered" can be
 *           |  seen; a side pane is a title and a line. The class
 *           |  states are drawn across the whole window: they are
 *           |  the layout that class holds, fitted to the window the
 *           |  gallery has (400, 900, 1400 and 2560 px).
 * ------------------------------------------------------------------
 */

import { type ReactNode, useRef } from 'react';
import { quietCore } from '../../testbed/gallery/core';
import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { sidespace as contract } from '../contracts/sidespace';
import { WorkspaceCards, WorkspaceNote } from './BarCards';
import { openSide } from './sideSpace';
import { resetWorkspace, useWorkspace } from './store';
import { labelOf, type MinimumContext } from './surfaces';
import { single, VIEW, type WorkspaceLayout } from './tree';
import { Workspace } from './Workspace';

const H = 424;

function Thread({ x }: { x: StoryCtx }) {
  return (
    <div className="ws-scroll" data-scrollable style={{ display: 'grid', gridTemplateRows: '1fr auto' }}>
      <div style={{ padding: '16px var(--gutter, 16px)' }}>
        <div
          style={{ maxWidth: '72ch', margin: '0 auto', display: 'grid', gap: 8, overflowWrap: 'anywhere' }}
        >
          <strong style={{ fontSize: 'var(--t-body)' }}>{x.str.title}</strong>
          <p style={{ margin: 0, fontSize: 'var(--t-ui)' }}>{x.str.paragraph}</p>
        </div>
      </div>
      <div style={{ padding: '8px var(--gutter, 16px) 12px' }}>
        <div
          data-composer
          style={{
            maxWidth: '72ch',
            margin: '0 auto',
            minHeight: 40,
            padding: '8px 12px',
            borderRadius: 'var(--r-md)',
            boxShadow: 'inset 0 0 0 1px var(--hair)',
            color: 'var(--ink-3)',
            fontSize: 'var(--t-ui)',
          }}
        >
          Ask anything
        </div>
      </div>
    </div>
  );
}

function Stand({ surface, x }: { surface: string; x: StoryCtx }) {
  if (surface === VIEW) return <Thread x={x} />;
  return (
    <div className="ws-scroll" data-scrollable>
      <div className="side-pane">
        <p className="side-pane__title">{labelOf(surface, { thread: () => x.str.title })}</p>
        <p className="side-pane__quiet">{x.str.paragraph}</p>
      </div>
    </div>
  );
}

function layoutOf(...surfaces: string[]): WorkspaceLayout {
  let l = single();
  for (const s of surfaces) l = openSide(l, s, 'wide');
  return l;
}

const ALL = ['panel:cited', 'panel:why', 'panel:steps', 'thread:other'] as const;

function Frame({
  x,
  layout,
  minimum,
  half = false,
  children,
}: {
  x: StoryCtx;
  layout: WorkspaceLayout;
  minimum?: MinimumContext;
  /** 200% zoom: the same layout in half the CSS pixels. */
  half?: boolean;
  children?: ReactNode;
}) {
  const seeded = useRef(false);
  if (!seeded.current) {
    seeded.current = true;
    quietCore(x);
    resetWorkspace(layout);
  }
  const heads = useWorkspace((s) => s.heads);
  const label = (s: string) => (s === VIEW ? x.str.title : labelOf(s, { thread: () => x.str.title }));
  return (
    <div style={{ display: 'grid', gridTemplateRows: `${H}px auto`, gap: 6, width: '100%', minWidth: 0 }}>
      <div
        style={{
          position: 'relative',
          minWidth: 0,
          width: half ? '50%' : '100%',
          background: heads ? 'var(--chrome)' : 'var(--lift)',
          ...(minimum?.density === 'compact' && { ['--dens' as string]: 0.85 }),
        }}
      >
        <Workspace render={(s) => <Stand surface={s} x={x} />} label={label} {...(minimum && { minimum })} />
        {children}
      </div>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          minWidth: 0,
          overflow: 'hidden',
          // The bar's own segment height, so a card keeps 24 px on screen at the smallest zoom.
          ['--seg-h' as string]: 'max(32px, var(--hit, 24px))',
        }}
      >
        <WorkspaceCards />
        <WorkspaceNote />
      </div>
    </div>
  );
}

const window = { stage: { fill: true, at: ['tl'] } } as const;

export default defineStories({
  id: 'workspace.sidespace',
  contract,
  title: 'Side space',
  minTile: [480, 480],
  maturity: 'draft',
  meta: {
    layer: 2,
    intent: 'inspect',
    attention: 'low',
  },
  states: {
    loading: na('Each pane shows its own loading; the side space only places them.'),
    empty: na('The side space empty is its own state, side-space-empty, drawn below.'),
    error: na('A pane that cannot load shows the tiler’s error line; WS4a draws that state.'),
    partial: na('A layout is applied whole or not at all; there is no half-drawn side space.'),
    cancelled: na('Closing a pane puts nothing off; Undo brings it back, which is the tiler’s own state.'),
    offline: na('Panes keep their last content; the layout is local first, so nothing here changes.'),
    private: na('A private notebook’s record stays on this computer; nothing on screen differs.'),
    noKey: na('The side space uses no model and no key.'),
    overBudget: na('The side space spends nothing, so there is no limit to be over.'),
    modelUnavailable: na('The side space needs no model; the Why pane reads what was recorded.'),

    rest: (x) => <Frame x={x} layout={layoutOf('panel:cited')} />,
    sideSpaceEmpty: (x) => <Frame x={x} layout={single()} />,
    onePane: (x) => <Frame x={x} layout={layoutOf('panel:cited')} />,
    twoPanes: (x) => <Frame x={x} layout={layoutOf('panel:cited', 'panel:steps')} />,
    // At the tile's width the panes cannot all keep their minimum, so the lowest ones fold and the note says so.
    foldedWithNote: (x) => <Frame x={x} layout={layoutOf(...ALL)} />,
    laptop: { render: (x) => <Frame x={x} layout={layoutOf('panel:cited')} />, ...window },
    desktop: { render: (x) => <Frame x={x} layout={layoutOf('panel:cited', 'panel:steps')} />, ...window },
    wide: {
      render: (x) => <Frame x={x} layout={layoutOf('panel:cited', 'panel:why', 'panel:steps')} />,
      ...window,
    },
    ultrawide: { render: (x) => <Frame x={x} layout={layoutOf(...ALL)} />, ...window },
    compactDensity: (x) => (
      <Frame
        x={x}
        layout={layoutOf('panel:cited', 'panel:steps')}
        minimum={{ readSize: 15, density: 'compact', touch: false }}
      />
    ),
    zoom200: (x) => <Frame x={x} layout={layoutOf('panel:cited', 'panel:steps')} half />,
  },
});
