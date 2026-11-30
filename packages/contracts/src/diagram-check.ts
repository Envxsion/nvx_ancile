/**
 * ------------------------------------------------------------------
 *  Title    |  Diagram checker
 *  Ref      |  roadmap DI1 · method from archify (MIT): a typed spec and
 *           |  a deterministic checker, no model in the loop
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Say, exactly and the same way every time, what is wrong
 *           |  with a diagram, so a model that wrote one can fix it
 *           |  once, and a viewer never draws a broken one.
 *  How      |  checkDiagram(input) parses the shape, then tests the
 *           |  rules: limits, duplicate and unknown ids, labels, text
 *           |  that is not safe to draw, group nesting, self-links,
 *           |  nodes nothing reaches, and evidence (a relative file and
 *           |  a pinned commit). Each problem names the node, link or
 *           |  group and says what to do. checkLayout(laid out) is the
 *           |  second pass, after the Cockpit has placed the boxes:
 *           |  text that does not fit, boxes that overlap, a node
 *           |  outside its group. The same code runs in Core (the
 *           |  diagram_emit tool) and in the Cockpit (the viewer).
 *  Note     |  Reachability follows the links as drawn, from the
 *           |  nodes nothing points at. It is "authored reachability",
 *           |  never impact or blast radius. A `note` node is an
 *           |  annotation and is exempt from it.
 * ------------------------------------------------------------------
 */

import { DIAGRAM_LIMITS, type DiagramEvidence, type DiagramSpec, DiagramSpec as Spec } from './diagram';
import {
  DIAGRAM_GEOMETRY,
  hasUnsafeLine,
  hasUnsafeText,
  NODE_TEXT_W,
  nodeBox,
  textWidth,
} from './diagram-text';

export type DiagramProblemCode =
  | 'shape'
  | 'empty'
  | 'too_many_nodes'
  | 'too_many_links'
  | 'too_many_groups'
  | 'bad_id'
  | 'duplicate_id'
  | 'unknown_node'
  | 'unknown_group'
  | 'group_cycle'
  | 'group_too_deep'
  | 'self_link'
  | 'duplicate_link'
  | 'isolated_node'
  | 'unreachable_node'
  | 'label_empty'
  | 'label_too_long'
  | 'unsafe_text'
  | 'evidence_path'
  | 'evidence_range'
  | 'evidence_commit'
  | 'text_overflow'
  | 'node_overlap'
  | 'outside_group'
  | 'group_overlap';

export interface DiagramProblem {
  code: DiagramProblemCode;
  /** One plain sentence: what is wrong and what to do. */
  message: string;
  /** The node, group or link (`from>to`) it is about. */
  where?: string;
}

export type DiagramCheck =
  | { ok: true; spec: DiagramSpec }
  | { ok: false; problems: DiagramProblem[]; more: number };

/** The most problems one answer lists; the rest are counted. */
export const MAX_PROBLEMS = 20;

const ID = /^[A-Za-z0-9][A-Za-z0-9_.:-]*$/;
const HEX = /^[0-9a-f]{7,40}$/i;

const q = (s: string) => `"${s.length > 40 ? `${s.slice(0, 37)}...` : s}"`;
const list = (ids: string[], max = 12) =>
  ids.length > max
    ? `${ids.slice(0, max).join(', ')} and ${ids.length - max} more`
    : ids.join(', ') || 'none';

function shapeProblems(input: unknown): DiagramProblem[] | { spec: DiagramSpec } {
  const parsed = Spec.safeParse(input);
  if (parsed.success) return { spec: parsed.data };
  return parsed.error.issues.slice(0, MAX_PROBLEMS).map((i) => {
    const path = i.path
      .map((p, n) => (typeof p === 'number' ? `[${p}]` : n ? `.${String(p)}` : String(p)))
      .join('');
    return {
      code: 'shape' as const,
      where: path || undefined,
      message: `${path || 'The diagram'}: ${i.message}. Send an object with a title, nodes (id, label, kind), links (from, to) and groups.`,
    };
  });
}

