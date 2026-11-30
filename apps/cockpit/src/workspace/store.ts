/**
 * ------------------------------------------------------------------
 *  Title    |  The workspace's state
 *  Ref      |  WS1, WS4 (spec WS4a §5) · DESIGN §9.4
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The layout in force, the layouts notebooks keep for
 *           |  themselves, saved layouts, undo, the pane used last,
 *           |  and the one quiet line the tiler says.
 *  How      |  Zustand. Every change goes through `change`, which
 *           |  keeps an undo step and writes the layout where it
 *           |  belongs (the notebook's own, or the default). Saved
 *           |  as one WorkspaceState: in this browser as the last
 *           |  good copy (only a copy that parses is written), and
 *           |  to Core's ui-state `workspace` a moment after the last
 *           |  change; at start the newer of the two wins. A private
 *           |  notebook's own layout never goes to Core.
 *  Note     |  A popped-out window (`solo`) shows one surface and
 *           |  saves nothing, so it cannot overwrite the main
 *           |  window's layout.
 *           |  TODO(phase-6): Pro seam.
 * ------------------------------------------------------------------
 */

import {
  MAX_NOTEBOOK_LAYOUTS,
  MAX_SAVED,
  migrateLayout,
  type SavedLayout,
  WORKSPACE_STATE_KEY,
  WORKSPACE_VERSION,
  type WorkspaceLayout,
  WorkspaceState,
} from '@nvx/contracts/workspace';
import { create } from 'zustand';
import { api } from '../lib/api';
import type { DisplayClass } from '../runtime/sizeClass';
import { touch } from './geometry';
import { DEFAULT_LAYOUT } from './presets';
import { intentFor, recordSides, reflow } from './sideSpace';
import { activate, normalise } from './tree';

export const LOCAL_KEY = 'nvx.ancile.workspace';
const UNDO_MAX = 30;
const SAVE_MS = 800;

export interface Note {
  id: number;
  text: string;
  /** Undo takes back the change that led to it. */
  undo: boolean;
}

export interface DragTarget {
  /** `snap`: where a window lands (WS5a), drawn with the same outline as a pane's landing place. */
  kind: 'split' | 'stack' | 'dock' | 'fold' | 'snap';
  /** A surface in the pane it lands by (split, stack). */
  target?: string;
  side?: 'left' | 'right' | 'up' | 'down';
  /** Where its outline is drawn, in the workspace's own pixels. */
  rect: { x: number; y: number; w: number; h: number };
  label: string;
}

export interface DragState {
  surface: string;
  /** The whole pane (dragged by its head), or one tab. */
  whole: boolean;
  targets: DragTarget[];
  /** The target under the pointer, as an index into `targets`, or -1. */
  hot: number;
  /** WS5a: a window is held (the panes' own outlines show only while Shift is down, to tile it back). */
  window?: { tile: boolean };
}

export interface WorkspaceStore {
  /** The layout in force: the notebook's own while one keeps it, else the default. */
  layout: WorkspaceLayout;
  /** The notebook whose own layout is in force, or null. */
  scope: string | null;
  /** The default layout (kept while a notebook's own is in force). */
  base: WorkspaceLayout;
  notebooks: Record<string, WorkspaceLayout>;
  /** UX1a: what was docked in the side space, by `<notebook>@<display class>` (an intent, never pixels). */
  sides: Record<string, string[]>;
  saved: SavedLayout[];
  past: WorkspaceLayout[];
  /** When the last change was made (ms), for "Undo" on a note it caused. */
  changedAt: number;
  mru: string[];
  at: number;
  note: Note | null;
  /** The last thing read out in the live region. */
  said: { id: number; text: string };
  drag: DragState | null;
  solo: string | null;
  /** The bar's cards, published by the workspace for the status bar to draw. */
  cards: { key: string; list: import('./room').Card[] };
  /**
   * PL1: panes the person closed or hid this session, newest first (at most eight). They are listed with Show
   * (Panes button, status bar, Keystone) until they are back. Not saved: Undo and Show cover the session.
   */
  closed: string[];
  /** Panes draw heads (more than one pane): the shell lets its chrome show between them. */
  heads: boolean;
}

