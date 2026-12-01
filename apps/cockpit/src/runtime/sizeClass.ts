/**
 * ------------------------------------------------------------------
 *  Title    |  Size classes
 *  Ref      |  UR1 · DESIGN §13.10 · docs/layout.md
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The one list of size classes that CSS, hooks and the
 *           |  tiler share, so a component sizes to its pane (a tile,
 *           |  a dock, a slide-over, the window), never the window.
 *  How      |  SIZE_CLASSES is the list, by the pane's content width
 *           |  in CSS pixels; HEIGHT_CLASSES the same by height. A
 *           |  pane is any element under `observePane` (or `usePane`):
 *           |  one ResizeObserver writes `data-size` and `data-height`
 *           |  on it, which CSS reads, and React hooks below read the
 *           |  same numbers. Container queries use the same widths
 *           |  (`sizeQuery`), on the container named `tile`.
 *           |  A component declares what gives way first as space
 *           |  runs out (GiveWay); `givenWay` answers what it shows
 *           |  at a class. UR3 makes that part of the contract.
 *  Note     |  The pane element itself should not be the scroller:
 *           |  a scrollbar that comes and goes changes its width and
 *           |  can flip a class back and forth. A class that flips
 *           |  back inside one frame is held (the flap guard).
 * ------------------------------------------------------------------
 */

import {
  createContext,
  createElement,
  type HTMLAttributes,
  type ReactNode,
  type RefObject,
  useContext,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
} from 'react';

/** Narrowest first. `min` is inclusive, in CSS pixels of the pane's content box. */
export const SIZE_CLASSES = [
  {
    name: 'folded',
    min: 0,
    what: 'Only the head shows; the tiler offers the pane as a tab or a bar card.',
  },
  {
    name: 'slim',
    min: 240,
    what: 'One column. Meta hides, labels become icons with a title, actions go into the "…" menu, side sheets open over the body.',
  },
  {
    name: 'narrow',
    min: 360,
    what: 'One column. Meta shows on hover or focus. Side sheets open over the body.',
  },
  {
    name: 'medium',
    min: 560,
    what: 'The usual form. A side sheet docks inside the pane at 280 to 320.',
  },
  {
    name: 'wide',
    min: 900,
    what: 'Two columns where the content has them. Reading text holds 60 to 80 characters.',
  },
  {
    name: 'vast',
    min: 1280,
    what: 'The calm centre: content holds its measure and the ground shows either side.',
  },
] as const;

export type SizeClass = (typeof SIZE_CLASSES)[number]['name'];
export const SIZE_NAMES: readonly SizeClass[] = SIZE_CLASSES.map((c) => c.name);

export const HEIGHT_CLASSES = [
  { name: 'short', min: 0, what: 'The head compresses to 32 px and the foot hides.' },
  { name: 'regular', min: 480, what: 'The usual form.' },
  { name: 'tall', min: 900, what: 'Lists show more rows; nothing else changes.' },
] as const;
export type HeightClass = (typeof HEIGHT_CLASSES)[number]['name'];

/** The container name every pane carries (the gallery's tile and WS4's tiles use it too). */
export const PANE_CONTAINER = 'tile';

export function sizeClassOf(width: number): SizeClass {
  let out: SizeClass = 'folded';
  for (const c of SIZE_CLASSES) if (width >= c.min) out = c.name;
  return out;
}

export function heightClassOf(height: number): HeightClass {
  let out: HeightClass = 'short';
  for (const c of HEIGHT_CLASSES) if (height >= c.min) out = c.name;
  return out;
}

const rank = (c: SizeClass) => SIZE_NAMES.indexOf(c);

/** `a` is `b` or wider. */
export const atLeast = (a: SizeClass, b: SizeClass): boolean => rank(a) >= rank(b);
/** `a` is narrower than `b`. */
export const below = (a: SizeClass, b: SizeClass): boolean => rank(a) < rank(b);

/** The class's width range, for docs and the gallery: `[min, max]`, max `Infinity` for vast. */
export function rangeOf(c: SizeClass): readonly [number, number] {
  const i = rank(c);
  const next = SIZE_CLASSES[i + 1];
  return [SIZE_CLASSES[i]?.min ?? 0, next ? next.min - 1 : Number.POSITIVE_INFINITY];
}

