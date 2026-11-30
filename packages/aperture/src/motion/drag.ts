/**
 * ------------------------------------------------------------------
 *  Title    |  Lift and drag
 *  Ref      |  D11, DX4 (Lift and settle) · DX1 §05, §09 · WS4
 *  ID       |  aperture
 * ------------------------------------------------------------------
 *  Purpose  |  The one way anything is picked up and moved: tiles,
 *           |  panes, cards. Click and hold, then drag: the element
 *           |  lifts into the top layer, follows the pointer with no
 *           |  lag, and settles where it is dropped. Never clipped by
 *           |  its container, never a glitch. Mouse, touch and pen.
 *  How      |  liftDrag(el, opts) is framework-free. A press on the
 *           |  handle captures the pointer. A mouse or pen lifts once
 *           |  held (holdMs) or moved past the slop; a finger lifts
 *           |  only after a still hold, so a swipe still scrolls.
 *           |  Lifting: a placeholder keeps its place in the layout,
 *           |  the element goes into the top layer (a manual popover,
 *           |  pinned where it was, its own look kept inline), and
 *           |  data-moving pauses its heavy effects (blur, glow, cast
 *           |  shadow). It moves by transform only, one write per
 *           |  animation frame, from the latest pointer position.
 *           |  The lift's scale and the landing run on the Lift and
 *           |  settle spring (the only intent that may overshoot).
 *           |  Drop: onDrop() names the box it lands in (or nothing:
 *           |  it goes home). It settles there, still in the top
 *           |  layer, then comes back to the page at once; onSettle()
 *           |  is where the caller commits the new layout, and if the
 *           |  element then sits elsewhere it morphs there. Esc, a
 *           |  cancelled pointer or a lost capture send it home.
 *  Note     |  Interruptible: pressing it while it settles picks it
 *           |  up from where it is. Reduced motion and Still: no lift
 *           |  scale and no spring (it still follows the pointer: the
 *           |  person is moving it) and it lands in place. Time and
 *           |  frames come from `host`, so tests drive it by hand.
 * ------------------------------------------------------------------
 */

import { type MotionContext, readMotionContext } from './context';
import type { Box } from './morph';
import { playIntent } from './play';
import { resolveIntent } from './resolve';
import { SpringValue } from './spring';

export type PointerKind = 'mouse' | 'pen' | 'touch';

/** Time and frames, so tests can drive a drag by hand. */
export interface LiftDragHost {
  now(): number;
  frame(cb: (now: number) => void): number;
  cancelFrame(id: number): void;
  setTimer(cb: () => void, ms: number): number;
  clearTimer(id: number): void;
}

export interface LiftEvent {
  /** The pointer, in screen px. */
  x: number;
  y: number;
  /** How far it has moved since the press, in screen px. */
  dx: number;
  dy: number;
  /** Where the element is drawn now, in screen px. */
  box: Box;
  pointerType: PointerKind;
}

export interface LiftDragOptions {
  /** The part that is pressed to pick it up (a title bar). Default: the element itself. */
  handle?: HTMLElement;
  /** How long a still press is held before it lifts, by pointer, in ms. */
  holdMs?: Partial<Record<PointerKind, number>>;
  /** How far a press may wander before it counts as a drag (mouse, pen) or a scroll (touch), in px. */
  slop?: number;
  /** Keep the element's place in the layout while it is lifted. Default true; false when the caller holds it. */
  placeholder?: boolean;
  /** Where motion is drawn; read from <html> at each lift when absent. */
  ctx?: () => MotionContext;
  host?: LiftDragHost;
  onLift?(e: LiftEvent): void;
  /** Once per frame while it moves. */
  onMove?(e: LiftEvent): void;
  /** Where it lands, in screen px; nothing sends it home. */
  onDrop?(e: LiftEvent): Box | null | undefined;
  /** It has landed and is back in the page: commit the layout here, synchronously. */
  onSettle?(e: { landed: Box | null; cancelled: boolean }): void;
}

