/**
 * ------------------------------------------------------------------
 *  Title    |  Rows drawn when they come near
 *  Ref      |  ROADMAP P3
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A long thread costs only what is near the screen, in
 *           |  time and in memory. A message far from the viewport is
 *           |  its plain text (so the page's own find still finds it);
 *           |  within a couple of screens it is the full message
 *           |  (markdown, highlighted code, tool steps); and once it
 *           |  is several screens away again it goes back to its text,
 *           |  held at the height it measured, so nothing shifts and
 *           |  a read-through of 1,000 messages never holds more than a
 *           |  few dozen drawn.
 *  How      |  Two IntersectionObservers per thread scroller
 *           |  (LazyRoot): one with a small margin that says "draw
 *           |  this", one with a wide margin that says "this has gone
 *           |  far" (the gap between them stops a row near the edge
 *           |  from flapping). The row is the <li>, so it can measure
 *           |  itself. Rows marked eager (the last few, a streaming
 *           |  answer, one waiting on an approval, the selected one,
 *           |  the one jumped to) are always drawn, and a row holding
 *           |  keyboard focus is never taken down under it. Without
 *           |  IntersectionObserver everything is drawn.
 * ------------------------------------------------------------------
 */

import {
  createContext,
  memo,
  type ReactNode,
  type RefObject,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { partsText } from '../lib/mappers';
import type { MessageView } from '../lib/types';
import { estimateRowHeight, recalledHeight, rememberHeight } from './rowHeight';

/** The column's width before it has been measured: a reading column beside a pane. */
const DEFAULT_COLUMN_PX = 700;

/** How far outside the viewport a row is drawn in full ahead of time. */
export const LAZY_MARGIN = '1600px 0px';
/** How far away a drawn row has to be before it goes back to its text (more than LAZY_MARGIN). */
export const KEEP_MARGIN = '5000px 0px';

interface Handlers {
  near: () => void;
  far: () => void;
}
type Watch = (el: Element, h: Handlers) => () => void;
const LazyContext = createContext<Watch | null>(null);
/** How wide the column of rows is, in px (0 until measured): what an unmeasured row's height is guessed from. */
const ColumnContext = createContext(0);

/** Two observers for all rows in `scroller`: one says a row came near, one that it went far. */
export function LazyRoot({
  scroller,
  children,
}: {
  scroller: RefObject<HTMLElement | null>;
  children: ReactNode;
}) {
  const [watch, setWatch] = useState<Watch | null>(null);
  const [column, setColumn] = useState(0);
  useLayoutEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    const rows = new Map<Element, Handlers>();
    const root = scroller.current;
    // The rows' own sizes, read where the browser has just laid them out (a resize observer reports after layout,
    // so reading here costs nothing): what a drawn row measures is kept, and the column's width is learnt.
    const sizes =
      typeof ResizeObserver === 'undefined'
        ? null
        : new ResizeObserver((entries) => {
            for (const e of entries) {
              const el = e.target as HTMLElement;
              const width = el.parentElement?.clientWidth ?? 0;
              if (width) setColumn((was) => (Math.abs(was - width) < 12 ? was : width));
              // A row that is only its words, or a box the browser is skipping, measures a guess, not itself.
              if (!el.dataset.mid || el.querySelector(':scope > [data-lazy]')) continue;
              if (
                typeof el.checkVisibility === 'function' &&
                !el.checkVisibility({ contentVisibilityAuto: true })
              )
                continue;
              rememberHeight(el.dataset.mid, width, e.borderBoxSize?.[0]?.blockSize ?? el.offsetHeight);
            }
          });
    const nearIo = new IntersectionObserver(
      (entries) => {
        for (const e of entries) if (e.isIntersecting) rows.get(e.target)?.near();
      },
      { root, rootMargin: LAZY_MARGIN },
    );
    const keepIo = new IntersectionObserver(
      (entries) => {
        for (const e of entries) if (!e.isIntersecting) rows.get(e.target)?.far();
      },
      { root, rootMargin: KEEP_MARGIN },
    );
    setWatch(() => (el: Element, h: Handlers) => {
      rows.set(el, h);
      nearIo.observe(el);
      keepIo.observe(el);
      sizes?.observe(el);
      return () => {
        rows.delete(el);
        nearIo.unobserve(el);
        keepIo.unobserve(el);
        sizes?.unobserve(el);
      };
    });
    return () => {
      nearIo.disconnect();
      keepIo.disconnect();
      sizes?.disconnect();
    };
  }, [scroller]);
  return (
    <LazyContext.Provider value={watch}>
      <ColumnContext.Provider value={column}>{children}</ColumnContext.Provider>
    </LazyContext.Provider>
  );
}