/**
 * The container query that is true at `c` and wider, for CSS written in JS or checked in a test:
 * `@container tile ${sizeQuery('medium')}`.
 */
export function sizeQuery(c: SizeClass): string {
  return `(min-width: ${rangeOf(c)[0]}px)`;
}

// ---- What gives way first ---------------------------------------------------

/** What happens to a part as its pane narrows. */
export type GiveWayForm =
  /** Shown only on hover or focus (meta). */
  | 'hover'
  /** A label becomes its icon, with the label as its title. */
  | 'icon'
  /** Moves into the pane's "…" menu (actions). */
  | 'menu'
  /** Opens over the body instead of docking beside it (side sheets). */
  | 'over'
  /** Hidden; the information is still one step away somewhere else. */
  | 'hide';

export interface GiveWayStep {
  /** The component's own name for the part: 'meta', 'labels', 'actions', 'sheet'. */
  part: string;
  form: GiveWayForm;
  /** The part takes this form when the pane is narrower than this class. */
  below: SizeClass;
}

/**
 * What a component declares about its size (UR3 puts this in the design contract).
 * `giveWay` is in the order things give way as space runs out: a later step never gives way in a wider pane
 * than an earlier one. `keep` lists what never gives way (the primary content and the way out).
 */
export interface SizeDecl {
  /** The smallest pane it promises to work in, [width, height]. */
  min: readonly [number, number];
  /** The size it is happiest at, for the tiler. */
  ideal?: readonly [number, number];
  giveWay: readonly GiveWayStep[];
  keep: readonly string[];
}

/** The direction's usual order (layout integrity): meta, then labels into icons, then actions into a menu. */
export const DEFAULT_GIVE_WAY: readonly GiveWayStep[] = [
  { part: 'meta', form: 'hover', below: 'medium' },
  { part: 'sheet', form: 'over', below: 'medium' },
  { part: 'meta', form: 'hide', below: 'narrow' },
  { part: 'labels', form: 'icon', below: 'narrow' },
  { part: 'actions', form: 'menu', below: 'narrow' },
];

/** Problems with a declaration, in words; empty when it is sound. */
export function checkSizeDecl(d: SizeDecl): string[] {
  const out: string[] = [];
  let widest = Number.POSITIVE_INFINITY;
  for (const s of d.giveWay) {
    const r = rank(s.below);
    if (r < 0) out.push(`"${s.part}" gives way below "${s.below}", which is not a size class.`);
    else if (r > widest)
      out.push(
        `"${s.part}" gives way below ${s.below}, wider than a step before it: list what gives way first, first.`,
      );
    else widest = r;
    if (d.keep.includes(s.part)) out.push(`"${s.part}" is kept, so it cannot give way.`);
  }
  if (d.min[0] < 0 || d.min[1] < 0) out.push('The minimum size is negative.');
  if (d.ideal && (d.ideal[0] < d.min[0] || d.ideal[1] < d.min[1]))
    out.push('The ideal size is smaller than the minimum.');
  return out;
}

/** Each part's form at this class: the last step that applies wins (hover, then hide). Absent: shown in full. */
export function givenWay(d: Pick<SizeDecl, 'giveWay'>, at: SizeClass): ReadonlyMap<string, GiveWayForm> {
  const out = new Map<string, GiveWayForm>();
  for (const s of d.giveWay) if (below(at, s.below)) out.set(s.part, s.form);
  return out;
}

// ---- The observer -----------------------------------------------------------

export interface PaneSize {
  width: number;
  height: number;
  size: SizeClass;
  heightClass: HeightClass;
}

/** No pane around: the window is the pane (a story, a test, a screen not yet in a tile). */
export function windowPaneSize(): PaneSize {
  const w = typeof window === 'undefined' ? 1024 : window.innerWidth;
  const h = typeof window === 'undefined' ? 768 : window.innerHeight;
  return { width: w, height: h, size: sizeClassOf(w), heightClass: heightClassOf(h) };
}

