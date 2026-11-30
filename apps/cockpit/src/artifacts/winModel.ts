/**
 * ------------------------------------------------------------------
 *  Title    |  Artifact windows: the model
 *  Ref      |  docs/artifacts.md (Windows)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What an artifact window is and every change one can go
 *           |  through, as pure functions: open, raise, dock at an
 *           |  edge, float, maximise, minimise to a chip, make a tab
 *           |  of it in the main area, close. The store applies them;
 *           |  the tests call them straight.
 *  How      |  `windows` is back to front: the last is in front, and
 *           |  raising a window moves it to the end. A window is in one
 *           |  mode: dock-left, dock-right, dock-bottom, float, tab,
 *           |  max or min. A maximised or minimised window remembers
 *           |  the mode it goes back to (`back`). An edge holds one
 *           |  window: docking another there floats the one that was
 *           |  there, so nothing is hidden behind another. `activeTab`
 *           |  is the tab showing in the main area (null: the
 *           |  conversation).
 *  Note     |  Sizes in pixels (`rect`, `dock`) are the window's own
 *           |  and are clamped when drawn, never rewritten by drawing,
 *           |  so a smaller room shrinks a window for now and it comes
 *           |  back with the room.
 * ------------------------------------------------------------------
 */

import type { OpenArtifact } from './store';
import type { Rect } from './winGeometry';
import { DEFAULT_MODE, type PlacedMode, type Placement } from './winPlacement';

export type ArtifactMode = PlacedMode | 'max' | 'min';

export interface WindowState {
  id: string;
  open: OpenArtifact;
  mode: ArtifactMode;
  /** Where a maximised or minimised window goes back to. */
  back: PlacedMode;
  /** The floating rectangle, in pixels of the room. Null until the window is first drawn there. */
  rect: Rect | null;
  /** The dock's size in pixels. Null until the window is first drawn docked (the default for the room). */
  dock: number | null;
}

export interface Model {
  windows: WindowState[];
  focusId: string | null;
  activeTab: string | null;
}

export const EMPTY: Model = { windows: [], focusId: null, activeTab: null };

export const windowId = (o: Pick<OpenArtifact, 'threadId'> & { artifact: { key: string } }): string =>
  `${o.threadId ?? 'local'}:${o.artifact.key}`;

const DOCKS: readonly ArtifactMode[] = ['dock-left', 'dock-right', 'dock-bottom'];
export const isDock = (m: ArtifactMode): m is 'dock-left' | 'dock-right' | 'dock-bottom' => DOCKS.includes(m);
export const edgeOf = (m: 'dock-left' | 'dock-right' | 'dock-bottom'): 'left' | 'right' | 'bottom' =>
  m.slice(5) as 'left' | 'right' | 'bottom';

export const byId = (m: Pick<Model, 'windows'>, id: string): WindowState | undefined =>
  m.windows.find((w) => w.id === id);

/** The windows in front, first. */
export const frontToBack = (m: Pick<Model, 'windows'>): WindowState[] => [...m.windows].reverse();

/** The window that takes the focus when `leaving` goes: the front-most one out of the tray. */
export function nextFocus(m: Pick<Model, 'windows'>, leaving: string): string | null {
  const next = [...m.windows].reverse().find((w) => w.id !== leaving && w.mode !== 'min');
  return next?.id ?? null;
}

const put = (m: Model, windows: WindowState[], extra: Partial<Model> = {}): Model => ({
  ...m,
  windows,
  ...extra,
});

/** The mode a new window opens in for this placement: a tab is only a tab where there is a main area to hold it. */
export const modeOf = (p: Placement | undefined): PlacedMode => p?.mode ?? DEFAULT_MODE;

/**
 * Float whatever else is docked at the same edge (one window to an edge), keeping its place in the stack. A tray
 * window that would come back to that edge floats too, so restoring it later cannot bury the new one.
 */
function clearEdge(windows: WindowState[], mode: ArtifactMode, except: string): WindowState[] {
  if (!isDock(mode)) return windows;
  return windows.map((w) => {
    if (w.id === except) return w;
    if (w.mode === mode) return { ...w, mode: 'float', back: 'float', rect: w.rect };
    if (w.mode === 'min' && w.back === mode) return { ...w, back: 'float' };
    return w;
  });
}

/** Open an artifact: a window already showing it comes forward (out of the tray if it was there); else a new one. */
export function openIn(m: Model, o: OpenArtifact, placement?: Placement, seed?: Partial<WindowState>): Model {
  const id = windowId(o);
  const held = byId(m, id);
  if (held) {
    // The same artifact again (a card pressed twice, a new version arriving): refresh what it shows and bring it forward.
    const refreshed: WindowState = { ...held, open: o };
    return focus(
      put(
        m,
        m.windows.map((w) => (w.id === id ? refreshed : w)),
      ),
      id,
    );
  }
  const mode = modeOf(placement);
  const win: WindowState = {
    id,
    open: o,
    mode,
    back: mode,
    rect: null,
    dock: null,
    ...seed,
  };
  const windows = [...clearEdge(m.windows, mode, id), win];
  return put(m, windows, {
    focusId: id,
    activeTab: mode === 'tab' ? id : m.activeTab,
  });
}

