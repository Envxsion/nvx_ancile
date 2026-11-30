/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: floating windows
 *  Ref      |  LI1 · UR3 (contracts/workspaceWindows.contract.ts) · WS5a (the gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every state the contract declares, drawn with the real
 *           |  workspace: a window over the tiles, two windows with one
 *           |  in front, the landing place outlined while one is held,
 *           |  a minimised window as a card in the bar, a maximised
 *           |  window, a window whose thread is gone, and the small
 *           |  screen where windows are tabs in the Panes sheet.
 *  How      |  The real Workspace and store, seeded with a layout per
 *           |  state. Surfaces are stand-ins (a title and a paragraph
 *           |  of the story's words), so no state waits on Core. The
 *           |  snap outline asks the real snap code where a pointer at
 *           |  the left edge would land and holds that as a drag.
 * ------------------------------------------------------------------
 */

import { type ReactNode, useLayoutEffect, useRef } from 'react';
import { quietCore } from '../../testbed/gallery/core';
import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import contract from '../contracts/workspaceWindows.contract';
import { PanesButton, WorkspaceCards, WorkspaceNote } from './BarCards';
import { DeletedThread } from './Gone';
import { PanesSheet } from './PanesSheet';
import { snapAt, snapRect } from './snap';
import { resetWorkspace, useWorkspace } from './store';
import { labelOf } from './surfaces';
import { type FloatingWindow, normalise, open, single, split, VIEW, type WorkspaceLayout } from './tree';
import { Workspace } from './Workspace';

const H = 444;

function Stand({ surface, x }: { surface: string; x: StoryCtx }) {
  if (surface === 'thread:gone') return <DeletedThread id="gone" />;
  return (
    <div className="ws-scroll" data-scrollable>
      <div style={{ padding: 16, display: 'grid', gap: 8, overflowWrap: 'anywhere' }}>
        <strong style={{ fontSize: 'var(--t-body)' }}>
          {surface === VIEW ? x.str.title : labelOf(surface)}
        </strong>
        <p style={{ margin: 0, fontSize: 'var(--t-ui)' }}>{x.str.paragraph}</p>
      </div>
    </div>
  );
}

function Frame({
  x,
  layout,
  narrow = false,
  closed,
  bar = false,
  children,
}: {
  x: StoryCtx;
  layout: WorkspaceLayout;
  narrow?: boolean;
  /** Panes the person closed this session: listed as hidden, with Show (PL1). */
  closed?: string[];
  /** The hidden-panes button, in the bar under the workspace where the real one lives (never over a pane). */
  bar?: boolean;
  children?: ReactNode;
}) {
  const seeded = useRef(false);
  if (!seeded.current) {
    seeded.current = true;
    quietCore(x);
    resetWorkspace(layout);
    if (closed) useWorkspace.setState({ closed });
  }
  const label = (s: string) => (s === VIEW ? x.str.title : labelOf(s, { thread: () => x.str.title }));
  const heads = useWorkspace((s) => s.heads);
  return (
    <div style={{ display: 'grid', gridTemplateRows: `${H}px auto`, gap: 6, width: '100%', minWidth: 0 }}>
      <div style={{ position: 'relative', minWidth: 0, background: heads ? 'var(--chrome)' : 'var(--lift)' }}>
        <Workspace render={(s) => <Stand surface={s} x={x} />} label={label} narrow={narrow} />
        {children}
      </div>
      <div style={{ display: 'flex', gap: 6, minWidth: 0, overflow: 'hidden' }}>
        <WorkspaceCards />
        <WorkspaceNote />
        {narrow ? <PanesButton /> : null}
        {bar ? <PanesButton sheet={false} /> : null}
      </div>
    </div>
  );
}

const win = (
  surface: string,
  x: number,
  y: number,
  w: number,
  h: number,
  state: FloatingWindow['state'] = 'normal',
): FloatingWindow => ({ surface, x, y, w, h, state });

/** The screen and Sources tiled, with these windows over them (the last in front and in focus). */
const over = (...windows: FloatingWindow[]): WorkspaceLayout =>
  normalise({
    ...split(single(), VIEW, 'right', 'panel:sources', 0.4),
    windows,
    focus: windows[windows.length - 1]?.surface ?? VIEW,
  });

const usage = () => win('usage', 36, 48, 380, 300);
const activity = () => win('activity', 220, 104, 380, 300);

/** Ask the real snap code where a pointer at the left edge would land, and hold that as a drag. */
function Snap() {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const ws = ref.current?.parentElement?.querySelector<HTMLElement>('.ws');
    if (!ws) return;
    // Worked out again whenever the cell changes size, so the outline always matches the workspace drawn.
    const hold = () => {
      const room = { x: 0, y: 0, w: ws.clientWidth, h: ws.clientHeight };
      const snap = snapAt(room, { x: 4, y: room.h / 2 });
      const rect = snap?.rect ?? snapRect(room, 'left-half');
      useWorkspace.setState({
        drag: {
          surface: 'activity',
          whole: false,
          window: { tile: false },
          hot: 0,
          targets: [{ kind: 'snap', rect, label: 'Snap to the left half' }],
        },
      });
    };
    hold();
    const ro = new ResizeObserver(hold);
    ro.observe(ws);
    return () => ro.disconnect();
  }, []);
  return <span ref={ref} hidden />;
}

