/**
 * ------------------------------------------------------------------
 *  Title    |  When room runs out
 *  Ref      |  WS4 · DX1 §11 (Minimums the tiler respects)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Draw a layout in the room there is without any pane
 *           |  going under its minimum, and say what had to give.
 *  How      |  `fitToRoom` first moves splits the person has not pinned so
 *           |  each side keeps its minimum. If the room still is not
 *           |  enough, the pane with the largest shortfall gives way:
 *           |  it stacks as a tab into the pane across its split, or,
 *           |  when that pane holds the screen you opened, folds into
 *           |  the bar. When the screen's own pane is short, its
 *           |  neighbour gives way instead. It repeats until every
 *           |  pane fits or one pane is left. `display` puts it all
 *           |  together for drawing: hidden surfaces out, the
 *           |  maximised pane alone, then fit, then rectangles.
 *  Note     |  Pure, and only for drawing: the saved layout keeps the
 *           |  person's arrangement, so it comes back by itself when
 *           |  the window grows again.
 * ------------------------------------------------------------------
 */

import { type Placed, place, type Rect } from './geometry';
import type { Size } from './surfaces';
import {
  adjacentGroup,
  type FoldedPane,
  fold,
  groupOf,
  groupsOf,
  isGroup,
  type LayoutNode,
  prune,
  single,
  stackIntoNeighbour,
  type TabGroup,
  VIEW,
  type WorkspaceLayout,
} from './tree';
import { type PlacedWindow, placeWindows } from './windows';

export interface FitOptions {
  gap: number;
  /** The height of a pane's head (0 when panes draw no head). */
  head: number;
  minOf: (surface: string) => Size;
  /**
   * UX1a: how soon a surface folds into the bar when room runs out, higher first, 0 for a surface that is not
   * part of the side space. A pane of the side space gives way before anything else, in this fixed order.
   */
  foldRank?: (surface: string) => number;
}

export interface FitAction {
  kind: 'stacked' | 'folded';
  surfaces: string[];
  /** For a stack: a surface of the pane it joined. */
  into?: string;
}

export function groupMin(g: TabGroup, o: FitOptions): Size {
  let w = 0;
  let h = 0;
  for (const t of g.tabs) {
    const m = o.minOf(t);
    w = Math.max(w, m.w);
    h = Math.max(h, m.h);
  }
  return { w, h: h + o.head };
}

export function nodeMin(n: LayoutNode, o: FitOptions): Size {
  if (isGroup(n)) return groupMin(n, o);
  const a = nodeMin(n.a, o);
  const b = nodeMin(n.b, o);
  return n.dir === 'row'
    ? { w: a.w + o.gap + b.w, h: Math.max(a.h, b.h) }
    : { w: Math.max(a.w, b.w), h: a.h + o.gap + b.h };
}

/** Move unpinned splits so each side keeps its minimum, where the room allows both. */
function relax(n: LayoutNode, box: Rect, o: FitOptions): LayoutNode {
  if (isGroup(n)) return n;
  const row = n.dir === 'row';
  const len = (row ? box.w : box.h) - o.gap;
  const ma = row ? nodeMin(n.a, o).w : nodeMin(n.a, o).h;
  const mb = row ? nodeMin(n.b, o).w : nodeMin(n.b, o).h;
  let ratio = n.ratio;
  if (!n.pinned && len > 0 && ma + mb <= len) {
    const first = Math.round(len * ratio);
    if (first < ma) ratio = ma / len;
    else if (len - first < mb) ratio = (len - mb) / len;
  }
  const first = Math.round(len * ratio);
  const aBox: Rect = row ? { ...box, w: first } : { ...box, h: first };
  const bBox: Rect = row
    ? { x: box.x + first + o.gap, y: box.y, w: len - first, h: box.h }
    : { x: box.x, y: box.y + first + o.gap, w: box.w, h: len - first };
  const a = relax(n.a, aBox, o);
  const b = relax(n.b, bBox, o);
  if (a === n.a && b === n.b && ratio === n.ratio) return n;
  return { ...n, ratio, a, b };
}

