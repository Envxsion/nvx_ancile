/**
 * Motion intents (D11, DX4): each intent's forms in both worlds, Reduced motion, Still and each fidelity mode;
 * springs by the clock and interruptible; the four-beat stagger and its cap; morphs between boxes of any size;
 * playing on the compositor only, from wherever an element is; the old presets as aliases; the mark's live
 * states. The numbers come from DX1 §09 (the direction wins over the row text).
 */

import {
  type Channel,
  CURVE,
  contextKey,
  DEFAULT_MOTION_CONTEXT,
  type Fidelity,
  INTENT_NAMES,
  INTENTS,
  intentCssVars,
  intentTiming,
  layerMs,
  MARK_LIVE,
  type MotionContext,
  markMotion,
  overshootOf,
  PERFORMANCE_PACE,
  PRESET_INTENT,
  pearlRing,
  planMorph,
  playIntent,
  QUIET_MAX_MS,
  readMotionContext,
  resolveIntent,
  reverseOf,
  SpringValue,
  spring,
  springAt,
  springFor,
  springLinear,
  springProgress,
  staggerPlan,
  subscribeMotionContext,
  toMotionTransition,
} from '@nvx/aperture';
import { afterEach, describe, expect, it, vi } from 'vitest';

const ctx = (over: Partial<MotionContext> = {}): MotionContext => ({ ...DEFAULT_MOTION_CONTEXT, ...over });
const WORLDS = ['day', 'night'] as const;
const FIDS: Fidelity[] = ['performance', 'balanced', 'beautiful'];

afterEach(() => {
  for (const a of ['data-theme', 'data-motion', 'data-fid', 'data-fx', 'data-look'])
    document.documentElement.removeAttribute(a);
});

