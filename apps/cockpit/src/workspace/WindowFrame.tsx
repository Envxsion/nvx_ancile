/**
 * ------------------------------------------------------------------
 *  Title    |  A window's frame: its head, its edges, its guides
 *  Ref      |  WS5a ( items 2, 4, 8) · DESIGN §13.11, §13.18
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Everything about a floating window that is not its
 *           |  content: the raised frame with its shadow, the head
 *           |  (its icon and name, back into the tiles, minimise,
 *           |  maximise or restore, close), the eight edges it is
 *           |  sized from, and the guide lines drawn while its
 *           |  edge meets another's.
 *  How      |  A chunk of its own, loaded once a window exists. The
 *           |  content is not here: Workspace.tsx draws the surface
 *           |  over the frame's body with the other surfaces in one
 *           |  flat keyed list, so floating a pane or tiling it back
 *           |  never remounts it. A window is a raised layer, so it
 *           |  casts a shadow (workspace.css); the tiles do not.
 *           |  The head is the handle: press and move to drag, double
 *           |  click to maximise or restore.
 * ------------------------------------------------------------------
 */

import { IconButton } from '@nvx/aperture';
import { type CSSProperties, type PointerEvent as ReactPointerEvent, useCallback, useRef } from 'react';
import { withKeys } from '../keys/registry';
import { Icon } from '../ui/Icon';
import type { Rect } from './geometry';
import type { Move } from './moves';
import { change, focusSurface, useWorkspace } from './store';
import { iconOf } from './surfaces';
import type { WorkspaceLayout } from './tree';
import type { ChromeApi } from './WorkspaceChrome';
import { EDGES, type Edge, startMove, startResize, type WinGesture } from './windowDrag';
import { useWinLive } from './windowLive';
import { maximiseWindow, minimiseWindow, tileBack } from './windowMoves';
import type { PlacedWindow } from './windows';

/** The thickness of an edge's hit area: 6 px, or 16 where targets are large (touch, large targets). */
const edgeSize = (head: number) => (head > 36 ? 16 : 6);

/** `r` cut to `room`: an edge's hit area never reaches past the workspace, where nothing could use it. */
function within(r: Rect, room: Rect | undefined): Rect {
  if (!room) return r;
  const x = Math.max(r.x, room.x);
  const y = Math.max(r.y, room.y);
  const w = Math.max(0, Math.min(r.x + r.w, room.x + room.w) - x);
  const h = Math.max(0, Math.min(r.y + r.h, room.y + room.h) - y);
  return { x, y, w, h };
}

/** Where an edge's hit area is, in the workspace's pixels: it straddles the window's border, inside the room. */
export function edgeRect(r: Rect, e: Edge, head = 32, room?: Rect): Rect {
  return within(edgeAt(r, e, head), room);
}

function edgeAt(r: Rect, e: Edge, head: number): Rect {
  const EDGE = edgeSize(head);
  const CORNER = EDGE * 2 + 2;
  const h = EDGE / 2;
  const c = CORNER / 2;
  switch (e) {
    case 'n':
      return { x: r.x + c, y: r.y - h, w: Math.max(0, r.w - CORNER), h: EDGE };
    case 's':
      return { x: r.x + c, y: r.y + r.h - h, w: Math.max(0, r.w - CORNER), h: EDGE };
    case 'w':
      return { x: r.x - h, y: r.y + c, w: EDGE, h: Math.max(0, r.h - CORNER) };
    case 'e':
      return { x: r.x + r.w - h, y: r.y + c, w: EDGE, h: Math.max(0, r.h - CORNER) };
    case 'nw':
      return { x: r.x - h, y: r.y - h, w: CORNER, h: CORNER };
    case 'ne':
      return { x: r.x + r.w - c - h, y: r.y - h, w: CORNER, h: CORNER };
    case 'sw':
      return { x: r.x - h, y: r.y + r.h - c - h, w: CORNER, h: CORNER };
    default:
      return { x: r.x + r.w - c - h, y: r.y + r.h - c - h, w: CORNER, h: CORNER };
  }
}

const at = (r: Rect): CSSProperties => ({
  transform: `translate(${r.x}px, ${r.y}px)`,
  width: r.w,
  height: r.h,
});

/** Make a move from a button: one undo step, and the words for a screen reader. */
function run(fn: (l: WorkspaceLayout) => Move): void {
  const m = fn(useWorkspace.getState().layout);
  if (m.layout !== useWorkspace.getState().layout) change(() => m.layout, { say: m.words });
}

