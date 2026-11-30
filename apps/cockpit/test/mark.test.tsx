/**
 * The mark in the titlebar never freezes: every part that turns, breathes,
 * beats or shakes is a box of its own (an outermost <svg>), so the browser
 * runs its animation on the compositor. A transform on a path inside one
 * SVG is redrawn on the main thread every frame, and the ring stopped
 * whenever the app was busy, an answer streaming in above all.
 */

import {
  AncileMark,
  MARK,
  type MarkCutName,
  type MarkState,
  markCutFor,
  proRingOpacity,
  REACH_CAP,
  RING,
  ringGapPx,
  ringReach,
} from '@nvx/aperture';
import { render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { read, splitTop, stripComments, tokensFor, topRules } from './tokenCss';

const css = stripComments(read('../../../packages/aperture/src/ancile.css'));
/** Every selector in ancile.css that moves something: an animation, or a translate. */
const moving = topRules(css)
  .filter((r) => /(^|[;\s])(animation(-name)?|translate|rotate|scale)\s*:/.test(r.body))
  .flatMap((r) => splitTop(r.prelude, ','))
  .map((s) => s.trim())
  .filter((s) => s.includes('ancile-mark'));

const STATES: MarkState[] = ['idle', 'thinking', 'streaming', 'ask', 'offline', 'alarm'];

describe('the mark animates on the compositor', () => {
  it('finds the rules that move it', () => {
    expect(moving.length).toBeGreaterThanOrEqual(6);
  });

  it.each(STATES)('in %s, everything that moves is a box, never a shape inside an SVG', (state) => {
    const { container } = render(<AncileMark size={22} state={state} />);
    const mark = container.querySelector('.ancile-mark');
    expect(mark?.tagName.toLowerCase()).toBe('span');
    let matched = 0;
    for (const sel of moving) {
      for (const el of container.querySelectorAll(sel)) {
        matched++;
        // An outermost <svg> (or an HTML element) has no ownerSVGElement.
        expect((el as SVGElement).ownerSVGElement ?? null, `${sel} moves a shape inside an SVG`).toBeNull();
      }
    }
    if (state !== 'offline' && state !== 'idle') expect(matched).toBeGreaterThan(0);
  });

  it('keeps the geometry: the four parts on one 34-unit grid, the size asked for', () => {
    const { container } = render(<AncileMark size={44} label="NVX Ancile" />);
    const mark = container.querySelector<HTMLElement>('.ancile-mark');
    expect(mark).toHaveAttribute('role', 'img');
    expect(mark).toHaveAttribute('aria-label', 'NVX Ancile');
    expect(mark?.style.width).toBe('44px');
    const parts = [...container.querySelectorAll('svg.ancile-mark__part')];
    expect(parts.map((p) => p.getAttribute('class'))).toEqual([
      'ancile-mark__part half half-l',
      'ancile-mark__part half half-r',
      'ancile-mark__part inner',
      'ancile-mark__part pearls pearl pearl-1',
      'ancile-mark__part pearls pearl pearl-2',
      'ancile-mark__part core',
    ]);
    for (const p of parts) expect(p.getAttribute('viewBox')).toBe('0 0 34 34');
  });
});

/** x → 34 − x on every "x,y" pair: the right half is the left one mirrored about the centre line. */
const mirror = (d: string) =>
  d.replace(/(-?[\d.]+),(-?[\d.]+)/g, (_, x, y) => `${+(34 - +x).toFixed(2)},${y}`);

const marked = (c: HTMLElement) => ({
  left: c.querySelector('.half-l path'),
  right: c.querySelector('.half-r path'),
  ring: c.querySelector('.inner .arc:not(.glint)'),
  core: c.querySelector('.core circle:not(.glint)'),
});

describe('the mark is option C, Pearled: two halves, an open ring with pearls, in three cuts', () => {
  it('chooses the cut by the size it is shown at', () => {
    expect([12, 16, 20, 21, 22, 32, 40, 41, 44, 128].map(markCutFor)).toEqual([
      'favicon',
      'favicon',
      'favicon',
      'small',
      'small',
      'small',
      'small',
      'master',
      'master',
      'master',
    ]);
  });

  it.each([
    [16, MARK.favicon],
    [22, MARK.small],
    [44, MARK],
    [128, MARK],
  ])('draws the cut for %i px', (size, cut) => {
    const { container } = render(<AncileMark size={size} />);
    const p = marked(container);
    expect(p.left?.getAttribute('d')).toBe(cut.left);
    expect(p.right?.getAttribute('d')).toBe(cut.right);
    expect(container.querySelector('.half-l')?.getAttribute('stroke-width')).toBe(String(cut.stroke));
    expect(p.core?.getAttribute('r')).toBe(String(cut.core.r));
    if (cut.inner) {
      expect(p.ring?.getAttribute('d')).toBe(cut.inner);
      expect(container.querySelector('.inner')?.getAttribute('stroke-width')).toBe(String(cut.ringStroke));
      expect(p.ring?.getAttribute('opacity')).toBe(String(cut.opacity.inner));
    } else {
      expect(container.querySelector('.inner')).toBeNull();
    }
  });

  it('lets a prop override the cut', () => {
    const { container } = render(<AncileMark size={128} cut="favicon" />);
    expect(marked(container).left?.getAttribute('d')).toBe(MARK.favicon.left);
  });

  it('keeps both halves at full weight, the ring at 0.62, two pearls and the core at r 1.8 in the master cut', () => {
    const { container } = render(<AncileMark size={44} />);
    const p = marked(container);
    expect(p.left?.getAttribute('opacity')).toBe('1');
    expect(p.right?.getAttribute('opacity')).toBe('1');
    expect(p.ring?.getAttribute('opacity')).toBe('0.62');
    expect(p.ring?.getAttribute('d')).toBe('M17,12.6 A4.4,4.4 0 1 1 17,21.4 A4.4,4.4 0 1 1 17,12.6');
    expect(p.ring?.getAttribute('pathLength')).toBe('360');
    expect(p.core?.getAttribute('r')).toBe('1.8');
    expect(
      [...container.querySelectorAll('.pearl circle:not(.glint)')].map((c) => [
        c.getAttribute('cx'),
        c.getAttribute('cy'),
        c.getAttribute('r'),
      ]),
    ).toEqual([
      ['12.67', '16.24', '0.85'],
      ['14.17', '13.63', '0.85'],
    ]);
  });

  it.each([
    ['master', MARK],
    ['small', MARK.small],
    ['favicon', MARK.favicon],
  ])('the %s cut has a right half that mirrors the left exactly', (_name, cut) => {
    expect(cut.right).toBe(mirror(cut.left));
  });

  it('keeps no stroke thinner than 1.5 px at 20 px in the favicon cut, and 1.3 px at 21 px in the small one', () => {
    // Drawn on a 34 grid and shown at the largest size each cut is chosen for.
    expect(MARK.favicon.stroke * (20 / 34)).toBeGreaterThanOrEqual(1.5);
    expect(MARK.small.stroke * (21 / 34)).toBeGreaterThanOrEqual(1.3);
  });
});

describe('on Pro the heart turns gold: the ring and the core, never the halves', () => {
  afterEach(() => {
    delete document.documentElement.dataset.edition;
  });

  const shownRules = () => topRules(css).filter((r) => /display\s*:\s*inline/.test(r.body));
  const hiddenRules = () =>
    topRules(css).filter((r) => /display\s*:\s*none/.test(r.body) && r.prelude.includes('data-edition'));
  const reaches = (el: Element, rules: { prelude: string }[]) =>
    rules.some((r) => splitTop(r.prelude, ',').some((s) => el.matches(s)));

  it('carries a gold to saffron stroke on the ring and a gold fill on the core only', () => {
    const { container } = render(<AncileMark size={44} />);
    const glints = [...container.querySelectorAll('.glint')];
    expect(glints).toHaveLength(4);
    for (const g of glints)
      expect(g.closest('.inner, .core, .pearls'), 'a glint outside the heart').not.toBeNull();
    expect(container.querySelector('.half .glint')).toBeNull();
    expect(container.querySelector('.half defs')).toBeNull();
    const ring = container.querySelector<SVGElement>('.inner .glint');
    const core = container.querySelector<SVGElement>('.core .glint');
    expect(ring?.style.stroke).toMatch(/^url\(["']?#[\w-]+-ring["']?\)$/);
    expect(core?.style.fill).toMatch(/^url\(["']?#[\w-]+-core["']?\)$/);
  });

  it("runs the gradient along the heart, from tokens, in the part's own user space", () => {
    const { container } = render(<AncileMark size={44} />);
    const grads = [...container.querySelectorAll('linearGradient')];
    expect(grads).toHaveLength(4);
    for (const grad of grads) {
      expect(grad.getAttribute('gradientUnits')).toBe('userSpaceOnUse');
      expect(['x1', 'y1', 'x2', 'y2'].map((a) => grad.getAttribute(a))).toEqual(['12', '11.5', '22', '22.5']);
      expect([...grad.querySelectorAll('stop')].map((s) => (s as SVGElement).style.stopColor)).toEqual([
        'var(--glint-1)',
        'var(--glint-2)',
      ]);
    }
    // Each glint points at a gradient that lives in its own part.
    for (const g of container.querySelectorAll<SVGElement>('.glint')) {
      const id = /url\(["']?#([\w-]+)["']?\)/.exec(g.style.stroke || g.style.fill)?.[1];
      expect(id && g.ownerSVGElement?.querySelector(`#${id}`)).toBeTruthy();
    }
  });

  it('lifts the ring by 0.3, to at most 1', () => {
    expect(proRingOpacity(0.62)).toBe(0.92);
    expect(proRingOpacity(0.7)).toBe(1);
    expect(proRingOpacity(0.9)).toBe(1);
    const { container } = render(<AncileMark size={44} />);
    expect(container.querySelector('.inner .glint')?.getAttribute('opacity')).toBe('0.92');
    const small = render(<AncileMark size={22} />);
    expect(small.container.querySelector('.inner .glint')?.getAttribute('opacity')).toBe('1');
  });

  it('has no ring to gild in the favicon cut: only the core', () => {
    const { container } = render(<AncileMark size={16} />);
    expect([...container.querySelectorAll('.glint')].map((g) => g.closest('.core') !== null)).toEqual([true]);
  });

  it('shows the gold only under data-edition="pro", and hides the violet heart then', () => {
    expect(shownRules().length).toBeGreaterThan(0);
    expect(hiddenRules().length).toBeGreaterThan(0);
    const { container } = render(<AncileMark size={44} />);
    const glints = [...container.querySelectorAll('.glint')];
    const violet = [
      ...container.querySelectorAll(
        '.inner path:not(.glint, .tip), .pearls circle:not(.glint), .core circle:not(.glint)',
      ),
    ];
    const halves = [...container.querySelectorAll('.half path')];
    expect(glints.length + violet.length).toBe(8);

    // Free: no Pro rule reaches anything.
    for (const el of [...glints, ...violet, ...halves]) {
      expect(reaches(el, shownRules()) || reaches(el, hiddenRules())).toBe(false);
    }

    document.documentElement.dataset.edition = 'pro';
    for (const g of glints) expect(reaches(g, shownRules()), 'a glint stays hidden on Pro').toBe(true);
    for (const v of violet) expect(reaches(v, hiddenRules()), 'the violet heart stays on Pro').toBe(true);
    for (const h of halves) {
      expect(reaches(h, shownRules()) || reaches(h, hiddenRules()), 'a Pro rule reaches a half').toBe(false);
    }
  });

  it("leaves gold off when the mark is offline, alarmed or wearing a model's own tone", () => {
    document.documentElement.dataset.edition = 'pro';
    const idle = render(<AncileMark size={44} />);
    expect(reaches(idle.container.querySelector('.inner .glint') as Element, shownRules())).toBe(true);
    for (const props of [{ state: 'offline' }, { state: 'alarm' }, { tone: '#38bdf8' }] as const) {
      const { container } = render(<AncileMark size={44} {...props} />);
      for (const sel of ['.inner .glint', '.core .glint']) {
        expect(reaches(container.querySelector(sel) as Element, shownRules()), JSON.stringify(props)).toBe(
          false,
        );
      }
    }
  });

  it('only ever selects the heart: the ring, the pearls and the core', () => {
    const rules = topRules(css).filter(
      (r) => r.prelude.includes('data-edition') && r.prelude.includes('ancile-mark'),
    );
    expect(rules.length).toBeGreaterThanOrEqual(3);
    for (const r of rules) {
      expect(r.prelude, 'a Pro rule that reaches a half').not.toMatch(/\.half/);
      expect(r.prelude).toMatch(/\.inner|\.core|\.pearls/);
    }
  });

  it('draws the tip glint only while the ring grows, never in Performance, and the favicon cut has none', () => {
    const tipRules = topRules(css).filter(
      (r) => /\.tip/.test(r.prelude) && /display\s*:\s*inline/.test(r.body),
    );
    expect(tipRules).toHaveLength(1);
    const reachesTip = (el: Element) =>
      splitTop(tipRules[0]?.prelude ?? '', ',').some((sel) => el.matches(sel.trim()));
    document.documentElement.dataset.edition = 'pro';
    const tipOf = (state: MarkState) => {
      const { container } = render(<AncileMark size={44} state={state} />);
      return container.querySelector('.inner .tip') as Element;
    };
    expect(reachesTip(tipOf('thinking'))).toBe(true);
    expect(reachesTip(tipOf('streaming'))).toBe(true);
    expect(reachesTip(tipOf('idle'))).toBe(false);
    expect(reachesTip(tipOf('ask'))).toBe(false);
    document.documentElement.dataset.fid = 'performance';
    expect(reachesTip(tipOf('thinking'))).toBe(false);
    delete document.documentElement.dataset.fid;
    document.documentElement.dataset.proStyle = 'off';
    expect(reachesTip(tipOf('thinking'))).toBe(false);
    delete document.documentElement.dataset.proStyle;
    expect(render(<AncileMark size={16} state="thinking" />).container.querySelector('.tip')).toBeNull();
  });

  it('has the gold and saffron tokens in both worlds, and the Pro palette leaves them alone', () => {
    expect(tokensFor({ theme: 'dark' })['--glint-1']).toBe('#f3d37a');
    expect(tokensFor({ theme: 'dark' })['--glint-2']).toBe('#f08a2c');
    expect(tokensFor({ theme: 'light' })['--glint-1']).toBe('#a8790f');
    expect(tokensFor({ theme: 'light' })['--glint-2']).toBe('#b8580c');
    expect(tokensFor({ theme: 'dark', edition: 'pro' })['--glint-1']).toBe('#f3d37a');
    expect(tokensFor({ theme: 'light', edition: 'pro' })['--glint-2']).toBe('#b8580c');
  });
});

describe('the ring never gets nearer to closing than 1.5 px between its caps, at any size drawn', () => {
  const CUTS: MarkCutName[] = ['small', 'master'];
  const SIZES = Array.from({ length: 160 }, (_, i) => i + 12);
  const stroke = (cut: MarkCutName) => (cut === 'small' ? MARK.small.ringStroke : MARK.ringStroke);
  const sizesOf = (cut: MarkCutName) => SIZES.filter((px) => markCutFor(px) === cut);

  /** Every size at which `reach` lets a cut's ring come nearer than the floor, as "cut size sweep gap". */
  const faults = (reach: (cut: MarkCutName, px: number) => number) =>
    CUTS.flatMap((cut) =>
      sizesOf(cut)
        .filter((px) => ringGapPx(reach(cut, px), stroke(cut), px) < RING.minGapPx)
        .map((px) => {
          const sweep = reach(cut, px);
          return `${cut} ${px}px ${sweep}deg ${ringGapPx(sweep, stroke(cut), px).toFixed(2)}px`;
        }),
    );

  it('holds at every size, for every cut, when the ring grows as far as it may', () => {
    expect(faults(ringReach)).toEqual([]);
  });

  it('holds at the rest length (240 degrees) too, and for each step on the way', () => {
    for (const cut of CUTS)
      for (const px of sizesOf(cut))
        for (const sweep of [240, 280, Math.min(300, ringReach(cut, px)), ringReach(cut, px)])
          expect(ringGapPx(sweep, stroke(cut), px), `${cut} ${px}px at ${sweep}`).toBeGreaterThanOrEqual(1.5);
  });

  it('fails on a planted 300 degree small cut (the check can fail)', () => {
    const planted = (cut: MarkCutName, px: number) => (cut === 'small' ? 300 : ringReach(cut, px));
    const found = faults(planted);
    expect(found.length).toBeGreaterThan(0);
    expect(found.every((f) => f.startsWith('small'))).toBe(true);
    // And on a master cut that grows to 320 degrees at 41 px, where its gap is about 1.2 px.
    const greedy = (cut: MarkCutName, px: number) => (cut === 'master' ? 320 : ringReach(cut, px));
    expect(faults(greedy).some((f) => f.startsWith('master 41px'))).toBe(true);
  });

  it('keeps the small cut to 280 degrees and takes the master to 320 only from 51 px up', () => {
    expect(REACH_CAP).toEqual({ favicon: 0, small: 280, master: 320 });
    for (const px of [21, 28, 32, 40]) expect(ringReach('small', px)).toBe(280);
    for (const px of [41, 44, 48, 50]) expect(ringReach('master', px)).toBe(300);
    for (const px of [51, 64, 96, 128]) expect(ringReach('master', px)).toBe(320);
    expect(ringReach('favicon', 16)).toBe(0);
    // The numbers the report quotes.
    expect(ringGapPx(280, MARK.small.ringStroke, 21)).toBeCloseTo(2.2, 1);
    expect(ringGapPx(300, MARK.ringStroke, 41)).toBeCloseTo(2.89, 1);
    expect(ringGapPx(320, MARK.ringStroke, 51)).toBeGreaterThanOrEqual(1.5);
    expect(ringGapPx(320, MARK.ringStroke, 50)).toBeLessThan(1.5);
  });

  const markOf = (state: MarkState, props: { steps?: number; size?: number } = {}) =>
    render(<AncileMark size={props.size ?? 96} state={state} steps={props.steps} />).container.querySelector(
      '.ancile-mark',
    ) as HTMLElement;

  it('draws the ring and its pearls at the length held for the size, and the cap never exceeds the reach', () => {
    const small = markOf('thinking', { size: 32, steps: 2 });
    expect(small.getAttribute('data-reach')).toBe('280');
    expect(small.style.getPropertyValue('--ring-sweep')).toBe('280');
    const mid = markOf('thinking', { size: 44, steps: 2 });
    expect(mid.style.getPropertyValue('--ring-sweep')).toBe('300');
    // 300 does not reach the second pearl, so one is taken up and the other stays.
    expect(mid.getAttribute('data-taken')).toBe('1');
    const wide = markOf('thinking', { size: 96, steps: 2 });
    expect(wide.style.getPropertyValue('--ring-sweep')).toBe('320');
    expect(wide.getAttribute('data-taken')).toBe('2');
  });
});

describe('the mark in its states', () => {
  afterEach(() => {
    delete document.documentElement.dataset.motion;
    delete document.documentElement.dataset.fid;
  });
  const markOf = (state: MarkState, props: { steps?: number; size?: number } = {}) =>
    render(<AncileMark size={props.size ?? 96} state={state} steps={props.steps} />).container.querySelector(
      '.ancile-mark',
    ) as HTMLElement;

  it('idle rests at 240 degrees with both pearls, a step back, and nothing moves', () => {
    const m = markOf('idle');
    expect(m.style.getPropertyValue('--ring-sweep')).toBe('240');
    expect(m.getAttribute('data-taken')).toBe('0');
    expect(m.hasAttribute('data-strong')).toBe(false);
    expect(m.hasAttribute('data-loop')).toBe(false);
  });

  it('working with no step count repeats its cycle, at full strength, on the Think timing', () => {
    const m = markOf('thinking');
    expect(m.hasAttribute('data-loop')).toBe(true);
    expect(m.hasAttribute('data-strong')).toBe(true);
    expect(m.style.getPropertyValue('--mark-loop')).toBe('4800ms');
    expect(m.style.getPropertyValue('--ring-s1')).toBe('280');
    expect(m.style.getPropertyValue('--ring-s2')).toBe('320');
    expect(css).toMatch(/--ring-sweep var\(--mi-think-ms/);
    expect(css).toMatch(/@keyframes ancile-grow/);
  });

  it('working with a step count holds the length reached and does not loop', () => {
    const m = markOf('streaming', { steps: 1 });
    expect(m.hasAttribute('data-loop')).toBe(false);
    expect(m.style.getPropertyValue('--ring-sweep')).toBe('280');
    expect(m.getAttribute('data-taken')).toBe('1');
  });

  it('Reduced motion and Performance hold the ring at full strength and draw no loop', () => {
    document.documentElement.dataset.motion = 'reduced';
    const r = markOf('thinking');
    expect(r.hasAttribute('data-loop')).toBe(false);
    expect(r.hasAttribute('data-strong')).toBe(true);
    expect(r.style.getPropertyValue('--ring-sweep')).toBe('240');
    delete document.documentElement.dataset.motion;
    document.documentElement.dataset.fid = 'performance';
    const p = markOf('thinking');
    expect(p.hasAttribute('data-loop')).toBe(false);
    expect(p.hasAttribute('data-strong')).toBe(true);
  });

  it('waiting on you pulses once (one iteration, never infinite) and holds, lit', () => {
    const m = markOf('ask');
    expect(m.hasAttribute('data-strong')).toBe(true);
    expect(m.hasAttribute('data-loop')).toBe(false);
    const rule = (sel: string) => topRules(css).find((r) => r.prelude.includes(sel));
    expect(rule("[data-state='ask'] .core")?.body).toMatch(/ 1;/);
    expect(rule("[data-state='ask'] .pearls")?.body).toMatch(/ 1;/);
    expect(rule("[data-state='ask'] .core")?.body).not.toMatch(/infinite/);
  });

  it('keeps no spinning ring and no breathing halves from the old drawing', () => {
    expect(css).not.toMatch(/ancile-spin|ancile-breathe/);
  });
});