type Listener = (s: PaneSize) => void;

/**
 * Watch an element's size: call `onChange` when a class changes and, for a pane (`write`), put `data-pane`,
 * `data-size` and `data-height` on it. Classes change in a frame of their own, so a change that causes a resize
 * does not loop; a class that would flip straight back (A, B, A inside 100 ms) holds the narrower one, and is
 * looked at again a quarter of a second later, so a quick wiggle of a splitter never leaves a stale class.
 * Returns a cleanup.
 */
export function observePane(el: HTMLElement, onChange?: Listener, { write = true } = {}): () => void {
  let last: PaneSize | null = null;
  let flips: { at: number; size: SizeClass }[] = [];
  let frame = 0;
  let again: ReturnType<typeof setTimeout> | undefined;
  /** The last size seen (the content box, as container queries measure it, once the observer has spoken). */
  const box = { w: 0, h: 0 };
  const apply = (w: number, h: number) => {
    box.w = w;
    box.h = h;
    let size = sizeClassOf(w);
    const heightClass = heightClassOf(h);
    const now = typeof performance === 'undefined' ? Date.now() : performance.now();
    if (last && size !== last.size) {
      flips = [...flips.filter((f) => now - f.at < 100), { at: now, size }];
      const prev = flips[flips.length - 3];
      // A, B, A in a blink: a scrollbar or a wrap is chasing the width. Keep the narrower and stop.
      if (prev && prev.size === size) {
        size = below(size, last.size) ? size : last.size;
        clearTimeout(again);
        again = setTimeout(() => {
          flips = [];
          apply(box.w, box.h);
        }, 250);
      }
    }
    const next = { width: w, height: h, size, heightClass };
    if (write) {
      if (el.dataset.pane === undefined) el.dataset.pane = '';
      if (el.dataset.size !== size) el.dataset.size = size;
      if (el.dataset.height !== heightClass) el.dataset.height = heightClass;
    }
    const changed = !last || last.size !== size || last.heightClass !== heightClass;
    last = next;
    if (changed) onChange?.(next);
  };
  // A first answer before the first frame; the observer's first report (the content box) follows at once.
  const rect = el.getBoundingClientRect();
  apply(rect.width, rect.height);
  if (typeof ResizeObserver === 'undefined') return () => undefined;
  const ro = new ResizeObserver((entries) => {
    const seen = entries[entries.length - 1]?.contentRect;
    if (!seen) return;
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => apply(seen.width, seen.height));
  });
  ro.observe(el);
  return () => {
    cancelAnimationFrame(frame);
    clearTimeout(again);
    ro.disconnect();
  };
}

// ---- Hooks ------------------------------------------------------------------

const PaneContext = createContext<PaneSize | null>(null);

/** The size of the element `ref` points at, kept up to date. For a component that measures its own box; writes nothing on it. */
export function useSizeClass(ref: RefObject<HTMLElement | null>): PaneSize {
  const [s, set] = useState<PaneSize>(() => windowPaneSize());
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    return observePane(el, set, { write: false });
  }, [ref]);
  return s;
}

/**
 * The same for an element held in state, one that mounts late (after a loading screen) and so is not in a ref when
 * the first effect runs. Until it is there, and in a test with no layout, the window's size answers.
 */
export function useSizeClassOf(el: HTMLElement | null): PaneSize {
  const [s, set] = useState<PaneSize>(() => windowPaneSize());
  useLayoutEffect(() => (el ? observePane(el, set, { write: false }) : undefined), [el]);
  return s;
}

/**
 * A pane: an element that is a size container (`container: tile / inline-size`), carries `data-pane`,
 * `data-size` and `data-height`, and tells everything inside it its size through `usePaneSize`.
 */
export function Pane({
  as = 'div',
  className,
  children,
  ...rest
}: {
  as?: 'div' | 'section' | 'aside' | 'main';
  children?: ReactNode;
} & HTMLAttributes<HTMLElement>) {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const [s, set] = useState<PaneSize | null>(null);
  useLayoutEffect(() => (el ? observePane(el, set) : undefined), [el]);
  return createElement(
    as,
    { ...rest, ref: setEl, className: className ? `pane ${className}` : 'pane', 'data-pane': '' },
    createElement(PaneContext.Provider, { value: s }, children),
  );
}

