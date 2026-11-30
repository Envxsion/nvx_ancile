/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the workspace (the tiler)
 *  Ref      |  LI1 · UR3 (contracts/workspace.ts) · WS4a (the gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every state the contract declares, drawn with the real
 *           |  tiler: one pane, two and three splits, tabs, a snap
 *           |  preview mid-drag, too small (so stacked, with its
 *           |  note), folded, maximised, a deleted thread's pane, and
 *           |  the narrow sheet.
 *  How      |  The real Workspace and store, seeded with a layout per
 *           |  state. Surfaces are stand-ins (a title and a paragraph
 *           |  of the story's words), so no state waits on Core. The
 *           |  snap preview asks the real drop-target code where a
 *           |  pointer at the screen's left edge would land.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import { type ReactNode, useLayoutEffect, useRef } from 'react';
import { quietCore } from '../../testbed/gallery/core';
import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { workspace as contract } from '../contracts/workspace';
import { PanesButton, WorkspaceCards, WorkspaceNote } from './BarCards';
import { DeletedThread } from './Gone';
import { PanesSheet } from './PanesSheet';
import { display } from './room';
import { resetWorkspace, useWorkspace } from './store';
import { labelOf, minimumOf } from './surfaces';
import { fold, groupsOf, single, split, stackOn, toggleMaximise, VIEW, type WorkspaceLayout } from './tree';
import { GAP, headFor, Workspace } from './Workspace';
import { targetAt } from './zones';

const H = 444;

function Stand({ surface, x, fail, away }: { surface: string; x: StoryCtx; fail?: string; away?: boolean }) {
  if (surface === 'thread:gone') return <DeletedThread id="gone" />;
  if (surface === fail)
    return (
      <div className="ws-gone" role="alert">
        <p className="ws-gone__title">{labelOf(surface)} could not load.</p>
        <div className="ws-gone__actions">
          <Button type="button">Try again</Button>
        </div>
      </div>
    );
  return (
    <div className="ws-scroll" data-scrollable>
      <div style={{ padding: 16, display: 'grid', gap: 8, overflowWrap: 'anywhere' }}>
        <strong style={{ fontSize: 'var(--t-body)' }}>
          {surface === VIEW ? x.str.title : labelOf(surface)}
        </strong>
        <p style={{ margin: 0, fontSize: 'var(--t-ui)' }}>{x.str.paragraph}</p>
        {away ? (
          <span data-text="meta" style={{ fontSize: 'var(--t-meta)' }}>
            From 1:00 pm
          </span>
        ) : null}
      </div>
    </div>
  );
}

function Frame({
  x,
  layout,
  narrow = false,
  fail,
  away = false,
  children,
}: {
  x: StoryCtx;
  layout: WorkspaceLayout;
  narrow?: boolean;
  fail?: string;
  away?: boolean;
  children?: ReactNode;
}) {
  const seeded = useRef(false);
  if (!seeded.current) {
    seeded.current = true;
    quietCore(x);
    resetWorkspace(layout);
  }
  const label = (s: string) => (s === VIEW ? x.str.title : labelOf(s, { thread: () => x.str.title }));
  // The shell lets its chrome show between panes; one pane alone is the sheet itself.
  const heads = useWorkspace((s) => s.heads);
  return (
    <div style={{ display: 'grid', gridTemplateRows: `${H}px auto`, gap: 6, width: '100%', minWidth: 0 }}>
      <div style={{ position: 'relative', minWidth: 0, background: heads ? 'var(--chrome)' : 'var(--lift)' }}>
        <Workspace
          render={(s) => <Stand surface={s} x={x} {...(fail && { fail })} away={away} />}
          label={label}
          narrow={narrow}
        />
        {children}
      </div>
      <div style={{ display: 'flex', gap: 6, minWidth: 0, overflow: 'hidden' }}>
        <WorkspaceCards />
        <WorkspaceNote />
        {narrow ? <PanesButton /> : null}
      </div>
    </div>
  );
}

const two = () => split(single(), VIEW, 'right', 'panel:sources', 0.36);
const three = () => split(two(), 'panel:sources', 'down', 'terminal', 0.45);
const tabs = () => stackOn(stackOn(two(), 'panel:sources', 'panel:notes'), 'panel:sources', 'panel:evidence');
/** Three side panels one above another: under 440 px of height they cannot all keep their minimum. */
const crowded = () =>
  split(
    split(split(single(), VIEW, 'right', 'panel:sources', 0.4), 'panel:sources', 'down', 'panel:notes'),
    'panel:notes',
    'down',
    'panel:tree',
  );

/** Ask the real drop code where a pointer near the screen's left edge would land, and hold that as a drag. */
function Snap() {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const ws = ref.current?.parentElement?.querySelector<HTMLElement>('.ws');
    if (!ws) return;
    // Worked out again whenever the cell changes size, so the outline always matches the panes drawn.
    const hold = () => {
      const box = { x: 0, y: 0, w: ws.clientWidth, h: ws.clientHeight };
      const d = display({
        layout: useWorkspace.getState().layout,
        box,
        gap: GAP,
        head: headFor(ws),
        minOf: (s) => minimumOf(s),
      });
      const panes = groupsOf(d.layout.root).map((g) => ({
        id: g.id,
        active: g.active,
        tabs: g.tabs,
        rect: d.placed.groups.get(g.id) as { x: number; y: number; w: number; h: number },
      }));
      const view = panes.find((p) => p.tabs.includes(VIEW));
      if (!view) return;
      const t = targetAt(
        panes,
        box,
        { x: view.rect.x + view.rect.w * 0.1, y: view.rect.y + view.rect.h / 2 },
        'panel:notes',
        false,
        (s) => (s === VIEW ? 'the thread' : labelOf(s)),
      );
      useWorkspace.setState({
        drag: { surface: 'panel:notes', whole: false, targets: t ? [t] : [], hot: t ? 0 : -1 },
      });
    };
    hold();
    const ro = new ResizeObserver(hold);
    ro.observe(ws);
    return () => ro.disconnect();
  }, []);
  return <span ref={ref} hidden />;
}

