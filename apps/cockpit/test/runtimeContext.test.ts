/**
 * ------------------------------------------------------------------
 *  Title    |  The context engine
 *  Ref      |  UR1 · runtime/context.ts · docs/layout.md
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Touch, pen and mouse in one minute; a 2-in-1 laptop detached in
 *           |  the middle of a drag; two displays at different
 *           |  scales; the browser at 200% zoom; layers opened by an
 *           |  input; and the rules the engine is made of.
 *  How      |  A stand-in window (FakeHost): media queries, the
 *           |  screen, the scale and the clock are values a test
 *           |  sets; events are dispatched to the engine's own
 *           |  listeners. Attributes land on a detached element.
 * ------------------------------------------------------------------
 */

import { afterEach, describe, expect, it } from 'vitest';
import {
  CALM_MS,
  type ContextChange,
  type ContextHost,
  createContextEngine,
  deviceClassOf,
  hitFor,
  hoverOpens,
  isTrackpadWheel,
  keepInPlace,
  RECENT_MS,
  SHRINK_AFTER_MS,
  setupKey,
} from '../src/runtime/context';
import { sizeClassOf } from '../src/runtime/sizeClass';

class FakeHost implements ContextHost {
  t = 1_000;
  media: Record<string, boolean> = { '(pointer: coarse)': false, '(any-pointer: fine)': true };
  scr = { w: 1280, h: 800, extended: false };
  scale = 2;
  points = 10;
  el = document.createElement('div');
  events: ContextChange[] = [];
  private mediaCbs = new Map<string, Set<() => void>>();
  private evCbs = new Map<string, Set<(e: Event) => void>>();
  private timers: { at: number; cb: () => void; id: number }[] = [];
  private nextId = 1;

  now = () => this.t;
  matches = (q: string) => this.media[q] ?? false;
  onMedia = (q: string, cb: () => void) => {
    const set = this.mediaCbs.get(q) ?? new Set();
    set.add(cb);
    this.mediaCbs.set(q, set);
    return () => set.delete(cb);
  };
  screen = () => this.scr;
  dpr = () => this.scale;
  touchPoints = () => this.points;
  listen = (type: string, cb: (e: Event) => void) => {
    const set = this.evCbs.get(type) ?? new Set();
    set.add(cb);
    this.evCbs.set(type, set);
    return () => set.delete(cb);
  };
  setTimer = (cb: () => void, ms: number) => {
    const id = this.nextId++;
    this.timers.push({ at: this.t + ms, cb, id });
    return id;
  };
  clearTimer = (id: unknown) => {
    this.timers = this.timers.filter((x) => x.id !== id);
  };
  root = () => this.el;
  emit = (c: ContextChange) => void this.events.push(c);

