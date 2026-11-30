/**
 * CMP1: the sketch block, mounted as the app mounts it (the real SurfaceHost on a stored compose surface, its spec
 * through the real normaliser and checker). The Cockpit draws the shapes itself with tone classes and no inline
 * colour; the picture has a label and a hidden list of its words; every mark carries `data-draw` for the motion
 * module, which traces strokes, grows fills from their centre and fades words in after their shape: a short build in
 * Day and Night, a quick fade in Reduced motion and Performance, and nothing in Still.
 */
import { checkSurface, normaliseSurfaceCall, type Surface } from '@nvx/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ThreadIdContext } from '../src/lib/threadContext';
import { BLOCKS } from '../src/surfaces/a2ui/blocks';
import { SurfaceHost } from '../src/surfaces/SurfaceHost';
import { useSurfaceStore } from '../src/surfaces/store';
import { preloadLazyHosts } from '../src/ui/lazyHost';

const ID = 'sf_sketch0abcdef012';

/** An 8-pin DIP (a 555 timer): a raised body with a notch, four pins a side, each labelled and grouped. */
const chip = () => {
  const names = ['GND', 'TRIG', 'OUT', 'RESET', 'CTRL', 'THRES', 'DISCH', 'VCC'];
  const shapes: Record<string, unknown>[] = [
    {
      type: 'rect',
      x: 110,
      y: 20,
      w: 100,
      h: 180,
      r: 6,
      fill: 'soft',
      tone: 'info',
      depth: 2,
      label: 'Chip body',
      group: 'body',
    },
    { type: 'path', d: 'M 140 20 A 20 20 0 0 0 180 20', tone: 'info', dash: true, group: 'body' },
    { type: 'text', x: 160, y: 118, text: '555', size: 'l', anchor: 'middle', group: 'body' },
    { type: 'line', x1: 20, y1: 210, x2: 90, y2: 210, arrow: true, tone: 'muted' },
  ];
  names.forEach((name, i) => {
    const left = i < 4;
    const y = 44 + (left ? i : 7 - i) * 44;
    shapes.push(
      {
        type: 'rect',
        x: left ? 80 : 210,
        y: y - 7,
        w: 30,
        h: 14,
        fill: 'solid',
        tone: 'muted',
        depth: 1,
        label: `Pin ${i + 1}, ${name}`,
        group: 'pins',
      },
      {
        type: 'text',
        x: left ? 72 : 248,
        y: y + 4,
        text: name,
        size: 's',
        anchor: left ? 'end' : 'start',
        group: 'pins',
      },
    );
  });
  return {
    title: 'A 555 timer',
    blocks: [{ type: 'sketch', title: 'Pins of a 555 timer', w: 320, h: 220, shapes }],
  };
};

const kept = (spec: Record<string, unknown>): Record<string, unknown> => {
  const c = checkSurface(normaliseSurfaceCall({ kind: 'compose', spec }).call, {});
  if (!c.ok) throw new Error(c.problems.map((p) => p.message).join('; '));
  return c.call.spec as unknown as Record<string, unknown>;
};

const stored = (spec: Record<string, unknown>): Surface => ({
  id: ID,
  thread_id: 'thr_1',
  notebook_id: null,
  run_id: 'run_1',
  kind: 'compose',
  spec: kept(spec),
  catalog: 0,
  source: 'model',
  private: false,
  tainted: false,
  status: 'shown',
  wait: false,
  deadline: null,
  behind_gate: false,
  answer: null,
  created_at: '2026-11-25T01:00:00.000Z',
  answered_at: null,
});

const wrap = (ui: ReactNode) => (
  <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
    <ThreadIdContext.Provider value="thr_1">{ui}</ThreadIdContext.Provider>
  </QueryClientProvider>
);

interface Played {
  el: Element;
  keyframes: Record<string, unknown>[];
  options: { duration: number; delay?: number };
}
let played: Played[] = [];

const root = document.documentElement;
const set = (a: Record<string, string | null>) => {
  for (const [k, v] of Object.entries(a)) v === null ? root.removeAttribute(k) : root.setAttribute(k, v);
};