describe('the intents', () => {
  it('are the ten of DX1 §09, each with both worlds, both quiet forms, every fidelity mode and a budget', () => {
    expect(INTENT_NAMES).toEqual([
      'respond',
      'arrive',
      'withdraw',
      'lift',
      'acknowledge',
      'think',
      'stream',
      'handoff',
      'transform',
      'alert',
    ]);
    for (const n of INTENT_NAMES) {
      const s = INTENTS[n];
      expect(s.name).toBe(n);
      expect(s.day.look.length).toBeGreaterThan(4);
      expect(s.night.look.length).toBeGreaterThan(4);
      expect(s.reduced.ms).toBeLessThanOrEqual(QUIET_MAX_MS);
      expect(s.still.ms).toBeLessThan(QUIET_MAX_MS);
      for (const f of FIDS) expect(s.fidelity[f].length, `${n} ${f}`).toBeGreaterThan(0);
      expect(s.budget.slowFramePct).toBeGreaterThanOrEqual(0);
      expect(s.budget.mainMsPerFrame).toBeGreaterThan(0);
    }
  });

  it('keep the numbers of the direction: Respond under 50 ms, Arrive 180 to 240 by Day and 220 to 300 by Night', () => {
    for (const w of WORLDS) expect(resolveIntent('respond', ctx({ world: w })).ms).toBeLessThan(50);
    expect(layerMs(INTENTS.arrive.day, 4)).toBe(180);
    expect(layerMs(INTENTS.arrive.day, 2)).toBe(240);
    expect(layerMs(INTENTS.arrive.night, 4)).toBe(220);
    expect(layerMs(INTENTS.arrive.night, 2)).toBe(300);
    expect(INTENTS.withdraw.day.ms).toBe(140);
    expect(INTENTS.withdraw.night.ms).toBe(160);
  });

  it('nearer moves faster: the raised layer settles sooner than the work layer', () => {
    const near = resolveIntent('arrive', ctx(), { layer: 4 }).ms;
    const work = resolveIntent('arrive', ctx(), { layer: 2 }).ms;
    expect(near).toBeLessThan(work);
  });

  it('Day springs are stiff and well damped; Night is looser and longer', () => {
    for (const n of INTENT_NAMES) {
      const day = resolveIntent(n, ctx({ world: 'day', look: 'lime' }));
      const night = resolveIntent(n, ctx({ world: 'night', look: 'basalt' }));
      expect(night.ms, n).toBeGreaterThanOrEqual(day.ms);
      if (day.spring && night.spring) {
        expect(day.spring.stiffness, n).toBeGreaterThan(night.spring.stiffness);
        expect(night.spring.ratio, n).toBeLessThanOrEqual(day.spring.ratio);
      }
    }
  });

  it('only Lift and settle may overshoot', () => {
    for (const n of INTENT_NAMES)
      for (const w of WORLDS) {
        const r = resolveIntent(n, ctx({ world: w }));
        const over = r.spring ? overshootOf(r.spring) : 0;
        if (n === 'lift') expect(over, `${n} ${w}`).toBeGreaterThan(0.001);
        else expect(over, `${n} ${w}`).toBe(0);
      }
    // A small overshoot, never a wobble.
    expect(overshootOf(resolveIntent('lift', ctx({ world: 'day' })).spring as never)).toBeLessThan(0.05);
    expect(overshootOf(resolveIntent('lift', ctx({ world: 'night' })).spring as never)).toBeLessThan(0.08);
  });

  it('Reduced motion: nothing moves, a fade of 120 ms or less, and the meaning stays', () => {
    for (const n of INTENT_NAMES)
      for (const w of WORLDS) {
        const r = resolveIntent(n, ctx({ world: w, motion: 'reduced' }));
        expect(r.moves, n).toBe(false);
        expect(r.spring).toBeNull();
        expect(r.travel).toEqual({ x: 0, y: 0, scale: 1 });
        expect(r.ms).toBeLessThanOrEqual(120);
        expect(r.loopMs).toBeNull();
        expect(r.light).toBe('none');
        expect(r.channels).not.toContain('move');
        expect(r.channels).not.toContain('loop');
        expect(r.look).toBe(INTENTS[n].reduced.look);
      }
  });

  it('Still: only what carries meaning, an instant change or a fade under 120 ms', () => {
    for (const n of INTENT_NAMES) {
      const r = resolveIntent(n, ctx({ motion: 'still' }));
      expect(r.moves).toBe(false);
      expect(r.ms).toBeLessThan(120);
      expect(r.channels.every((c) => c === 'fade')).toBe(true);
      if (INTENTS[n].still.kind === 'instant') expect(r.ms).toBe(0);
    }
  });

  it('each fidelity mode keeps its channels; meaning and layout never change between modes', () => {
    for (const n of INTENT_NAMES) {
      const by = Object.fromEntries(FIDS.map((f) => [f, resolveIntent(n, ctx({ fidelity: f }))]));
      for (const f of FIDS) expect(by[f]?.channels).toEqual(INTENTS[n].fidelity[f]);
      // Performance draws shorter, plainer motion; Balanced and Beautiful share the same timing.
      expect(by.balanced?.ms).toBe(by.beautiful?.ms);
      if (n !== 'respond')
        expect(by.performance?.ms).toBe(Math.round((by.balanced?.ms ?? 0) * PERFORMANCE_PACE));
      // Travel is the same wherever it moves: fidelity never changes where a thing ends up.
      for (const f of FIDS) if (by[f]?.moves) expect(by[f]?.travel).toEqual(by.beautiful?.travel);
      expect(by.performance?.light).toBe('none');
    }
    expect(resolveIntent('arrive', ctx({ fidelity: 'balanced' })).light).toBe('soft');
    expect(resolveIntent('arrive', ctx({ fidelity: 'beautiful' })).light).toBe('full');
  });

  it("the governor's lite step drops light and loops, never the timing", () => {
    for (const n of INTENT_NAMES) {
      const full = resolveIntent(n, ctx({ fidelity: 'beautiful' }));
      const lite = resolveIntent(n, ctx({ fidelity: 'beautiful', effects: 'lite' }));
      expect(lite.ms).toBe(full.ms);
      expect(lite.channels).not.toContain<Channel>('light');
      expect(lite.channels).not.toContain<Channel>('loop');
      expect(lite.light).toBe('none');
    }
  });

  it('nothing loops except work that is running: only Think has a loop', () => {
    for (const n of INTENT_NAMES) {
      const r = resolveIntent(n, ctx({ fidelity: 'beautiful' }));
      expect(r.loopMs !== null, n).toBe(n === 'think');
      expect(INTENTS[n].loops).toBe(n === 'think');
    }
    // Performance keeps the steps (a trace) and drops the loop.
    const perf = resolveIntent('think', ctx({ fidelity: 'performance' }));
    expect(perf.loopMs).toBeNull();
    expect(perf.channels).toContain('trace');
  });

  it('a look brings its own settle, inside 0.85 to 1.2 of the world', () => {
    const base = resolveIntent('arrive', ctx({ world: 'day', look: 'lime' })).ms;
    expect(resolveIntent('arrive', ctx({ world: 'day', look: 'ivory-silk' })).ms).toBeGreaterThan(base);
    expect(resolveIntent('arrive', ctx({ world: 'day', look: 'chalk-paper' })).ms).toBeLessThan(base);
    expect(resolveIntent('arrive', ctx({ world: 'day', look: 'unknown-look' })).ms).toBe(base);
  });

  it('throws a plain error for an intent that does not exist', () => {
    expect(() => resolveIntent('wobble' as never)).toThrow(/no motion intent called "wobble"/);
  });
});