export function WindowFrame({
  api,
  w,
  rect,
  room,
  head,
  focused,
}: {
  api: ChromeApi;
  w: PlacedWindow;
  /** Where it is drawn: its own place, or where the pointer holds it. */
  rect: Rect;
  /** The workspace, in its own pixels: the edges stay inside it. */
  room?: Rect;
  head: number;
  focused: boolean;
}) {
  const { surface, state, z } = w;
  const name = api.label(surface);
  const holding = useWinLive((s) => s.live?.surface === surface);
  const rectRef = useRef(rect);
  rectRef.current = rect;
  const gesture = useCallback(
    (): WinGesture => ({
      surface,
      ws: () => api.ws(),
      rect: () => rectRef.current,
      env: () => api.env(),
      others: () =>
        api
          .display()
          .windows.filter((o) => o.surface !== surface && !o.suspended)
          .map((o) => o.rect),
      panes: () => api.zonePanes(),
      label: (s) => api.label(s),
    }),
    [api, surface],
  );
  const onHeadDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest('button') || state === 'maximised') return;
    startMove(e.nativeEvent, e.currentTarget, gesture());
  };
  const toggleMax = () => run((l) => maximiseWindow(l, surface, api.label));
  const maxed = state === 'maximised';
  return (
    <>
      <div
        className="ws-window"
        // A raised layer over the tiles: the gallery's overlap rule reads it as a layer of its own.
        data-layer=""
        role="group"
        aria-label={`${name}: window`}
        data-window={surface}
        data-state={state}
        data-focused={focused || undefined}
        data-held={holding || undefined}
        style={{ ...at(rect), '--wz': z } as CSSProperties}
      >
        {/* biome-ignore lint/a11y/noStaticElementInteractions: the head is a pointer handle; every move has a key and a button */}
        <div
          className="ws-window__head"
          style={{ height: head }}
          onPointerDownCapture={() => focusSurface(surface)}
          onPointerDown={onHeadDown}
          onDoubleClick={toggleMax}
          title="Drag to move. Double click to maximise."
        >
          <Icon name={iconOf(surface)} size={14} />
          {/* The whole name in a title, for a window too narrow to show it (the truncated rule). */}
          <span className="ws-window__title" title={name}>
            {name}
          </span>
          <span className="ws-window__tools">
            <IconButton
              type="button"
              size="sm"
              label={`Put ${name} back in the tiles`}
              tip={false}
              title={withKeys('Back in the tiles', 'window.float')}
              onClick={() => run((l) => tileBack(l, surface, api.label))}
            >
              <Icon name="panelRight" size={14} />
            </IconButton>
            <IconButton
              type="button"
              size="sm"
              label={`Minimise ${name}`}
              tip={false}
              title={withKeys('Minimise to the bar', 'pane.fold')}
              onClick={() => run((l) => minimiseWindow(l, surface, api.label))}
            >
              <Icon name="minus" size={14} />
            </IconButton>
            <IconButton
              type="button"
              size="sm"
              label={maxed ? `Restore ${name}` : `Maximise ${name}`}
              tip={false}
              title={withKeys(maxed ? 'Restore' : 'Maximise', 'pane.maximise')}
              onClick={toggleMax}
            >
              <Icon name={maxed ? 'duplicate' : 'expand'} size={14} />
            </IconButton>
            <IconButton
              type="button"
              size="sm"
              label={`Close ${name}`}
              tip={false}
              title={withKeys('Close', 'pane.close')}
              onClick={() => api.closeSurface(surface)}
            >
              <Icon name="close" size={14} />
            </IconButton>
          </span>
        </div>
      </div>
      {state === 'normal'
        ? EDGES.map((e) => (
            <span
              key={e}
              className="ws-window__edge"
              data-edge={e}
              aria-hidden="true"
              style={{ ...at(edgeRect(rect, e, head, room)), '--wz': z } as CSSProperties}
              onPointerDown={(ev) => {
                focusSurface(surface);
                startResize(ev.nativeEvent, ev.currentTarget, e, gesture());
              }}
            />
          ))
        : null}
    </>
  );
}

/** The lines drawn where a held window's edge meets another's, or the workspace's. */
export function WindowGuides({ box }: { box: { w: number; h: number } }) {
  const guides = useWinLive((s) => s.live?.guides);
  if (!guides?.length) return null;
  return (
    <div className="ws-guides" aria-hidden="true">
      {guides.map((g) => (
        <span
          key={`${g.axis}${g.at}`}
          className="ws-guide"
          data-axis={g.axis}
          style={
            g.axis === 'x'
              ? { transform: `translateX(${g.at}px)`, height: box.h }
              : { transform: `translateY(${g.at}px)`, width: box.w }
          }
        />
      ))}
    </div>
  );
}