/** A small screen: the screen alone, and the panes that are not on it in the Panes sheet. */
function Narrow({ x }: { x: StoryCtx }) {
  const seeded = useRef(false);
  if (!seeded.current) {
    seeded.current = true;
    quietCore(x);
    resetWorkspace(split(split(single(), VIEW, 'right', 'usage'), VIEW, 'down', 'activity'));
  }
  return <PanesSheet render={(s) => <Stand surface={s} x={x} />} label={(s) => labelOf(s)} />;
}

export default defineStories({
  id: 'workspace.tiler',
  contract,
  title: 'Workspace',
  minTile: [360, 480],
  maturity: 'draft',
  meta: {
    layer: 2,
    intent: 'inspect',
    attention: 'low',
    variants: ['performance'],
  },
  states: {
    loading: na('The workspace draws at once from the last good layout; each pane shows its own loading.'),
    empty: na('The screen you opened is always a pane, so the workspace is never empty.'),
    error: (x) => <Frame x={x} layout={two()} fail="panel:sources" />,
    partial: na('A layout is applied whole or not at all; there is no half-drawn arrangement.'),
    cancelled: na('Esc while dragging puts the pane back where it was; nothing is left to draw.'),
    offline: (x) => <Frame x={x} layout={three()} away />,
    private: na(
      'A private notebook changes nothing on screen: its own layout simply stays on this computer.',
    ),
    noKey: na('The tiler uses no model and no key, so there is no missing key to show.'),
    overBudget: na('The tiler spends nothing, so there is no limit for it to be over.'),
    modelUnavailable: na('The tiler needs no model; each pane shows its own model state.'),

    rest: (x) => <Frame x={x} layout={two()} />,
    focus: {
      // A pane with two tabs keeps its head at every width, so there is always a tab to focus.
      render: (x) => <Frame x={x} layout={stackOn(single(), VIEW, 'panel:sources')} />,
      play: [{ do: 'focus', target: '.ap-ttab__btn' }],
    },
    dragging: (x) => (
      <Frame x={x} layout={tabs()}>
        <Snap />
      </Frame>
    ),
    onePane: (x) => <Frame x={x} layout={single()} />,
    twoSplits: (x) => <Frame x={x} layout={two()} />,
    threeSplits: (x) => <Frame x={x} layout={three()} />,
    tabs: (x) => <Frame x={x} layout={tabs()} />,
    snapPreview: (x) => (
      <Frame x={x} layout={tabs()}>
        <Snap />
      </Frame>
    ),
    tooSmallStacked: (x) => <Frame x={x} layout={crowded()} />,
    folded: (x) => {
      const l = fold(three(), 'terminal');
      return <Frame x={x} layout={l} />;
    },
    maximised: (x) => <Frame x={x} layout={toggleMaximise(three(), 'panel:sources')} />,
    deletedContent: (x) => <Frame x={x} layout={split(single(), VIEW, 'right', 'thread:gone', 0.5)} />,
    narrowSheet: {
      render: (x) => <Narrow x={x} />,
      stage: { width: 360 },
    },
  },
});