describe('springs by the clock', () => {
  it('settle within 1% in the time they are given, at any ratio', () => {
    for (const [ms, ratio] of [
      [180, 1],
      [300, 1],
      [260, 0.8],
      [340, 0.72],
      [200, 1.4],
    ] as const) {
      const s = springFor(ms, ratio);
      const p = springProgress(s, ms);
      expect(Math.abs(1 - p), `${ms} ${ratio}`).toBeLessThanOrEqual(0.0101);
      // ...and not long before: a quarter of the way in, it is still well short.
      expect(springProgress(s, ms / 4)).toBeLessThan(0.95);
    }
  });

  it('are worked out from the time since the move began, so 60 Hz and 180 Hz draw the same curve', () => {
    const s = springFor(260, 0.8);
    // Step a value frame by frame at two refresh rates; both land on the closed form.
    for (const hz of [60, 180]) {
      const v = new SpringValue(0, s);
      v.set(100, 0);
      const dt = 1000 / hz;
      let t = 0;
      while (t < 130) t += dt;
      expect(v.at(t).value).toBeCloseTo(100 - springAt(s, 100, 0, t / 1000).x * 1, 6);
    }
  });

  it('are interruptible: a new target carries on from where the value is, at the speed it has', () => {
    const s = springFor(240, 1);
    const v = new SpringValue(0, s);
    v.set(100, 0);
    const mid = v.at(80);
    expect(mid.value).toBeGreaterThan(0);
    expect(mid.value).toBeLessThan(100);
    v.set(0, 80);
    const after = v.at(80);
    expect(after.value).toBeCloseTo(mid.value, 6);
    expect(after.velocity).toBeCloseTo(mid.velocity, 6);
    expect(v.settled(80 + 240 * 3)).toBe(true);
    v.jump(5, 1000);
    expect(v.at(1000).value).toBe(5);
  });

  it('are written as CSS linear() ending exactly on 1, for WAAPI and CSS', () => {
    const l = springLinear(springFor(260, 0.8));
    expect(l.startsWith('linear(0, ')).toBe(true);
    expect(l.endsWith(', 1)')).toBe(true);
    // The overshoot is in the curve.
    expect(Math.max(...l.slice(7, -1).split(', ').map(Number))).toBeGreaterThan(1);
  });

  it('refuse a time or ratio that is not above 0', () => {
    expect(() => springFor(0)).toThrow(/settle time above 0/);
    expect(() => springFor(100, 0)).toThrow(/damping ratio above 0/);
  });
});