/** The shell's own settings before the tiler, read once to make the first layout. */
export interface LegacyShell {
  drawerWidth: number;
  drawerTab: string;
  terminalHeight: number;
}

function readLocal(): WorkspaceState | null {
  try {
    const raw = localStorage.getItem(LOCAL_KEY);
    if (!raw) return null;
    const p = WorkspaceState.safeParse(JSON.parse(raw));
    return p.success ? p.data : null;
  } catch {
    return null;
  }
}

/** The layout to start with when nothing is saved: the shell as the person had it. */
export function firstLayout(legacy?: LegacyShell): WorkspaceLayout {
  if (!legacy) return DEFAULT_LAYOUT;
  return (
    migrateLayout({
      version: 1,
      drawer: { width: legacy.drawerWidth, tab: legacy.drawerTab },
      terminal: { height: legacy.terminalHeight },
    }) ?? DEFAULT_LAYOUT
  );
}

const fresh = (layout: WorkspaceLayout): Omit<WorkspaceStore, 'solo'> => ({
  layout,
  scope: null,
  base: layout,
  notebooks: {},
  sides: {},
  saved: [],
  past: [],
  changedAt: 0,
  mru: ['view'],
  at: 0,
  note: null,
  said: { id: 0, text: '' },
  drag: null,
  cards: { key: '', list: [] },
  closed: [],
  heads: false,
});

/** PL1: remember a pane the person closed or hid, so it can be shown again. */
export function noteClosed(surface: string): void {
  useWorkspace.setState((s) => ({ closed: [surface, ...s.closed.filter((x) => x !== surface)].slice(0, 8) }));
}

/** PL1: a pane is back; it is no longer listed as hidden. */
export function forgetClosed(surface: string): void {
  useWorkspace.setState((s) =>
    s.closed.includes(surface) ? { closed: s.closed.filter((x) => x !== surface) } : s,
  );
}

export const useWorkspace = create<WorkspaceStore>()(() => ({ ...fresh(DEFAULT_LAYOUT), solo: null }));

/** Read what this browser kept, or start from the shell's own settings. Call once, before the first draw. */
export function loadWorkspace(legacy?: LegacyShell, solo: string | null = null): void {
  const kept = readLocal();
  if (kept) {
    useWorkspace.setState({
      ...fresh(kept.current),
      notebooks: kept.notebooks,
      sides: kept.sides,
      saved: kept.saved,
      at: kept.at,
      solo,
    });
  } else useWorkspace.setState({ ...fresh(firstLayout(legacy)), solo });
}

/* ---- saving ------------------------------------------------------------------ */

let timer: ReturnType<typeof setTimeout> | undefined;
let coreRead = false;
let privateIds = new Set<string>();

/** The notebooks that are private: their own layouts stay on this computer. */
export function setPrivateNotebooks(ids: readonly string[]): void {
  privateIds = new Set(ids);
}

export function snapshot(s: WorkspaceStore = useWorkspace.getState()): WorkspaceState {
  return {
    version: WORKSPACE_VERSION,
    at: s.at,
    current: s.scope ? s.base : s.layout,
    notebooks: s.notebooks,
    saved: s.saved,
    sides: s.sides,
  };
}

/** Whether a record's key belongs to a private notebook (`<notebook>@<class>`). */
const isPrivateKey = (key: string): boolean => privateIds.has(key.slice(0, key.lastIndexOf('@')));

function writeNow(): void {
  timer = undefined;
  const s = useWorkspace.getState();
  if (s.solo) return;
  const state = snapshot(s);
  // Only a copy that parses is kept: the last good one stays if something went wrong.
  if (!WorkspaceState.safeParse(state).success) return;
  try {
    localStorage.setItem(LOCAL_KEY, JSON.stringify(state));
  } catch {
    /* storage blocked or full: Core's copy still has it */
  }
  if (!coreRead) return;
  const shared: WorkspaceState = {
    ...state,
    notebooks: Object.fromEntries(Object.entries(state.notebooks).filter(([id]) => !privateIds.has(id))),
    sides: Object.fromEntries(Object.entries(state.sides).filter(([key]) => !isPrivateKey(key))),
  };
  void Promise.resolve()
    .then(() => api.put(`/ui-state/${WORKSPACE_STATE_KEY}`, { value: shared }))
    .catch(() => undefined);
}

