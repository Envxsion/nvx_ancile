/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: artifact windows
 *  Ref      |  LI1 · contracts/artifactWindows.contract.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every state the contract declares, drawn with the real
 *           |  host and store: a window docked at the right, floating,
 *           |  two at once, held at an edge (the outline of where it
 *           |  would land), a tab in the main area, maximised, put away
 *           |  as a chip, in a room too small to dock in, and one whose
 *           |  saved place was off the room.
 *  How      |  The room is a box of the story's own, standing for the
 *           |  main area; the host draws in it as it does in the app.
 *           |  Artifacts are Markdown, drawn by the Cockpit, so no
 *           |  state waits on the sandboxed frame or on Core. Each
 *           |  state seeds the store once; the outline is worked out
 *           |  by the real geometry for a pointer at the right edge.
 * ------------------------------------------------------------------
 */

import { type ReactNode, useLayoutEffect, useRef } from 'react';
import { quietCore } from '../../testbed/gallery/core';
import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import contract from '../contracts/artifactWindows.contract';
import { ArtifactWindows } from './ArtifactWindows';
import { type OpenArtifact, useArtifacts } from './store';
import { offerAt, offerRect, roomOf } from './winGeometry';
import { EMPTY, type Model, maximise, minimise, openIn, place, setDock, setRect, windowId } from './winModel';

const H = 444;

const open = (key: string, title: string, body: string): OpenArtifact => ({
  threadId: null,
  messageId: 'story',
  artifact: {
    key,
    type: 'markdown',
    title,
    language: null,
    content: `# ${title}\n\n${body}`,
    complete: true,
    start: 0,
    end: body.length,
  },
  version: null,
});

function Room({
  x,
  build,
  children,
}: {
  x: StoryCtx;
  build: (m: Model, a: OpenArtifact, b: OpenArtifact) => Model;
  children?: ReactNode;
}) {
  const seeded = useRef(false);
  if (!seeded.current) {
    seeded.current = true;
    quietCore(x);
    const a = open('first', x.str.title, x.str.paragraph);
    const b = open('second', `${x.str.title}, second`, x.str.paragraph);
    const m = build(EMPTY, a, b);
    useArtifacts.setState({
      windows: m.windows,
      focusId: m.focusId,
      activeTab: m.activeTab,
      open: m.focusId ? (m.windows.find((w) => w.id === m.focusId)?.open ?? null) : null,
      placements: {},
    });
  }
  return (
    // The room stands for the main area (`.shell__main`) and the conversation in it for the workspace (`.ws`), so the
    // docks and the tab strip make it smaller the way they do in the app.
    <div className="shell__main" style={{ width: '100%', height: H }}>
      <div className="ws" data-scrollable style={{ overflow: 'auto', overscrollBehavior: 'contain' }}>
        <div style={{ padding: 16, display: 'grid', gap: 8, overflowWrap: 'anywhere' }}>
          <strong style={{ fontSize: 'var(--t-body)' }}>{x.str.title}</strong>
          <p style={{ margin: 0, fontSize: 'var(--t-ui)' }}>{x.str.paragraph}</p>
        </div>
      </div>
      <ArtifactWindows />
      {children}
    </div>
  );
}

/** The outline a window held at the right edge offers, from the real geometry, over this room. */
function Outline() {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const room = ref.current?.parentElement;
    const out = ref.current;
    if (!room || !out) return;
    const draw = () => {
      const r = roomOf(room.clientWidth, room.clientHeight);
      const rect = offerRect(offerAt({ x: r.w - 4, y: r.h / 2 }, r), r);
      if (!rect) return;
      Object.assign(out.style, {
        left: `${rect.x}px`,
        top: `${rect.y}px`,
        width: `${rect.w}px`,
        height: `${rect.h}px`,
      });
    };
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(room);
    return () => ro.disconnect();
  }, []);
  return <div ref={ref} className="art-outline" aria-hidden="true" />;
}

const docked = (m: Model, a: OpenArtifact) => openIn(m, a);
const floating = (m: Model, a: OpenArtifact) =>
  setRect(place(openIn(m, a), windowId(a), 'float'), windowId(a), { x: 40, y: 36, w: 440, h: 330 });

export default defineStories({
  id: 'artifacts.windows',
  contract,
  title: 'Artifact windows',
  minTile: [320, 460],
  maturity: 'draft',
  meta: {
    layer: 3,
    intent: 'read',
    attention: 'low',
    variants: ['performance'],
  },
  states: {
    loading: na('The artifact shows its own loading inside the window; the frame only places it.'),
    empty: na('With no artifact open nothing is drawn (QU1): that is the window layer’s own rest.'),
    error: na('An artifact that fails shows its own error inside the window, as in a pane.'),
    partial: na('A window is placed whole or not at all; there is no half-drawn window.'),
    cancelled: na('Esc while holding a window puts it back where it began; nothing is left to draw.'),
    offline: na('Windows keep what they show; the placement is local, so nothing here changes.'),
    private: na('A private notebook’s windows stay on this computer; nothing on screen differs.'),
    noKey: na('Windows use no model and no key.'),
    overBudget: na('Windows spend nothing, so there is no limit to be over.'),
    modelUnavailable: na('Windows need no model; the artifact shows what it already holds.'),

    rest: (x) => <Room x={x} build={(m, a) => docked(m, a)} />,
    dragging: (x) => (
      <Room x={x} build={(m, a) => floating(m, a)}>
        <Outline />
      </Room>
    ),
    floating: (x) => <Room x={x} build={(m, a) => floating(m, a)} />,
    twoWindows: (x) => (
      <Room
        x={x}
        build={(m, a, b) =>
          setDock(
            openIn(
              setRect(place(openIn(m, a), windowId(a), 'float'), windowId(a), {
                x: 24,
                y: 120,
                w: 360,
                h: 280,
              }),
              b,
            ),
            windowId(b),
            380,
          )
        }
      />
    ),
    heldAtEdge: (x) => (
      <Room x={x} build={(m, a) => floating(m, a)}>
        <Outline />
      </Room>
    ),
    tabInMainArea: (x) => <Room x={x} build={(m, a) => place(openIn(m, a), windowId(a), 'tab')} />,
    maximised: (x) => <Room x={x} build={(m, a) => maximise(openIn(m, a), windowId(a))} />,
    minimisedChip: (x) => <Room x={x} build={(m, a, b) => minimise(openIn(openIn(m, a), b), windowId(b))} />,
    // A room under 640 px cannot dock a window and leave the conversation its share: the window fills it.
    smallRoom: {
      render: (x) => <Room x={x} build={(m, a) => docked(m, a)} />,
      stage: { width: 360 },
    },
    // A float whose saved place is far off the room: it is drawn inside it, and its saved place is kept.
    repaired: (x) => (
      <Room
        x={x}
        build={(m, a) =>
          setRect(place(openIn(m, a), windowId(a), 'float'), windowId(a), {
            x: 9000,
            y: -400,
            w: 5000,
            h: 5000,
          })
        }
      />
    ),
  },
});
