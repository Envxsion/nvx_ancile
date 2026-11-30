/**
 * ------------------------------------------------------------------
 *  Title    |  Diagram layout
 *  Ref      |  roadmap DI1 · apps/cockpit/src/lib/elk.ts (the flows' layout)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Turn a checked spec into boxes: where every node and
 *           |  group sits, how its label breaks into lines, and which
 *           |  links are drawn. A model never writes a coordinate.
 *  How      |  ELK "layered", the library the flows already use (in a
 *           |  Web Worker, lib/elk.ts), with groups as compound nodes
 *           |  and every box sized by the shared text estimate
 *           |  (contracts diagram-text.ts), so the checker's text-fit
 *           |  answer is the layout's. A collapsed group is one box and
 *           |  the links into its members join it. Where a person
 *           |  nudged a node, applyNudges() moves it and refits the
 *           |  groups around what they hold; links are drawn between
 *           |  the boxes' edges (routeLink) so they follow a nudge.
 *           |  If ELK cannot run, a small layered placement (columns by
 *           |  depth) stands in, so a diagram always draws.
 *  Note     |  Same spec and options in, same boxes out. Large graphs
 *           |  collapse by group first (initialCollapsed).
 * ------------------------------------------------------------------
 */

import {
  type DiagramLinkKind,
  type DiagramNodeKind,
  type DiagramNudges,
  type DiagramSpec,
  DIAGRAM_GEOMETRY as G,
  type LaidGroup,
  type LaidNode,
  NODE_TEXT_W,
  nodeBox,
  textWidth,
  wrapLabel,
} from '@nvx/contracts';
import type { ElkExtendedEdge, ElkNode } from 'elkjs/lib/elk-api';
import { layoutGraph } from '../lib/elk';

/** Padding above a group's members: its heading. */
export const GROUP_TOP = 38;
/** Room kept around the whole drawing. */
export const MARGIN = 24;
/** Above this many nodes, groups start collapsed. */
export const COLLAPSE_ABOVE = 120;

export interface PlacedNode extends LaidNode {
  kind: DiagramNodeKind;
  label: string;
  /** Set when this box stands for a collapsed group: how many nodes it holds. */
  holds?: number | undefined;
}
export interface PlacedGroup extends LaidGroup {
  label: string;
}
export interface PlacedLink {
  key: string;
  from: string;
  to: string;
  kind: DiagramLinkKind;
  label?: string | undefined;
  /** How many authored links this one stands for (more than one when a group is collapsed). */
  count: number;
}
export interface Placed {
  nodes: PlacedNode[];
  groups: PlacedGroup[];
  links: PlacedLink[];
  width: number;
  height: number;
  direction: 'right' | 'down';
}

export interface LayoutOptions {
  collapsed?: ReadonlySet<string>;
  /** Which way it reads when the spec does not say: down in a narrow space, where a long row would be tiny. */
  direction?: 'right' | 'down';
}

