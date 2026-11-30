/**
 * ------------------------------------------------------------------
 *  Title    |  Gallery harness
 *  Ref      |  LI1 (docs/testing.md, States gallery)
 *  ID       |  cockpit (dev server and gallery build only, never shipped)
 * ------------------------------------------------------------------
 *  Purpose  |  Draw one story state, in cells, in a clean room: a
 *           |  reset set of stores, a fresh query cache, the fake
 *           |  Core, a fixed clock, one world and one dial profile.
 *  How      |  show() resets everything, builds the story's context,
 *           |  asks the state to render, mounts the cells and waits
 *           |  until nothing moves. A tile is a fixed-width container
 *           |  (the stand-in for WS4's tile: `container: tile /
 *           |  inline-size`); a stage is the whole window with the
 *           |  component pinned to an anchor, for menus, popovers,
 *           |  dialogs, toasts and anything window-wide.
 *  Note     |  Everything outside the cells (labels, sidebar) is the
 *           |  gallery's chrome and is left out of every check.
 * ------------------------------------------------------------------
 */

import { applyLook, ensureLook, TooltipProvider } from '@nvx/aperture';
import { QueryClientProvider } from '@tanstack/react-query';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { Component, type ReactNode, useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { MotionPrefs } from '../../src/lib/motion';
import { queryClient } from '../../src/lib/query';
import { Pane } from '../../src/runtime/sizeClass';
import { lookOf, usePrefs } from '../../src/state/prefs';
import { ago, reseed } from './clock';
import { hardOrNormal } from './ctx';
import {
  ALL_WORLDS,
  type Anchor,
  type DataSet,
  type Fidelity,
  NEIGHBOUR_FILL,
  NEIGHBOUR_SIDE,
  type WorldId,
} from './dims';
import { declare, diagnostics as networkDiagnostics, resetNetwork } from './network';
import { preferencesFor } from './profiles';
import { storyById } from './registry';
import { isNa, type StateDef, type Story } from './types';
import { resetStores } from './zustand-shim';

export type CellSpec =
  | { kind: 'tile'; w: number; h?: number }
  | { kind: 'stage'; at: Anchor; width?: number; fill?: boolean }
  /** DX5: the component in a pane of this width, between two real panes (the neighbours pass). */
  | { kind: 'neighbours'; w: number };

export interface ShowRequest {
  id: string;
  state: string;
  data: DataSet;
  world: WorldId;
  cells: CellSpec[];
  profile?: string;
  fidelity?: Fidelity;
  /** Draw a label above each cell (people; never in a check). */
  labels?: boolean;
}

interface Frame {
  key: number;
  cells: CellSpec[];
  node: ReactNode;
  route: string;
  labels: boolean;
  title: string;
  /** What the panes beside the one under test show (the neighbours pass). */
  neighbours: ReactNode[];
}

const errors: string[] = [];
let frameKey = 0;
let setFrame: ((f: Frame | null) => void) | null = null;
let root: Root | null = null;

export const diagnostics = () => ({ errors: [...errors], ...networkDiagnostics() });

if (typeof window !== 'undefined') {
  window.addEventListener('error', (e) => errors.push(`error: ${e.message}`));
  window.addEventListener('unhandledrejection', (e) =>
    errors.push(`unhandled rejection: ${String((e.reason as Error | undefined)?.message ?? e.reason)}`),
  );
}

class StoryBoundary extends Component<{ children: ReactNode; label: string }, { error: Error | null }> {
  override state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  override componentDidCatch(error: Error) {
    errors.push(`render: ${this.props.label}: ${error.message}`);
  }
  override render() {
    if (this.state.error)
      return (
        <div role="alert" data-gallery-error className="g-error">
          <strong>{this.props.label}</strong>
          <span>{this.state.error.message}</span>
        </div>
      );
    return this.props.children;
  }
}

const ROUTES = [
  '/',
  '/t/$threadId',
  '/n/$notebookId',
  '/n/$notebookId/flow',
  '/flows',
  '/flows/$flowId',
  '/settings/$group',
  '/admin/$section',
  '/setup',
];

function Canvas({ frame }: { frame: Frame }) {
  return (
    <div
      className="g-canvas"
      data-labels={frame.labels ? '' : undefined}
      data-stage={frame.cells.every((c) => c.kind === 'stage') ? '' : undefined}
    >
      {frame.cells.map((cell) => {
        const key =
          cell.kind === 'tile'
            ? `tile-${cell.w}${cell.h ? `x${cell.h}` : ''}`
            : cell.kind === 'neighbours'
              ? `neighbours-${cell.w}`
              : `stage-${cell.at}`;
        const label = (
          <span className="g-label" data-gallery-chrome>
            {frame.title} · {key}
          </span>
        );
        return (
          <div className="g-slot" key={key}>
            {frame.labels ? label : null}
            <StoryBoundary label={`${frame.title} ${key}`}>
              {cell.kind === 'neighbours' ? (
                <section
                  className="g-neigh"
                  data-gallery-cell
                  data-kind="neighbours"
                  data-cell={key}
                  data-w={cell.w}
                >
                  <Pane className="g-neigh__side" style={{ width: NEIGHBOUR_SIDE }}>
                    {frame.neighbours[0]}
                  </Pane>
                  <Pane className="g-neigh__main" data-neigh-main="" style={{ width: cell.w }}>
                    {frame.node}
                  </Pane>
                  <Pane className="g-neigh__side" style={{ width: NEIGHBOUR_SIDE }}>
                    {frame.neighbours[1]}
                  </Pane>
                </section>
              ) : cell.kind === 'tile' ? (
                <section
                  className="g-tile"
                  data-gallery-cell
                  data-kind="tile"
                  data-cell={key}
                  data-w={cell.w}
                  data-min={cell.h ? '' : undefined}
                  style={{ width: cell.w, ...(cell.h ? { height: cell.h } : {}) }}
                >
                  {frame.node}
                </section>
              ) : (
                <div
                  className="g-stage"
                  data-gallery-cell
                  data-kind="stage"
                  data-cell={key}
                  data-at={cell.at}
                >
                  <div
                    className="g-anchor"
                    data-at={cell.at}
                    data-fill={cell.fill ? '' : undefined}
                    style={cell.fill ? undefined : { width: cell.width ?? 320 }}
                  >
                    {frame.node}
                  </div>
                </div>
              )}
            </StoryBoundary>
          </div>
        );
      })}
    </div>
  );
}

function Providers({ frame }: { frame: Frame }) {
  const [router] = useState(() => {
    const rootRoute = createRootRoute({ component: () => <Canvas frame={frame} /> });
    const children = ROUTES.filter((p) => p !== '/').map((path) =>
      createRoute({ getParentRoute: () => rootRoute, path }),
    );
    const index = createRoute({ getParentRoute: () => rootRoute, path: '/' });
    return createRouter({
      routeTree: rootRoute.addChildren([index, ...children]),
      history: createMemoryHistory({ initialEntries: [frame.route] }),
      defaultPreload: false,
      scrollRestoration: false,
    });
  });
  return (
    <QueryClientProvider client={queryClient}>
      <MotionPrefs>
        <TooltipProvider>
          <RouterProvider router={router} />
        </TooltipProvider>
      </MotionPrefs>
    </QueryClientProvider>
  );
}

function Frames() {
  const [frame, set] = useState<Frame | null>(null);
  setFrame = set;
  return frame ? <Providers key={frame.key} frame={frame} /> : null;
}

/** Mount the harness into an element. Call once. */
export function mountHarness(el: HTMLElement): void {
  root = createRoot(el);
  root.render(<Frames />);
}

const raf = () => new Promise<void>((r) => requestAnimationFrame(() => r()));
/** How long the page must hold still between two looks (two quiet looks in a row mean settled). */
const SETTLE_BEAT_MS = 24;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** A cheap fingerprint of where everything inside the cells is. */
function signature(): string {
  const parts: string[] = [];
  const els = document.querySelectorAll(
    '[data-gallery-cell], [data-gallery-cell] *, body > [data-radix-popper-content-wrapper], body > [role]',
  );
  parts.push(String(els.length));
  let i = 0;
  for (const el of els) {
    if (i++ > 600) break;
    const r = el.getBoundingClientRect();
    parts.push(`${Math.round(r.x)},${Math.round(r.y)},${Math.round(r.width)},${Math.round(r.height)}`);
  }
  return parts.join('|');
}

/** Wait until fonts are in, nothing animates and nothing moves. Endless animations are stopped. */
export async function settle(): Promise<void> {
  await document.fonts.ready;
  await raf();
  await raf();
  let steady = 0;
  // The first look is the thing the next ones are compared with: waiting a beat only to take it cost 40 ms a call.
  let last = signature();
  for (let i = 0; i < 40 && steady < 2; i++) {
    for (const a of document.getAnimations()) {
      const t = a.effect?.getComputedTiming();
      if (t && t.iterations === Number.POSITIVE_INFINITY) a.cancel();
    }
    const running = document.getAnimations().filter((a) => a.playState === 'running').length;
    const sig = signature();
    steady = running === 0 && sig === last ? steady + 1 : 0;
    last = sig;
    await sleep(SETTLE_BEAT_MS);
  }
}

/**
 * Set the world and its look. The fidelity stays as it is unless one is named (a world switch keeps it). A look
 * that is a chunk of its own (TT1) is put on the page first, as the app does, so a frame is never drawn in the
 * wrong colours.
 */
export async function applyWorld(world: WorldId, fidelity?: Fidelity): Promise<void> {
  const w = ALL_WORLDS.find((x) => x.id === world) ?? ALL_WORLDS[0];
  if (!w) return;
  await ensureLook(w.look);
  const el = document.documentElement;
  el.dataset.theme = w.theme;
  el.dataset.themeChoice = w.theme;
  el.dataset.look = w.look;
  el.dataset.world = w.id;
  el.dataset.fid = fidelity ?? el.dataset.fid ?? 'balanced';
}

export function applyProfile(profile: string): void {
  usePrefs.setState({ prefs: preferencesFor(profile) });
  applyLook(lookOf(usePrefs.getState().prefs));
}

export interface ShowResult {
  ok: boolean;
  error?: string;
  cells: string[];
}

export async function show(req: ShowRequest): Promise<ShowResult> {
  const story = storyById(req.id);
  if (!story) throw new Error(`No story called ${req.id}.`);
  const def = story.states[req.state];
  if (!def) throw new Error(`Story ${req.id} has no state called ${req.state}.`);
  if (isNa(def)) throw new Error(`${req.id} / ${req.state} is not applicable: ${def.na}`);

  // 1. A clean room.
  if (setFrame) flushSync(() => setFrame?.(null));
  errors.length = 0;
  resetStores();
  try {
    localStorage.clear();
    sessionStorage.clear();
  } catch {
    /* storage blocked: nothing to clear */
  }
  queryClient.clear();
  resetNetwork();
  reseed(`${req.id}/${req.state}`);
  // A page a worker reuses (tests/gallery/lib/fixtures.ts) keeps its scroll: a Tab walk may have moved it.
  window.scrollTo(0, 0);

  // 2. The look: world and dials.
  await applyWorld(req.world, req.fidelity ?? 'balanced');
  applyProfile(req.profile ?? 'default');

  // 3. The story's own setup and node.
  const ctx = hardOrNormal(req.data, {
    api: declare,
    // `stale` backdates the data, so mounting asks Core again (and a failing answer shows the stale-data notice).
    query: (key, data, opts) =>
      queryClient.setQueryData(key, data, opts?.stale ? { updatedAt: Date.now() - 600_000 } : undefined),
    ago,
  });
  let node: ReactNode = null;
  try {
    node = (def as StateDef).render(ctx);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    errors.push(`setup: ${req.id} / ${req.state}: ${message}`);
    node = (
      <div role="alert" data-gallery-error className="g-error">
        <strong>{req.id}</strong>
        <span>{message}</span>
      </div>
    );
  }

  // The panes beside the one under test are real components, drawn by other stories (DX5).
  const neighbours: ReactNode[] = [];
  if (req.cells.some((c) => c.kind === 'neighbours'))
    for (const fill of NEIGHBOUR_FILL.filter((f) => f.id !== req.id).slice(0, 2)) {
      const other = storyById(fill.id)?.states[fill.state];
      if (!other || isNa(other)) continue;
      try {
        neighbours.push((other as StateDef).render(ctx));
      } catch (e) {
        errors.push(`neighbour: ${fill.id}: ${e instanceof Error ? e.message : String(e)}`);
      }
    }

  // 4. Mount and settle.
  const frame: Frame = {
    neighbours,
    key: ++frameKey,
    cells: req.cells,
    node,
    route: (def as StateDef).route ?? '/',
    labels: req.labels ?? false,
    title: `${story.title} · ${req.state} · ${req.data}`,
  };
  flushSync(() => setFrame?.(frame));
  await settle();
  return {
    ok: errors.length === 0,
    ...(errors[0] ? { error: errors[0] } : {}),
    cells: req.cells.map(() => ''),
  };
}

export type { Story };