function persist(): void {
  clearTimeout(timer);
  timer = setTimeout(writeNow, SAVE_MS);
}

/** Write the waiting change now (the window is closing, or a test is ending). */
export function flushWorkspace(): void {
  if (timer) {
    clearTimeout(timer);
    writeNow();
  }
}

/** Drop the waiting change (a test tearing down). */
export function cancelWorkspaceSave(): void {
  clearTimeout(timer);
  timer = undefined;
}

if (typeof window !== 'undefined') window.addEventListener('pagehide', flushWorkspace);

/** Ask Core for its copy; the newer of Core's and this browser's wins. Writing to Core waits for this. */
export async function syncFromCore(): Promise<void> {
  try {
    const r = await api.get<{ value: unknown }>(`/ui-state/${WORKSPACE_STATE_KEY}`);
    const p = WorkspaceState.safeParse(r?.value);
    const s = useWorkspace.getState();
    if (p.success && p.data.at > s.at && !s.solo) {
      const mine = s.notebooks;
      useWorkspace.setState({
        ...fresh(p.data.current),
        // Private notebooks' own layouts were never sent: keep this browser's.
        notebooks: {
          ...p.data.notebooks,
          ...Object.fromEntries(Object.entries(mine).filter(([id]) => privateIds.has(id))),
        },
        sides: {
          ...p.data.sides,
          ...Object.fromEntries(Object.entries(s.sides).filter(([key]) => isPrivateKey(key))),
        },
        saved: p.data.saved,
        at: p.data.at,
      });
    }
  } catch {
    /* Core away: this browser's copy stands, and goes to Core once it answers */
  } finally {
    coreRead = true;
  }
}

/* ---- changing ---------------------------------------------------------------- */

let noteSeq = 0;

/** The notebook and display class the side space is read and recorded against (null until the shell says). */
let sideCtx: { notebookId: string | null; cls: DisplayClass } | null = null;

/**
 * The shell moved to a notebook, or the window to another display class: bring the layout to what that
 * notebook docked at that class (or the nearest class), and take away what the last context had put there.
 * Nothing opens that was never docked.
 */
export function setSideContext(notebookId: string | null, cls: DisplayClass): void {
  const s = useWorkspace.getState();
  const managed = sideCtx ? (intentFor(s.sides, sideCtx.notebookId, sideCtx.cls) ?? []) : [];
  const wanted = intentFor(s.sides, notebookId, cls);
  sideCtx = { notebookId, cls };
  if (s.solo) return;
  const next = reflow(s.layout, wanted, managed, cls);
  if (next !== s.layout) change(() => next, { history: false, record: false });
}

/** The class the next side pane docks at, and the notebook it is remembered for. */
export const sideContext = () => sideCtx;

/** Read a line out in the live region (screen readers hear pane changes). */
export function say(text: string): void {
  if (!text) return;
  useWorkspace.setState((s) => ({ said: { id: s.said.id + 1, text } }));
}

/** The tiler's one quiet line. `undo` offers to take back the change that caused it. */
export function tell(text: string, undo = false): void {
  useWorkspace.setState({ note: { id: ++noteSeq, text, undo } });
  say(text);
}

export function clearNote(id?: number): void {
  const n = useWorkspace.getState().note;
  if (n && (id === undefined || n.id === id)) useWorkspace.setState({ note: null });
}

/**
 * Change the layout in force. Returns false when nothing changed. Keeps an undo step unless `history` is
 * false (focus moves and tab switches are not worth one), and saves.
 */
export function change(
  fn: (l: WorkspaceLayout) => WorkspaceLayout,
  opts: { say?: string; history?: boolean; record?: boolean } = {},
): boolean {
  const s = useWorkspace.getState();
  const next = fn(s.layout);
  if (next === s.layout) return false;
  const history = opts.history !== false;
  const at = Date.now();
  const scoped = s.scope ? { notebooks: { ...s.notebooks, [s.scope]: next } } : { base: next };
  useWorkspace.setState({
    layout: next,
    ...scoped,
    ...(history && { past: [...s.past, s.layout].slice(-UNDO_MAX), changedAt: at }),
    mru: next.focus ? touch(s.mru, next.focus) : s.mru,
    ...(opts.record !== false &&
      sideCtx && { sides: recordSides(s.sides, sideCtx.notebookId, sideCtx.cls, next) }),
    at,
  });
  if (opts.say) say(opts.say);
  persist();
  return true;
}

