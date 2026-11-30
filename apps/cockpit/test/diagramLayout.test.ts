/**
 * DI1: the layout. A checked spec comes out as boxes that hold their text, do not overlap, sit inside their
 * groups, and stay that way when a group collapses or a person nudges a node. The same spec and options give
 * the same boxes, so a diagram looks the same the next time.
 */
import { checkDiagram, checkLayout, type DiagramSpec } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { applyNudges, initialCollapsed, layoutDiagram, routeLink } from '../src/diagrams/layout';

const spec = (over: Record<string, unknown> = {}): DiagramSpec => {
  const c = checkDiagram({
    title: 'Where a message goes',
    nodes: [
      { id: 'web', label: 'Cockpit', kind: 'service', group: 'ui' },
      { id: 'state', label: 'Client state and the query cache', kind: 'component', group: 'ui' },
      { id: 'core', label: 'Core', kind: 'service', group: 'server' },
      { id: 'gate', label: 'The permission gate and its rungs', kind: 'decision', group: 'server' },
      { id: 'db', label: 'Postgres', kind: 'store' },
      { id: 'model', label: 'A model through the gateway', kind: 'external' },
    ],
    links: [
      { from: 'web', to: 'state', kind: 'reads' },
      { from: 'web', to: 'core', kind: 'calls', label: 'HTTP' },
      { from: 'core', to: 'gate', kind: 'flow' },
      { from: 'gate', to: 'model', kind: 'calls', label: 'allowed' },
      { from: 'core', to: 'db', kind: 'writes' },
      { from: 'model', to: 'db', kind: 'fallback' },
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

const big = (n: number, groups = 6): DiagramSpec => {
  const nodes = Array.from({ length: n }, (_, i) => ({
    id: `n${i}`,
    label: `Part ${i} of the system`,
    kind: 'component',
    group: `g${i % groups}`,
  }));
  const links = nodes.slice(1).map((x, i) => ({ from: `n${Math.floor(i / 2)}`, to: x.id }));
  const c = checkDiagram({
    title: 'A large system',
    nodes,
    links,
    groups: Array.from({ length: groups }, (_, i) => ({ id: `g${i}`, label: `Area ${i}` })),
  });
  if (!c.ok) throw new Error(JSON.stringify(c.problems.slice(0, 3)));
  return c.spec;
};

const laid = (p: Awaited<ReturnType<typeof layoutDiagram>>) => ({
  nodes: p.nodes,
  groups: p.groups,
  width: p.width,
  height: p.height,
});

describe('layoutDiagram', () => {
  it('places every node and group so the layout check passes', async () => {
    const p = await layoutDiagram(spec());
    expect(p.nodes.map((n) => n.id).sort()).toEqual(['core', 'db', 'gate', 'model', 'state', 'web']);
    expect(p.groups.map((g) => g.id).sort()).toEqual(['server', 'ui']);
    expect(checkLayout(laid(p))).toEqual([]);
    // Everything is on the canvas.
    for (const r of [...p.nodes, ...p.groups]) {
      expect(r.x).toBeGreaterThanOrEqual(0);
      expect(r.y).toBeGreaterThanOrEqual(0);
      expect(r.x + r.w).toBeLessThanOrEqual(p.width);
      expect(r.y + r.h).toBeLessThanOrEqual(p.height);
    }
  });

  it('wraps a long label into lines that fit its box', async () => {
    const p = await layoutDiagram(spec());
    const gate = p.nodes.find((n) => n.id === 'gate');
    expect(gate?.lines.length).toBeGreaterThan(1);
    expect(gate?.truncated).toBe(false);
  });

  it('gives the same boxes for the same spec', async () => {
    expect(await layoutDiagram(spec())).toEqual(await layoutDiagram(spec()));
  });

  it('lays out down as well as to the right', async () => {
    const right = await layoutDiagram(spec());
    const down = await layoutDiagram(spec({ direction: 'down' }));
    expect(down.direction).toBe('down');
    expect(down.height / down.width).toBeGreaterThan(right.height / right.width);
    expect(checkLayout(laid(down))).toEqual([]);
  });

  it('draws a collapsed group as one box that its links join, counting what it holds', async () => {
    const p = await layoutDiagram(spec(), { collapsed: new Set(['ui']) });
    expect(p.groups.map((g) => g.id)).toEqual(['server']);
    const ui = p.nodes.find((n) => n.id === 'ui');
    expect(ui?.holds).toBe(2);
    expect(ui?.lines.at(-1)).toBe('2 nodes');
    expect(p.nodes.find((n) => n.id === 'web')).toBeUndefined();
    // web>core becomes ui>core; web>state is inside the group and is not drawn.
    expect(p.links.map((l) => `${l.from}>${l.to}`).sort()).toEqual([
      'core>db',
      'core>gate',
      'gate>model',
      'model>db',
      'ui>core',
    ]);
    expect(checkLayout(laid(p))).toEqual([]);
  });

  it('joins several links into one when a group collapses, and says how many', async () => {
    const s = spec({
      links: [
        { from: 'web', to: 'core', kind: 'calls' },
        { from: 'state', to: 'core', kind: 'calls' },
        { from: 'core', to: 'gate' },
        { from: 'gate', to: 'model' },
        { from: 'core', to: 'db' },
        { from: 'model', to: 'db' },
      ],
    });
    const p = await layoutDiagram(s, { collapsed: new Set(['ui']) });
    expect(p.links.find((l) => l.key === 'ui>core>calls')?.count).toBe(2);
  });

  it('nests groups, and collapsing the outer one hides the inner', async () => {
    const s = spec({
      groups: [
        { id: 'ui', label: 'In the browser' },
        { id: 'server', label: 'On this computer' },
        { id: 'inner', label: 'Gate', parent: 'server' },
      ],
      nodes: [
        { id: 'web', label: 'Cockpit', group: 'ui' },
        { id: 'state', label: 'State', group: 'ui' },
        { id: 'core', label: 'Core', group: 'server' },
        { id: 'gate', label: 'Gate', group: 'inner' },
        { id: 'db', label: 'Postgres' },
        { id: 'model', label: 'Model' },
      ],
    });
    const open = await layoutDiagram(s);
    expect(open.groups.map((g) => g.id).sort()).toEqual(['inner', 'server', 'ui']);
    expect(checkLayout(laid(open))).toEqual([]);
    const shut = await layoutDiagram(s, { collapsed: new Set(['server']) });
    expect(shut.groups.map((g) => g.id)).toEqual(['ui']);
    expect(shut.nodes.find((n) => n.id === 'server')?.holds).toBe(2);
  });

  it('collapses the top-level groups of a large diagram first, and still lays it out cleanly', async () => {
    const s = big(150);
    const collapsed = initialCollapsed(s);
    expect(collapsed.size).toBe(6);
    const p = await layoutDiagram(s, { collapsed });
    expect(p.nodes).toHaveLength(6);
    expect(checkLayout(laid(p))).toEqual([]);
    expect(initialCollapsed(big(40)).size).toBe(0);
  }, 30_000);

  it('lays out a large diagram open too, with nothing overlapping', async () => {
    const p = await layoutDiagram(big(150));
    expect(p.nodes).toHaveLength(150);
    expect(p.groups).toHaveLength(6);
    expect(checkLayout(laid(p))).toEqual([]);
  }, 60_000);

  it('keeps a node, a group and a text that fit apart in a diagram with no groups', async () => {
    const p = await layoutDiagram(
      spec({
        groups: [],
        nodes: spec().nodes.map((n) => ({ ...n, group: undefined })),
      }),
    );
    expect(p.groups).toEqual([]);
    expect(checkLayout(laid(p))).toEqual([]);
  });

  it('draws a self-link as a loop and joins nothing to itself in a collapsed group', async () => {
    const s = spec({
      links: [
        { from: 'web', to: 'core', kind: 'calls' },
        { from: 'web', to: 'state', kind: 'reads' },
        { from: 'core', to: 'core', kind: 'calls' },
        { from: 'core', to: 'gate' },
        { from: 'gate', to: 'model' },
        { from: 'core', to: 'db' },
      ],
    });
    const p = await layoutDiagram(s);
    expect(p.links.some((l) => l.from === 'core' && l.to === 'core')).toBe(true);
    const shut = await layoutDiagram(s, { collapsed: new Set(['server']) });
    expect(shut.links.every((l) => l.from !== l.to)).toBe(true);
  });
});

describe('nudges', () => {
  it('move a node, refit its group around it and keep every node inside', async () => {
    const p = await layoutDiagram(spec());
    const before = p.groups.find((g) => g.id === 'ui');
    const moved = applyNudges(p, { web: { dx: 300, dy: 120 } });
    const web = moved.nodes.find((n) => n.id === 'web');
    const was = p.nodes.find((n) => n.id === 'web');
    expect((web?.x ?? 0) - (was?.x ?? 0)).toBeCloseTo(300, 5);
    const ui = moved.groups.find((g) => g.id === 'ui');
    expect((ui?.w ?? 0) * (ui?.h ?? 0)).toBeGreaterThan((before?.w ?? 0) * (before?.h ?? 0));
    expect(
      checkLayout({
        nodes: moved.nodes,
        groups: moved.groups,
        width: moved.width,
        height: moved.height,
      }).filter((x) => x.code === 'outside_group'),
    ).toEqual([]);
    // The original is left as it was.
    expect(p.nodes.find((n) => n.id === 'web')).toEqual(was);
  });

  it('keep the canvas starting at its margin when a node is pulled off to the left', async () => {
    const p = await layoutDiagram(spec());
    const moved = applyNudges(p, { web: { dx: -500, dy: -500 } });
    expect(Math.min(...[...moved.nodes, ...moved.groups].map((r) => r.x))).toBeGreaterThanOrEqual(0);
    expect(Math.min(...[...moved.nodes, ...moved.groups].map((r) => r.y))).toBeGreaterThanOrEqual(0);
  });

  it('change nothing when there are none', async () => {
    const p = await layoutDiagram(spec());
    expect(applyNudges(p, {})).toBe(p);
    expect(applyNudges(p, undefined)).toBe(p);
  });
});

describe('routeLink', () => {
  const a = { x: 0, y: 0, w: 100, h: 40 };
  it('leaves the side that faces the other box', () => {
    expect(routeLink(a, { x: 300, y: 0, w: 100, h: 40 }).d.startsWith('M 100 20 ')).toBe(true);
    expect(routeLink(a, { x: -300, y: 0, w: 100, h: 40 }).d.startsWith('M 0 20 ')).toBe(true);
    expect(routeLink(a, { x: 0, y: 300, w: 100, h: 40 }).d.startsWith('M 50 40 ')).toBe(true);
    expect(routeLink(a, { x: 0, y: -300, w: 100, h: 40 }).d.startsWith('M 50 0 ')).toBe(true);
  });
  it('puts the middle of the line between the two', () => {
    const r = routeLink(a, { x: 300, y: 100, w: 100, h: 40 });
    expect(r.mid.x).toBeGreaterThan(100);
    expect(r.mid.x).toBeLessThan(300);
  });
  it('loops a self-link above its box', () => {
    expect(routeLink(a, a, true).mid.y).toBeLessThan(0);
  });
});