export type LiftState = 'idle' | 'pressed' | 'lifted' | 'settling';

export interface LiftDrag {
  readonly state: LiftState;
  /** Send it home now (as Esc does). */
  cancel(): void;
  /** Stop listening; a lifted element is put back first. */
  destroy(): void;
}

export const HOLD_MS: Readonly<Record<PointerKind, number>> = { mouse: 160, pen: 160, touch: 300 };
export const SLOP_PX = 4;
/** The styles a top-layer popover would otherwise take from the browser, kept as they were. */
const KEEP = [
  'border-top-width',
  'border-right-width',
  'border-bottom-width',
  'border-left-width',
  'border-top-style',
  'border-right-style',
  'border-bottom-style',
  'border-left-style',
  'border-top-color',
  'border-right-color',
  'border-bottom-color',
  'border-left-color',
  'padding-top',
  'padding-right',
  'padding-bottom',
  'padding-left',
  'overflow-x',
  'overflow-y',
  'color',
  'background-color',
] as const;
const PLACED = [
  'position',
  'inset',
  'left',
  'top',
  'width',
  'height',
  'margin',
  'box-sizing',
  'z-index',
] as const;

const pageHost = (): LiftDragHost => ({
  now: () => performance.now(),
  // The frame's own timestamp can come from another clock than now(): one clock for everything.
  frame: (cb) => requestAnimationFrame(() => cb(performance.now())),
  cancelFrame: (id) => cancelAnimationFrame(id),
  setTimer: (cb, ms) => setTimeout(cb, ms) as unknown as number,
  clearTimer: (id) => clearTimeout(id),
});

const kindOf = (e: PointerEvent): PointerKind =>
  e.pointerType === 'touch' || e.pointerType === 'pen' ? e.pointerType : 'mouse';

