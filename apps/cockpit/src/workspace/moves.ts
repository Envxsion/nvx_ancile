/**
 * ------------------------------------------------------------------
 *  Title    |  The person's moves, with their words
 *  Ref      |  WS4
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One place for what a drop, a key or a menu item does
 *           |  to the layout, and the sentence a screen reader hears
 *           |  for it ("Sources moved to the left of the thread").
 *  How      |  Pure: each returns the next layout and its words; the
 *           |  caller hands both to `change`. The same move from the
 *           |  mouse, the keyboard or a menu says the same thing.
 * ------------------------------------------------------------------
 */

import type { DragTarget } from './store';
import {
  close,
  dock,
  fold,
  groupOf,
  move,
  moveGroup,
  type Side,
  split,
  stackIntoNeighbour,
  swap,
  toggleMaximise,
  unstack,
  type WorkspaceLayout,
} from './tree';

export interface Move {
  layout: WorkspaceLayout;
  words: string;
}

type Label = (surface: string) => string;

const PLACE: Record<Side, string> = {
  left: 'to the left of',
  right: 'to the right of',
  up: 'above',
  down: 'below',
};
const EDGE: Record<Side, string> = {
  left: 'the left',
  right: 'the right',
  up: 'the top',
  down: 'the bottom',
};

/** A drop: the dragged tab (or its whole pane) lands on `t`. */
export function land(l: WorkspaceLayout, surface: string, whole: boolean, t: DragTarget, label: Label): Move {
  const name = label(surface);
  switch (t.kind) {
    case 'split': {
      const side = t.side as Side;
      const target = t.target as string;
      const layout = whole ? moveGroup(l, surface, target, side) : move(l, surface, target, side);
      return { layout, words: `${name} moved ${PLACE[side]} ${label(target)}` };
    }
    case 'stack': {
      const target = t.target as string;
      const layout = whole ? moveGroup(l, surface, target, 'center') : move(l, surface, target, 'center');
      return { layout, words: `${name} stacked as a tab with ${label(target)}` };
    }
    case 'dock': {
      const side = t.side as Side;
      return {
        layout: dock(l, surface, side, side === 'down' || side === 'up' ? 0.32 : 0.28, whole),
        words: `${name} docked at ${EDGE[side]}`,
      };
    }
    default: {
      const g = groupOf(l.root, surface);
      const alone = !whole && g && g.tabs.length > 1 ? unstack(l, surface) : l;
      return { layout: fold(alone, surface), words: `${name} folded into the bar` };
    }
  }
}

/** Split `surface`'s pane: the tab moves out beside it, or (a pane of one tab) a new pane offers what to open. */
export function splitPane(
  l: WorkspaceLayout,
  surface: string,
  side: 'right' | 'down',
  pick: string,
  label: Label,
): Move {
  const g = groupOf(l.root, surface);
  if (g && g.tabs.length > 1) {
    const layout = unstack(l, g.active, side);
    return { layout, words: `${label(g.active)} split ${side === 'right' ? 'to the right' : 'below'}` };
  }
  return {
    layout: split(l, surface, side, pick, 0.5),
    words: `New pane ${side === 'right' ? 'to the right' : 'below'}`,
  };
}

/** Move a pane by key: it swaps with the pane on that side, or docks at that edge when there is none. */
export function shift(
  l: WorkspaceLayout,
  surface: string,
  side: Side,
  beside: string | undefined,
  label: Label,
): Move {
  if (beside)
    return {
      layout: swap(l, surface, beside),
      words: `${label(surface)} moved ${PLACE[side]} ${label(beside)}`,
    };
  return { layout: dock(l, surface, side), words: `${label(surface)} docked at ${EDGE[side]}` };
}

export function closeTab(l: WorkspaceLayout, surface: string, label: Label): Move {
  return { layout: close(l, surface), words: `${label(surface)} closed` };
}

export function stackPane(l: WorkspaceLayout, surface: string, label: Label): Move {
  return { layout: stackIntoNeighbour(l, surface), words: `${label(surface)} stacked as a tab` };
}

export function maximisePane(l: WorkspaceLayout, surface: string, label: Label): Move {
  const layout = toggleMaximise(l, surface);
  return { layout, words: layout.maximised ? `${label(surface)} maximised` : 'Every pane is back' };
}

export function foldPane(l: WorkspaceLayout, surface: string, label: Label): Move {
  return { layout: fold(l, surface), words: `${label(surface)} folded into the bar` };
}
