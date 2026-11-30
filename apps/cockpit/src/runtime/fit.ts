/**
 * ------------------------------------------------------------------
 *  Title    |  Morph to fit
 *  Ref      |  UR1 · DESIGN §13.10 · docs/layout.md
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Everything in a pane fits the pane: text, texture,
 *           |  light and motion, at any size the tiler makes.
 *  How      |  Text: narrow first (the width axis, down to 92 for
 *           |  body text and 85 for labels and headings), then wrap
 *           |  (two lines for labels, three for titles), then
 *           |  truncate with the full text as a title and in the
 *           |  accessibility tree. `planFit` is the rule over a
 *           |  measure; `useFitText` runs it on an element with the
 *           |  `fit` class (Aperture context.css).
 *           |  Texture, light and motion: PANE_SCALE per size class,
 *           |  the same numbers context.css sets on `[data-size]`
 *           |  as --pane-travel, --pane-time, --pane-contour and
 *           |  --pane-contact. Grain stays at device pixels.
 *  Note     |  Motion intents are D11's. Until they land, paneMotion
 *           |  takes the base spec as an argument (the typed seam).
 * ------------------------------------------------------------------
 */

import { type RefObject, useLayoutEffect } from 'react';
import type { SizeClass } from './sizeClass';

// ---- Text ---------------------------------------------------------------------

/** `title` covers headings and titles alike; `line` is one line only (a tab, a folded pane's head). */
export type FitKind = 'body' | 'label' | 'title' | 'line';

/** The narrowest width-axis value and the most lines, per kind of text. */
export const FIT_RULES: Readonly<Record<FitKind, { floor: number; lines: number }>> = {
  body: { floor: 92, lines: Number.POSITIVE_INFINITY },
  label: { floor: 85, lines: 2 },
  title: { floor: 85, lines: 3 },
  line: { floor: 85, lines: 1 },
};

/** The steps the width axis takes on the way down. */
const STEP = 4;

export interface FitPlan {
  /** The width-axis value to draw at. */
  wdth: number;
  /** How many lines it may take. */
  lines: number;
  /** What it took: 'fits' at the start, or the furthest step reached. */
  stage: 'fits' | 'narrowed' | 'wrapped' | 'truncated';
}

/**
 * The fit for one piece of text. `base` is the width it is set at (the person's width choice already in it);
 * `fits(wdth, lines)` says whether the text fits at that width in that many lines.
 */
export function planFit(
  kind: FitKind,
  base: number,
  fits: (wdth: number, lines: number) => boolean,
): FitPlan {
  const { floor, lines: most } = FIT_RULES[kind];
  if (fits(base, 1)) return { wdth: base, lines: 1, stage: 'fits' };
  // 1. Narrow, one line. Never wider than the person set it, never below the floor.
  for (let w = base - STEP; w > floor - STEP; w -= STEP) {
    const at = Math.max(w, floor);
    if (at >= base) break;
    if (fits(at, 1)) return { wdth: at, lines: 1, stage: 'narrowed' };
  }
  // 2. Wrap, at the width it was set at.
  const cap = Number.isFinite(most) ? most : 1_000;
  for (let n = 2; n <= cap; n++) if (fits(base, n)) return { wdth: base, lines: n, stage: 'wrapped' };
  // 3. Truncate at the most lines, with the full text as a title.
  return { wdth: base, lines: cap, stage: 'truncated' };
}

