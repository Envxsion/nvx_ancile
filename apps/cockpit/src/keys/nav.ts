/**
 * ------------------------------------------------------------------
 *  Title    |  What the navigation keys do
 *  Ref      |  KB1 (Free part; spec SB4) · DESIGN.md §13.2
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Which item is "pinned 3" (Ctrl+3), which places still
 *           |  exist for the switcher, and which part of the window F6
 *           |  moves to next.
 *  How      |  Pure functions over the lists the sidebar already holds,
 *           |  and a few that touch the page (focus). Pinned items are
 *           |  the pinned threads first, then the pinned notebooks,
 *           |  each in the order the sidebar lists them, so a number
 *           |  does not change when something needs you and floats to
 *           |  the top. Archived ones are left out.
 *  Note     |  Loads on the first key press (keys/useKeyboardNav.ts
 *           |  imports it when a key is used), not in the first
 *           |  download.
 * ------------------------------------------------------------------
 */

import type { NotebookView, ThreadSummary } from '../lib/types';
import { notify } from '../state/notify';
import { type Place, placeOfPath, readRecent, visited, writeRecent } from './places';

export const samePlace = (a: Place, b: Place): boolean => a.kind === b.kind && a.id === b.id;

/** What a navigation key needs from the window: the lists pins are read from, and the router's navigate. */
export interface NavContext {
  threads: readonly ThreadSummary[] | undefined;
  notebooks: readonly NotebookView[] | undefined;
  navigate: (to: { to: string; params: Record<string, string> }) => unknown;
}

/** Note the thread or notebook you have arrived at, at the front of the recent list the switcher shows. */
export function record(pathname: string): void {
  const here = placeOfPath(pathname);
  if (here) writeRecent(visited(readRecent(), here));
}

/** Do what a navigation key does: open a pinned item, or move focus round the window. */
export function run(binding: string, ctx: NavContext): void {
  const pin = /^pinned\.open(\d)$/.exec(binding)?.[1];
  if (pin) {
    const place = pinnedPlaces(ctx.threads ?? [], ctx.notebooks ?? [])[Number(pin) - 1];
    if (!place)
      return void notify({
        level: 'info',
        title: `Nothing is pinned as number ${pin}`,
        body: 'Pin a thread or notebook and it takes the next number.',
      });
    return void (place.kind === 'thread'
      ? ctx.navigate({ to: '/t/$threadId', params: { threadId: place.id } })
      : ctx.navigate({ to: '/n/$notebookId', params: { notebookId: place.id } }));
  }
  const next = nextRegion(
    presentRegions(),
    regionOf(document.activeElement),
    binding === 'focus.prev' ? -1 : 1,
  );
  if (next) focusRegion(next);
}

/** Pinned items in key order: pinned threads, then pinned notebooks. */
export function pinnedPlaces(
  threads: readonly Pick<ThreadSummary, 'id' | 'pinned' | 'archived'>[],
  notebooks: readonly Pick<NotebookView, 'id' | 'pinned' | 'archived'>[],
): Place[] {
  return [
    ...threads.filter((t) => t.pinned && !t.archived).map((t): Place => ({ kind: 'thread', id: t.id })),
    ...notebooks.filter((n) => n.pinned && !n.archived).map((n): Place => ({ kind: 'notebook', id: n.id })),
  ];
}

/** The recent places that still exist, most recent first. `known` absent: nothing is judged gone yet. */
export function stillThere(
  list: readonly Place[],
  known: { threads?: ReadonlySet<string> | undefined; notebooks?: ReadonlySet<string> | undefined },
): Place[] {
  return list.filter((p) =>
    p.kind === 'thread'
      ? known.threads
        ? known.threads.has(p.id)
        : true
      : known.notebooks
        ? known.notebooks.has(p.id)
        : true,
  );
}

/* ---- the parts of the window F6 moves between ---------------------------------------------------- */

export const REGIONS = [
  { id: 'rail', selector: 'nav.rail', name: 'Sidebar' },
  { id: 'main', selector: '#main', name: 'Conversation' },
  { id: 'drawer', selector: 'aside.drawer', name: 'Side panel' },
  { id: 'status', selector: 'footer.statusbar', name: 'Status bar' },
] as const;
export type RegionId = (typeof REGIONS)[number]['id'];

/** The region after (or before) `current` among those on screen, wrapping round. Null current starts at the first. */
export function nextRegion(
  present: readonly RegionId[],
  current: RegionId | null,
  dir: 1 | -1,
): RegionId | null {
  if (!present.length) return null;
  const at = current ? present.indexOf(current) : -1;
  if (at < 0) return (dir === 1 ? present[0] : present[present.length - 1]) ?? null;
  return present[(at + dir + present.length) % present.length] ?? null;
}

/** Which region holds this element, or null. */
export function regionOf(el: Element | null, root: ParentNode = document): RegionId | null {
  if (!el) return null;
  for (const r of REGIONS) {
    const box = root.querySelector(r.selector);
    if (box?.contains(el)) return r.id;
  }
  return null;
}

/** Move focus to a region: its container, which takes focus without being a tab stop. */
export function focusRegion(id: RegionId, root: ParentNode = document): HTMLElement | null {
  const r = REGIONS.find((x) => x.id === id);
  const el = r ? root.querySelector<HTMLElement>(r.selector) : null;
  if (!el) return null;
  if (!el.hasAttribute('tabindex')) el.setAttribute('tabindex', '-1');
  el.focus({ preventScroll: false });
  return el;
}

/** The regions on screen now, in cycle order. */
export function presentRegions(root: ParentNode = document): RegionId[] {
  return REGIONS.filter((r) => {
    const el = root.querySelector<HTMLElement>(r.selector);
    if (!el) return false;
    // A hidden or collapsed region is not a stop (a closed sidebar, a drawer that is not open).
    if (el.closest('[hidden], [inert]')) return false;
    if (el.getAttribute('data-open') === 'false') return false;
    const box = el.getBoundingClientRect();
    return box.width > 0 && box.height > 0;
  }).map((r) => r.id);
}
