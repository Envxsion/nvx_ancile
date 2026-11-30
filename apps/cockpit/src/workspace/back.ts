/**
 * ------------------------------------------------------------------
 *  Title    |  The tile's back: what it holds, and when it opens
 *  Ref      |  PX1 · DESIGN §13.14 · WS4a (the tiler) · SK1 (one home per setting)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Lift a pane's corner and the pane turns over to show
 *           |  its back: that pane's own privacy and edition, its
 *           |  model, its history and its layout. This file decides
 *           |  which registry rows each kind of pane shows, whether
 *           |  the back fits in the pane or opens as a popover, how
 *           |  far a corner must be lifted to stay lifted, and holds
 *           |  the one small store that says which back is open.
 *  How      |  Pure rules plus a store. backSections() names registry
 *           |  rows by id and never describes a setting itself (SK1:
 *           |  one home per setting); the back draws them with the
 *           |  Settings row. Approval, grant and permission rows are
 *           |  never listed, and a test fails any that is. A pane
 *           |  under BACK_MIN opens its back as a popover.
 *  Note     |  Entry-size sensitive: no imports beyond zustand and the
 *           |  tiler's own tree.
 * ------------------------------------------------------------------
 */

import { create } from 'zustand';
import { kindOf } from './tree';

/** A pane smaller than this opens its back as a popover from the corner. */
export const BACK_MIN = { w: 320, h: 260 } as const;
/** Press and hold the corner this long (touch and pen) and the back opens. */
export const LONG_PRESS_MS = 450;
/** A drag shorter than this is a click. */
export const DRAG_START_PX = 6;
/** Lifted this far (as a share of the pane's diagonal) and let go, the corner stays turned. */
export const COMMIT_SHARE = 0.3;

export const fitsInPane = (r: { w: number; h: number }, min: { w: number; h: number } = BACK_MIN): boolean =>
  r.w >= min.w && r.h >= min.h;

/** The distance from the corner the pointer has been lifted, clamped to the pane's diagonal. */
export function peelRadius(
  corner: { x: number; y: number },
  at: { x: number; y: number },
  size: { w: number; h: number },
): number {
  const r = Math.hypot(corner.x - at.x, at.y - corner.y);
  return Math.max(0, Math.min(r, Math.hypot(size.w, size.h)));
}

/** Let go at this radius: stay turned over, or settle back. */
export const staysTurned = (radius: number, size: { w: number; h: number }): boolean =>
  radius >= Math.hypot(size.w, size.h) * COMMIT_SHARE;

/* ---- what the back holds ---------------------------------------------------------------- */

export type BackSectionId = 'privacy' | 'model' | 'history' | 'layout';

export interface BackSection {
  id: BackSectionId;
  title: string;
  /** Registry row ids (settings-registry.ts), in the order drawn. */
  rows: readonly string[];
  /** The section draws a history instead of (or beside) rows. */
  history?: { kind: 'thread' | 'deleted'; id: string };
}

const LAYOUT_ROWS: Record<string, readonly string[]> = {
  thread: ['reading.width', 'reading.textSize', 'look.density'],
  view: ['look.density', 'look.sidebarShown', 'look.panelShown'],
  panel: ['look.panelWidth', 'look.panelShown', 'look.density'],
  terminal: ['look.density', 'look.bottomBar'],
  activity: ['look.density', 'look.bottomBar'],
  usage: ['look.density', 'look.bottomBar'],
  pick: ['look.density'],
};

/**
 * The back of a surface, as sections of registry rows. `threadId` is the thread the surface shows, if it
 * shows one (a thread pane, or the screen while a thread is open).
 */
export function backSections(surface: string, threadId: string | null): BackSection[] {
  const kind = kindOf(surface);
  const thread = kind === 'thread' || (kind === 'view' && !!threadId);
  const out: BackSection[] = [
    {
      id: 'privacy',
      title: 'Privacy and edition',
      rows: thread
        ? ['privacy.privateNotebook', 'privacy.privateWeb', 'privacy.privateHelper']
        : ['privacy.presentation', 'privacy.usageStats'],
    },
  ];
  if (thread)
    out.push({
      id: 'model',
      title: 'Model',
      rows: ['models.threadModel', 'models.defaultModel', 'models.effortDefault'],
    });
  out.push({
    id: 'history',
    title: 'History',
    rows: [],
    history: thread && threadId ? { kind: 'thread', id: threadId } : { kind: 'deleted', id: 'all' },
  });
  out.push({
    id: 'layout',
    title: 'Layout',
    rows: LAYOUT_ROWS[thread ? 'thread' : kind] ?? ['look.density'],
  });
  return out;
}

/** Every registry row any back can list: the test checks each exists and none is an approval or a grant. */
export const BACK_ROW_IDS: readonly string[] = [
  ...new Set(
    ['thread:x', 'view', 'panel:cited', 'terminal', 'activity', 'usage', 'agents', 'pick']
      .flatMap((s) => [backSections(s, 't1'), backSections(s, null)])
      .flatMap((sections) => sections.flatMap((s) => s.rows)),
  ),
];

/** The surface in view says which thread: `thread:<id>` carries it; the screen takes the route's. */
export const threadOfSurface = (surface: string, routeThread: string | null): string | null =>
  surface.startsWith('thread:') ? surface.slice('thread:'.length) : surface === 'view' ? routeThread : null;

/* ---- which back is open ----------------------------------------------------------------- */

export type BackHow = 'pointer' | 'key' | 'touch';
/** peeking: the corner is being lifted (the sheet shows, empty); open: turned over, with its rows. */
export type BackPhase = 'closed' | 'peeking' | 'open';

interface BackStore {
  surface: string | null;
  /** How big a pane must be to hold its back. Only a story or a test changes it (to draw the popover in any cell). */
  min: { w: number; h: number };
  phase: BackPhase;
  how: BackHow | null;
  peek: (surface: string, how: BackHow) => void;
  open: (surface: string, how: BackHow) => void;
  close: () => void;
}

export const useBack = create<BackStore>((set) => ({
  surface: null,
  min: BACK_MIN,
  phase: 'closed',
  how: null,
  peek: (surface, how) => set({ surface, phase: 'peeking', how }),
  open: (surface, how) => set({ surface, phase: 'open', how }),
  close: () => set({ surface: null, phase: 'closed', how: null }),
}));

/** The key, the menu and Keystone: turn the pane over, or back. */
export function toggleBack(surface: string, how: BackHow = 'key'): void {
  const s = useBack.getState();
  if (s.surface === surface && s.phase !== 'closed') s.close();
  else s.open(surface, how);
}