/** The width-axis value an element is drawn at now (from `font-variation-settings`), or 100. */
function wdthOf(el: HTMLElement): number {
  const m = /['"]wdth['"]\s+([\d.]+)/.exec(getComputedStyle(el).fontVariationSettings);
  return m ? Number(m[1]) : 100;
}

function narrowTo(el: HTMLElement, wdth: number, base: number): void {
  if (wdth === base) {
    el.style.removeProperty('--fit-wdth');
    delete el.dataset.fitNarrow;
  } else {
    el.style.setProperty('--fit-wdth', String(wdth));
    el.dataset.fitNarrow = '';
  }
}

/** Apply a plan to an element with the `fit` class. */
function applyPlan(el: HTMLElement, p: FitPlan, base: number, full: string): void {
  narrowTo(el, p.wdth, base);
  el.style.setProperty('--fit-lines', String(p.lines));
  el.dataset.fitLines = p.lines === 1 ? '1' : 'n';
  el.dataset.fit = p.stage;
  if (p.stage === 'truncated') el.title = full;
  else if (el.title === full) el.removeAttribute('title');
}

/** Fit an element's text now; returns the plan. */
export function fitElement(el: HTMLElement, kind: FitKind): FitPlan {
  narrowTo(el, 0, 0);
  el.dataset.fitLines = '1';
  el.style.setProperty('--fit-lines', '1');
  const base = wdthOf(el);
  const full = el.textContent ?? '';
  const lineHeight = Number.parseFloat(getComputedStyle(el).lineHeight) || 18;
  const fits = (wdth: number, lines: number) => {
    narrowTo(el, wdth, base);
    el.dataset.fitLines = lines === 1 ? '1' : 'n';
    el.style.setProperty('--fit-lines', lines === 1 ? '1' : 'none');
    return lines === 1 ? el.scrollWidth <= el.clientWidth + 0.5 : el.scrollHeight <= lineHeight * lines + 1;
  };
  const plan = planFit(kind, base, fits);
  applyPlan(el, plan, base, full);
  return plan;
}

/** Keep an element's text fitted as its pane changes. Put `className="fit"` on it. */
export function useFitText(ref: RefObject<HTMLElement | null>, kind: FitKind, text: string): void {
  // biome-ignore lint/correctness/useExhaustiveDependencies: new text is a new fit, though the effect reads it from the element
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    fitElement(el, kind);
    // The room the text has is its container's width: watch that, never the text itself, whose size is the
    // fit's own doing. Fit in the next frame, outside the observer's report, so the two never chase each other.
    const room = el.parentElement;
    if (!room || typeof ResizeObserver === 'undefined') return;
    let width = room.clientWidth;
    let frame = 0;
    const ro = new ResizeObserver(() => {
      if (room.clientWidth === width) return;
      width = room.clientWidth;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => fitElement(el, kind));
    });
    ro.observe(room);
    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
    };
  }, [ref, kind, text]);
}

// ---- Texture, light and motion -------------------------------------------------

export interface PaneScale {
  /** How far an arrival travels, px. */
  travel: number;
  /** Duration multiplier. */
  time: number;
  /** Contour line spacing, px. */
  contour: number;
  /** Contact shadow and rim multiplier. */
  contact: number;
}

/** Per size class. context.css sets the same numbers on `[data-size]` (a test keeps them equal). */
export const PANE_SCALE: Readonly<Record<SizeClass, PaneScale>> = {
  folded: { travel: 4, time: 0.85, contour: 48, contact: 0.6 },
  slim: { travel: 4, time: 0.85, contour: 48, contact: 0.7 },
  narrow: { travel: 6, time: 0.92, contour: 56, contact: 0.85 },
  medium: { travel: 8, time: 1, contour: 64, contact: 1 },
  wide: { travel: 12, time: 1.08, contour: 80, contact: 1.2 },
  vast: { travel: 16, time: 1.15, contour: 96, contact: 1.4 },
};

/** The direction's motion intents. D11 owns their numbers. */
export type MotionIntent =
  | 'respond'
  | 'arrive'
  | 'withdraw'
  | 'lift'
  | 'acknowledge'
  | 'think'
  | 'stream'
  | 'handoff'
  | 'transform'
  | 'alert';

export interface MotionSpec {
  /** Travel in px at the medium class; absent for intents that do not travel. */
  distance?: number;
  /** ms at the medium class. */
  duration: number;
}

/** Intents that cross space, and so scale their distance with the pane. */
const TRAVELS: ReadonlySet<MotionIntent> = new Set(['arrive', 'withdraw', 'handoff', 'transform', 'lift']);

/** A spec drawn for a medium pane, scaled to this pane. */
export function scaleMotion(spec: MotionSpec, cls: SizeClass): MotionSpec {
  const s = PANE_SCALE[cls];
  const k = s.travel / PANE_SCALE.medium.travel;
  return {
    ...(spec.distance !== undefined ? { distance: Math.round(spec.distance * k * 10) / 10 } : {}),
    duration: Math.round(spec.duration * s.time),
  };
}

/**
 * An intent's motion in a pane of this class. `base` gives the intent's medium-pane numbers.
 * TODO(phase-6): D11's intents land; read `base` from them and drop the argument.
 */
export function paneMotion(
  intent: MotionIntent,
  cls: SizeClass,
  base: (i: MotionIntent) => MotionSpec,
): MotionSpec {
  const spec = base(intent);
  return TRAVELS.has(intent)
    ? scaleMotion(spec, cls)
    : { ...spec, duration: Math.round(spec.duration * PANE_SCALE[cls].time) };
}