describe('the four-beat stagger', () => {
  it('gives the first four rows a beat each, then everything else lands together', () => {
    const p = staggerPlan(10, ctx({ world: 'day' }));
    expect([0, 1, 2, 3].map((i) => p.rows(i))).toEqual([
      { kind: 'arrive', delay: 0 },
      { kind: 'arrive', delay: 40 },
      { kind: 'arrive', delay: 80 },
      { kind: 'arrive', delay: 120 },
    ]);
    expect(p.rows(4)).toEqual({ kind: 'fade', delay: 160 });
    expect(p.rows(9)).toEqual({ kind: 'fade', delay: 160 });
    // Never a slow cascade: the last row has landed by four beats and one arrival.
    expect(p.totalMs).toBe(160 + resolveIntent('arrive', ctx({ world: 'day' })).ms);
  });

  it('a long list has no per-row springs: rows after the beats are one group', () => {
    const p = staggerPlan(500, ctx());
    expect(p.grouped).toBe(true);
    expect(p.animatedRows).toBe(4);
    expect(p.rows(250).kind).toBe('group');
    expect(staggerPlan(10_000, ctx()).totalMs).toBe(p.totalMs);
  });

  it('Reduced motion is one fade for all; Still is nothing', () => {
    const r = staggerPlan(30, ctx({ motion: 'reduced' }));
    expect(r.rows(0)).toEqual({ kind: 'fade', delay: 0 });
    expect(r.rows(29)).toEqual({ kind: 'fade', delay: 0 });
    expect(r.beatMs).toBe(0);
    const s = staggerPlan(30, ctx({ motion: 'still' }));
    expect(s.totalMs).toBeLessThan(120);
    expect(staggerPlan(0, ctx()).rows(0).kind).toBe('none');
  });
});

describe('morphs', () => {
  const chip = { left: 100, top: 100, width: 80, height: 28 };
  it('close in size: the new element grows from the old box, and the old fades into the new one', () => {
    const p = planMorph(chip, { left: 140, top: 80, width: 200, height: 60 }, ctx());
    expect(p.kind).toBe('morph');
    expect(p.origin).toBe('top left');
    expect(p.enter.from).toMatchObject({ x: -40, y: 20, scaleX: 0.4, opacity: 0 });
    expect(p.exit.to.opacity).toBe(0);
  });

  it('panes of very different sizes are clamped: centre to centre, one scale, never past 3x', () => {
    const pane = { left: 400, top: 0, width: 900, height: 700 };
    const p = planMorph(chip, pane, ctx());
    expect(p.kind).toBe('clamped');
    expect(p.enter.from.scale).toBeGreaterThanOrEqual(1 / 3);
    expect(p.enter.from.scale).toBeLessThanOrEqual(3);
    expect(p.enter.from.scaleX).toBeUndefined();
  });

  it('Reduced motion and Still are a cross-fade; a box that cannot be measured is a cross-fade too', () => {
    expect(
      planMorph(chip, { left: 0, top: 0, width: 300, height: 200 }, ctx({ motion: 'reduced' })).kind,
    ).toBe('fade');
    expect(planMorph(chip, { left: 0, top: 0, width: 300, height: 200 }, ctx({ motion: 'still' })).kind).toBe(
      'fade',
    );
    expect(planMorph(null, chip, ctx()).kind).toBe('fade');
    expect(planMorph(chip, { left: 0, top: 0, width: 0, height: 0 }, ctx()).kind).toBe('none');
  });
});

/** An element with a fake WAAPI that records what it was asked to animate. */
function animated() {
  const el = document.createElement('div');
  const calls: { keyframes: Keyframe[]; opts: KeyframeAnimationOptions; cancelled: boolean }[] = [];
  (el as unknown as { animate: unknown }).animate = (
    keyframes: Keyframe[],
    opts: KeyframeAnimationOptions,
  ) => {
    const rec = { keyframes, opts, cancelled: false };
    calls.push(rec);
    let resolve: () => void = () => {};
    const finished = new Promise<void>((r) => {
      resolve = r;
    });
    return {
      finished,
      cancel: () => {
        rec.cancelled = true;
        resolve();
      },
      finish: () => resolve(),
    };
  };
  document.body.append(el);
  return { el, calls };
}