const subscribeWindow = (notify: () => void) => {
  if (typeof window === 'undefined') return () => undefined;
  window.addEventListener('resize', notify);
  return () => window.removeEventListener('resize', notify);
};
let windowSnap = windowPaneSize();
const readWindow = () => {
  const next = windowPaneSize();
  if (next.width !== windowSnap.width || next.height !== windowSnap.height) windowSnap = next;
  return windowSnap;
};

/** The nearest pane's size; the window's when there is none. */
export function usePaneSize(): PaneSize {
  const pane = useContext(PaneContext);
  const win = useSyncExternalStore(subscribeWindow, readWindow, readWindow);
  return pane ?? win;
}

/**
 * The shell's own breakpoints. The rail, the drawer and the bars are the window's chrome, not content in a pane,
 * so they alone answer to the window; shell.css uses the same numbers (test/sizeClass.test.ts keeps them equal).
 * TODO(phase-6): WS1 moves the drawer into a dock and UX1 the rail; then these become size classes of the window.
 */
export const SHELL_BREAKS = { railOverlay: 820, drawerSheet: 1100 } as const;

/** True while the window is `px` wide or narrower: for the shell's chrome only (SHELL_BREAKS), never for content. */
export function useWindowBelow(px: (typeof SHELL_BREAKS)[keyof typeof SHELL_BREAKS]): boolean {
  const query = `(max-width: ${px}px)`;
  return useSyncExternalStore(
    (notify) => {
      if (typeof window === 'undefined' || !window.matchMedia) return () => undefined;
      const mq = window.matchMedia(query);
      mq.addEventListener('change', notify);
      return () => mq.removeEventListener('change', notify);
    },
    () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(query).matches : false),
    () => false,
  );
}

// ---- Display classes (UX1a) -----------------------------------------------------

/**
 * What the window has room for, narrowest first: the same idea as the pane classes above, for the whole
 * window, so the workspace knows when the room beside the thread is worth using. `min` is the window's
 * width in CSS pixels, inclusive; browser zoom counts (200% on a 1920 screen is a laptop). Each names the
 * pane class a full-width pane has there, so there is still one list of pane classes.
 */
export const DISPLAY_CLASSES = [
  { name: 'laptop', min: 0, pane: 'wide', what: 'The thread and the side panel. Side panes fold first.' },
  { name: 'desktop', min: 1600, pane: 'vast', what: 'The thread and room for one or two panes beside it.' },
  { name: 'wide', min: 2200, pane: 'vast', what: 'The thread and room for two or three panes beside it.' },
  {
    name: 'ultrawide',
    min: 3000,
    pane: 'vast',
    what: 'The thread in the middle, with room for panes on either side.',
  },
] as const satisfies readonly { name: string; min: number; pane: SizeClass; what: string }[];

export type DisplayClass = (typeof DISPLAY_CLASSES)[number]['name'];
export const DISPLAY_NAMES: readonly DisplayClass[] = DISPLAY_CLASSES.map((c) => c.name);

export function displayClassOf(windowWidth: number): DisplayClass {
  let out: DisplayClass = 'laptop';
  for (const c of DISPLAY_CLASSES) if (windowWidth >= c.min) out = c.name;
  return out;
}

const subscribeResize = (notify: () => void) => {
  if (typeof window === 'undefined') return () => undefined;
  window.addEventListener('resize', notify);
  return () => window.removeEventListener('resize', notify);
};

/** The window's display class, live. */
export function useDisplayClass(): DisplayClass {
  const width = useSyncExternalStore(
    subscribeResize,
    () => (typeof window !== 'undefined' ? window.innerWidth : 1280),
    () => 1280,
  );
  return displayClassOf(width);
}

/** The parts of a declaration as they are drawn in the nearest pane now. */
export function useGiveWay(d: Pick<SizeDecl, 'giveWay'>): ReadonlyMap<string, GiveWayForm> {
  return givenWay(d, usePaneSize().size);
}
