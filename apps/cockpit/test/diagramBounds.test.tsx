/**
 * DI1: the viewer's bounds, checked by machine at four widths, folded and open, to the right and down: after
 * the layout and the fit, every box, group and link label sits inside the picture, no two boxes overlap, and a
 * drag moves a node by what the pointer moved. (The real layout in a browser is the gallery's check; this is the
 * arithmetic of the viewer, which must hold at any width.)
 */
import { checkDiagram, type DiagramSpec } from '@nvx/contracts';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DiagramView } from '../src/diagrams/DiagramView';

let widths: ((w: number) => void)[] = [];
beforeEach(() => {
  widths = [];
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private readonly cb: (e: { contentRect: { width: number } }[]) => void) {
        widths.push((w) => this.cb([{ contentRect: { width: w } }]));
      }
      observe() {}
      disconnect() {}
      unobserve() {}
    },
  );
});
afterEach(() => vi.unstubAllGlobals());

/** The page gives every viewer on it this width. */
const setWidth = (w: number) => {
  for (const set of widths) set(w);
};

const spec = (over: Record<string, unknown> = {}): DiagramSpec => {
  const c = checkDiagram({
    title: 'How a message is answered',
    nodes: [
      { id: 'web', label: 'Cockpit', kind: 'service', group: 'ui' },
      { id: 'state', label: 'Client state and the query cache', kind: 'component', group: 'ui' },
      { id: 'core', label: 'Core', kind: 'service', group: 'server' },
      { id: 'gate', label: 'The permission gate and its rungs', kind: 'decision', group: 'server' },
      { id: 'db', label: 'Postgres', kind: 'store' },
    ],
    links: [
      { from: 'web', to: 'state', kind: 'reads' },
      { from: 'web', to: 'core', kind: 'calls', label: 'HTTP' },
      { from: 'core', to: 'gate', kind: 'flow' },
      { from: 'gate', to: 'db', kind: 'writes', label: 'a decision' },
    ],
    groups: [
      { id: 'ui', label: 'In the browser' },
      { id: 'server', label: 'On this computer' },
    ],
    ...over,
  });
  if (!c.ok) throw new Error(JSON.stringify(c.problems));
  return c.spec;
};

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Every box on the page, in the picture's own pixels (the pan and zoom applied). */
function boxesOf(container: HTMLElement) {
  const svg = container.querySelector('svg.dgm__svg') as SVGSVGElement;
  const [, , vw, vh] = (svg.getAttribute('viewBox') ?? '0 0 0 0').split(' ').map(Number) as [
    number,
    number,
    number,
    number,
  ];
  const m = /translate\(([-\d.e]+) ([-\d.e]+)\) scale\(([-\d.e]+)\)/.exec(
    svg.querySelector('g[transform]')?.getAttribute('transform') ?? '',
  ) as RegExpExecArray;
  const [tx, ty, k] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const read = (r: Element): Box => ({
    x: Number(r.getAttribute('x')) * k + tx,
    y: Number(r.getAttribute('y')) * k + ty,
    w: Number(r.getAttribute('width')) * k,
    h: Number(r.getAttribute('height')) * k,
  });
  return {
    k,
    view: { w: vw, h: vh },
    nodes: [...svg.querySelectorAll('.dgm__box')].map(read),
    groups: [...svg.querySelectorAll('.dgm__group > rect')].map(read),
    labels: [...svg.querySelectorAll('.dgm__link-label > rect')].map(read),
  };
}

const inside = (b: Box, v: { w: number; h: number }) =>
  b.x >= -0.5 && b.y >= -0.5 && b.x + b.w <= v.w + 0.5 && b.y + b.h <= v.h + 0.5;
const overlap = (a: Box, b: Box) =>
  a.x < b.x + b.w - 0.5 && b.x < a.x + a.w - 0.5 && a.y < b.y + b.h - 0.5 && b.y < a.y + a.h - 0.5;