/** A small screen: windows do not float; the thread and the rest are tabs in the Panes sheet. */
function Narrow({ x }: { x: StoryCtx }) {
  const seeded = useRef(false);
  if (!seeded.current) {
    seeded.current = true;
    quietCore(x);
    resetWorkspace(over(usage(), activity()));
  }
  return <PanesSheet render={(s) => <Stand surface={s} x={x} />} label={(s) => labelOf(s)} />;
}

export default defineStories({
  id: 'workspace.windows',
  contract,
  title: 'Windows',
  minTile: [480, 480],
  maturity: 'draft',
  meta: {
    layer: 3,
    intent: 'inspect',
    attention: 'low',
    variants: ['performance'],
  },
  states: {
    loading: na('Each window shows its own surface’s loading; the frame only places it.'),
    empty: na('With no window floated nothing is drawn (QU1): that is the tiler’s own rest.'),
    error: na('A surface that cannot load shows its own error inside the window, as in a pane.'),
    partial: na('A layout is applied whole or not at all; there is no half-drawn window.'),
    cancelled: na('Esc while holding a window puts it back where it was; nothing is left to draw.'),
    offline: na('Windows keep their last content; the layout is local first, so nothing here changes.'),
    private: na('A private notebook’s windows stay on this computer; nothing on screen differs.'),
    noKey: na('Windows use no model and no key.'),
    overBudget: na('Windows spend nothing, so there is no limit to be over.'),
    modelUnavailable: na('Windows need no model; each surface shows its own model state.'),

    rest: (x) => <Frame x={x} layout={over(usage())} />,
    twoWindows: (x) => <Frame x={x} layout={over(usage(), activity())} />,
    dragging: (x) => (
      <Frame x={x} layout={over(usage(), activity())}>
        <Snap />
      </Frame>
    ),
    snapPreview: (x) => (
      <Frame x={x} layout={over(usage(), activity())}>
        <Snap />
      </Frame>
    ),
    minimisedInBar: (x) => (
      <Frame x={x} layout={over(win('usage', 36, 48, 380, 300, 'minimised'), activity())} />
    ),
    maximised: (x) => <Frame x={x} layout={over(win('usage', 36, 48, 380, 300, 'maximised'))} />,
    // PL1: Usage was closed: the Panes button's count and the bar's card list it, and Show brings it back.
    hiddenWithShow: (x) => <Frame x={x} layout={over()} closed={['usage']} bar />,
    // PL1: more tabs than the head holds: the grip stays at its start, the strip fades and scrolls, All tabs lists them.
    tabsOverflow: {
      render: (x) => (
        <Frame
          x={x}
          layout={[
            'panel:sources',
            'panel:notes',
            'panel:tree',
            'panel:evidence',
            'panel:task',
            'panel:repo',
          ].reduce((l, s) => open(l, s), split(single(), VIEW, 'right', 'panel:sources', 0.5))}
        />
      ),
      stage: { width: 360 },
    },
    goneThread: (x) => <Frame x={x} layout={over(win('thread:gone', 60, 60, 420, 300))} />,
    smallScreen: {
      render: (x) => <Narrow x={x} />,
      stage: { width: 360 },
    },
  },
});