function evidenceProblems(
  e: DiagramEvidence | undefined,
  where: string,
  specCommit: string | undefined,
  out: DiagramProblem[],
): void {
  if (!e) return;
  const f = e.file;
  if (
    f.length > DIAGRAM_LIMITS.file ||
    f.startsWith('/') ||
    f.startsWith('\\') ||
    /^[A-Za-z]:/.test(f) ||
    f.includes('\\') ||
    f.split('/').includes('..') ||
    hasUnsafeLine(f)
  )
    out.push({
      code: 'evidence_path',
      where,
      message: `${where}: evidence file ${q(f)} must be a relative path with forward slashes, no "..", up to ${DIAGRAM_LIMITS.file} characters.`,
    });
  if (e.end_line !== undefined && e.end_line < e.line)
    out.push({
      code: 'evidence_range',
      where,
      message: `${where}: evidence ends at line ${e.end_line}, before it starts at line ${e.line}.`,
    });
  const commit = e.commit ?? specCommit;
  if (!commit || !HEX.test(commit))
    out.push({
      code: 'evidence_commit',
      where,
      message: commit
        ? `${where}: the commit ${q(commit)} is not 7 to 40 hexadecimal characters.`
        : `${where}: evidence needs a pinned commit. Set "commit" on the diagram, or on this evidence.`,
    });
}

function text(label: string, what: string, where: string, max: number, out: DiagramProblem[]): void {
  const t = label.trim();
  if (!t) {
    out.push({ code: 'label_empty', where, message: `${what} has no label. Give it a short one.` });
    return;
  }
  if (hasUnsafeLine(label))
    out.push({
      code: 'unsafe_text',
      where,
      message: `${what} has a line break, control or direction-override character in its label. Use plain text on one line.`,
    });
  const n = Array.from(t).length;
  if (n > max)
    out.push({
      code: 'label_too_long',
      where,
      message: `${what} has a ${n} character label; the limit is ${max}. Shorten it${what.startsWith('Node') ? ' and put the rest in detail' : ''}.`,
    });
}

