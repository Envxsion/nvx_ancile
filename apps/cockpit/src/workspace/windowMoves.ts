/**
 * ------------------------------------------------------------------
 *  Title    |  The moves of a window, with their words
 *  Ref      |  WS5a ( items 1, 4, 5) · moves.ts (the tiler's)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Float a pane into a window, tile a window back,
 *           |  minimise, maximise and restore, snap, and step: each
 *           |  returns the next layout and the sentence a screen
 *           |  reader hears, the same from the mouse, a key or a menu.
 *  How      |  Pure. These need the tree (to take a surface out of its
 *           |  pane, or put it back), so they sit beside windows.ts,
 *           |  which the tree itself imports and so cannot import it.
 *           |  A window never floats the screen (`view`).
 * ------------------------------------------------------------------
 */

import { MAX_WINDOWS } from '@nvx/contracts/workspace';
import type { Rect } from './geometry';
import type { Move } from './moves';
import { SNAP_WORDS, type Snap } from './snap';
import { has, normalise, open, VIEW, type WorkspaceLayout, without } from './tree';
import {
  addWindow,
  CASCADE,
  cascadeRect,
  drop,
  isWindow,
  lastMinimised,
  minimise,
  nudge,
  restoreWindow,
  setRect,
  show,
  toggleMaximiseWindow,
  type WindowEnv,
  windowOf,
} from './windows';

type Label = (surface: string) => string;

/** Can this surface float: it is in a pane or the bar, it is not the screen, not one already, and there is room in the list. */
export const canFloat = (l: WorkspaceLayout, surface: string): boolean =>
  surface !== VIEW && !isWindow(l, surface) && has(l, surface) && l.windows.length < MAX_WINDOWS;

/**
 * Take `surface` out of its pane (or the bar) into a window. It starts where its pane was, lifted a step
 * down and right so the lift can be seen; with no pane to come from it opens cascaded.
 */
export function floatPane(
  l: WorkspaceLayout,
  surface: string,
  from: Rect | null,
  env: WindowEnv,
  label: Label,
): Move {
  // At the most there are twelve: a thirteenth would be dropped by the rules, so say so and leave the pane be.
  if (surface !== VIEW && !isWindow(l, surface) && has(l, surface) && l.windows.length >= MAX_WINDOWS)
    return { layout: l, words: `${MAX_WINDOWS} windows are open. Close one to float another.` };
  if (!canFloat(l, surface)) return { layout: l, words: '' };
  const root = without(l.root, surface);
  if (!root) return { layout: l, words: '' };
  const folded = l.folded
    .map((f) => ({ ...f, tabs: f.tabs.filter((t) => t !== surface) }))
    .filter((f) => f.tabs.length);
  // A pane lifts off a step down and right, at most four fifths of the room, so a full-height pane comes out as
  // a window with room to move rather than one that fills the workspace.
  const at = from
    ? {
        x: from.x + CASCADE,
        y: from.y + CASCADE,
        w: Math.min(from.w, Math.round(env.room.w * 0.8)),
        h: Math.min(from.h, Math.round(env.room.h * 0.8)),
      }
    : cascadeRect(l, surface, env);
  const layout = normalise(addWindow({ ...l, root, folded }, surface, at, env));
  return { layout, words: `${label(surface)} is now a window` };
}

/** A window back into the tiles, where `open` puts a surface of its kind. */
export function tileBack(l: WorkspaceLayout, surface: string, label: Label): Move {
  if (!isWindow(l, surface)) return { layout: l, words: '' };
  return { layout: open(drop(l, surface), surface), words: `${label(surface)} is back in the tiles` };
}

/** Float a pane, or tile it back when it is a window (one key does both). */
export function toggleFloat(
  l: WorkspaceLayout,
  surface: string,
  from: Rect | null,
  env: WindowEnv,
  label: Label,
): Move {
  return isWindow(l, surface) ? tileBack(l, surface, label) : floatPane(l, surface, from, env, label);
}

export function minimiseWindow(l: WorkspaceLayout, surface: string, label: Label): Move {
  const layout = minimise(l, surface);
  return { layout, words: layout === l ? '' : `${label(surface)} minimised to the bar` };
}

export function maximiseWindow(l: WorkspaceLayout, surface: string, label: Label): Move {
  const layout = toggleMaximiseWindow(l, surface);
  if (layout === l) return { layout, words: '' };
  return {
    layout,
    words:
      windowOf(layout, surface)?.state === 'maximised'
        ? `${label(surface)} maximised`
        : `${label(surface)} restored`,
  };
}

/** A window out of the bar (or back from maximised), to the front. */
export function restoreOne(l: WorkspaceLayout, surface: string, label: Label): Move {
  const was = windowOf(l, surface)?.state;
  const layout = was === 'minimised' ? show(l, surface) : restoreWindow(l, surface);
  return { layout, words: layout === l ? '' : `${label(surface)} is back` };
}

/** Bring the window last put in the bar back. */
export function restoreLast(l: WorkspaceLayout, label: Label): Move {
  const w = lastMinimised(l);
  return w ? restoreOne(l, w.surface, label) : { layout: l, words: '' };
}

export function snapWindow(
  l: WorkspaceLayout,
  surface: string,
  snap: Snap,
  env: WindowEnv,
  label: Label,
): Move {
  const layout = setRect(l, surface, snap.rect, env);
  return { layout, words: layout === l ? '' : `${label(surface)} snapped to ${SNAP_WORDS[snap.shape]}` };
}

export function stepWindow(
  l: WorkspaceLayout,
  surface: string,
  d: { dx?: number; dy?: number; dw?: number; dh?: number },
  env: WindowEnv,
  label: Label,
): Move {
  const layout = nudge(l, surface, d, env);
  const words =
    d.dw || d.dh
      ? `${label(surface)} ${(d.dw ?? 0) + (d.dh ?? 0) > 0 ? 'larger' : 'smaller'}`
      : `${label(surface)} moved ${d.dx ? (d.dx < 0 ? 'left' : 'right') : d.dy && d.dy < 0 ? 'up' : 'down'}`;
  return { layout, words: layout === l ? '' : words };
}
