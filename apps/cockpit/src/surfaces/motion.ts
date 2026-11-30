/**
 * ------------------------------------------------------------------
 *  Title    |  How a surface moves
 *  Ref      |  VB1 (surfaces in a real browser) · D11, DX4 · docs/motion.md
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One small module that gives every surface its motion, by
 *           |  intent and never by a raw spring: the surface arrives, a
 *           |  chart draws in (bars grow, a line traces), an answered
 *           |  question settles, a plan's step moves on, a schedule or
 *           |  memory card confirms, rows of a live list fill in.
 *  How      |  watchSurface() reads the surface's own markup: it plays
 *           |  Arrive on the frame once, then watches for marks
 *           |  (`data-draw`), rows (`data-row`) and states
 *           |  (`data-state`, `data-live-state`, `data-picked`) as they
 *           |  appear or change, and moves each by playIntent. A kind
 *           |  needs only to mark its elements, so a new kind or a
 *           |  composed card is moved with no code of its own. Every move
 *           |  is compositor work (transform, opacity) except a line's
 *           |  reveal, one clip-path on one element. Reduced motion and
 *           |  Still resolve to a fade or nothing in playIntent;
 *           |  Performance keeps the fade and drops all travel.
 *  Note     |  Nothing here is CSS: the stylesheet test forbids raw
 *           |  animation. Hover and press feedback is in
 *           |  surfaces-motion.css, on the --mi-respond variables.
 * ------------------------------------------------------------------
 */

import {
  type Frame,
  type IntentName,
  intentTiming,
  type MotionContext,
  type MotionHandle,
  playIntent,
  readMotionContext,
  resolveIntent,
  staggerPlan,
} from '@nvx/aperture';
import { type RefObject, useEffect } from 'react';

/** A mark that grows in: along its own length from one edge. */
export const DRAW_ATTR = 'data-draw';
/** A row that fills in, in order, when the list is drawn or grows. */
export const ROW_ATTR = 'data-row';

/** Past this many marks in a chart the rest arrive with the frame, never one by one. */
const MAX_MARKS = 48;

/** Surfaces that have already arrived in this page, so a thread scrolling them back into view stays still. */
const arrived = new Set<string>();

/** Performance keeps every fade and drops all travel. */
const noTravel = (ctx: MotionContext) => ctx.fidelity === 'performance';

function play(el: Element, intent: IntentName, from: Frame, ctx: MotionContext, delay = 0): MotionHandle {
  // In Performance (and wherever transforms do not move) only the opacity from `from` is played: every travel is
  // set to rest explicitly, because an intent's own travel would otherwise fill in what is left out.
  const start: Frame = noTravel(ctx)
    ? { x: 0, y: 0, scale: 1, scaleX: 1, scaleY: 1, opacity: from.opacity ?? 0.4 }
    : from;
  const end: Frame = { x: 0, y: 0, scale: 1, scaleX: 1, scaleY: 1, opacity: 1 };
  return playIntent(el, intent, { from: start, to: end }, { ctx, delay });
}

/** The frame arrives: a short settle from slightly above, or a fade where nothing travels. */
export function arriveSurface(el: Element, ctx: MotionContext = readMotionContext()): MotionHandle {
  const r = resolveIntent('arrive', ctx);
  return play(el, 'arrive', { y: r.travel.y, opacity: 0 }, ctx);
}

/** Something settled into its new state (answered, confirmed, done): a small seal, never a big one. */
export function settleElement(el: Element, ctx: MotionContext = readMotionContext()): MotionHandle {
  return play(el, 'acknowledge', { scale: 0.985, opacity: 0.62 }, ctx);
}

/** A bar grows from its edge (`axis` x: from the left, y: from the bottom); a fade where nothing travels. */
export function growMark(
  el: Element,
  axis: 'x' | 'y',
  ctx: MotionContext = readMotionContext(),
  delay = 0,
): MotionHandle {
  const from: Frame = axis === 'x' ? { scaleX: 0, opacity: 0.2 } : { scaleY: 0, opacity: 0.2 };
  return play(el, 'transform', from, ctx, delay);
}