describe('the viewer at four widths', () => {
  for (const width of [240, 360, 560, 900])
    for (const direction of ['right', 'down'] as const)
      it(`holds everything inside the picture, apart, at ${width} px reading ${direction}`, async () => {
        const { container } = render(<DiagramView spec={spec({ direction })} />);
        await screen.findByText('Cockpit');
        setWidth(width);
        await waitFor(() => {
          const svg = container.querySelector('svg.dgm__svg') as SVGSVGElement;
          expect(svg.getAttribute('viewBox')?.split(' ')[2]).toBe(String(width));
        });
        // Fit runs once per layout: fold and open to fit at this width.
        screen.getByRole('button', { name: 'Fit to the window' }).click();
        await waitFor(() => expect(boxesOf(container).nodes).toHaveLength(5));
        const b = boxesOf(container);
        for (const n of b.nodes)
          expect(inside(n, b.view), `a node: ${JSON.stringify(n)} in ${JSON.stringify(b.view)}`).toBe(true);
        for (const g of b.groups) expect(inside(g, b.view), 'a group').toBe(true);
        for (const l of b.labels) expect(inside(l, b.view), 'a link label').toBe(true);
        for (let i = 0; i < b.nodes.length; i++)
          for (let j = i + 1; j < b.nodes.length; j++)
            expect(overlap(b.nodes[i] as Box, b.nodes[j] as Box), `nodes ${i} and ${j}`).toBe(false);
        // The picture is no taller than the most it ever is, and no shorter than the least.
        expect(b.view.h).toBeGreaterThanOrEqual(220);
        expect(b.view.h).toBeLessThanOrEqual(460);
      });

  it('holds when the groups are folded, too', async () => {
    const { container } = render(<DiagramView spec={spec()} />);
    await screen.findByText('Cockpit');
    setWidth(360);
    screen.getByRole('button', { name: 'Fold groups' }).click();
    await waitFor(() => expect(boxesOf(container).nodes).toHaveLength(3));
    const b = boxesOf(container);
    for (const n of b.nodes) expect(inside(n, b.view)).toBe(true);
    expect(b.groups).toHaveLength(0);
  });
});

describe('a narrow space', () => {
  const scale = async (direction?: 'right' | 'down') => {
    const { container, unmount } = render(<DiagramView spec={spec(direction ? { direction } : {})} />);
    await screen.findByText('Cockpit');
    setWidth(360);
    await waitFor(() =>
      expect(container.querySelector('svg.dgm__svg')?.getAttribute('viewBox')?.split(' ')[2]).toBe('360'),
    );
    // The layout for this width is the one drawn when the figure says which way it reads.
    await waitFor(() =>
      expect(container.querySelector('figure')?.getAttribute('data-direction')).toBe(direction ?? 'down'),
    );
    await waitFor(() => expect(boxesOf(container).nodes).toHaveLength(5));
    const k = boxesOf(container).k;
    unmount();
    return k;
  };

  it('reads downward when the diagram does not say which way, so its text is larger than in a long row', async () => {
    const row = await scale('right');
    const unstated = await scale();
    expect(unstated).toBeGreaterThan(row);
  });

  it('keeps the way a diagram says it reads', async () => {
    expect(await scale('down')).toBeCloseTo(await scale('down'), 5);
    expect(await scale('right')).toBeLessThan(await scale('down'));
  });
});

describe('a very large diagram', () => {
  it('draws only the part that is on screen once you zoom in, and all of it again when you fit', async () => {
    // 168 nodes in no group, so nothing folds: twelve chains of fourteen, laid out down the page.
    const nodes = Array.from({ length: 168 }, (_, i) => ({ id: `n${i}`, label: `Step ${i}`, kind: 'step' }));
    const links = nodes.slice(12).map((n, i) => ({ from: `n${i}`, to: n.id }));
    const big = spec({ nodes, links, groups: [], direction: 'down' });
    const { container } = render(<DiagramView spec={big} />);
    const drawn = () => container.querySelectorAll('[data-node]').length;
    await waitFor(() => expect(drawn()).toBe(168), { timeout: 20_000 });
    const zoomIn = screen.getByRole('button', { name: 'Zoom in' });
    for (let i = 0; i < 12; i++) fireEvent.click(zoomIn);
    await waitFor(() => {
      expect(drawn()).toBeGreaterThan(0);
      expect(drawn()).toBeLessThan(168);
    });
    fireEvent.click(screen.getByRole('button', { name: 'Fit to the window' }));
    await waitFor(() => expect(drawn()).toBe(168));
  }, 60_000);
});