/** What a row shows before it is drawn: its words, at reading measure. Long enough for find to reach. */
export function placeholderText(m: MessageView, max = 8_000): string {
  const text = m.parts?.length
    ? partsText(m.parts)
    : m.blocks
        .map((b) =>
          b.kind === 'h'
            ? b.text
            : b.kind === 'ul'
              ? b.items.map((i) => i.map((s) => s.text).join('')).join('\n')
              : b.spans.map((s) => s.text).join(''),
        )
        .join('\n');
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

export const LazyRow = memo(function LazyRow({
  m,
  eager,
  children,
}: {
  m: MessageView;
  eager: boolean;
  /** The full row; only called while the row is drawn. */
  children: () => ReactNode;
}) {
  const watch = useContext(LazyContext);
  const column = useContext(ColumnContext);
  const [near, setNear] = useState(false);
  // The row's height when it was last drawn, kept while it is only its words.
  const [held, setHeld] = useState<number | null>(null);
  // What it will measure, until it has: what it measured when it was last drawn (this session, in a column of this
  // width), else a guess from its own words. Never the browser's 180 px or the height of its raw text.
  const width = column || DEFAULT_COLUMN_PX;
  const guess = useMemo(() => recalledHeight(m.id, width) ?? estimateRowHeight(m, width), [m, width]);
  const height = held || guess;
  const ref = useRef<HTMLLIElement>(null);
  // Without IntersectionObserver at all, draw in full, as before. With it, a
  // row waits for the observer rather than drawing everything on first paint.
  const drawn = eager || near || typeof IntersectionObserver === 'undefined';
  const isDrawn = useRef(drawn);
  isDrawn.current = drawn;
  // A row that was drawn for being eager stays drawn when it stops being eager (it is on
  // screen); the far observer decides when it goes back to its words.
  useEffect(() => {
    if (eager) setNear(true);
  }, [eager]);
  useEffect(() => {
    const li = ref.current;
    if (eager || !watch || !li) return;
    return watch(li, {
      near: () => setNear(true),
      far: () => {
        // Words already: nothing to take down. Focus inside: never take a row from under the keyboard.
        if (!isDrawn.current || li.contains(document.activeElement)) return;
        setHeld(recalledHeight(m.id, li.parentElement?.clientWidth || DEFAULT_COLUMN_PX) ?? li.offsetHeight);
        setNear(false);
      },
    });
  }, [eager, watch, m.id]);
  const text = useMemo(() => (drawn ? '' : placeholderText(m)), [drawn, m]);
  return (
    // The browser skips a row that is off screen at the size it was last drawn at, and before it was ever drawn
    // at this one (thread.css gives it 180 px otherwise), so what is reserved is the same whether it is drawn or not.
    <li ref={ref} data-mid={m.id} style={{ containIntrinsicSize: `auto ${height}px` }}>
      {drawn ? (
        children()
      ) : (
        <div
          className="msg-lazy"
          data-role={m.role}
          data-lazy
          style={{ height, maxHeight: 'none', boxSizing: 'border-box' }}
        >
          {text}
        </div>
      )}
    </li>
  );
});
