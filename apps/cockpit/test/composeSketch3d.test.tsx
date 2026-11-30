/**
 * CMP1c: the sketch block's solids, callouts and the way a part comes forward, mounted as the app mounts it (the real
 * SurfaceHost on a stored compose surface, its spec through the real normaliser and checker). A box is a top and two
 * sides that take the light; a cylinder a gradient side and a top; a tag is a button a keyboard reaches; pointing at a
 * part or tabbing to its callout brings both forward and steps the rest back; a tap or Enter keeps it so. The whole
 * picture is drawn once: a pointer move changes classes, never the elements.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkSurface, normaliseSurfaceCall, type Surface } from '@nvx/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ThreadIdContext } from '../src/lib/threadContext';
import { SurfaceHost } from '../src/surfaces/SurfaceHost';
import { useSurfaceStore } from '../src/surfaces/store';
import { preloadLazyHosts } from '../src/ui/lazyHost';

const ID = 'sf_sketch3dabcdef012';

const board = { type: 'box', x: 0, y: 0, w: 85, d: 56, h: 2, tone: 'success', tag: 'Board', group: 'board' };
const pi = (extra: Record<string, unknown>[] = []) => ({
  title: 'A board',
  blocks: [
    {
      type: 'sketch',
      title: 'A small board in three dimensions',
      w: 640,
      h: 420,
      shapes: [
        board,
        {
          type: 'box',
          x: 6,
          y: 18,
          z: 2,
          w: 14,
          d: 14,
          h: 6,
          tone: 'gold',
          tag: 'CPU',
          label: 'The processor',
        },
        { type: 'cylinder', x: 60, y: 10, z: 2, r: 5, h: 8, tone: 'info', tag: 'Capacitor', depth: 1 },
        {
          type: 'repeat',
          count: 10,
          dx: 2.54,
          shapes: [{ type: 'box', x: 30, y: 50, z: 2, w: 1.2, d: 1.2, h: 5, tone: 'ink', label: 'Pin {n}' }],
        },
        { type: 'text', x: 8, y: 400, text: 'Not to scale', size: 's', tone: 'muted' },
        ...extra,
      ],
    },
  ],
});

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

interface Played {
  el: Element;
  keyframes: Record<string, unknown>[];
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
  ) {
    played.push({ el: this, keyframes });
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
  const r = render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <ThreadIdContext.Provider value="thr_1">
        <SurfaceHost surface={stored(spec)} />
      </ThreadIdContext.Provider>
    </QueryClientProvider>,
  );
  await waitFor(() => expect(document.querySelector('.cb-sketch')).not.toBeNull());
  return r;
};
const svgOf = (c: HTMLElement) => c.querySelector('svg.cb-sketch__svg') as SVGSVGElement;

describe('sketch solids: what is drawn', () => {
  it('draws a box as a top and two sides, shaded by which way they face, and a cylinder as a side and a top', async () => {
    const { container } = await mount(pi());
    const svg = svgOf(container);
    const boards = svg.querySelectorAll('g[data-shape="box"]');
    // The board, the CPU and the ten pins.
    expect(boards).toHaveLength(12);
    const faces = (b: Element) =>
      [...b.querySelectorAll('polygon.sk-face')].map((f) => f.getAttribute('class'));
    const first = faces(boards[0] as Element);
    expect(first.sort()).toEqual(['sk-face sk-face--dim', 'sk-face sk-face--lit', 'sk-face sk-face--top']);
    const cyl = svg.querySelector('g[data-shape="cylinder"]') as Element;
    expect(cyl.querySelector('path.sk-face--side')?.getAttribute('fill')).toMatch(
      /^url\(#[A-Za-z0-9_-]+-info-soft-x\)$/,
    );
    expect(cyl.querySelector('ellipse.sk-face--top')).not.toBeNull();
    // A raised cylinder casts a soft shadow, a box with no depth casts none.
    expect(cyl.querySelector('.sk-shadow[filter]')).not.toBeNull();
    expect(boards[0]?.querySelector('.sk-shadow')).toBeNull();
    // Every gradient it refers to is defined once.
    const ids = new Set([...svg.querySelectorAll('defs [id]')].map((e) => e.id));
    for (const f of svg.querySelectorAll('[fill^="url("]'))
      expect(ids.has(/url\(#(.+)\)/.exec(f.getAttribute('fill') ?? '')?.[1] ?? '')).toBe(true);
    // No colour of its own: tone classes only.
    expect(svg.outerHTML).not.toMatch(/style=|#[0-9a-fA-F]{3,8}\b(?!\))|rgb\(|hsl\(/);
  });

  it('draws back to front: the board before the CPU that sits on it, in the order the checker put them', async () => {
    const { container } = await mount(pi());
    const order = [...svgOf(container).querySelectorAll('g[data-shape="box"]')].map(
      (g) => g.querySelector('title')?.textContent ?? g.getAttribute('data-part'),
    );
    // The board is tagged and grouped, so it is a part by its group.
    expect(order[0]).toBe('g:board');
    const cpu = order.indexOf('The processor');
    expect(cpu).toBeGreaterThan(0);
  });

  it('draws a repeat as its copies, each named by its own number', async () => {
    const { container } = await mount(pi());
    const names = [...svgOf(container).querySelectorAll('g[data-shape="box"] title')].map(
      (t) => t.textContent,
    );
    expect(names).toEqual(expect.arrayContaining(['Pin 1', 'Pin 5', 'Pin 10']));
  });
});

describe('sketch callouts: a button for each part', () => {
  it('draws a callout for each tag, as a button in a group, and hides the drawing from a screen reader behind it', async () => {
    const { container } = await mount(pi());
    const svg = svgOf(container);
    expect(svg.getAttribute('role')).toBe('group');
    expect(svg.querySelector(':scope > g[aria-hidden="true"]')).not.toBeNull();
    const tags = [...svg.querySelectorAll('g.sk-tag')];
    expect(tags.map((t) => t.querySelector('text')?.textContent).sort()).toEqual([
      'Board',
      'CPU',
      'Capacitor',
    ]);
    for (const t of tags) {
      expect(t.getAttribute('role')).toBe('button');
      expect(t.getAttribute('tabindex')).toBe('0');
      expect(t.getAttribute('aria-pressed')).toBe('false');
      expect(t.getAttribute('aria-label')).toBeTruthy();
      expect(t.querySelector('polyline.sk-leader')?.getAttribute('pathLength')).toBe('1');
    }
    // A callout says the part and, where the part has its own name, both.
    expect(tags.map((t) => t.getAttribute('aria-label'))).toContain('CPU: The processor');
    // The words are in the hidden list too.
    const words = [...container.querySelectorAll('ul.cb-sketch__words li')].map((li) => li.textContent);
    expect(words).toEqual(expect.arrayContaining(['Board', 'CPU', 'The processor', 'Not to scale']));
  });

  it('labels do not sit on one another and stay inside the canvas', async () => {
    const many = Array.from({ length: 8 }, (_, i) => ({
      type: 'box',
      x: 4 + i * 8,
      y: 20,
      z: 2,
      w: 6,
      d: 6,
      h: 4,
      tag: `Part ${i + 1}`,
    }));
    const { container } = await mount(pi(many));
    const svg = svgOf(container);
    const rows = [...svg.querySelectorAll('g.sk-tag text')].map((t) => ({
      x: Number(t.getAttribute('x')),
      y: Number(t.getAttribute('y')),
    }));
    expect(rows.length).toBe(11);
    for (const side of [rows.filter((r) => r.x < 320), rows.filter((r) => r.x >= 320)]) {
      const ys = side.map((r) => r.y).sort((a, b) => a - b);
      for (let i = 1; i < ys.length; i++)
        expect((ys[i] as number) - (ys[i - 1] as number)).toBeGreaterThanOrEqual(13);
      for (const y of ys) expect(y).toBeGreaterThan(0);
      for (const y of ys) expect(y).toBeLessThan(420);
    }
  });

  it('brings a part and its callout forward on a pointer, and puts them back', async () => {
    const { container } = await mount(pi());
    const svg = svgOf(container);
    const cpuTag = [...svg.querySelectorAll('g.sk-tag')].find((t) => t.textContent === 'CPU') as Element;
    const part = cpuTag.getAttribute('data-part') as string;
    expect(part).toBeTruthy();
    const before = svg.querySelectorAll('*').length;
    fireEvent.pointerOver(cpuTag.querySelector('text') as Element);
    expect(svg.getAttribute('data-hot')).toBe('tag');
    const hot = [...svg.querySelectorAll('.is-hot')];
    expect(hot.some((e) => e.matches('g.sk-tag'))).toBe(true);
    expect(hot.some((e) => e.matches('g.sk-s'))).toBe(true);
    expect(hot.every((e) => e.getAttribute('data-part') === part)).toBe(true);
    // Nothing was drawn again: the same elements, only classes changed.
    expect(svg.querySelectorAll('*').length).toBe(before);
    fireEvent.pointerLeave(svg);
    expect(svg.hasAttribute('data-hot')).toBe(false);
    expect(svg.querySelectorAll('.is-hot')).toHaveLength(0);
  });

  it('brings a part forward on focus, keeps it on Enter, and lets go on a second Enter', async () => {
    const { container } = await mount(pi());
    const svg = svgOf(container);
    const tag = [...svg.querySelectorAll('g.sk-tag')].find((t) => t.textContent === 'Board') as SVGElement;
    fireEvent.focus(tag);
    expect(svg.getAttribute('data-hot')).toBe('tag');
    expect(tag.classList.contains('is-hot')).toBe(true);
    fireEvent.keyDown(tag, { key: 'Enter' });
    expect(tag.getAttribute('aria-pressed')).toBe('true');
    fireEvent.blur(tag);
    // Kept: the part stays forward after focus has gone.
    expect(svg.getAttribute('data-hot')).toBe('tag');
    expect(tag.classList.contains('is-hot')).toBe(true);
    fireEvent.keyDown(tag, { key: ' ' });
    expect(tag.getAttribute('aria-pressed')).toBe('false');
    expect(svg.hasAttribute('data-hot')).toBe(false);
  });

  it('a tag on a grouped shape brings the whole group forward', async () => {
    const spec = {
      blocks: [
        {
          type: 'sketch',
          w: 300,
          h: 200,
          shapes: [
            { type: 'rect', x: 60, y: 40, w: 80, h: 50, group: 'chip', tag: 'Chip' },
            { type: 'text', x: 100, y: 70, text: '555', anchor: 'middle', group: 'chip' },
            { type: 'rect', x: 180, y: 40, w: 60, h: 50, label: 'Other' },
          ],
        },
      ],
    };
    const { container } = await mount(spec);
    const svg = svgOf(container);
    const tag = svg.querySelector('g.sk-tag') as Element;
    fireEvent.pointerOver(tag);
    const hot = [...svg.querySelectorAll('g.sk-s.is-hot')].map((g) => g.getAttribute('data-shape'));
    expect(hot.sort()).toEqual(['rect', 'text']);
  });

  it('a labelled shape with no callout lifts only itself, and steps nothing back', async () => {
    const { container } = await mount(pi());
    const svg = svgOf(container);
    const pin = [...svg.querySelectorAll('g[data-shape="box"]')].find(
      (g) => g.querySelector('title')?.textContent === 'Pin 3',
    ) as Element;
    fireEvent.pointerOver(pin.querySelector('path') as Element);
    expect(svg.getAttribute('data-hot')).toBe('part');
    expect(svg.querySelectorAll('.is-hot')).toHaveLength(1);
  });
});

describe('sketch grounds: a hairline pattern under the drawing', () => {
  const flat = (extra: Record<string, unknown> = {}) => ({
    blocks: [
      { type: 'sketch', w: 200, h: 100, shapes: [{ type: 'rect', x: 10, y: 10, w: 50, h: 40 }], ...extra },
    ],
  });

  it('puts a drawing of solids on a blueprint, and a flat one on no ground unless it names one', async () => {
    const solid = await mount(pi());
    expect(solid.container.querySelector('.cb-sketch__stage')?.getAttribute('data-ground')).toBe('blueprint');
    cleanup();
    const plain = await mount(flat());
    expect(plain.container.querySelector('.cb-sketch__stage')?.hasAttribute('data-ground')).toBe(false);
    cleanup();
    for (const g of ['grid', 'dots', 'ruler']) {
      const r = await mount(flat({ ground: g }));
      expect(r.container.querySelector('.cb-sketch__stage')?.getAttribute('data-ground')).toBe(g);
      expect(r.container.querySelector('.cb-sketch__stage > svg.cb-sketch__svg')).not.toBeNull();
      cleanup();
    }
  });

  it('draws the ground in CSS from tokens, with no colour of its own and no shadow', () => {
    const css = readFileSync(join(import.meta.dirname, '../src/styles/compose-sketch.css'), 'utf8');
    // The ground block, its high-contrast rules included, ends where the tones begin.
    const ground = css.slice(css.indexOf('.cb-sketch__stage[data-ground]'), css.indexOf('/* One tone sets'));
    expect(ground).toContain("[data-contrast='high']");
    expect(ground).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(ground).not.toMatch(/\b(?:rgba?|hsla?|oklch)\(/);
    expect(ground).not.toMatch(/box-shadow|drop-shadow|@keyframes|animation:|transition:/);
    for (const g of ['grid', 'blueprint', 'dots', 'ruler']) expect(ground).toContain(`[data-ground='${g}']`);
    expect(ground).toContain('var(--hair)');
  });
});

describe('sketch solids: how they move', () => {
  const marks = () => played.filter((p) => p.el.closest('.cb-sketch') && p.el.hasAttribute('data-draw'));

  it('traces the outline, grows the faces and fades the callouts in last', async () => {
    await mount(pi());
    const m = marks();
    expect(m.some((p) => p.el.matches('path.sk-line') && 'strokeDashoffset' in (p.keyframes[0] ?? {}))).toBe(
      true,
    );
    expect(m.some((p) => p.el.matches('polygon.sk-face') && 'transform' in (p.keyframes[0] ?? {}))).toBe(
      true,
    );
    const words = m.filter((p) => p.el.matches('text.sk-tagtext'));
    expect(words).toHaveLength(3);
    for (const w of words) expect(Object.keys(w.keyframes[0] ?? {})).toEqual(['opacity']);
  });

  it('is a fade and nothing else in Reduced motion, and nothing in Still', async () => {
    set({ 'data-motion': 'reduced' });
    await mount(pi());
    expect(marks().length).toBeGreaterThan(20);
    for (const p of marks()) expect(Object.keys(p.keyframes[0] ?? {})).toEqual(['opacity']);
    cleanup();
    played = [];
    set({ 'data-motion': 'still' });
    await mount(pi());
    expect(marks()).toHaveLength(0);
  });
});
