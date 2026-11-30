/**
 * ------------------------------------------------------------------
 *  Title    |  Places you can jump to by key
 *  Ref      |  KB1 (Free part; spec SB4) · DESIGN.md §13.2
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The short most-recent list the Ctrl+Tab switcher shows:
 *           |  a place is a thread or a notebook, and every one you
 *           |  arrive at goes to the front.
 *  How      |  A few pure functions and a list of twenty kept in this
 *           |  browser. This file is in the first download, so it is
 *           |  small; what the keys do with pins and regions is in
 *           |  keys/nav.ts, which loads on the first key press.
 *  Note     |  Nothing here reads a title for a window or a log; the
 *           |  switcher draws titles on screen only, as the sidebar
 *           |  does.
 * ------------------------------------------------------------------
 */

export interface Place {
  kind: 'thread' | 'notebook';
  id: string;
}

/** The place a path is, or null for a page that is not a thread or a notebook. */
export function placeOfPath(pathname: string): Place | null {
  const m = /^\/(t|n)\/([^/?#]+)/.exec(pathname);
  return m?.[2] ? { kind: m[1] === 't' ? 'thread' : 'notebook', id: decodeURIComponent(m[2]) } : null;
}

/** The recent list after visiting `place`: it moves to the front, once, and the list holds twenty. */
export function visited(list: readonly Place[], place: Place): Place[] {
  return [place, ...list.filter((p) => p.kind !== place.kind || p.id !== place.id)].slice(0, 20);
}

const KEY = 'nvx.ancile.recent-places';

/** The list kept in this browser. What it holds is checked where it is used (a place that is gone is dropped). */
export function readRecent(): Place[] {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown;
    return Array.isArray(raw) ? raw : [];
  } catch {
    return [];
  }
}

export function writeRecent(list: readonly Place[]): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    /* storage full or blocked: the list lives for this session */
  }
}