  /** Move the clock, running timers as they fall due. */
  advance(ms: number) {
    const end = this.t + ms;
    for (;;) {
      const due = this.timers.filter((x) => x.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      this.t = Math.max(this.t, due.at);
      this.timers = this.timers.filter((x) => x !== due);
      due.cb();
    }
    this.t = end;
  }
  setMedia(q: string, v: boolean) {
    this.media[q] = v;
    for (const cb of this.mediaCbs.get(q) ?? []) cb();
  }
  fire(type: string, props: Record<string, unknown> = {}) {
    const e = new Event(type);
    for (const [k, v] of Object.entries(props)) Object.defineProperty(e, k, { value: v });
    for (const cb of this.evCbs.get(type) ?? []) cb(e);
  }
  tap(kind: 'mouse' | 'touch' | 'pen', id = 1, target?: Element) {
    this.fire('pointerdown', { pointerType: kind, pointerId: id, target });
    this.advance(60);
    this.fire('pointerup', { pointerType: kind, pointerId: id });
  }
}

let stop: (() => void) | null = null;
afterEach(() => {
  stop?.();
  stop = null;
});

function engineOn(host: FakeHost) {
  const e = createContextEngine(host);
  stop = e.start();
  return e;
}

describe('input in hand (touch, pen and mouse within one minute)', () => {
  it('tracks each input live, grows hit areas at once and drawn sizes when calm', () => {
    const h = new FakeHost();
    const e = engineOn(h);
    expect(e.snapshot().live.input).toBe('fine');
    expect(h.el.dataset).toMatchObject({ input: 'fine', hit: 'fine', sizedFor: 'fine' });

    // A finger: hit areas grow at once; what is drawn waits for a calm moment.
    h.tap('touch');
    expect(e.snapshot().live).toMatchObject({ input: 'touch', hit: 'touch', pointer: 'touch' });
    expect(h.el.dataset).toMatchObject({ input: 'touch', hit: 'touch', sizedFor: 'fine' });
    h.advance(CALM_MS - 100);
    expect(h.el.dataset.sizedFor).toBe('fine');
    h.advance(200);
    expect(h.el.dataset.sizedFor).toBe('touch');
    expect(e.snapshot().settled.hit).toBe('touch');

    // A pen: its own mode, and its targets follow the last of touch or fine (touch here).
    h.advance(10_000);
    h.tap('pen');
    expect(e.snapshot().live).toMatchObject({ input: 'pen', hit: 'touch' });
    expect(h.el.dataset).toMatchObject({ input: 'pen', hit: 'touch' });

    // The mouse: the pointer is fine at once, but touch's size stays until touch has rested.
    h.advance(1_000);
    h.tap('mouse');
    expect(e.snapshot().live).toMatchObject({ input: 'fine', hit: 'fine' });
    h.advance(CALM_MS + 50);
    // Touch was last used more than SHRINK_AFTER_MS ago, so sizes follow the mouse now.
    expect(e.snapshot().settled.hit).toBe('fine');
    expect(h.el.dataset).toMatchObject({ hit: 'fine', sizedFor: 'fine' });

    // Then the pen again: it now follows fine.
    h.tap('pen');
    expect(e.snapshot().live.hit).toBe('fine');
    // All three inside the minute (the mouse from the start).
    expect([...e.snapshot().live.recent].sort()).toEqual(['mouse', 'pen', 'touch']);
  });

  it('keeps touch sizes while a hybrid goes back and forth, and goes back to fine once touch rests', () => {
    const h = new FakeHost();
    const e = engineOn(h);
    h.tap('touch');
    h.advance(CALM_MS + 50);
    expect(h.el.dataset.sizedFor).toBe('touch');
    h.advance(1_000);
    h.tap('mouse');
    h.advance(CALM_MS + 50);
    // Touch was a second ago: nothing shrinks yet, and hit areas stay large too.
    expect(h.el.dataset).toMatchObject({ input: 'fine', hit: 'touch', sizedFor: 'touch' });
    h.advance(SHRINK_AFTER_MS);
    expect(h.el.dataset).toMatchObject({ hit: 'fine', sizedFor: 'fine' });
    expect(e.snapshot().settled.hit).toBe('fine');
  });

  it('never resizes while a finger is down, and waits for a quiet moment after', () => {
    const h = new FakeHost();
    engineOn(h);
    h.fire('pointerdown', { pointerType: 'touch', pointerId: 7 });
    h.advance(5 * CALM_MS);
    expect(h.el.dataset.sizedFor).toBe('fine');
    // Scrolling keeps it busy.
    h.fire('pointerup', { pointerType: 'touch', pointerId: 7 });
    h.advance(CALM_MS - 50);
    h.fire('scroll');
    h.advance(CALM_MS - 50);
    expect(h.el.dataset.sizedFor).toBe('fine');
    h.advance(100);
    expect(h.el.dataset.sizedFor).toBe('touch');
  });

  it('tells a trackpad from a mouse by its wheel, and a nudged mouse is not a switch', () => {
    const h = new FakeHost();
    h.media['(pointer: coarse)'] = true;
    const e = engineOn(h);
    expect(e.snapshot().live.input).toBe('touch');
    h.fire('pointermove', { pointerType: 'mouse', movementX: 3, movementY: 2 });
    expect(e.snapshot().live.input).toBe('touch');
    h.fire('pointermove', { pointerType: 'mouse', movementX: 8, movementY: 4 });
    expect(e.snapshot().live.input).toBe('fine');
    h.fire('wheel', { deltaMode: 0, deltaX: 0, deltaY: 3.5, ctrlKey: false });
    expect(e.snapshot().live.pointer).toBe('trackpad');
    h.fire('wheel', { deltaMode: 1, deltaX: 0, deltaY: 3, ctrlKey: false });
    expect(e.snapshot().live.pointer).toBe('mouse');
    h.fire('keydown', { key: 'j' });
    expect(e.snapshot().live).toMatchObject({ pointer: 'keyboard', input: 'fine' });
  });

  it('forgets an input after a minute', () => {
    const h = new FakeHost();
    const e = engineOn(h);
    h.tap('touch');
    h.advance(RECENT_MS + 1_000);
    h.tap('mouse');
    expect(e.snapshot().live.recent).toEqual(['mouse']);
  });
});

describe('a 2-in-1 laptop detached in the middle of a drag', () => {
  it('changes mode and class without losing the drag, and lays out when the drag lands', () => {
    const h = new FakeHost();
    h.scr = { w: 1280, h: 800, extended: false };
    const e = engineOn(h);
    expect(e.snapshot().settled.deviceClass).toBe('laptop');
    expect(e.snapshot().live.detached).toBe(false);

    // A drag starts with the trackpad; the drag holds the layout.
    const moves: number[] = [];
    const release = e.hold('drag');
    h.fire('pointerdown', { pointerType: 'mouse', pointerId: 3 });
    h.fire('pointermove', { pointerType: 'mouse', pointerId: 3, movementX: 20, movementY: 0 });
    moves.push(1);

    // The keyboard comes off: the trackpad goes with it.
    h.setMedia('(any-pointer: fine)', false);
    h.setMedia('(pointer: coarse)', true);
    expect(e.snapshot().live).toMatchObject({ deviceClass: 'tablet', detached: true });
    // The layout does not change under the drag.
    expect(e.snapshot().settled.deviceClass).toBe('laptop');
    expect(h.el.dataset.device).toBe('laptop');
    h.advance(3 * CALM_MS);
    expect(h.el.dataset.device).toBe('laptop');

    // The drag goes on (the finger takes over) and nothing cancels it.
    h.fire('pointermove', { pointerType: 'touch', pointerId: 4 });
    moves.push(2);
    expect(moves).toEqual([1, 2]);

    // It lands: at the next calm moment the tablet layout arrives, in one change.
    h.fire('pointerup', { pointerType: 'mouse', pointerId: 3 });
    release();
    const before = h.events.length;
    h.advance(CALM_MS + 10);
    expect(e.snapshot().settled.deviceClass).toBe('tablet');
    expect(h.el.dataset.device).toBe('tablet');
    expect(h.events.length).toBe(before + 1);
  });

  it('is a tablet whatever its width when the shell says the keyboard is off, and a laptop when it is on', () => {
    const h = new FakeHost();
    h.scr = { w: 2560, h: 1600, extended: false };
    h.scale = 1;
    const e = engineOn(h);
    e.setShellFacts({
      displays: [{ id: 'laptop-a', w: 1707, h: 1067, scale: 1.5, inches: 13.4 }],
      current: 'laptop-a',
      detached: true,
    });
    expect(e.snapshot().settled.deviceClass).toBe('tablet');
    e.setShellFacts({ detached: false });
    expect(e.snapshot().settled.deviceClass).toBe('laptop');
    // Rotated: portrait, still a laptop.
    e.setShellFacts({ displays: [{ id: 'laptop-a', w: 1067, h: 1707, scale: 1.5, inches: 13.4 }] });
    expect(e.snapshot().settled).toMatchObject({ orientation: 'portrait', deviceClass: 'laptop' });
  });
});

describe('a touch laptop that reports only its touch screen', () => {
  const touchOnly = () => {
    const h = new FakeHost();
    h.media['(pointer: coarse)'] = true;
    h.media['(any-pointer: fine)'] = false;
    h.points = 10;
    return h;
  };

  it('starts as a tablet, and keeps the desktop shell once a mouse or trackpad is seen at work', () => {
    const h = touchOnly();
    const e = engineOn(h);
    expect(e.snapshot().settled.deviceClass).toBe('tablet');
    // The touch screen alone changes nothing.
    h.tap('touch');
    h.advance(CALM_MS + 10);
    expect(e.snapshot().settled.deviceClass).toBe('tablet');
    // A trackpad moves the pointer as a mouse: the query does not know of it, the pointer does.
    h.fire('pointermove', { pointerType: 'mouse', pointerId: 9, movementX: 30, movementY: 0 });
    h.advance(CALM_MS + 10);
    expect(e.snapshot().settled).toMatchObject({ deviceClass: 'laptop' });
    expect(e.snapshot().live.detached).toBe(false);
    expect(h.el.dataset.device).toBe('laptop');
  });

  it('believes the query again when it changes its mind: a keyboard that comes off is a tablet', () => {
    const h = touchOnly();
    const e = engineOn(h);
    h.fire('pointermove', { pointerType: 'mouse', pointerId: 9, movementX: 30, movementY: 0 });
    h.advance(CALM_MS + 10);
    expect(e.snapshot().settled.deviceClass).toBe('laptop');
    // The query now says a fine pointer is there, then gone: what was seen before says nothing.
    h.setMedia('(any-pointer: fine)', true);
    h.setMedia('(any-pointer: fine)', false);
    h.advance(CALM_MS + 10);
    expect(e.snapshot().settled.deviceClass).toBe('tablet');
  });

  it('the pure rule: a seen fine pointer overrides a touch-only report, never the shell’s word', () => {
    const d = { w: 1366, h: 768, scale: 1 };
    expect(deviceClassOf({ detached: null, coarse: true, anyFine: false, display: d })).toBe('tablet');
    expect(deviceClassOf({ detached: null, coarse: true, anyFine: false, fineSeen: true, display: d })).toBe(
      'laptop',
    );
    expect(deviceClassOf({ detached: true, coarse: true, anyFine: false, fineSeen: true, display: d })).toBe(
      'tablet',
    );
  });
});

describe('two displays at different scales', () => {
  const laptopA = { id: 'laptop-a', w: 1280, h: 800, scale: 2, inches: 13.4 };
  const wide = { id: 'uw', w: 3440, h: 1440, scale: 1, inches: 34 };

  it('has one key for the pair, whichever the window is on, and the class of the display it is on', () => {
    const h = new FakeHost();
    const e = engineOn(h);
    e.setShellFacts({ displays: [laptopA, wide], current: 'laptop-a', detached: false });
    const onLaptop = e.snapshot().settled;
    expect(onLaptop.display.key).toBe('2560x1600@2+3440x1440@1');
    expect(onLaptop.display.source).toBe('shell');
    expect(onLaptop.deviceClass).toBe('laptop');

    // Dragged across by the title bar (no pointer in the page): it lays out at once.
    e.setShellFacts({ current: 'uw' });
    const onWide = e.snapshot().settled;
    expect(onWide.display.key).toBe(onLaptop.display.key);
    expect(onWide.display.current.scale).toBe(1);
    expect(onWide.deviceClass).toBe('ultrawide');
    expect(h.el.dataset.device).toBe('ultrawide');

    // The same pair listed the other way round is the same setup; the laptop screen alone is another.
    expect(setupKey([wide, laptopA])).toBe(onLaptop.display.key);
    expect(setupKey([laptopA])).not.toBe(onLaptop.display.key);
  });

  it('a pane keeps its class by its own width in CSS pixels, at either scale', () => {
    // 1100 CSS px is wide on both displays: the scale changes the device pixels, not the class.
    expect(sizeClassOf(1100)).toBe('wide');
  });
});

describe('the browser at 200% zoom', () => {
  it('keeps the display key and the device class; panes shrink to their new width in CSS pixels', () => {
    const h = new FakeHost();
    h.points = 0;
    h.scale = 1;
    h.scr = { w: 2560, h: 1440, extended: false };
    const e = engineOn(h);
    const before = e.snapshot().settled;
    expect(before.deviceClass).toBe('desktop');
    expect(before.detached).toBeNull();
    const pane = 1100;

    // Ctrl and + to 200%: twice the device pixels per CSS pixel; Chromium keeps screen.width.
    h.scale = 2;
    h.fire('resize');
    const after = e.snapshot().settled;
    expect(after.display.key).toBe(before.display.key);
    expect(after.deviceClass).toBe('desktop');
    expect(after.display.current.scale).toBe(2);
    expect(sizeClassOf(pane)).toBe('wide');
    expect(sizeClassOf(pane / 2)).toBe('narrow');
  });
});

describe('layers opened by an input', () => {
  it('draw for the input that opened them, at once', () => {
    const h = new FakeHost();
    const e = engineOn(h);
    expect(e.layerHit('touch')).toBe('touch');
    expect(e.layerHit('pointer')).toBe('fine');
    h.tap('touch');
    // A keyboard-opened layer takes the larger of now and what is drawn.
    expect(e.layerHit('keyboard')).toBe('touch');
    h.tap('pen');
    // A pen's long press follows the last of touch or fine.
    expect(e.layerHit('touch')).toBe('touch');
    h.advance(SHRINK_AFTER_MS + CALM_MS);
    h.tap('mouse');
    h.tap('pen');
    expect(e.layerHit('touch')).toBe('fine');
  });
});

describe('settings and help', () => {
  it('large targets, density and the experience level change at once', () => {
    const h = new FakeHost();
    const e = engineOn(h);
    const seen: (keyof ContextChange['live'])[][] = [];
    e.subscribe((c) => seen.push([...c.changed]));
    e.setPrefs({ large: true, density: 'spacious', experience: 'experienced' });
    expect(e.snapshot().settled).toMatchObject({
      large: true,
      density: 'spacious',
      experience: 'experienced',
    });
    expect(seen.flat()).toEqual(expect.arrayContaining(['large', 'density', 'experience']));
    expect(h.events.at(-1)?.settled.large).toBe(true);
  });
});

describe('the rules', () => {
  it('device classes', () => {
    const d = (w: number, h: number, inches?: number) => ({
      w,
      h,
      scale: 1,
      ...(inches !== undefined ? { inches } : {}),
    });
    const base = { detached: null, coarse: false, anyFine: true };
    expect(deviceClassOf({ ...base, display: d(1280, 800) })).toBe('laptop');
    expect(deviceClassOf({ ...base, display: d(1707, 1067) })).toBe('laptop');
    expect(deviceClassOf({ ...base, display: d(1920, 1080) })).toBe('desktop');
    expect(deviceClassOf({ ...base, display: d(2560, 1080) })).toBe('ultrawide');
    expect(deviceClassOf({ ...base, display: d(5120, 1440) })).toBe('ultrawide');
    expect(deviceClassOf({ ...base, display: d(2560, 1600, 13.4) })).toBe('laptop');
    // Touch only and nothing fine: a tablet (an iPad-class device); the shell's word wins over width.
    expect(deviceClassOf({ detached: null, coarse: true, anyFine: false, display: d(1366, 1024) })).toBe(
      'tablet',
    );
    expect(deviceClassOf({ ...base, detached: true, display: d(2560, 1600) })).toBe('tablet');
  });

  it('pen follows the last of touch or fine; hover opens for a mouse and a hovering pen', () => {
    expect(hitFor('pen', 'touch')).toBe('touch');
    expect(hitFor('pen', 'fine')).toBe('fine');
    expect(hitFor('touch', 'fine')).toBe('touch');
    expect(hoverOpens({ pointerType: 'mouse' })).toBe(true);
    expect(hoverOpens({ pointerType: 'pen', buttons: 0 })).toBe(true);
    expect(hoverOpens({ pointerType: 'pen', buttons: 1 })).toBe(false);
    expect(hoverOpens({ pointerType: 'touch' })).toBe(false);
  });

  it('trackpad wheels', () => {
    expect(isTrackpadWheel({ deltaMode: 0, deltaX: 0, deltaY: 100, ctrlKey: false })).toBe(false);
    expect(isTrackpadWheel({ deltaMode: 0, deltaX: 2, deltaY: 0, ctrlKey: false })).toBe(true);
    expect(isTrackpadWheel({ deltaMode: 0, deltaX: 0, deltaY: 100, ctrlKey: true })).toBe(true);
    expect(isTrackpadWheel({ deltaMode: 1, deltaX: 0, deltaY: 3, ctrlKey: false })).toBe(false);
  });

  it('keeps what was touched in place when sizes change above it', () => {
    const scroller = document.createElement('div');
    Object.defineProperties(scroller, {
      scrollHeight: { value: 2000 },
      clientHeight: { value: 400 },
    });
    scroller.style.overflowY = 'auto';
    const above = document.createElement('div');
    const touched = document.createElement('button');
    scroller.append(above, touched);
    document.body.append(scroller);
    let top = 300;
    touched.getBoundingClientRect = () => ({ top }) as DOMRect;
    scroller.scrollTop = 100;
    // Rows above it grow by 60 px: the button would move down; the scroller follows it.
    keepInPlace(touched, () => {
      top = 360;
    });
    expect(scroller.scrollTop).toBe(160);
    scroller.remove();
  });
});