/** Check a diagram a model, a note or Ancile wrote. Pure: the same input gives the same answer. */
export function checkDiagram(input: unknown): DiagramCheck {
  const shaped = shapeProblems(input);
  if (Array.isArray(shaped)) return { ok: false, problems: shaped, more: 0 };
  const spec = shaped.spec;
  const out: DiagramProblem[] = [];

  if (!spec.title.trim())
    out.push({ code: 'label_empty', where: 'title', message: 'The diagram has no title.' });
  else text(spec.title, 'The title', 'title', DIAGRAM_LIMITS.title, out);
  if (spec.nodes.length === 0)
    out.push({ code: 'empty', message: 'The diagram has no nodes. Send at least one.' });
  if (spec.nodes.length > DIAGRAM_LIMITS.nodes)
    out.push({
      code: 'too_many_nodes',
      message: `The diagram has ${spec.nodes.length} nodes; the limit is ${DIAGRAM_LIMITS.nodes}. Group them, or draw one part.`,
    });
  if (spec.links.length > DIAGRAM_LIMITS.links)
    out.push({
      code: 'too_many_links',
      message: `The diagram has ${spec.links.length} links; the limit is ${DIAGRAM_LIMITS.links}. Draw fewer.`,
    });
  if (spec.groups.length > DIAGRAM_LIMITS.groups)
    out.push({
      code: 'too_many_groups',
      message: `The diagram has ${spec.groups.length} groups; the limit is ${DIAGRAM_LIMITS.groups}.`,
    });
  if (spec.commit !== undefined && !HEX.test(spec.commit))
    out.push({
      code: 'evidence_commit',
      where: 'commit',
      message: `The diagram's commit ${q(spec.commit)} is not 7 to 40 hexadecimal characters.`,
    });

  // Ids: well formed, and one namespace for nodes and groups.
  const kindOf = new Map<string, 'node' | 'group'>();
  for (const [kind, ids] of [
    ['node', spec.nodes.map((n) => n.id)],
    ['group', spec.groups.map((g) => g.id)],
  ] as const)
    for (const id of ids) {
      if (!ID.test(id))
        out.push({
          code: 'bad_id',
          where: id,
          message: `The ${kind} id ${q(id)} may use letters, digits and _ . : - only, and must start with a letter or digit.`,
        });
      if (kindOf.has(id))
        out.push({
          code: 'duplicate_id',
          where: id,
          message: `The id ${q(id)} is used more than once (nodes and groups share one set of ids). Give each its own.`,
        });
      else kindOf.set(id, kind);
    }
  const nodeIds = spec.nodes.map((n) => n.id);
  const known = () => list([...new Set(nodeIds)]);

  // Labels, details and evidence.
  for (const n of spec.nodes) {
    text(n.label, `Node ${q(n.id)}`, n.id, DIAGRAM_LIMITS.nodeLabel, out);
    // Text fit does not wait for the layout: a label that needs more than its box has lines for is known now.
    if (n.label.trim() && nodeBox(n.label.trim()).truncated)
      out.push({
        code: 'text_overflow',
        where: n.id,
        message: `The label of node ${q(n.id)} does not fit its box in ${DIAGRAM_GEOMETRY.maxLines} lines. Shorten it to a few words.`,
      });
    if (n.detail !== undefined) {
      if (n.detail.length > DIAGRAM_LIMITS.detail)
        out.push({
          code: 'label_too_long',
          where: n.id,
          message: `Node ${q(n.id)} has a ${n.detail.length} character detail; the limit is ${DIAGRAM_LIMITS.detail}.`,
        });
      if (hasUnsafeText(n.detail))
        out.push({
          code: 'unsafe_text',
          where: n.id,
          message: `Node ${q(n.id)} has a control or direction-override character in its detail. Use plain text.`,
        });
    }
    evidenceProblems(n.evidence, `Node ${q(n.id)}`, spec.commit, out);
  }
  for (const g of spec.groups) text(g.label, `Group ${q(g.id)}`, g.id, DIAGRAM_LIMITS.groupLabel, out);
  for (const l of spec.links) {
    const where = `${l.from}>${l.to}`;
    if (l.label !== undefined) text(l.label, `The link ${q(where)}`, where, DIAGRAM_LIMITS.linkLabel, out);
    evidenceProblems(l.evidence, `The link ${q(where)}`, spec.commit, out);
  }

  // Groups: where they sit, and how deep.
  const parentOf = new Map(spec.groups.map((g) => [g.id, g.parent]));
  for (const g of spec.groups) {
    if (g.parent !== undefined && kindOf.get(g.parent) !== 'group')
      out.push({
        code: 'unknown_group',
        where: g.id,
        message: `Group ${q(g.id)} sits in ${q(g.parent)}, which is not a group. Groups: ${list(spec.groups.map((x) => x.id))}.`,
      });
    const seen = new Set<string>([g.id]);
    let depth = 1;
    for (let p = g.parent; p !== undefined && kindOf.get(p) === 'group'; p = parentOf.get(p)) {
      if (seen.has(p)) {
        out.push({
          code: 'group_cycle',
          where: g.id,
          message: `Group ${q(g.id)} is inside itself (through ${q(p)}). Groups nest like folders; remove the loop.`,
        });
        break;
      }
      seen.add(p);
      depth++;
    }
    if (depth > DIAGRAM_LIMITS.groupDepth)
      out.push({
        code: 'group_too_deep',
        where: g.id,
        message: `Group ${q(g.id)} is ${depth} levels deep; the limit is ${DIAGRAM_LIMITS.groupDepth}. Flatten the groups.`,
      });
  }
  for (const n of spec.nodes)
    if (n.group !== undefined && kindOf.get(n.group) !== 'group')
      out.push({
        code: 'unknown_group',
        where: n.id,
        message: `Node ${q(n.id)} is in group ${q(n.group)}, which does not exist. Groups: ${list(spec.groups.map((x) => x.id))}.`,
      });

  // Links: both ends are nodes, not duplicated, a self-link only where it means something.
  const seenLinks = new Set<string>();
  const edges: [string, string][] = [];
  const linked = new Set<string>();
  spec.links.forEach((l, i) => {
    const where = `${l.from}>${l.to}`;
    let sound = true;
    for (const [end, id] of [
      ['from', l.from],
      ['to', l.to],
    ] as const)
      if (kindOf.get(id) !== 'node') {
        sound = false;
        out.push({
          code: 'unknown_node',
          where,
          message:
            kindOf.get(id) === 'group'
              ? `Link ${i + 1} goes ${end} ${q(id)}, which is a group. Links join nodes; point it at a node inside the group.`
              : `Link ${i + 1} goes ${end} ${q(id)}, but no node has that id. Nodes: ${known()}.`,
        });
      }
    if (!sound) return;
    if (l.from === l.to && l.kind !== 'calls')
      out.push({
        code: 'self_link',
        where,
        message: `Link ${i + 1} joins ${q(l.from)} to itself. Only a "calls" link may loop back to its own node; remove it or point it at another node.`,
      });
    const key = `${l.from}\u0000${l.to}\u0000${l.kind}`;
    if (seenLinks.has(key))
      out.push({
        code: 'duplicate_link',
        where,
        message: `Link ${i + 1} repeats ${q(l.from)} to ${q(l.to)} (${l.kind}). Keep one.`,
      });
    seenLinks.add(key);
    if (l.from !== l.to) {
      edges.push([l.from, l.to]);
      linked.add(l.from);
      linked.add(l.to);
    }
  });

  // Reachability along the links as drawn. Notes are annotations and are exempt.
  const body = spec.nodes.filter((n) => n.kind !== 'note' && kindOf.get(n.id) === 'node');
  if (body.length > 1) {
    const isolated = body.filter(
      (n) => !linked.has(n.id) && !spec.links.some((l) => l.from === n.id || l.to === n.id),
    );
    for (const n of isolated)
      out.push({
        code: 'isolated_node',
        where: n.id,
        message: `Node ${q(n.id)} has no links. Link it to the rest, or leave it out.`,
      });
    const isoIds = new Set(isolated.map((n) => n.id));
    const rest = body.filter((n) => !isoIds.has(n.id));
    const next = new Map<string, string[]>();
    const hasIn = new Set<string>();
    for (const [a, b] of edges) {
      next.set(a, [...(next.get(a) ?? []), b]);
      hasIn.add(b);
    }
    let roots = rest.filter((n) => !hasIn.has(n.id)).map((n) => n.id);
    if (roots.length === 0 && rest[0]) roots = [rest[0].id];
    const reached = new Set<string>(roots);
    for (const queue = [...roots]; queue.length; ) {
      for (const to of next.get(queue.shift() as string) ?? [])
        if (!reached.has(to)) {
          reached.add(to);
          queue.push(to);
        }
    }
    const lost = rest.filter((n) => !reached.has(n.id)).map((n) => n.id);
    if (lost.length)
      out.push({
        code: 'unreachable_node',
        where: lost[0],
        message: `${lost.length === 1 ? `Node ${q(lost[0] as string)} cannot` : `Nodes ${list(lost, 6)} cannot`} be reached from the start of the diagram (${list(roots, 4)}). Link ${lost.length === 1 ? 'it' : 'them'} in, or remove ${lost.length === 1 ? 'it' : 'them'}.`,
      });
  }

  if (out.length === 0) return { ok: true, spec };
  return { ok: false, problems: out.slice(0, MAX_PROBLEMS), more: Math.max(0, out.length - MAX_PROBLEMS) };
}