const rankOf = (g: TabGroup, o: FitOptions): number =>
  o.foldRank ? Math.max(0, ...g.tabs.map((t) => (o.foldRank as (s: string) => number)(t))) : 0;

/** The pane of the side space that folds next: the highest rank, and the later one on a tie. */
function firstToFold(l: WorkspaceLayout, o: FitOptions): TabGroup | undefined {
  let best: { g: TabGroup; rank: number } | undefined;
  for (const g of groupsOf(l.root)) {
    if (g.tabs.includes(VIEW)) continue;
    const rank = rankOf(g, o);
    if (rank > 0 && (!best || rank >= best.rank)) best = { g, rank };
  }
  return best?.g;
}

/** The pane furthest under its minimum, if any. */
function shortest(l: WorkspaceLayout, box: Rect, o: FitOptions): TabGroup | undefined {
  const { groups } = place(l.root, box, o.gap);
  let worst: { g: TabGroup; by: number } | undefined;
  for (const g of groupsOf(l.root)) {
    const r = groups.get(g.id);
    if (!r) continue;
    const m = groupMin(g, o);
    const by = Math.max(m.w - r.w, m.h - r.h);
    // On a tie the later pane gives way, so the one placed first stays where it is.
    if (by > 0.5 && (!worst || by >= worst.by)) worst = { g, by };
  }
  return worst?.g;
}

/** Fit a layout in `box`: what to draw, and what had to give. */
export function fitToRoom(
  l: WorkspaceLayout,
  box: Rect,
  o: FitOptions,
): { layout: WorkspaceLayout; actions: FitAction[] } {
  let layout = l;
  const actions: FitAction[] = [];
  for (let i = 0; i < 48; i++) {
    const root = relax(layout.root, box, o);
    if (root !== layout.root) layout = { ...layout, root };
    if (groupsOf(layout.root).length < 2) break;
    const g = shortest(layout, box, o);
    if (!g) break;
    // The side space gives way first, in its fixed order, when the screen or a side pane is short.
    const ranked =
      o.foldRank && (g.tabs.includes(VIEW) || rankOf(g, o) > 0) ? firstToFold(layout, o) : undefined;
    // The pane that gives way: the short one, unless it holds the screen you opened; then its neighbour.
    const giver = ranked ?? (g.tabs.includes(VIEW) ? adjacentGroup(layout.root, g.id) : g);
    if (!giver) break;
    const into = adjacentGroup(layout.root, giver.id);
    let next: WorkspaceLayout;
    if (ranked) {
      next = fold(layout, giver.active);
      actions.push({ kind: 'folded', surfaces: giver.tabs });
    } else if (into && !into.tabs.includes(VIEW)) {
      next = stackIntoNeighbour(layout, giver.active);
      actions.push({ kind: 'stacked', surfaces: giver.tabs, into: into.active });
    } else {
      next = fold(layout, giver.active);
      actions.push({ kind: 'folded', surfaces: giver.tabs });
    }
    if (next === layout) break;
    layout = next;
  }
  return { layout, actions };
}

/** One card in the bar: a pane folded by you, folded for room, or out of view while another is maximised. */
export interface Card {
  tabs: string[];
  active: string;
  why: 'folded' | 'room' | 'maximised' | 'minimised';
  /** For a pane you folded: its place in the layout's folded list (Unfold puts it back). */
  index?: number;
}

export interface DisplayInput {
  layout: WorkspaceLayout;
  box: Rect;
  gap: number;
  head: number;
  minOf: (surface: string) => Size;
  /** The side space's fold order (UX1a); see FitOptions. */
  foldRank?: (surface: string) => number;
  /** Surfaces not shown now (a closed side panel, the terminal while hidden, Focus mode). */
  hide?: (surface: string) => boolean;
  /** Small screens: the screen alone; everything else opens as a sheet. */
  narrow?: boolean;
  /** A popped-out window shows one surface alone. */
  solo?: string | null;
}