/** A row fills in, `i` of `count`: the first few in turn, the rest together (the family's stagger plan). */
export function fillRow(
  el: Element,
  i: number,
  count: number,
  ctx: MotionContext = readMotionContext(),
): MotionHandle | null {
  const m = staggerPlan(count, ctx).rows(i);
  if (m.kind === 'none') return null;
  // The first rows settle from slightly above, in turn (Arrive, a little shorter than the frame's own); the rest only fade.
  if (m.kind === 'arrive') {
    const r = resolveIntent('arrive', ctx);
    return play(el, 'arrive', { y: r.travel.y * 0.6, opacity: 0 }, ctx, m.delay);
  }
  return play(el, 'stream', { opacity: 0 }, ctx, m.delay);
}

/**
 * A line traces from its left end to its right: one clip-path on one element, on the Transform intent's time.
 * Where nothing travels (Reduced motion, Performance) it fades in; in Still it is simply there.
 */
export function traceLine(el: Element, ctx: MotionContext = readMotionContext()): MotionHandle | null {
  const r = resolveIntent('transform', ctx);
  if (r.ms === 0) return null;
  if (!r.moves || noTravel(ctx) || typeof (el as HTMLElement).animate !== 'function')
    return play(el, 'transform', { opacity: 0 }, ctx);
  const t = intentTiming(r);
  const a = (el as HTMLElement).animate(
    [{ clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0 0% 0 0)' }],
    { duration: t.duration * 1.6, easing: t.easing, fill: 'backwards' },
  );
  const finished = a.finished.then(
    () => undefined,
    () => undefined,
  );
  return { resolved: r, animating: true, finished, cancel: () => a.cancel() };
}

const MARKS = `[${DRAW_ATTR}]`;
const ROWS = `[${ROW_ATTR}]`;

const isEl = (n: Node): n is Element => n.nodeType === 1;

/** The marks and rows inside (or being) an added node. */
function within(n: Element, sel: string): Element[] {
  return [...(n.matches(sel) ? [n] : []), ...n.querySelectorAll(sel)];
}

/** The marks of a sketch (a compose drawing): a stroke that traces, a fill that grows from its centre, words that follow. */
const SKETCH_DRAWS = new Set(['stroke', 'pop', 'text']);
/** In full motion the last step of a sketch starts this late, so a whole drawing builds in under a second. */
export const SKETCH_STAGGER_MS = 420;
/** A drawing of only a few steps still spreads over at least this long, so it reads as built, not switched on. */
export const SKETCH_STAGGER_MIN_MS = 220;
/** Words come in this long after the shape they belong to. */
export const SKETCH_TEXT_LAG_MS = 140;
/** Most marks of one watched card that build in (CMP1c: a 40-pin header and its board is 400 or so). */
export const MAX_SKETCH_MARKS = 480;
const isSketchMark = (el: Element): boolean => SKETCH_DRAWS.has(el.getAttribute(DRAW_ATTR) ?? '');

/** When a sketch mark starts: its step, spread over the stagger (a few steps are quick, many are compressed). */
function sketchDelay(el: Element, ctx: MotionContext): number {
  if (ctx.motion !== 'full') return 0;
  const steps = Number(el.closest('[data-steps]')?.getAttribute('data-steps') ?? 1);
  const step = Number(el.getAttribute('data-step') ?? 0);
  const lag = el.getAttribute(DRAW_ATTR) === 'text' ? SKETCH_TEXT_LAG_MS : 0;
  if (!(steps > 1)) return lag;
  const span = Math.min(SKETCH_STAGGER_MS, Math.max(SKETCH_STAGGER_MIN_MS, (steps - 1) * 110));
  return Math.round(Math.min(1, step / (steps - 1)) * span) + lag;
}

/**
 * One mark of a sketch moves. Full: a stroke traces its own length (pathLength 1), a fill fades and scales up from
 * its centre, words fade in after their shape. Performance and the governor's lite step keep the fades and drop the
 * trace and the scale; Reduced motion is one quick fade for all of it; Still is nothing at all.
 */
export function drawSketchMark(el: Element, ctx: MotionContext = readMotionContext()): MotionHandle | null {
  if (ctx.motion === 'still') return null;
  const r = resolveIntent('transform', ctx);
  if (r.ms === 0) return null;
  const how = el.getAttribute(DRAW_ATTR);
  const delay = sketchDelay(el, ctx);
  const plain = ctx.motion !== 'full' || noTravel(ctx) || ctx.effects === 'lite';
  if (
    how === 'stroke' &&
    !plain &&
    !el.hasAttribute('data-dash') &&
    typeof (el as HTMLElement).animate === 'function'
  ) {
    const t = intentTiming(r);
    const a = (el as HTMLElement).animate(
      [
        { strokeDasharray: '1', strokeDashoffset: 1, opacity: 1 },
        { strokeDasharray: '1', strokeDashoffset: 0, opacity: 1 },
      ],
      { duration: Math.round(t.duration * 1.6), easing: t.fadeEasing, delay, fill: 'backwards' },
    );
    const finished = a.finished.then(
      () => undefined,
      () => undefined,
    );
    return { resolved: r, animating: true, finished, cancel: () => a.cancel() };
  }
  if (how === 'pop' && !plain) return play(el, 'transform', { scale: 0.82, opacity: 0 }, ctx, delay);
  return play(el, 'transform', { opacity: 0 }, ctx, delay);
}

/** Move every mark in `els` as one chart (a bar's own index is its order). */
function drawMarks(all: Element[], ctx: MotionContext): void {
  // A drawing of two hundred shapes has hundreds of marks: the first ones build, the rest are simply there.
  let sketchMarks = 0;
  for (const el of all) if (isSketchMark(el) && sketchMarks++ < MAX_SKETCH_MARKS) drawSketchMark(el, ctx);
  const els = all.filter((el) => !isSketchMark(el));
  const plan = staggerPlan(Math.min(els.length, MAX_MARKS), ctx);
  els.forEach((el, i) => {
    if (i >= MAX_MARKS) return;
    const how = el.getAttribute(DRAW_ATTR);
    const delay = Math.min(plan.rows(i).delay, 200);
    if (how === 'trace') traceLine(el, ctx);
    else if (how === 'fade') play(el, 'transform', { opacity: 0 }, ctx, 180);
    else growMark(el, how === 'y' ? 'y' : 'x', ctx, delay);
  });
}

/** A row that arrived is part of a list: its place in that list orders it. */
function fillRows(els: Element[], ctx: MotionContext): void {
  const count = els.length;
  els.forEach((el, i) => {
    fillRow(el, i, count, ctx);
  });
}

/**
 * Watch one surface frame. Returns the way to stop. `id` makes the frame's own arrival once per surface in this page.
 * Nothing is watched while the frame is not on screen (the hook below mounts and unmounts it).
 */
export function watchSurface(root: HTMLElement, id?: string): () => void {
  const ctx = () => readMotionContext();
  // `data-arrive="rows"` (A2UI): the frame only fades in place and its rows, already drawn, fill in turn.
  const byRows = root.getAttribute('data-arrive') === 'rows';
  if (!id || !arrived.has(id)) {
    if (id) arrived.add(id);
    if (byRows) {
      play(root, 'arrive', { opacity: 0, x: 0, y: 0 }, ctx());
      fillRows(within(root, ROWS), ctx());
    } else arriveSurface(root, ctx());
  }
  const first = within(root, MARKS);
  if (first.length) drawMarks(first, ctx());

  if (typeof MutationObserver !== 'function') return () => undefined;
  const mo = new MutationObserver((records) => {
    const marks: Element[] = [];
    const rows: Element[] = [];
    const seen = new Set<Element>();
    for (const r of records) {
      if (r.type === 'attributes') {
        const el = r.target as Element;
        const name = r.attributeName ?? '';
        const now = el.getAttribute(name);
        if (name === 'data-picked' && now === null) continue;
        if ((name === 'data-state' || name === 'data-live-state') && (now === 'loading' || now === null))
          continue;
        if (r.oldValue === now || seen.has(el)) continue;
        seen.add(el);
        // A plan's step settles on its own mark, not the whole row.
        settleElement(el.matches('.sf-plan__step') ? (el.querySelector('.sf-plan__mark') ?? el) : el, ctx());
      } else {
        for (const n of r.addedNodes) {
          if (!isEl(n)) continue;
          marks.push(...within(n, MARKS));
          rows.push(...within(n, ROWS));
        }
      }
    }
    if (marks.length) drawMarks(marks, ctx());
    if (rows.length) fillRows(rows, ctx());
  });
  mo.observe(root, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeOldValue: true,
    attributeFilter: ['data-state', 'data-live-state', 'data-picked'],
  });
  return () => mo.disconnect();
}

/** Give a surface frame its motion (see watchSurface). Call once, on the frame's own element. */
export function useSurfaceMotion(ref: RefObject<HTMLElement | null>, id?: string): void {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    return watchSurface(el, id);
  }, [ref, id]);
}