/** Pick up and move an element. See the header for the rules. */
export function liftDrag(el: HTMLElement, opts: LiftDragOptions = {}): LiftDrag {
  const host = opts.host ?? pageHost();
  const handle = opts.handle ?? el;
  const slop = opts.slop ?? SLOP_PX;
  const doc = el.ownerDocument;

  let state: LiftState = 'idle';
  let pointerId = -1;
  let kind: PointerKind = 'mouse';
  let startX = 0;
  let startY = 0;
  let lastX = 0;
  let lastY = 0;
  let holdTimer = 0;
  let frameId = 0;
  let framePending = false;
  // The box it had when lifted (screen px), the page zoom it is drawn at, and the offset it carries (CSS px).
  let home: Box = { left: 0, top: 0, width: 0, height: 0 };
  let zoom = 1;
  let baseX = 0;
  let baseY = 0;
  let curX = 0;
  let curY = 0;
  let scale = new SpringValue(1, { stiffness: 1, damping: 2 });
  let posX: SpringValue | null = null;
  let posY: SpringValue | null = null;
  let landed: Box | null = null;
  let cancelled = false;
  let placeholder: HTMLElement | null = null;
  let saved: { style: string | null; popover: string | null } | null = null;
  let topLayer: 'popover' | 'fixed' | null = null;

  const ctx = () => (opts.ctx ? opts.ctx() : readMotionContext(doc.documentElement));
  const lift = () => resolveIntent('lift', ctx(), { layer: 6 });

  const event = (): LiftEvent => {
    const s = scale.at(host.now()).value;
    return {
      x: lastX,
      y: lastY,
      dx: lastX - startX,
      dy: lastY - startY,
      box: {
        left: home.left + curX * zoom,
        top: home.top + curY * zoom,
        width: home.width * s,
        height: home.height * s,
      },
      pointerType: kind,
    };
  };

  const write = () => {
    const now = host.now();
    // Once the scale has come to rest it is drawn exactly at its target.
    const s = scale.settled(now) ? scale.target : scale.at(now).value;
    const r = (n: number, p = 100) => Math.round(n * p) / p;
    el.style.transform = `translate(${r(curX)}px, ${r(curY)}px)${Math.abs(s - 1) > 1e-4 ? ` scale(${r(s, 10_000)})` : ''}`;
  };

  const schedule = () => {
    if (framePending) return;
    framePending = true;
    frameId = host.frame(tick);
  };

  const tick = (now: number) => {
    framePending = false;
    if (state === 'lifted') {
      curX = baseX + (lastX - startX) / zoom;
      curY = baseY + (lastY - startY) / zoom;
      write();
      opts.onMove?.(event());
      if (!scale.settled(now)) schedule();
      return;
    }
    if (state === 'settling') {
      curX = posX ? posX.at(now).value : curX;
      curY = posY ? posY.at(now).value : curY;
      write();
      const done =
        (!posX || posX.settled(now, 0.05)) && (!posY || posY.settled(now, 0.05)) && scale.settled(now);
      if (done) finishSettle();
      else schedule();
    }
  };

  // ---- Into the top layer and back -------------------------------------------------------------------------

  const enterTopLayer = () => {
    const rect = el.getBoundingClientRect();
    zoom = el.offsetWidth > 0 && rect.width > 0 ? rect.width / el.offsetWidth : 1;
    home = { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
    const cs = getComputedStyle(el);
    saved = { style: el.getAttribute('style'), popover: el.getAttribute('popover') };
    if (opts.placeholder !== false) {
      const ph = doc.createElement(el.tagName === 'LI' ? 'li' : 'div');
      ph.setAttribute('data-lift-placeholder', '');
      ph.setAttribute('aria-hidden', 'true');
      const keep = (p: string) => cs.getPropertyValue(p);
      ph.style.cssText = [
        `display:${cs.display === 'inline' || cs.display === 'contents' || cs.display === 'none' ? 'block' : keep('display')}`,
        'visibility:hidden',
        'box-sizing:border-box',
        `width:${rect.width / zoom}px`,
        `height:${rect.height / zoom}px`,
        `margin:${keep('margin-top')} ${keep('margin-right')} ${keep('margin-bottom')} ${keep('margin-left')}`,
        `flex:${keep('flex-grow') || 0} ${keep('flex-shrink') || 1} ${keep('flex-basis') || 'auto'}`,
        `grid-row:${keep('grid-row-start') || 'auto'} / ${keep('grid-row-end') || 'auto'}`,
        `grid-column:${keep('grid-column-start') || 'auto'} / ${keep('grid-column-end') || 'auto'}`,
        `align-self:${keep('align-self') || 'auto'}`,
        `order:${keep('order') || 0}`,
      ].join(';');
      el.before(ph);
      placeholder = ph;
    }
    // Its own look, kept inline, so the browser's popover styles change nothing about it.
    for (const p of KEEP) el.style.setProperty(p, cs.getPropertyValue(p));
    el.style.setProperty('position', 'fixed');
    el.style.setProperty('inset', 'auto');
    el.style.setProperty('margin', '0');
    el.style.setProperty('box-sizing', 'border-box');
    el.style.setProperty('left', `${rect.left / zoom}px`);
    el.style.setProperty('top', `${rect.top / zoom}px`);
    el.style.setProperty('width', `${rect.width / zoom}px`);
    el.style.setProperty('height', `${rect.height / zoom}px`);
    el.style.setProperty('will-change', 'transform');
    el.style.setProperty('transform-origin', 'center');
    topLayer = 'fixed';
    const pop = el as HTMLElement & { showPopover?: () => void };
    if (typeof pop.showPopover === 'function') {
      try {
        el.setAttribute('popover', 'manual');
        pop.showPopover();
        topLayer = 'popover';
      } catch {
        el.removeAttribute('popover');
      }
    }
    // Without a top layer: the highest layer the page has (layer 6, the hand).
    if (topLayer === 'fixed') el.style.setProperty('z-index', '2147483000');
    el.setAttribute('data-moving', '');
    el.setAttribute('data-lifted', '');
    doc.documentElement.setAttribute('data-dragging', '');
  };

  const leaveTopLayer = () => {
    const pop = el as HTMLElement & { hidePopover?: () => void };
    if (topLayer === 'popover') {
      try {
        pop.hidePopover?.();
      } catch {
        /* already hidden */
      }
    }
    if (saved) {
      if (saved.popover === null) el.removeAttribute('popover');
      else el.setAttribute('popover', saved.popover);
      if (saved.style === null) el.removeAttribute('style');
      else el.setAttribute('style', saved.style);
    } else for (const p of [...KEEP, ...PLACED, 'transform', 'will-change']) el.style.removeProperty(p);
    saved = null;
    topLayer = null;
    placeholder?.remove();
    placeholder = null;
    el.removeAttribute('data-moving');
    el.removeAttribute('data-lifted');
    doc.documentElement.removeAttribute('data-dragging');
  };

  // ---- The press, the lift, the drop ------------------------------------------------------------------------

  let listening = false;
  const listen = (on: boolean) => {
    if (on === listening) return;
    listening = on;
    const bind = (t: EventTarget, type: string, fn: (e: never) => void, o?: AddEventListenerOptions) =>
      on
        ? t.addEventListener(type, fn as EventListener, o)
        : t.removeEventListener(type, fn as EventListener, o);
    bind(handle, 'pointermove', onMove);
    bind(handle, 'pointerup', onUp);
    bind(handle, 'pointercancel', onCancel);
    bind(handle, 'lostpointercapture', onLost);
    bind(doc, 'keydown', onKey, { capture: true });
    // While lifted by a finger, the page must not scroll under it.
    bind(doc, 'touchmove', onTouchMove, { passive: false });
  };

  const release = () => {
    try {
      if (pointerId >= 0 && handle.hasPointerCapture?.(pointerId)) handle.releasePointerCapture(pointerId);
    } catch {
      /* the pointer is gone */
    }
  };

  const reset = () => {
    host.clearTimer(holdTimer);
    holdTimer = 0;
    listen(false);
    release();
    pointerId = -1;
  };

  const doLift = (fromSettle = false) => {
    host.clearTimer(holdTimer);
    holdTimer = 0;
    const r = lift();
    if (!fromSettle) {
      enterTopLayer();
      curX = 0;
      curY = 0;
    }
    baseX = curX;
    baseY = curY;
    const now = host.now();
    const s0 = fromSettle ? scale.at(now).value : 1;
    scale = new SpringValue(s0, r.spring ?? { stiffness: 1, damping: 2 });
    if (r.spring && r.moves) scale.set(r.travel.scale, now, r.spring);
    else scale.jump(1, now);
    posX = null;
    posY = null;
    state = 'lifted';
    write();
    opts.onLift?.(event());
    schedule();
  };

  const onDown = (e: PointerEvent) => {
    if (!e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return;
    if (state === 'pressed' || state === 'lifted') return;
    kind = kindOf(e);
    pointerId = e.pointerId;
    startX = lastX = e.clientX;
    startY = lastY = e.clientY;
    try {
      handle.setPointerCapture?.(pointerId);
    } catch {
      /* not capturable (a synthetic event) */
    }
    listen(true);
    if (state === 'settling') {
      // Picked up again mid-flight: from where it is, no hold needed.
      doLift(true);
      return;
    }
    state = 'pressed';
    const hold = opts.holdMs?.[kind] ?? HOLD_MS[kind];
    holdTimer = host.setTimer(() => {
      if (state === 'pressed') doLift();
    }, hold);
  };

  const onMove = (e: PointerEvent) => {
    if (e.pointerId !== pointerId) return;
    lastX = e.clientX;
    lastY = e.clientY;
    if (state === 'pressed') {
      if (Math.hypot(lastX - startX, lastY - startY) <= slop) return;
      if (kind === 'touch') {
        // A finger that moves before the hold is scrolling, not dragging.
        state = 'idle';
        reset();
        return;
      }
      doLift();
      return;
    }
    if (state === 'lifted') schedule();
  };

  const settleTo = (target: Box | null, wasCancelled: boolean) => {
    landed = target;
    cancelled = wasCancelled;
    const r = lift();
    const now = host.now();
    const tx = target ? (target.left - home.left) / zoom : 0;
    const ty = target ? (target.top - home.top) / zoom : 0;
    const spring = r.spring;
    posX = new SpringValue(curX, spring ?? { stiffness: 1, damping: 2 });
    posY = new SpringValue(curY, spring ?? { stiffness: 1, damping: 2 });
    if (spring && r.moves) {
      posX.set(tx, now, spring);
      posY.set(ty, now, spring);
      scale.set(1, now, spring);
    } else {
      posX.jump(tx, now);
      posY.jump(ty, now);
      scale.jump(1, now);
    }
    state = 'settling';
    schedule();
  };

  const finishSettle = () => {
    const drawn = event().box;
    state = 'idle';
    leaveTopLayer();
    opts.onSettle?.({ landed, cancelled });
    // Wherever the caller put it, it arrives from where it was drawn.
    if (!cancelled && landed) {
      const now = el.getBoundingClientRect();
      const off = Math.abs(now.left - drawn.left) + Math.abs(now.top - drawn.top);
      const size = Math.abs(now.width - drawn.width) + Math.abs(now.height - drawn.height);
      if ((off > 0.5 || size > 0.5) && now.width > 0 && now.height > 0) {
        el.style.transformOrigin = 'top left';
        playIntent(
          el,
          'transform',
          {
            from: {
              x: (drawn.left - now.left) / zoom,
              y: (drawn.top - now.top) / zoom,
              scaleX: drawn.width / now.width,
              scaleY: drawn.height / now.height,
              opacity: 1,
            },
            to: { x: 0, y: 0, scaleX: 1, scaleY: 1, opacity: 1 },
          },
          { ctx: ctx() },
        );
      }
    }
  };

  const onUp = (e: PointerEvent) => {
    if (e.pointerId !== pointerId) return;
    lastX = e.clientX;
    lastY = e.clientY;
    const was = state;
    reset();
    if (was === 'pressed') {
      state = 'idle';
      return;
    }
    if (was !== 'lifted') return;
    curX = baseX + (lastX - startX) / zoom;
    curY = baseY + (lastY - startY) / zoom;
    const target = opts.onDrop?.(event()) ?? null;
    settleTo(target, false);
  };

  const goHome = () => {
    if (state === 'pressed') {
      state = 'idle';
      reset();
      return;
    }
    if (state !== 'lifted') return;
    reset();
    settleTo(null, true);
  };

  const onCancel = (e: PointerEvent) => {
    if (e.pointerId === pointerId) goHome();
  };
  const onLost = (e: PointerEvent) => {
    if (e.pointerId === pointerId && state === 'lifted') goHome();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === 'Escape' && state === 'lifted') {
      e.preventDefault();
      e.stopPropagation();
      goHome();
    }
  };
  const onTouchMove = (e: TouchEvent) => {
    if (state === 'lifted' && e.cancelable) e.preventDefault();
  };

  handle.addEventListener('pointerdown', onDown as EventListener);

  return {
    get state() {
      return state;
    },
    cancel: goHome,
    destroy() {
      handle.removeEventListener('pointerdown', onDown as EventListener);
      reset();
      if (framePending) host.cancelFrame(frameId);
      framePending = false;
      if (state === 'lifted' || state === 'settling') leaveTopLayer();
      state = 'idle';
    },
  };
}
