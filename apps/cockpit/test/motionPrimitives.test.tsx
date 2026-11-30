/**
 * The motion primitives later builds stand on (D11, DX4): lift-drag (pointer capture, effects paused and back,
 * mouse, touch and pen, Esc, interrupting the landing, never clipped), the hand-off path (each side, round other
 * tiles, never through one), running ink and the number ticker.
 */

import {
  DEFAULT_MOTION_CONTEXT,
  facingSide,
  handoffPath,
  inkPlan,
  type LiftDragHost,
  liftDrag,
  type MotionContext,
  NumberTicker,
  runningInk,
  tierOf,
} from '@nvx/aperture';
import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const ctx = (over: Partial<MotionContext> = {}): MotionContext => ({ ...DEFAULT_MOTION_CONTEXT, ...over });

// ---- A drag driven by hand: our own clock, frames and timers ------------------------------------------------

function fakeHost() {
  let now = 0;
  let id = 0;
  const frames = new Map<number, (t: number) => void>();
  const timers = new Map<number, { at: number; cb: () => void }>();
  const host: LiftDragHost = {
    now: () => now,
    frame: (cb) => {
      frames.set(++id, cb);
      return id;
    },
    cancelFrame: (i) => frames.delete(i),
    setTimer: (cb, ms) => {
      timers.set(++id, { at: now + ms, cb });
      return id;
    },
    clearTimer: (i) => timers.delete(i),
  };
  /** Move the clock on, running due timers and one frame per 16 ms. */
  const advance = (ms: number) => {
    const end = now + ms;
    while (now < end) {
      now = Math.min(end, now + 16);
      for (const [k, t] of [...timers])
        if (t.at <= now) {
          timers.delete(k);
          t.cb();
        }
      const due = [...frames];
      frames.clear();
      for (const [, cb] of due) cb(now);
    }
  };
  return { host, advance, pendingFrames: () => frames.size };
}

function pointer(
  target: EventTarget,
  type: string,
  o: { x?: number; y?: number; kind?: string; id?: number; button?: number } = {},
) {
  const e = new Event(type, { bubbles: true, cancelable: true }) as unknown as PointerEvent;
  Object.assign(e, {
    clientX: o.x ?? 0,
    clientY: o.y ?? 0,
    pointerType: o.kind ?? 'mouse',
    pointerId: o.id ?? 1,
    button: o.button ?? 0,
    isPrimary: true,
  });
  target.dispatchEvent(e);
}

function tile() {
  const parent = document.createElement('div');
  parent.style.overflow = 'hidden';
  const el = document.createElement('div');
  el.className = 'tile';
  el.style.background = 'red';
  const capture = vi.fn();
  const released = vi.fn();
  el.setPointerCapture = capture;
  el.releasePointerCapture = released;
  el.hasPointerCapture = () => true;
  el.getBoundingClientRect = () => ({ left: 100, top: 50, width: 200, height: 120 }) as DOMRect;
  parent.append(el);
  document.body.append(parent);
  return { el, parent, capture, released };
}

afterEach(() => {
  document.body.innerHTML = '';
  document.documentElement.removeAttribute('data-dragging');
});