/** A window to the front and the focus; out of the tray if it was in it; a tab comes to the main area. */
export function focus(m: Model, id: string): Model {
  const w = byId(m, id);
  if (!w) return m;
  if (w.mode === 'min') return restore(m, id);
  const front = m.windows[m.windows.length - 1] === w;
  const windows = front ? m.windows : [...m.windows.filter((x) => x !== w), w];
  return put(m, windows, { focusId: id, activeTab: w.mode === 'tab' ? id : m.activeTab });
}

/** Take a window out of the list. The focus moves to the next window; a closed active tab returns to the conversation. */
export function close(m: Model, id: string): Model {
  if (!byId(m, id)) return m;
  const windows = m.windows.filter((w) => w.id !== id);
  const focusId = m.focusId === id ? nextFocus(m, id) : m.focusId;
  const activeTab = m.activeTab === id ? null : m.activeTab;
  return put(m, windows, { focusId, activeTab });
}

/** Put a window in a mode: an edge (taking it from the window there), floating, or a tab. */
export function place(m: Model, id: string, mode: PlacedMode): Model {
  const w = byId(m, id);
  if (!w) return m;
  // A dock's size is across its own edge (a width at the sides, a height at the bottom): another edge starts from its own.
  const sameDock = w.mode === mode || ((w.mode === 'max' || w.mode === 'min') && w.back === mode);
  const moved: WindowState = { ...w, mode, back: mode, dock: isDock(mode) && !sameDock ? null : w.dock };
  const windows = clearEdge(
    m.windows.map((x) => (x === w ? moved : x)),
    mode,
    id,
  );
  const front = [...windows.filter((x) => x.id !== id), windows.find((x) => x.id === id) as WindowState];
  const activeTab = mode === 'tab' ? id : m.activeTab === id ? null : m.activeTab;
  return put(m, front, { focusId: id, activeTab });
}

/** Fill the room. A maximised window goes back where it was on the next press. */
export function maximise(m: Model, id: string): Model {
  const w = byId(m, id);
  if (!w) return m;
  if (w.mode === 'max') return restore(m, id);
  const back = w.mode === 'min' ? w.back : (w.mode as PlacedMode);
  const moved: WindowState = { ...w, mode: 'max', back };
  const windows = [...m.windows.filter((x) => x.id !== id), moved];
  return put(m, windows, { focusId: id, activeTab: m.activeTab === id ? null : m.activeTab });
}

/** A window into the tray as a chip. The focus goes to the window now in front. */
export function minimise(m: Model, id: string): Model {
  const w = byId(m, id);
  if (!w || w.mode === 'min') return m;
  const back = w.mode === 'max' ? w.back : (w.mode as PlacedMode);
  const windows = m.windows.map((x) => (x === w ? ({ ...w, mode: 'min', back } as WindowState) : x));
  return put(m, windows, {
    focusId: m.focusId === id ? nextFocus(m, id) : m.focusId,
    activeTab: m.activeTab === id ? null : m.activeTab,
  });
}

/** A maximised or minimised window back to the mode it left; in front, in focus. */
export function restore(m: Model, id: string): Model {
  const w = byId(m, id);
  if (!w || (w.mode !== 'max' && w.mode !== 'min')) return focus(m, id);
  return place(m, id, w.back);
}

/** Where a floating window is: kept as asked; the host clamps it when it draws. */
export function setRect(m: Model, id: string, rect: Rect): Model {
  const w = byId(m, id);
  if (!w) return m;
  return put(
    m,
    m.windows.map((x) => (x === w ? { ...w, rect } : x)),
  );
}

/** A docked window's size in pixels. */
export function setDock(m: Model, id: string, dock: number): Model {
  const w = byId(m, id);
  if (!w) return m;
  return put(
    m,
    m.windows.map((x) => (x === w ? { ...w, dock } : x)),
  );
}

/** Every window out of the tray, back in the mode it left, sizes forgotten: the way back from a lost window. */
export function gather(m: Model): Model {
  let next = m;
  for (const w of [...m.windows]) {
    const placed: WindowState = { ...w, rect: null, dock: null };
    next = put(
      next,
      next.windows.map((x) => (x.id === w.id ? placed : x)),
    );
    if (w.mode === 'min' || w.mode === 'max') next = place(next, w.id, w.back);
  }
  return next;
}

/** Make a window of the same artifact version change in place (the viewer picks another version). */
export function pickVersion(m: Model, id: string, version: number | null): Model {
  const w = byId(m, id);
  if (!w) return m;
  return put(
    m,
    m.windows.map((x) => (x === w ? { ...w, open: { ...w.open, version } } : x)),
  );
}