/** The problems as the plain text a model reads, one line each, with what to do next. */
export function problemsText(c: Extract<DiagramCheck, { ok: false }>): string {
  const lines = c.problems.map((p, i) => `${i + 1}. ${p.message}`);
  if (c.more) lines.push(`...and ${c.more} more.`);
  return lines.join('\n');
}

/* ---- The second pass: after layout ------------------------------------------------------- */

export interface LaidBox {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface LaidNode extends LaidBox {
  /** The lines of text drawn in the box. */
  lines: string[];
  /** The label was longer than the box allows and ends in an ellipsis. */
  truncated?: boolean;
  /** The group it is in. */
  group?: string | undefined;
}
export interface LaidGroup extends LaidBox {
  parent?: string | undefined;
}
export interface LaidOut {
  nodes: LaidNode[];
  groups: LaidGroup[];
  width: number;
  height: number;
}

const EPS = 0.5;
const overlap = (a: LaidBox, b: LaidBox): boolean =>
  a.x < b.x + b.w - EPS && b.x < a.x + a.w - EPS && a.y < b.y + b.h - EPS && b.y < a.y + a.h - EPS;
const inside = (a: LaidBox, outer: LaidBox): boolean =>
  a.x >= outer.x - EPS &&
  a.y >= outer.y - EPS &&
  a.x + a.w <= outer.x + outer.w + EPS &&
  a.y + a.h <= outer.y + outer.h + EPS;

/** After layout: does every label fit its box, does anything overlap, is every node inside its group. */
export function checkLayout(laid: LaidOut): DiagramProblem[] {
  const out: DiagramProblem[] = [];
  const room = laid.nodes.length ? NODE_TEXT_W : 0;
  for (const n of laid.nodes) {
    const widest = Math.max(0, ...n.lines.map((l) => textWidth(l)));
    const tall = n.lines.length * DIAGRAM_GEOMETRY.lineHeight + 2 * DIAGRAM_GEOMETRY.padY;
    if (
      n.truncated ||
      widest > Math.min(room, n.w - 2 * DIAGRAM_GEOMETRY.padX - DIAGRAM_GEOMETRY.glyphW) + EPS ||
      tall > n.h + EPS
    )
      out.push({
        code: 'text_overflow',
        where: n.id,
        message: `The label of ${q(n.id)} does not fit its box. Shorten it.`,
      });
  }
  for (let i = 0; i < laid.nodes.length; i++)
    for (let j = i + 1; j < laid.nodes.length; j++) {
      const a = laid.nodes[i] as LaidNode;
      const b = laid.nodes[j] as LaidNode;
      if (overlap(a, b))
        out.push({ code: 'node_overlap', where: a.id, message: `Nodes ${q(a.id)} and ${q(b.id)} overlap.` });
    }
  const groups = new Map(laid.groups.map((g) => [g.id, g]));
  for (const n of laid.nodes) {
    const g = n.group ? groups.get(n.group) : undefined;
    if (g && !inside(n, g))
      out.push({
        code: 'outside_group',
        where: n.id,
        message: `Node ${q(n.id)} sits outside its group ${q(g.id)}.`,
      });
  }
  for (let i = 0; i < laid.groups.length; i++)
    for (let j = i + 1; j < laid.groups.length; j++) {
      const a = laid.groups[i] as LaidGroup;
      const b = laid.groups[j] as LaidGroup;
      const nested =
        a.parent === b.id || b.parent === a.id || isWithin(a, b, groups) || isWithin(b, a, groups);
      if (!nested && overlap(a, b))
        out.push({
          code: 'group_overlap',
          where: a.id,
          message: `Groups ${q(a.id)} and ${q(b.id)} overlap.`,
        });
    }
  return out.slice(0, MAX_PROBLEMS);
}

/** Is `a` somewhere inside `b` by parent links. */
function isWithin(a: LaidGroup, b: LaidGroup, groups: Map<string, LaidGroup>): boolean {
  for (let p = a.parent, n = 0; p !== undefined && n < 8; p = groups.get(p)?.parent, n++)
    if (p === b.id) return true;
  return false;
}