/** Take back the last change. */
export function undo(): boolean {
  const s = useWorkspace.getState();
  const prev = s.past[s.past.length - 1];
  if (!prev) return false;
  const scoped = s.scope ? { notebooks: { ...s.notebooks, [s.scope]: prev } } : { base: prev };
  useWorkspace.setState({
    layout: prev,
    ...scoped,
    ...(sideCtx && { sides: recordSides(s.sides, sideCtx.notebookId, sideCtx.cls, prev) }),
    past: s.past.slice(0, -1),
    at: Date.now(),
    note: null,
  });
  say('Layout change undone');
  persist();
  return true;
}

/** A surface was used: it becomes the focus and the most recent. */
export function focusSurface(surface: string): void {
  const s = useWorkspace.getState();
  if (s.layout.focus === surface && s.mru[0] === surface) return;
  change((l) => activate(l, surface), { history: false });
  useWorkspace.setState((x) => ({ mru: touch(x.mru, surface) }));
}

/* ---- notebooks and saved layouts --------------------------------------------- */

/** The screen moved to another notebook (or out of one): its own layout comes in, or the default comes back. */
export function enterNotebook(id: string | null): void {
  const s = useWorkspace.getState();
  if (id && s.notebooks[id]) {
    if (s.scope === id) return;
    useWorkspace.setState({ scope: id, layout: s.notebooks[id] as WorkspaceLayout, past: [] });
    say('This notebook’s own layout');
  } else if (s.scope) {
    useWorkspace.setState({ scope: null, layout: s.base, past: [] });
  }
}

/** Let `id` keep the layout in force as its own (on), or go back to the default (off). */
export function keepForNotebook(id: string, on: boolean): void {
  const s = useWorkspace.getState();
  if (on) {
    const notebooks = { ...s.notebooks, [id]: s.layout };
    const ids = Object.keys(notebooks);
    // The oldest go first when there are too many.
    for (const old of ids.slice(0, Math.max(0, ids.length - MAX_NOTEBOOK_LAYOUTS))) delete notebooks[old];
    useWorkspace.setState({ notebooks, scope: id, at: Date.now() });
    tell('This notebook keeps its own layout now.');
  } else {
    const { [id]: _gone, ...rest } = s.notebooks;
    useWorkspace.setState({ notebooks: rest, scope: null, layout: s.base, past: [], at: Date.now() });
    tell('This notebook uses your usual layout again.');
  }
  persist();
}

const slug = (name: string) =>
  name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 32) || 'layout';

/** Save the layout in force under a name (a layout of the same name is replaced). */
export function saveLayout(name: string, layout?: WorkspaceLayout, quiet = false): SavedLayout | null {
  const n = name.trim().slice(0, 60);
  if (!n) return null;
  const s = useWorkspace.getState();
  const others = s.saved.filter((x) => x.name.toLowerCase() !== n.toLowerCase());
  let id = slug(n);
  for (let i = 2; others.some((x) => x.id === id); i++) id = `${slug(n).slice(0, 36)}-${i}`;
  const entry: SavedLayout = { id, name: n, layout: layout ?? s.layout };
  useWorkspace.setState({ saved: [...others, entry].slice(-MAX_SAVED), at: Date.now() });
  if (!quiet) tell(`Saved the layout as ${n}.`);
  persist();
  return entry;
}

export function removeSaved(id: string): void {
  const s = useWorkspace.getState();
  useWorkspace.setState({ saved: s.saved.filter((x) => x.id !== id), at: Date.now() });
  persist();
}

/** Put a whole layout in force (a preset, a saved one, an import), with Undo. */
export function applyLayout(layout: WorkspaceLayout, name: string): void {
  if (change(() => normalise(layout))) tell(`Using the ${name} layout.`, true);
}

/** Start the store over (tests, and the gallery between stories). */
export function resetWorkspace(layout: WorkspaceLayout = DEFAULT_LAYOUT): void {
  cancelWorkspaceSave();
  sideCtx = null;
  coreRead = false;
  useWorkspace.setState({ ...fresh(layout), solo: null });
}