beforeEach(() => {
  played = [];
  (Element.prototype as unknown as { animate: unknown }).animate = function (
    this: Element,
    keyframes: Record<string, unknown>[],
    options: Played['options'],
  ) {
    played.push({ el: this, keyframes, options });
    return { finished: Promise.resolve(), cancel: () => undefined, commitStyles: () => undefined };
  };
  set({ 'data-theme': 'dark', 'data-motion': 'full', 'data-fid': 'balanced' });
});
afterEach(() => {
  cleanup();
  useSurfaceStore.setState({ flights: {} });
  (Element.prototype as unknown as { animate?: unknown }).animate = undefined;
  set({ 'data-theme': null, 'data-motion': null, 'data-fid': null });
});

const mount = async (spec: Record<string, unknown>) => {
  await preloadLazyHosts();
  const r = render(wrap(<SurfaceHost surface={stored(spec)} />));
  await waitFor(() => expect(document.querySelector('.cb')).not.toBeNull());
  return r;
};

/** What the sketch's own marks were asked to do. */
const marks = () => played.filter((p) => p.el.closest('.cb-sketch') && p.el.hasAttribute('data-draw'));
const ends = () => Math.max(...marks().map((p) => (p.options.delay ?? 0) + p.options.duration));

describe('sketch: what is drawn', () => {
  it('is in the registry, so a compose card draws it', () => {
    expect(BLOCKS.sketch).toBeTypeOf('function');
  });

  it('draws every shape with tone classes, no inline colour, no raw markup, and a label', async () => {
    const { container } = await mount(chip());
    const svg = container.querySelector('svg.cb-sketch__svg') as SVGSVGElement;
    expect(svg).not.toBeNull();
    expect(svg.getAttribute('viewBox')).toBe('0 0 320 220');
    expect(svg.getAttribute('role')).toBe('img');
    const label = svg.getAttribute('aria-label') ?? '';
    expect(label).toContain('Pins of a 555 timer');
    expect(label).toContain('Pin 8, VCC');
    expect(label).toContain('THRES');
    // 1 body + 8 pins as rects (a fill and a stroke each; the body and pins are raised, so also a shadow each).
    expect(svg.querySelectorAll('rect.sk-line')).toHaveLength(9);
    expect(svg.querySelectorAll('rect.sk-fill')).toHaveLength(9);
    expect(svg.querySelectorAll('rect.sk-shade')).toHaveLength(9);
    expect(svg.querySelector('g.sk-t-info')).not.toBeNull();
    expect(svg.querySelector('g.sk-t-muted')).not.toBeNull();
    expect(svg.querySelectorAll('text.sk-text')).toHaveLength(9);
    expect(svg.querySelector('polygon.sk-head')).not.toBeNull();
    // No colour and nothing foreign in what the Cockpit built.
    const html = svg.outerHTML;
    expect(html).not.toMatch(/style=/);
    expect(html).not.toMatch(/#[0-9a-fA-F]{3,8}\b(?!\))/);
    expect(html).not.toMatch(/rgb\(|rgba\(|hsl\(/);
    expect(html).not.toMatch(/<(script|image|foreignObject|a |use|marker)\b/i);
    // The one thing it defines besides gradients is the soft shadow's blur, and it is only referred to by id.
    expect([...html.matchAll(/<filter\b[^>]*>(.*?)<\/filter>/g)].map((m) => m[1])).toEqual([
      '<feGaussianBlur stdDeviation="2"></feGaussianBlur>',
    ]);
    expect(html).not.toMatch(/href=|on[a-z]+=/i);
    // The only reference is a local gradient for a raised shape's fill.
    for (const f of svg.querySelectorAll('[fill]'))
      expect(f.getAttribute('fill')).toMatch(/^url\(#[A-Za-z0-9_-]+\)$/);
  });

  it('carries a hidden list of its words for a screen reader', async () => {
    const { container } = await mount(chip());
    const items = [...container.querySelectorAll('.cb-sketch ul.cb-sketch__words li.cb-sr')].map(
      (li) => li.textContent,
    );
    expect(items).toEqual(expect.arrayContaining(['555', 'GND', 'VCC', 'Pin 1, GND']));
  });

  it('draws text as text, never as markup, and a refused sketch as a line that says why', async () => {
    const spec = {
      blocks: [
        { type: 'text', text: 'The pinout' },
        {
          type: 'sketch',
          w: 100,
          h: 100,
          shapes: [{ type: 'text', x: 5, y: 5, text: '<img src=x onerror=alert(1)>' }],
        },
      ],
    };
    const { container } = await mount(spec);
    expect(container.querySelector('.cb-sketch')).toBeNull();
    expect(container.querySelector('img')).toBeNull();
    expect(container.textContent).toContain('Not drawn');
    expect(container.textContent).toContain('markup');
  });

  it('marks every stroke, fill and word for the motion module, and a group is one step', async () => {
    const { container } = await mount(chip());
    const svg = container.querySelector('svg.cb-sketch__svg') as SVGSVGElement;
    const draws = new Set([...svg.querySelectorAll('[data-draw]')].map((e) => e.getAttribute('data-draw')));
    expect([...draws].sort()).toEqual(['pop', 'stroke', 'text']);
    // body, the arrow and pins: three steps, however many shapes.
    expect(svg.getAttribute('data-steps')).toBe('3');
    const stepsOf = (sel: string) =>
      new Set([...svg.querySelectorAll(sel)].map((e) => e.getAttribute('data-step')));
    expect(stepsOf('rect.sk-line[data-step]').size).toBe(2);
    // A stroke traces its own length; a dashed one has none to trace.
    for (const s of svg.querySelectorAll('[data-draw="stroke"]:not([data-dash])'))
      expect(s.getAttribute('pathLength')).toBe('1');
    expect(svg.querySelector('path[data-dash]')?.hasAttribute('pathLength')).toBe(false);
    // Words follow their shape: the step of each is at or after the shape written before it.
    const text = svg.querySelector('text[data-draw="text"]') as Element;
    expect(Number(text.getAttribute('data-step'))).toBe(0);
  });
});

describe('sketch: how it moves', () => {
  it.each([
    ['dark', 'Night'],
    ['light', 'Day'],
  ])(
    'builds in a short, satisfying draw in %s (%s): strokes trace, fills grow from the centre, words follow',
    async (theme) => {
      set({ 'data-theme': theme });
      await mount(chip());
      const m = marks();
      expect(m.length).toBeGreaterThan(30);
      const traces = m.filter((p) => 'strokeDashoffset' in (p.keyframes[0] ?? {}));
      expect(traces.length).toBeGreaterThanOrEqual(10);
      expect(traces[0]?.keyframes[0]).toMatchObject({ strokeDashoffset: 1 });
      expect(traces[0]?.keyframes[1]).toMatchObject({ strokeDashoffset: 0 });
      const grows = m.filter(
        (p) => 'transform' in (p.keyframes[0] ?? {}) && p.el.matches('.sk-fill, .sk-shade, .sk-head'),
      );
      expect(grows.length).toBeGreaterThan(10);
      expect(String(grows[0]?.keyframes[0]?.transform)).toContain('scale(0.82)');
      // Words fade in, a beat after the shapes of their step.
      const words = m.filter((p) => p.el.matches('text'));
      expect(words.length).toBe(9);
      for (const w of words) expect(Object.keys(w.keyframes[0] ?? {})).toEqual(['opacity']);
      const body = m.find((p) => p.el.matches('rect.sk-fill[data-depth="2"]'));
      const bodyWord = words.find((p) => p.el.getAttribute('data-step') === '0');
      expect(bodyWord?.options.delay ?? 0).toBeGreaterThan(body?.options.delay ?? 0);
      // The whole drawing is on screen in about 600 to 900 ms.
      expect(ends()).toBeGreaterThanOrEqual(560);
      expect(ends()).toBeLessThanOrEqual(900);
    },
  );

  it('is one quick fade in Reduced motion: no trace, no scale, no beats', async () => {
    set({ 'data-motion': 'reduced' });
    await mount(chip());
    const m = marks();
    expect(m.length).toBeGreaterThan(30);
    for (const p of m) {
      expect(Object.keys(p.keyframes[0] ?? {})).toEqual(['opacity']);
      expect(p.options.duration).toBeLessThanOrEqual(120);
      expect(p.options.delay ?? 0).toBe(0);
    }
  });

  it('keeps the fades and drops the trace and the scale in Performance', async () => {
    set({ 'data-fid': 'performance' });
    await mount(chip());
    const m = marks();
    expect(m.length).toBeGreaterThan(30);
    for (const p of m) expect(Object.keys(p.keyframes[0] ?? {})).toEqual(['opacity']);
  });

  it('moves nothing at all in Still', async () => {
    set({ 'data-motion': 'still' });
    await mount(chip());
    expect(marks()).toHaveLength(0);
  });
});