describe('dragging a node', () => {
  it('moves it by what the pointer moved, in the picture’s own pixels, and hands the nudge on once it is let go', async () => {
    const onNudges = vi.fn();
    const { container } = render(<DiagramView spec={spec()} onNudges={onNudges} />);
    await screen.findByText('Cockpit');
    // The view fits itself once the boxes are placed: let it settle before reading how far a pixel goes.
    await act(async () => {
      await new Promise((r) => setTimeout(r, 100));
    });
    const node = container.querySelector('[data-node="db"]') as SVGGElement;
    const svg = container.querySelector('svg.dgm__svg') as SVGSVGElement;
    const k = Number(
      /scale\(([-\d.e]+)\)/.exec(svg.querySelector('g[transform]')?.getAttribute('transform') ?? '')?.[1],
    );
    const before = Number(node.querySelector('.dgm__box')?.getAttribute('x'));
    const fire = (el: Element, type: string, x: number, y: number) =>
      fireEvent(
        el,
        new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 }),
      );
    fire(node, 'pointerdown', 100, 100);
    fire(svg, 'pointermove', 100 + 40 * k, 100 + 10 * k);
    expect(onNudges).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(Number(node.querySelector('.dgm__box')?.getAttribute('x'))).toBeCloseTo(before + 40, 3),
    );
    fire(svg, 'pointerup', 100 + 40 * k, 100 + 10 * k);
    expect(onNudges).toHaveBeenCalledTimes(1);
    const sent = onNudges.mock.calls[0]?.[0] as Record<string, { dx: number; dy: number }> | undefined;
    const nudge = sent?.db;
    expect(nudge?.dx).toBeCloseTo(40, 3);
    expect(nudge?.dy).toBeCloseTo(10, 3);
  });

  it('is a click, not a nudge, when the pointer hardly moved: it opens the detail card', async () => {
    const onNudges = vi.fn();
    const { container } = render(<DiagramView spec={spec()} onNudges={onNudges} />);
    await screen.findByText('Cockpit');
    const node = container.querySelector('[data-node="db"]') as SVGGElement;
    const svg = container.querySelector('svg.dgm__svg') as SVGSVGElement;
    const fire = (el: Element, type: string, x: number, y: number) =>
      fireEvent(
        el,
        new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 }),
      );
    fire(node, 'pointerdown', 100, 100);
    fire(svg, 'pointerup', 101, 100);
    expect(onNudges).not.toHaveBeenCalled();
    expect(await screen.findByRole('complementary', { name: 'Postgres' })).toBeInTheDocument();
  });

  it('pans the picture when the background is dragged', async () => {
    const { container } = render(<DiagramView spec={spec()} />);
    await screen.findByText('Cockpit');
    const svg = container.querySelector('svg.dgm__svg') as SVGSVGElement;
    const at = () =>
      /translate\(([-\d.e]+) ([-\d.e]+)\)/
        .exec(svg.querySelector('g[transform]')?.getAttribute('transform') ?? '')
        ?.slice(1, 3)
        .map(Number) as number[];
    const [x0, y0] = at() as [number, number];
    const fire = (type: string, x: number, y: number) =>
      fireEvent(
        svg,
        new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 }),
      );
    fire('pointerdown', 10, 10);
    fire('pointermove', 60, 35);
    fire('pointerup', 60, 35);
    await waitFor(() => expect(at()).toEqual([x0 + 50, y0 + 25]));
  });
});