describe('playing an intent', () => {
  it('animates transform and opacity only, transforms on the spring written as linear()', () => {
    const { el, calls } = animated();
    const h = playIntent(el, 'arrive', {}, { ctx: ctx({ world: 'day' }) });
    expect(h.animating).toBe(true);
    const props = new Set(calls.flatMap((c) => c.keyframes.flatMap((k) => Object.keys(k))));
    expect([...props].sort()).toEqual(['opacity', 'transform']);
    const move = calls.find((c) => 'transform' in (c.keyframes[0] ?? {}));
    expect(String(move?.opts.easing)).toMatch(/^linear\(/);
    expect(move?.keyframes[0]?.transform).toBe('translate(0px, -6px)');
    el.remove();
  });

  it('Reduced motion keeps only a short fade; Still with an instant form does nothing', () => {
    const { el, calls } = animated();
    playIntent(el, 'arrive', {}, { ctx: ctx({ motion: 'reduced' }) });
    expect(calls).toHaveLength(1);
    expect(Object.keys(calls[0]?.keyframes[0] ?? {})).toEqual(['opacity']);
    expect(calls[0]?.opts.duration).toBeLessThanOrEqual(120);
    const h = playIntent(el, 'withdraw', {}, { ctx: ctx({ motion: 'still' }) });
    expect(h.animating).toBe(false);
    el.remove();
  });

  it('a new intent mid-flight starts from where the element is on screen, never the far end', () => {
    const { el, calls } = animated();
    const day = ctx({ world: 'day' });
    playIntent(el, 'arrive', { from: { scale: 0.96, opacity: 0 } }, { ctx: day });
    // Halfway: what the browser draws now.
    el.style.transform = 'matrix(0.98, 0, 0, 0.98, 0, 0)';
    el.style.opacity = '0.5';
    playIntent(el, 'withdraw', reverseOf({ from: { scale: 0.96, opacity: 0 }, to: {} }), { ctx: day });
    expect(calls.slice(0, 2).every((c) => c.cancelled)).toBe(true);
    const back = calls.slice(2);
    expect(back.find((c) => 'transform' in (c.keyframes[0] ?? {}))?.keyframes[0]?.transform).toBe(
      'matrix(0.98, 0, 0, 0.98, 0, 0)',
    );
    expect(back.find((c) => 'opacity' in (c.keyframes[0] ?? {}))?.keyframes[0]?.opacity).toBe(0.5);
    el.remove();
  });

  it('without WAAPI nothing animates and it is finished at once', async () => {
    const el = document.createElement('div');
    const h = playIntent(el, 'arrive');
    expect(h.animating).toBe(false);
    await expect(h.finished).resolves.toBeUndefined();
  });
});

describe('where motion is drawn', () => {
  it('reads the world, motion form, fidelity, governor and look from <html>', () => {
    const r = document.documentElement;
    r.dataset.theme = 'light';
    r.dataset.motion = 'reduced';
    r.dataset.fid = 'beautiful';
    r.dataset.fx = 'lite';
    r.dataset.look = 'sandstone';
    expect(readMotionContext()).toEqual({
      world: 'day',
      motion: 'reduced',
      fidelity: 'beautiful',
      effects: 'lite',
      look: 'sandstone',
    });
    r.dataset.fid = 'nonsense';
    expect(readMotionContext().fidelity).toBe('balanced');
  });

  it('says when it changes (data-fid mid-animation included), and a move in flight keeps its timing', async () => {
    const seen = vi.fn();
    const stop = subscribeMotionContext(seen);
    const { el, calls } = animated();
    document.documentElement.dataset.fid = 'balanced';
    playIntent(el, 'arrive');
    const before = calls.map((c) => c.opts.duration);
    document.documentElement.dataset.fid = 'performance';
    await new Promise((r) => setTimeout(r, 0));
    expect(seen).toHaveBeenCalled();
    expect(calls.map((c) => c.opts.duration)).toEqual(before);
    // The next move reads the new mode.
    const next = playIntent(el, 'arrive');
    expect(next.resolved.fidelity).toBe('performance');
    stop();
    el.remove();
  });

  it('a stable key per context', () => {
    expect(contextKey(ctx())).toBe(contextKey(ctx()));
    expect(contextKey(ctx({ fidelity: 'beautiful' }))).not.toBe(contextKey(ctx()));
  });
});

describe('for CSS and Motion', () => {
  it('every intent as CSS custom properties, in the context in force', () => {
    const v = intentCssVars(ctx({ world: 'day' }));
    expect(Object.keys(v)).toHaveLength(INTENT_NAMES.length * 4);
    expect(v['--mi-arrive-ms']).toBe(`${resolveIntent('arrive', ctx({ world: 'day' })).ms}ms`);
    expect(v['--mi-arrive-ease']).toMatch(/^linear\(/);
    expect(v['--mi-withdraw-ease']).toBe(`cubic-bezier(${CURVE.in.join(', ')})`);
    expect(intentCssVars(ctx({ motion: 'reduced' }))['--mi-arrive-ms']).toBe('120ms');
  });

  it('a Motion transition: a spring for transforms with opacity on a tween, or a tween', () => {
    const t = toMotionTransition(resolveIntent('arrive', ctx()));
    expect(t).toMatchObject({ type: 'spring', mass: 1, opacity: { ease: CURVE.out } });
    expect(toMotionTransition(resolveIntent('withdraw', ctx()))).toEqual({ duration: 0.16, ease: CURVE.in });
    expect(toMotionTransition(resolveIntent('withdraw', ctx({ motion: 'still' })))).toEqual({ duration: 0 });
    expect(intentTiming(resolveIntent('lift', ctx())).easing).toMatch(/^linear\(/);
  });

  it('the five old presets are aliases of the intents they always meant', () => {
    expect(PRESET_INTENT).toEqual({
      snappy: 'transform',
      smooth: 'arrive',
      gentle: 'arrive',
      playful: 'acknowledge',
      ticker: 'transform',
    });
    document.documentElement.dataset.theme = 'light';
    expect(spring.smooth).toEqual(toMotionTransition(resolveIntent('arrive', readMotionContext())));
    document.documentElement.dataset.motion = 'reduced';
    expect(spring.snappy).toEqual({ duration: 0.12, ease: CURVE.out });
  });
});

describe("the mark's live states (the Pearled ring)", () => {
  it('the ring grows a pearl per step and never closes', () => {
    expect(pearlRing(0)).toEqual({ sweep: 240, taken: 0, left: 2 });
    expect(pearlRing(1)).toEqual({ sweep: 280, taken: 1, left: 1 });
    expect(pearlRing(2)).toEqual({ sweep: 320, taken: 2, left: 0 });
    // Past the last pearl it stops, still open.
    expect(pearlRing(50).sweep).toBe(320);
    expect(pearlRing(50, 9).sweep).toBeLessThan(360);
    expect(pearlRing(Number.NaN)).toEqual(pearlRing(0));
  });

  it('working moves on Think, waiting on you on Alert (one pulse, never a loop), idle is still', () => {
    expect(MARK_LIVE.thinking).toBe('working');
    expect(MARK_LIVE.streaming).toBe('working');
    expect(MARK_LIVE.ask).toBe('waiting');
    const w = markMotion('thinking', { ctx: ctx({ fidelity: 'beautiful' }) });
    expect(w.intent).toBe('think');
    expect(w.loopMs).toBeGreaterThan(0);
    expect(markMotion('thinking', { steps: 1, ctx: ctx() })).toMatchObject({
      loopMs: null,
      ring: { sweep: 280 },
    });
    const ask = markMotion('ask', { ctx: ctx({ world: 'night' }) });
    expect(ask.intent).toBe('alert');
    expect(ask.loopMs).toBeNull();
    expect(ask.pulseMs).toBeGreaterThan(0);
    expect(markMotion('idle', { ctx: ctx() })).toMatchObject({ intent: null, strong: false, loopMs: null });
    expect(markMotion('offline', { ctx: ctx() }).intent).toBe('withdraw');
  });

  it('Reduced motion: the ring holds at the length reached, at full strength, so working never reads as idle', () => {
    const r = markMotion('thinking', { steps: 1, ctx: ctx({ motion: 'reduced' }) });
    expect(r).toMatchObject({ strong: true, loopMs: null, pulseMs: 0, ring: { sweep: 280, left: 1 } });
    expect(markMotion('ask', { ctx: ctx({ motion: 'reduced' }) }).pulseMs).toBe(0);
    // Performance keeps the steps and drops the repeating cycle.
    expect(markMotion('thinking', { ctx: ctx({ fidelity: 'performance' }) }).loopMs).toBeNull();
  });
});
