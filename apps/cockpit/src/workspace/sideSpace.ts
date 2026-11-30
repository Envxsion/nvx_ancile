/**
 * ------------------------------------------------------------------
 *  Title    |  The side space
 *  Ref      |  UX1a · DESIGN §13.13
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The room beside the thread on a wide screen: which
 *           |  surfaces belong there, where each docks, the order
 *           |  they fold away in when the window narrows, and what is
 *           |  remembered per notebook and per display class.
 *  How      |  Pure functions over WS4a's layout. A side pane is a
 *           |  surface the tiler already knows (panel:cited,
 *           |  panel:why, panel:steps, or a second thread:<id>); this
 *           |  file only chooses where it docks (`openSide`), which
 *           |  folds first (`foldRank`, read by room.ts) and what the
 *           |  layout should hold for a notebook at a class
 *           |  (`reflow`). What is docked is stored as an intent, a
 *           |  list of surfaces, never as pixels, so a layout made
 *           |  on a 3440 px screen opens on a laptop keeping what is
 *           |  docked, and the tiler fits it to the room.
 *  Note     |  Nothing here opens by itself: an empty record means an
 *           |  empty side space (QU1). A "preview" pane is not built;
 *           |  add its surface to SIDE_KINDS (the artifact panel keeps
 *           |  its own place today).
 *           |  TODO(phase-6): Pro seam.
 * ------------------------------------------------------------------
 */

import type { DisplayClass } from '../runtime/sizeClass';
import { DISPLAY_NAMES } from '../runtime/sizeClass';
import {
  close,
  dock,
  groupsOf,
  has,
  kindOf,
  open,
  split,
  surfacesOf,
  VIEW,
  type WorkspaceLayout,
} from './tree';

export interface SideKind {
  /** The command's word: open-<id>-pane. */
  id: 'cited' | 'why' | 'steps' | 'thread';
  /** The surface a pane of this kind holds ('thread' takes a thread id). */
  surface: string;
  /** Its words in the Layouts menu and the bar. */
  label: string;
  /** Higher folds into the bar first when room runs out. */
  fold: number;
}

/** The kinds, in the order they fold away: the second thread, then the steps, then why, then the cited sources. */
export const SIDE_KINDS: readonly SideKind[] = [
  { id: 'thread', surface: 'thread:', label: 'A second thread', fold: 4 },
  { id: 'steps', surface: 'panel:steps', label: 'Steps of the run', fold: 3 },
  { id: 'why', surface: 'panel:why', label: 'Why', fold: 2 },
  { id: 'cited', surface: 'panel:cited', label: 'Sources of this answer', fold: 1 },
];

/** The order they fold in, first to fold first, as surfaces. */
export const FOLD_ORDER: readonly string[] = SIDE_KINDS.map((k) => k.surface);

const SIDE_PANELS = new Set(['panel:cited', 'panel:why', 'panel:steps']);

/** A pane of the side space: one of the side panels, or another thread. */
export const isSide = (surface: string): boolean => SIDE_PANELS.has(surface) || surface.startsWith('thread:');
export const isSidePanel = (surface: string): boolean => SIDE_PANELS.has(surface);

/** Higher folds first; 0 for anything that is not the side space. */
export function foldRank(surface: string): number {
  if (surface.startsWith('thread:')) return 4;
  return SIDE_KINDS.find((k) => k.surface === surface)?.fold ?? 0;
}

/** How much of the workspace a first side pane takes, by display class: more room, a smaller share. */
export const SIDE_SHARE: Record<DisplayClass, number> = {
  laptop: 0.34,
  desktop: 0.3,
  wide: 0.25,
  ultrawide: 0.2,
};

/** The side space's surfaces in the layout, in reading order (folded ones are not in the layout). */
export function sideSurfaces(l: WorkspaceLayout): string[] {
  return surfacesOf(l.root).filter(isSide);
}

function lastSideGroup(l: WorkspaceLayout) {
  const side = groupsOf(l.root).filter((g) => g.tabs.some(isSide) && !g.tabs.includes(VIEW));
  return side[side.length - 1];
}

/**
 * Dock a surface in the side space. The first goes on the right edge at the class's share; panels after it
 * stack in the same column below, and another thread opens in a column of its own to its right. A surface
 * already placed (or folded) comes forward instead.
 */
export function openSide(
  l: WorkspaceLayout,
  surface: string,
  cls: DisplayClass = 'desktop',
): WorkspaceLayout {
  if (has(l, surface) || l.folded.some((f) => f.tabs.includes(surface))) return open(l, surface);
  const mate = lastSideGroup(l);
  if (!mate) return dock(l, surface, 'right', SIDE_SHARE[cls]);
  return split(
    l,
    mate.active,
    kindOf(surface) === 'thread' || kindOf(surface) === 'pick' ? 'right' : 'down',
    surface,
    0.5,
  );
}

/** Close every side pane: the thread keeps the room. */
export function closeSide(l: WorkspaceLayout): WorkspaceLayout {
  let next = l;
  for (const s of sideSurfaces(l)) next = close(next, s);
  return next;
}

/* ---- remembered per notebook and per class -------------------------------------------- */

export const sideKey = (notebookId: string | null, cls: DisplayClass): string =>
  `${notebookId ?? '*'}@${cls}`;

/**
 * What the notebook docked at this class, or at the nearest class that has a record (the closer the class,
 * the better; on a tie the wider). Undefined when the notebook has docked nothing anywhere.
 */
export function intentFor(
  sides: Readonly<Record<string, readonly string[]>>,
  notebookId: string | null,
  cls: DisplayClass,
): string[] | undefined {
  const at = DISPLAY_NAMES.indexOf(cls);
  const order = DISPLAY_NAMES.map((c, i) => ({ c, d: Math.abs(i - at), wider: i > at ? 0 : 1 })).sort(
    (a, b) => a.d - b.d || a.wider - b.wider,
  );
  for (const { c } of order) {
    const hit = sides[sideKey(notebookId, c)];
    if (hit) return [...hit];
  }
  return undefined;
}

/** The record with this class's entry set to what the layout holds now (no change, the same record). */
export function recordSides(
  sides: Readonly<Record<string, string[]>>,
  notebookId: string | null,
  cls: DisplayClass,
  l: WorkspaceLayout,
): Record<string, string[]> {
  const key = sideKey(notebookId, cls);
  const now = sideSurfaces(l);
  // With no entry of its own a class stands on the nearest one's, so only a different choice is a record.
  const was = sides[key] ?? intentFor(sides, notebookId, cls) ?? [];
  if (was.join(' ') === now.join(' ')) return sides as Record<string, string[]>;
  return { ...sides, [key]: now };
}

/**
 * The layout, reflowed to what a notebook docked at this class. `managed` is what the context left behind
 * (the intent just before the move): those panes leave unless they are wanted now; panes the person put
 * there by hand outside any record stay. With nothing remembered and nothing managed, nothing changes.
 */
export function reflow(
  l: WorkspaceLayout,
  wanted: readonly string[] | undefined,
  managed: readonly string[],
  cls: DisplayClass,
): WorkspaceLayout {
  const want = wanted ?? [];
  let next = l;
  for (const s of sideSurfaces(l)) if (managed.includes(s) && !want.includes(s)) next = close(next, s);
  for (const s of want) if (!has(next, s)) next = openSide(next, s, cls);
  return next;
}
