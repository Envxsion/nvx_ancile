/**
 * ------------------------------------------------------------------
 *  Title    |  Building blocks: sketch parts, hover and focus
 *  Ref      |  roadmap DI1, GU3 (CMP1c)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Point at a part of a drawing, or reach its callout with
 *           |  the keyboard, and the part and its label come forward
 *           |  while the rest steps back. A tap or Enter keeps it so
 *           |  (a touch screen has no hover).
 *  How      |  A part is the shape itself, or its whole `group` when a
 *           |  shape of that group has a tag. The shapes carry
 *           |  `data-part`; the hook sets `is-hot` on the part's
 *           |  elements and `data-hot` on the picture ("tag" dims the
 *           |  others, "part" only lifts the one). It changes classes
 *           |  on elements React drew once, so a drawing of two
 *           |  hundred shapes does not draw again for a pointer move.
 *  Note     |  The drawing's own colours and motion stay in CSS
 *           |  (compose-sketch.css); nothing here moves anything.
 * ------------------------------------------------------------------
 */

import type { SketchShape } from '@nvx/contracts';
import {
  type FocusEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type RefObject,
  useCallback,
  useRef,
} from 'react';

/** The part a shape belongs to: its whole group when the group is tagged, else itself if it has a name; else none. */
export function partOf(
  sh: SketchShape,
  index: number,
  taggedGroups: ReadonlySet<string>,
): string | undefined {
  const group = typeof sh.group === 'string' ? sh.group : '';
  if (group && taggedGroups.has(group)) return `g:${group}`;
  if (typeof sh.tag === 'string' || typeof sh.label === 'string') return `s:${index}`;
  return undefined;
}

/** The groups that have a tagged shape in them. */
export function taggedGroupsOf(shapes: SketchShape[]): Set<string> {
  const out = new Set<string>();
  for (const sh of shapes)
    if (typeof sh.tag === 'string' && typeof sh.group === 'string' && sh.group) out.add(sh.group);
  return out;
}

const partEl = (t: EventTarget | null): HTMLElement | SVGElement | null =>
  t instanceof Element ? (t.closest('[data-part]') as HTMLElement | SVGElement | null) : null;

/** Event handlers for the drawing's svg: hover and focus bring a part forward, a tap or Enter keeps it. */
export function usePartFocus(svg: RefObject<SVGSVGElement | null>) {
  const hover = useRef<string | null>(null);
  const focus = useRef<string | null>(null);
  const pinned = useRef<string | null>(null);

  const show = useCallback(() => {
    const root = svg.current;
    if (!root) return;
    const part = hover.current ?? focus.current ?? pinned.current;
    let tagged = false;
    for (const el of root.querySelectorAll('[data-part]')) {
      const on = part !== null && el.getAttribute('data-part') === part;
      el.classList.toggle('is-hot', on);
      if (on && el.classList.contains('sk-tag')) tagged = true;
      if (el.classList.contains('sk-tag'))
        el.setAttribute(
          'aria-pressed',
          pinned.current !== null && el.getAttribute('data-part') === pinned.current ? 'true' : 'false',
        );
    }
    if (part) root.setAttribute('data-hot', tagged ? 'tag' : 'part');
    else root.removeAttribute('data-hot');
  }, [svg]);

  const toggle = (part: string) => {
    pinned.current = pinned.current === part ? null : part;
    show();
  };

  return {
    onPointerOver: (e: PointerEvent) => {
      if (e.pointerType === 'touch') return;
      hover.current = partEl(e.target)?.getAttribute('data-part') ?? null;
      show();
    },
    onPointerLeave: () => {
      hover.current = null;
      show();
    },
    onFocus: (e: FocusEvent) => {
      focus.current = partEl(e.target)?.getAttribute('data-part') ?? null;
      show();
    },
    onBlur: () => {
      focus.current = null;
      show();
    },
    onClick: (e: MouseEvent) => {
      const el = partEl(e.target);
      const part = el?.getAttribute('data-part');
      if (part && el?.classList.contains('sk-tag')) toggle(part);
    },
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const el = partEl(e.target);
      const part = el?.getAttribute('data-part');
      if (part && el?.classList.contains('sk-tag')) {
        e.preventDefault();
        toggle(part);
      }
    },
  };
}