export interface Display {
  layout: WorkspaceLayout;
  placed: Placed;
  /** Panes draw a head (tabs and menu): more than one pane, or one pane with tabs. */
  heads: boolean;
  cards: Card[];
  actions: FitAction[];
  /** Surfaces placed in the layout but not drawn now (hidden, or behind a maximised pane). */
  offstage: string[];
  /** WS5a: the floating windows, back to front, with where each is drawn and whether it is suspended. */
  windows: PlacedWindow[];
}

const cardOf = (f: FoldedPane, why: Card['why'], index?: number): Card => ({
  tabs: f.tabs,
  active: f.active,
  why,
  ...(index !== undefined && { index }),
});

/** Everything the workspace draws, from the saved layout and the room there is. */
export function display(input: DisplayInput): Display {
  const hide = input.hide ?? (() => false);
  let base = input.layout;
  if (input.solo)
    base = {
      ...single(),
      root: { kind: 'group', id: 'g1', tabs: [input.solo], active: input.solo },
      focus: input.solo,
    };
  else if (input.narrow) base = { ...single(VIEW), folded: [] };
  // A popped-out window shows its one surface whatever the main window hides.
  const shown = input.solo ? base : prune(base, hide);
  const cards: Card[] = [];
  shown.folded.forEach((f, i) => {
    if (!f.tabs.every(hide)) cards.push(cardOf(f, 'folded', i));
  });
  let layout = shown;
  const offstage: string[] = [];
  if (shown.maximised) {
    const g = groupOf(shown.root, shown.maximised) as TabGroup;
    for (const other of groupsOf(shown.root))
      if (other.id !== g.id) {
        cards.push({ tabs: other.tabs, active: other.active, why: 'maximised' });
        offstage.push(...other.tabs);
      }
    // Not normalised: the screen may be behind the maximised pane, kept mounted (offstage), never taken down.
    layout = { ...shown, root: g, folded: [] };
  }
  const groups = groupsOf(layout.root);
  const heads = groups.length > 1 || (groups[0]?.tabs.length ?? 0) > 1 || !!shown.maximised;
  const o: FitOptions = {
    gap: input.gap,
    head: heads ? input.head : 0,
    minOf: input.minOf,
    ...(input.foldRank && { foldRank: input.foldRank }),
  };
  const fitted = fitToRoom(layout, input.box, o);
  const before = layout.folded.length;
  fitted.layout.folded.forEach((f, i) => {
    if (i >= before) cards.push(cardOf(f, 'room'));
  });
  for (const f of fitted.layout.folded) offstage.push(...f.tabs);
  // Windows float over the tiles. Small screens and a popped-out window have none: they show as tabs there.
  const windows =
    input.solo || input.narrow
      ? []
      : placeWindows(shown.windows, { room: input.box, head: input.head, minOf: input.minOf }, hide);
  for (const w of windows)
    if (w.state === 'minimised') cards.push({ tabs: [w.surface], active: w.surface, why: 'minimised' });
  return {
    layout: fitted.layout,
    placed: place(fitted.layout.root, input.box, input.gap),
    heads,
    cards,
    actions: fitted.actions,
    offstage,
    windows,
  };
}

/** The words for what the tiler did: "Stacked Sources as a tab: not enough room." */
export function describeFit(
  actions: readonly FitAction[],
  label: (surface: string) => string,
  /** Said after a fold, to say how to bring it back (the Cockpit passes it; the pure tests need not). */
  comeBack?: string,
): string {
  const parts = actions.map((a) => {
    const names = a.surfaces.map(label);
    const list =
      names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0];
    return a.kind === 'stacked'
      ? `Stacked ${list} as ${names.length > 1 ? 'tabs' : 'a tab'}`
      : `Folded ${list} into the bar`;
  });
  if (!parts.length) return '';
  const back = comeBack && actions.some((a) => a.kind === 'folded') ? ` ${comeBack}` : '';
  return `${parts.join('; ')}: not enough room.${back}`;
}

/** A key for a set of actions, so the same squeeze is said once, not on every frame of a resize. */
export const actionsKey = (actions: readonly FitAction[]): string =>
  actions.map((a) => `${a.kind}:${a.surfaces.join(',')}`).join('|');