/** The groups that start collapsed: the top level ones, when the diagram is large. */
export function initialCollapsed(spec: DiagramSpec): Set<string> {
  if (spec.nodes.length <= COLLAPSE_ABOVE) return new Set();
  return new Set(spec.groups.filter((g) => g.parent === undefined).map((g) => g.id));
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Everything the layout needs to know about the groups, once. */
function groupsOf(spec: DiagramSpec) {
  const byId = new Map(spec.groups.map((g) => [g.id, g]));
  /** Ancestors of a group, outermost first, the group itself last. */
  const chain = (id: string | undefined): string[] => {
    const out: string[] = [];
    for (let p = id; p !== undefined && byId.has(p) && out.length < 8; p = byId.get(p)?.parent)
      out.unshift(p);
    return out;
  };
  return { byId, chain };
}

export async function layoutDiagram(spec: DiagramSpec, opts: LayoutOptions = {}): Promise<Placed> {
  const direction = spec.direction ?? opts.direction ?? 'right';
  const collapsed = opts.collapsed ?? new Set<string>();
  const { byId, chain } = groupsOf(spec);

  /** The outermost collapsed group a group is inside (or is), if any. */
  const hiddenInto = (gid: string | undefined): string | undefined =>
    chain(gid).find((g) => collapsed.has(g));
  const repOfNode = (id: string, gid: string | undefined) => hiddenInto(gid) ?? id;

  const holds = new Map<string, number>();
  for (const n of spec.nodes) for (const g of chain(n.group)) holds.set(g, (holds.get(g) ?? 0) + 1);

  // The boxes: a node, or a collapsed group, each with its lines.
  const box = new Map<string, PlacedNode>();
  for (const n of spec.nodes) {
    if (hiddenInto(n.group)) continue;
    const b = nodeBox(n.label.trim());
    box.set(n.id, {
      id: n.id,
      x: 0,
      y: 0,
      w: b.w,
      h: b.h,
      lines: b.lines,
      truncated: b.truncated,
      group: n.group,
      kind: n.kind,
      label: n.label,
    });
  }
  for (const gid of collapsed) {
    const g = byId.get(gid);
    if (!g || hiddenInto(g.parent)) continue;
    const w = wrapLabel(g.label.trim(), NODE_TEXT_W, G.font, 2);
    const count = holds.get(gid) ?? 0;
    const lines = [...w.lines, `${count} ${count === 1 ? 'node' : 'nodes'}`];
    box.set(gid, {
      id: gid,
      x: 0,
      y: 0,
      w: G.nodeW,
      h: Math.max(G.nodeMinH, lines.length * G.lineHeight + 2 * G.padY),
      lines,
      truncated: w.truncated,
      group: g.parent,
      kind: 'component',
      label: g.label,
      holds: count,
    });
  }

  // The links: authored ones joined onto what is drawn, one per pair and kind.
  const links = new Map<string, PlacedLink>();
  const nodeGroup = new Map(spec.nodes.map((n) => [n.id, n.group]));
  for (const l of spec.links) {
    const from = repOfNode(l.from, nodeGroup.get(l.from));
    const to = repOfNode(l.to, nodeGroup.get(l.to));
    if (!box.has(from) || !box.has(to)) continue;
    if (from === to && from !== l.from) continue; // inside a collapsed group
    const key = `${from}>${to}>${l.kind}`;
    const have = links.get(key);
    if (have) have.count++;
    else
      links.set(key, {
        key,
        from,
        to,
        kind: l.kind,
        label: from === l.from && to === l.to ? l.label : undefined,
        count: 1,
      });
  }

  // ELK: groups are compound nodes holding what sits in them.
  const elk = new Map<string, ElkNode>();
  const rootChildren: ElkNode[] = [];
  const elkGroup = (gid: string): ElkNode => {
    const have = elk.get(gid);
    if (have) return have;
    const g = byId.get(gid) as { parent?: string | undefined };
    const node: ElkNode = {
      id: gid,
      children: [],
      layoutOptions: {
        'elk.padding': `[top=${GROUP_TOP},left=${G.groupPad},bottom=${G.groupPad},right=${G.groupPad}]`,
      },
    };
    elk.set(gid, node);
    (g.parent && byId.has(g.parent) ? elkGroup(g.parent).children : rootChildren)?.push(node);
    return node;
  };
  const visible = [...box.values()];
  for (const b of visible) {
    const leaf: ElkNode = { id: b.id, width: b.w, height: b.h };
    if (b.group && byId.has(b.group) && !hiddenInto(b.group)) elkGroup(b.group).children?.push(leaf);
    else rootChildren.push(leaf);
  }
  const labelled = [...links.values()].some((l) => l.label);
  const widestLabel = Math.max(
    0,
    ...[...links.values()].map((l) =>
      l.label || l.count > 1
        ? textWidth(`${l.label ?? ''}${l.count > 1 ? ` ×${l.count}` : ''}`, G.linkFont) + 10
        : 0,
    ),
  );
  const edges: ElkExtendedEdge[] = [...links.values()]
    .filter((l) => l.from !== l.to)
    .map((l) => ({ id: l.key, sources: [l.from], targets: [l.to] }));

  let laidOut = false;
  const abs = new Map<string, Rect>();
  try {
    const out = await layoutGraph({
      id: '$root',
      layoutOptions: {
        'elk.algorithm': 'layered',
        'elk.direction': direction === 'down' ? 'DOWN' : 'RIGHT',
        'elk.hierarchyHandling': 'INCLUDE_CHILDREN',
        'elk.layered.spacing.nodeNodeBetweenLayers': String(
          Math.max(
            labelled ? G.gapLayer + 40 : G.gapLayer,
            direction === 'down' ? 0 : Math.ceil(widestLabel) + 32,
          ),
        ),
        'elk.spacing.nodeNode': String(G.gapNode),
        'elk.spacing.edgeNode': '24',
        'elk.layered.considerModelOrder.strategy': 'NODES_AND_EDGES',
        'elk.layered.nodePlacement.strategy': 'BRANDES_KOEPF',
        'elk.padding': '[top=0,left=0,bottom=0,right=0]',
      },
      children: rootChildren,
      edges,
    });
    const walk = (n: ElkNode, ox: number, oy: number) => {
      for (const c of n.children ?? []) {
        const r = { x: ox + (c.x ?? 0), y: oy + (c.y ?? 0), w: c.width ?? 0, h: c.height ?? 0 };
        abs.set(c.id, r);
        if (c.children) walk(c, r.x, r.y);
      }
    };
    walk(out, 0, 0);
    laidOut = true;
  } catch {
    laidOut = false;
  }
  if (!laidOut || [...box.keys()].some((id) => !abs.has(id))) simplePlace(box, links, direction, abs);

  const nodes: PlacedNode[] = visible.map((b) => ({ ...b, ...(abs.get(b.id) as Rect), w: b.w, h: b.h }));
  const groups: PlacedGroup[] = [];
  for (const g of spec.groups) {
    if (collapsed.has(g.id) || hiddenInto(g.parent)) continue;
    const r = abs.get(g.id);
    if (r) groups.push({ id: g.id, ...r, parent: g.parent, label: g.label });
  }
  return normalise({ nodes, groups, links: [...links.values()], width: 0, height: 0, direction });
}

/** Columns by longest path from the start, rows in order: what draws if ELK cannot. */
function simplePlace(
  box: Map<string, PlacedNode>,
  links: Map<string, PlacedLink>,
  direction: 'right' | 'down',
  abs: Map<string, Rect>,
): void {
  const depth = new Map<string, number>();
  const into = new Map<string, string[]>();
  for (const l of links.values()) if (l.from !== l.to) into.set(l.to, [...(into.get(l.to) ?? []), l.from]);
  const level = (id: string, seen: Set<string>): number => {
    const known = depth.get(id);
    if (known !== undefined) return known;
    if (seen.has(id)) return 0;
    seen.add(id);
    const d = Math.max(-1, ...(into.get(id) ?? []).map((p) => level(p, seen))) + 1;
    depth.set(id, d);
    return d;
  };
  const rows = new Map<number, number>();
  abs.clear();
  for (const b of box.values()) {
    const d = level(b.id, new Set());
    const row = rows.get(d) ?? 0;
    rows.set(d, row + 1);
    abs.set(
      b.id,
      direction === 'down'
        ? { x: row * (G.nodeW + G.gapNode), y: d * (G.nodeMinH * 2 + G.gapLayer), w: b.w, h: b.h }
        : { x: d * (G.nodeW + G.gapLayer), y: row * (G.nodeMinH * 2 + G.gapNode), w: b.w, h: b.h },
    );
  }
}

/** Move the drawing so it starts at the margin, and size the canvas. */
function normalise(p: Placed): Placed {
  const rects: Rect[] = [...p.nodes, ...p.groups];
  const minX = Math.min(0, ...rects.map((r) => r.x));
  const minY = Math.min(0, ...rects.map((r) => r.y));
  const dx = MARGIN - minX;
  const dy = MARGIN - minY;
  const nodes = p.nodes.map((n) => ({ ...n, x: n.x + dx, y: n.y + dy }));
  const groups = p.groups.map((g) => ({ ...g, x: g.x + dx, y: g.y + dy }));
  return { ...p, nodes, groups, ...extent(nodes, groups) };
}

function extent(nodes: readonly Rect[], groups: readonly Rect[]) {
  const all = [...nodes, ...groups];
  return {
    width: Math.max(0, ...all.map((r) => r.x + r.w)) + MARGIN,
    height: Math.max(0, ...all.map((r) => r.y + r.h)) + MARGIN,
  };
}

/** Where a person moved nodes: the boxes move, the groups refit around what they hold. */
export function applyNudges(p: Placed, nudges: DiagramNudges | undefined): Placed {
  if (!nudges || !Object.keys(nudges).length) return p;
  const nodes = p.nodes.map((n) => {
    const d = nudges[n.id];
    return d ? { ...n, x: n.x + d.dx, y: n.y + d.dy } : n;
  });
  const depth = (g: PlacedGroup): number => {
    let n = 0;
    for (let q = g.parent; q !== undefined && n < 8; n++) q = p.groups.find((x) => x.id === q)?.parent;
    return n;
  };
  const fitted = new Map<string, PlacedGroup>();
  for (const g of [...p.groups].sort((a, b) => depth(b) - depth(a))) {
    const inside: Rect[] = [
      ...nodes.filter((n) => n.group === g.id),
      ...[...fitted.values()].filter((c) => c.parent === g.id),
    ];
    if (!inside.length) {
      fitted.set(g.id, g);
      continue;
    }
    const x0 = Math.min(...inside.map((r) => r.x)) - G.groupPad;
    const y0 = Math.min(...inside.map((r) => r.y)) - GROUP_TOP;
    const x1 = Math.max(...inside.map((r) => r.x + r.w)) + G.groupPad;
    const y1 = Math.max(...inside.map((r) => r.y + r.h)) + G.groupPad;
    fitted.set(g.id, { ...g, x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
  }
  const groups = p.groups.map((g) => fitted.get(g.id) as PlacedGroup);
  const all = [...nodes, ...groups];
  const dx = MARGIN - Math.min(MARGIN, ...all.map((r) => r.x));
  const dy = MARGIN - Math.min(MARGIN, ...all.map((r) => r.y));
  const moved = nodes.map((n) => ({ ...n, x: n.x + dx, y: n.y + dy }));
  const regrouped = groups.map((g) => ({ ...g, x: g.x + dx, y: g.y + dy }));
  return { ...p, nodes: moved, groups: regrouped, ...extent(moved, regrouped) };
}

export interface Route {
  /** SVG path data. */
  d: string;
  /** Where a label sits: the middle of the line. */
  mid: { x: number; y: number };
}

/** A line between two boxes, from the sides that face each other. */
export function routeLink(a: Rect, b: Rect, self = false): Route {
  if (self) {
    const sx = a.x + a.w - 28;
    return {
      d: `M ${sx} ${a.y} C ${sx} ${a.y - 30}, ${a.x + a.w + 30} ${a.y - 30}, ${a.x + a.w} ${a.y + 14}`,
      mid: { x: a.x + a.w + 8, y: a.y - 22 },
    };
  }
  const acx = a.x + a.w / 2;
  const acy = a.y + a.h / 2;
  const bcx = b.x + b.w / 2;
  const bcy = b.y + b.h / 2;
  const dx = bcx - acx;
  const dy = bcy - acy;
  const horizontal = Math.abs(dx) * (a.h + b.h) >= Math.abs(dy) * (a.w + b.w);
  let p0: [number, number];
  let p3: [number, number];
  let p1: [number, number];
  let p2: [number, number];
  if (horizontal) {
    const sign = dx >= 0 ? 1 : -1;
    p0 = [sign > 0 ? a.x + a.w : a.x, acy];
    p3 = [sign > 0 ? b.x : b.x + b.w, bcy];
    const k = Math.max(28, Math.abs(p3[0] - p0[0]) / 2);
    p1 = [p0[0] + sign * k, p0[1]];
    p2 = [p3[0] - sign * k, p3[1]];
  } else {
    const sign = dy >= 0 ? 1 : -1;
    p0 = [acx, sign > 0 ? a.y + a.h : a.y];
    p3 = [bcx, sign > 0 ? b.y : b.y + b.h];
    const k = Math.max(28, Math.abs(p3[1] - p0[1]) / 2);
    p1 = [p0[0], p0[1] + sign * k];
    p2 = [p3[0], p3[1] - sign * k];
  }
  const f = (n: number) => Math.round(n * 10) / 10;
  return {
    d: `M ${f(p0[0])} ${f(p0[1])} C ${f(p1[0])} ${f(p1[1])}, ${f(p2[0])} ${f(p2[1])}, ${f(p3[0])} ${f(p3[1])}`,
    mid: {
      x: f((p0[0] + 3 * p1[0] + 3 * p2[0] + p3[0]) / 8),
      y: f((p0[1] + 3 * p1[1] + 3 * p2[1] + p3[1]) / 8),
    },
  };
}