describe('lift and drag', () => {
  it('a mouse press captures the pointer; a move past the slop lifts it into the top layer, effects paused', () => {
    const { el, parent, capture } = tile();
    const { host, advance } = fakeHost();
    const onLift = vi.fn();
    const d = liftDrag(el, { host, ctx: () => ctx({ world: 'day' }), onLift });
    pointer(el, 'pointerdown', { x: 110, y: 60 });
    expect(capture).toHaveBeenCalledWith(1);
    expect(d.state).toBe('pressed');
    pointer(el, 'pointermove', { x: 112, y: 61 });
    expect(d.state).toBe('pressed');
    pointer(el, 'pointermove', { x: 130, y: 70 });
    expect(d.state).toBe('lifted');
    expect(onLift).toHaveBeenCalledOnce();
    expect(el.hasAttribute('data-moving')).toBe(true);
    expect(el.hasAttribute('data-lifted')).toBe(true);
    expect(document.documentElement.hasAttribute('data-dragging')).toBe(true);
    // Pinned where it was, out of its clipping parent; a placeholder keeps its place.
    expect(el.style.position).toBe('fixed');
    expect(el.style.left).toBe('100px');
    expect(el.style.top).toBe('50px');
    expect(parent.querySelector('[data-lift-placeholder]')).not.toBeNull();
    // Its own look is kept inline, so the top layer's defaults change nothing.
    expect(el.style.backgroundColor).not.toBe('');
    advance(16);
    expect(el.style.transform).toMatch(/^translate\(20px, 10px\)/);
  });

  it('moves by transform only, once per frame, from the latest pointer position', () => {
    const { el } = tile();
    const { host, advance } = fakeHost();
    const moves: number[] = [];
    liftDrag(el, { host, ctx: () => ctx({ motion: 'reduced' }), onMove: (e) => moves.push(e.dx) });
    pointer(el, 'pointerdown', { x: 0, y: 0 });
    pointer(el, 'pointermove', { x: 10, y: 0 });
    pointer(el, 'pointermove', { x: 20, y: 0 });
    pointer(el, 'pointermove', { x: 30, y: 0 });
    advance(16);
    // Three events, one frame, one write: where the pointer is now.
    expect(moves).toEqual([30]);
    expect(el.style.transform).toBe('translate(30px, 0px)');
    expect(el.style.left).toBe('100px');
  });

  it('lifts with the Lift and settle scale, and lands with it; Reduced motion lifts flat and lands at once', () => {
    const a = tile();
    const { host, advance } = fakeHost();
    liftDrag(a.el, {
      host,
      ctx: () => ctx({ world: 'day' }),
      onDrop: () => ({ left: 300, top: 50, width: 200, height: 120 }),
    });
    pointer(a.el, 'pointerdown', { x: 0, y: 0 });
    pointer(a.el, 'pointermove', { x: 50, y: 0 });
    advance(400);
    expect(a.el.style.transform).toMatch(/scale\(1\.03\)/);
    pointer(a.el, 'pointerup', { x: 50, y: 0 });
    advance(32);
    // On its way to the drop target (200 px right of home), not there yet.
    const mid = Number(/translate\(([-\d.]+)px/.exec(a.el.style.transform)?.[1]);
    expect(mid).toBeGreaterThan(50);
    expect(mid).toBeLessThan(200);

    document.body.innerHTML = '';
    const b = tile();
    const two = fakeHost();
    const onSettle = vi.fn();
    liftDrag(b.el, { host: two.host, ctx: () => ctx({ motion: 'reduced' }), onSettle });
    pointer(b.el, 'pointerdown', { x: 0, y: 0 });
    pointer(b.el, 'pointermove', { x: 50, y: 0 });
    two.advance(16);
    expect(b.el.style.transform).toBe('translate(50px, 0px)');
    pointer(b.el, 'pointerup', { x: 50, y: 0 });
    two.advance(16);
    expect(onSettle).toHaveBeenCalledWith({ landed: null, cancelled: false });
  });

  it('on landing everything comes back: styles, effects, the placeholder, the capture', () => {
    const { el, parent, released } = tile();
    const before = el.getAttribute('style');
    const { host, advance, pendingFrames } = fakeHost();
    const onSettle = vi.fn();
    liftDrag(el, { host, ctx: () => ctx(), onSettle });
    pointer(el, 'pointerdown', { x: 0, y: 0 });
    pointer(el, 'pointermove', { x: 40, y: 40 });
    advance(16);
    pointer(el, 'pointerup', { x: 40, y: 40 });
    expect(released).toHaveBeenCalledWith(1);
    advance(2000);
    expect(onSettle).toHaveBeenCalledOnce();
    expect(el.getAttribute('style')).toBe(before);
    expect(el.hasAttribute('data-moving')).toBe(false);
    expect(el.hasAttribute('data-lifted')).toBe(false);
    expect(parent.querySelector('[data-lift-placeholder]')).toBeNull();
    expect(document.documentElement.hasAttribute('data-dragging')).toBe(false);
    // Nothing runs at rest.
    expect(pendingFrames()).toBe(0);
  });

  it('goes into the top layer as a popover where the browser has one, and leaves it on landing', () => {
    const { el } = tile();
    const show = vi.fn();
    const hide = vi.fn();
    Object.assign(el, { showPopover: show, hidePopover: hide });
    const { host, advance } = fakeHost();
    liftDrag(el, { host, ctx: () => ctx({ motion: 'reduced' }) });
    pointer(el, 'pointerdown', { x: 0, y: 0 });
    pointer(el, 'pointermove', { x: 9, y: 0 });
    expect(show).toHaveBeenCalledOnce();
    expect(el.getAttribute('popover')).toBe('manual');
    pointer(el, 'pointerup', { x: 9, y: 0 });
    advance(32);
    expect(hide).toHaveBeenCalledOnce();
    expect(el.hasAttribute('popover')).toBe(false);
  });

  it('a finger must hold still before it lifts; a finger that moves first is scrolling', () => {
    const { el } = tile();
    const { host, advance } = fakeHost();
    const d = liftDrag(el, { host, ctx: () => ctx() });
    pointer(el, 'pointerdown', { x: 0, y: 0, kind: 'touch' });
    pointer(el, 'pointermove', { x: 0, y: 30, kind: 'touch' });
    expect(d.state).toBe('idle');
    advance(400);
    expect(d.state).toBe('idle');
    pointer(el, 'pointerdown', { x: 0, y: 0, kind: 'touch', id: 2 });
    advance(320);
    expect(d.state).toBe('lifted');
    // Lifted by a finger, the page does not scroll under it.
    const tm = new Event('touchmove', { cancelable: true });
    document.dispatchEvent(tm);
    expect(tm.defaultPrevented).toBe(true);
  });

  it('a pen lifts like a mouse: on a hold, or on a move past the slop', () => {
    const { el } = tile();
    const { host, advance } = fakeHost();
    const d = liftDrag(el, { host, ctx: () => ctx() });
    pointer(el, 'pointerdown', { x: 0, y: 0, kind: 'pen' });
    advance(200);
    expect(d.state).toBe('lifted');
  });

  it('a press released before it lifts is a click: nothing moves', () => {
    const { el } = tile();
    const { host, advance } = fakeHost();
    const onLift = vi.fn();
    const d = liftDrag(el, { host, ctx: () => ctx(), onLift });
    pointer(el, 'pointerdown', { x: 0, y: 0 });
    pointer(el, 'pointerup', { x: 1, y: 0 });
    advance(400);
    expect(d.state).toBe('idle');
    expect(onLift).not.toHaveBeenCalled();
    expect(el.style.position).toBe('');
  });

  it('Esc, a cancelled pointer or a lost capture send it home', () => {
    for (const how of ['esc', 'cancel', 'lost'] as const) {
      document.body.innerHTML = '';
      const { el } = tile();
      const { host, advance } = fakeHost();
      const onSettle = vi.fn();
      const onDrop = vi.fn();
      liftDrag(el, { host, ctx: () => ctx({ motion: 'reduced' }), onSettle, onDrop });
      pointer(el, 'pointerdown', { x: 0, y: 0 });
      pointer(el, 'pointermove', { x: 60, y: 0 });
      if (how === 'esc')
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      if (how === 'cancel') pointer(el, 'pointercancel', {});
      if (how === 'lost') pointer(el, 'lostpointercapture', {});
      advance(32);
      expect(onDrop, how).not.toHaveBeenCalled();
      expect(onSettle, how).toHaveBeenCalledWith({ landed: null, cancelled: true });
    }
  });

  it('pressing it while it lands picks it up from where it is, mid-flight', () => {
    const { el } = tile();
    const { host, advance } = fakeHost();
    const d = liftDrag(el, { host, ctx: () => ctx({ world: 'night' }) });
    pointer(el, 'pointerdown', { x: 0, y: 0 });
    pointer(el, 'pointermove', { x: 100, y: 0 });
    advance(16);
    pointer(el, 'pointerup', { x: 100, y: 0 });
    advance(48);
    const mid = Number(/translate\(([-\d.]+)px/.exec(el.style.transform)?.[1]);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(100);
    expect(d.state).toBe('settling');
    pointer(el, 'pointerdown', { x: 500, y: 0, id: 3 });
    expect(d.state).toBe('lifted');
    pointer(el, 'pointermove', { x: 510, y: 0, id: 3 });
    advance(16);
    const now = Number(/translate\(([-\d.]+)px/.exec(el.style.transform)?.[1]);
    expect(now).toBeCloseTo(mid + 10, 0);
  });

  it('destroy puts a lifted element back and stops listening', () => {
    const { el, parent } = tile();
    const { host } = fakeHost();
    const d = liftDrag(el, { host, ctx: () => ctx() });
    pointer(el, 'pointerdown', { x: 0, y: 0 });
    pointer(el, 'pointermove', { x: 60, y: 0 });
    d.destroy();
    expect(el.style.position).toBe('');
    expect(parent.querySelector('[data-lift-placeholder]')).toBeNull();
    pointer(el, 'pointerdown', { x: 0, y: 0 });
    expect(d.state).toBe('idle');
  });
});

// ---- The hand-off path --------------------------------------------------------------------------------------

type B = { left: number; top: number; width: number; height: number };
const box = (left: number, top: number, width = 100, height = 80): B => ({ left, top, width, height });
const strictlyInside = (p: { x: number; y: number }, b: B) =>
  p.x > b.left + 0.5 && p.x < b.left + b.width - 0.5 && p.y > b.top + 0.5 && p.y < b.top + b.height - 0.5;
const samples = (path: ReturnType<typeof handoffPath>) =>
  Array.from({ length: 201 }, (_, i) => path.at(i / 200));

describe('the hand-off path', () => {
  const a = box(400, 300);
  it('leaves from the side facing its target: left, right, top, bottom', () => {
    expect(facingSide(a, box(100, 300))).toBe('left');
    expect(facingSide(a, box(700, 310))).toBe('right');
    expect(facingSide(a, box(410, 50))).toBe('top');
    expect(facingSide(a, box(390, 600))).toBe('bottom');
    // Diagonal: the wider gap decides.
    expect(facingSide(a, box(800, 420))).toBe('right');
    expect(facingSide(a, box(520, 700))).toBe('bottom');
  });

  it('starts on that side and ends on the target side that faces back', () => {
    const left = handoffPath(a, box(100, 300));
    expect(left.from).toBe('left');
    expect(left.to).toBe('right');
    expect(left.at(0).x).toBe(400);
    expect(left.at(1).x).toBe(200);
    const down = handoffPath(a, box(400, 600));
    expect(down.from).toBe('bottom');
    expect(down.to).toBe('top');
    expect(down.at(0).y).toBe(380);
    expect(down.at(1).y).toBe(600);
  });

  it('is a curve, never a straight line, when the way is open', () => {
    const p = handoffPath(a, box(100, 300));
    expect(p.d).toMatch(/Q/);
    expect(p.routed).toBe(true);
  });

  it('routes round another tile in the way and never crosses any tile, its own and the target included', () => {
    const target = box(100, 300);
    const wall = box(250, 260, 80, 160);
    const p = handoffPath(a, target, [wall]);
    expect(p.routed).toBe(true);
    const pts = samples(p);
    for (const t of [a, target, wall]) expect(pts.some((q) => strictlyInside(q, t))).toBe(false);
    expect(p.points.length).toBeGreaterThan(2);
  });

  it('finds its way through a crowd of tiles from each side', () => {
    const crowd = [
      box(250, 150, 60, 60),
      box(250, 380, 60, 120),
      box(520, 160, 60, 60),
      box(420, 470, 60, 60),
    ];
    for (const target of [box(60, 320), box(760, 320), box(420, 20), box(420, 640)]) {
      const p = handoffPath(a, target, crowd);
      expect(p.routed, JSON.stringify(target)).toBe(true);
      const pts = samples(p);
      for (const t of [a, target, ...crowd]) expect(pts.some((q) => strictlyInside(q, t))).toBe(false);
    }
  });

  it('with no way round, says so and draws a straight line', () => {
    const target = box(100, 300);
    const walls = [
      box(80, 240, 160, 20),
      box(80, 400, 160, 20),
      box(60, 240, 20, 180),
      box(220, 240, 20, 180),
    ];
    const p = handoffPath(a, target, walls);
    expect(p.routed).toBe(false);
    expect(p.length).toBeGreaterThan(0);
  });

  it('measures its length and places the beacon along it', () => {
    const p = handoffPath(a, box(100, 300));
    expect(p.length).toBeGreaterThan(200);
    const mid = p.at(0.5);
    expect(mid.x).toBeGreaterThan(200);
    expect(mid.x).toBeLessThan(400);
  });
});

// ---- Running ink and the ticker -----------------------------------------------------------------------------

describe('running ink', () => {
  it('by Night new words glow, then cool, and the tip carries a light; by Day fresh ink with no tip', () => {
    const night = inkPlan(ctx({ world: 'night', fidelity: 'beautiful' }));
    expect(night).toMatchObject({ glow: true, tip: true });
    expect(tierOf(10, night)).toBe('ink-new');
    expect(tierOf(night.newMs + 5, night)).toBe('ink-warm');
    expect(tierOf(night.newMs + night.warmMs + 5, night)).toBeNull();
    expect(inkPlan(ctx({ world: 'day', fidelity: 'beautiful' })).tip).toBe(false);
  });

  it('Performance keeps the fresh ink and drops the glow; Reduced is a short fade; Still is nothing', () => {
    expect(inkPlan(ctx({ fidelity: 'performance' }))).toMatchObject({ glow: false, tip: false });
    const r = inkPlan(ctx({ motion: 'reduced' }));
    expect(r.newMs).toBeLessThanOrEqual(120);
    expect(r).toMatchObject({ warmMs: 0, glow: false, tip: false });
    expect(inkPlan(ctx({ motion: 'still' })).newMs).toBe(0);
  });

  it('paints only what arrived since it last looked, with highlights, and cools without a frame loop', () => {
    const sets: Record<string, number> = {};
    const g = globalThis as unknown as { CSS: unknown; Highlight: unknown };
    const prevCss = g.CSS;
    const prevHl = g.Highlight;
    g.Highlight = class {
      ranges: Range[];
      constructor(...r: Range[]) {
        this.ranges = r;
      }
    };
    g.CSS = {
      highlights: {
        set: (n: string, h: { ranges: Range[] }) => {
          sets[n] = h.ranges.map((r) => r.toString()).join('|').length;
        },
        delete: (n: string) => {
          delete sets[n];
        },
      },
    };
    let now = 0;
    const timers: { at: number; cb: () => void }[] = [];
    const host = {
      now: () => now,
      setTimer: (cb: () => void, ms: number) => timers.push({ at: now + ms, cb }),
      clearTimer: () => {},
    };
    const root = document.createElement('p');
    root.textContent = 'Already here. ';
    document.body.append(root);
    const ink = runningInk(root, {
      host,
      observe: false,
      ctx: () => ctx({ world: 'night', fidelity: 'beautiful' }),
    });
    root.append(document.createTextNode('New words'));
    ink.update();
    expect(sets['ink-new']).toBe('New words'.length);
    expect(sets['ink-tip']).toBe(1);
    now += 1000;
    for (const t of timers.splice(0)) t.cb();
    for (const t of timers.splice(0)) t.cb();
    expect(sets['ink-new']).toBeUndefined();
    ink.destroy();
    g.CSS = prevCss;
    g.Highlight = prevHl;
  });
});

describe('the number ticker', () => {
  it('shows its value in tabular figures', () => {
    render(<NumberTicker value={1234} />);
    const el = screen.getByText('1,234');
    expect(el.style.fontVariantNumeric).toBe('tabular-nums');
  });

  it('jumps when motion is reduced', () => {
    document.documentElement.dataset.motion = 'reduced';
    const { rerender } = render(<NumberTicker value={1} format={(v) => v.toFixed(2)} />);
    rerender(<NumberTicker value={9} format={(v) => v.toFixed(2)} />);
    expect(screen.getByText('9.00')).toBeInTheDocument();
    document.documentElement.removeAttribute('data-motion');
  });

  it('rolls to a new value when motion is full, and lands on it exactly', async () => {
    const { rerender, container } = render(<NumberTicker value={0} />);
    rerender(<NumberTicker value={500} />);
    const el = container.querySelector('[data-num]') as HTMLElement;
    expect(el.textContent).not.toBe('500');
    await act(async () => {
      await new Promise((r) => setTimeout(r, 900));
    });
    expect(el.textContent).toBe('500');
  });
});
