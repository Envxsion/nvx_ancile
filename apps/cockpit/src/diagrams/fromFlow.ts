/**
 * ------------------------------------------------------------------
 *  Title    |  A flow as a diagram
 *  Ref      |  roadmap DI1 item 6 · no model call
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A flow is already structured data. It becomes a diagram
 *           |  spec here, by plain code, so the same viewer draws it
 *           |  and no model is asked to write or check it. That is why
 *           |  it works in a private notebook.
 *  How      |  A flow's runnable nodes become nodes (a kind by what the
 *           |  node does), its edges become links with the route's
 *           |  name, its group nodes become groups, and each model
 *           |  node's fallbacks become a chain of "falls back to"
 *           |  links to the models it would try next.
 *  Note     |  Labels are cut to the diagram's limit, ids are made
 *           |  safe, and a flow with stray nodes is drawn as it is:
 *           |  this is a view of the data, not a check of it.
 * ------------------------------------------------------------------
 */

import {
  DIAGRAM_LIMITS,
  type DiagramNodeKind,
  type DiagramSpec,
  type FlowNode,
  type FlowNodeKind,
} from '@nvx/contracts';
import { nodeSummary } from '../flows/describe';
import { KINDS } from '../flows/kinds';
import { clip } from './fromChain';

const KIND_OF: Record<FlowNodeKind, DiagramNodeKind> = {
  input: 'actor',
  output: 'step',
  model: 'service',
  router: 'decision',
  rule: 'decision',
  manager: 'service',
  parallel: 'step',
  join: 'step',
  context: 'step',
  tool: 'step',
  template: 'step',
  human: 'actor',
  subflow: 'component',
  retrieve: 'store',
  factcheck: 'step',
  loop: 'step',
  http: 'external',
  webhook: 'external',
  code: 'step',
  extract: 'step',
  classifier: 'decision',
  foreach: 'step',
  memory_write: 'store',
  image: 'service',
  claude_code: 'service',
  wait: 'step',
  variables: 'step',
  translate: 'step',
  redact: 'step',
  cost_guard: 'decision',
  notify: 'external',
  note_read: 'store',
  note_query: 'store',
  note_suggest: 'step',
  note: 'note',
  group: 'component',
};

/** An id the diagram accepts: letters, digits and _ . : - , starting with a letter or digit. */
const safeId = (s: string): string => {
  const t = s.replace(/[^A-Za-z0-9_.:-]+/g, '_').replace(/^[^A-Za-z0-9]+/, '');
  return t ? t.slice(0, 60) : 'node';
};

/** The last part of a model id: `anthropic/claude-haiku` is `claude-haiku`. */
const shortModel = (id: string): string => id.split('/').slice(-1)[0] ?? id;

export interface FlowLike {
  name: string;
  nodes: readonly FlowNode[];
  edges: readonly { from: string; to: string; label?: string | undefined }[];
}

/** A flow as a diagram: what it does, in the order it does it, with each model's fallbacks. */
export function flowToDiagram(flow: FlowLike): DiagramSpec {
  const ids = new Map<string, string>();
  const taken = new Set<string>();
  const idOf = (raw: string): string => {
    const have = ids.get(raw);
    if (have) return have;
    let id = safeId(raw);
    for (let n = 2; taken.has(id); n++) id = `${safeId(raw).slice(0, 54)}_${n}`;
    taken.add(id);
    ids.set(raw, id);
    return id;
  };
  const groupIds = new Set(flow.nodes.filter((n) => n.kind === 'group').map((n) => n.id));
  const groups = flow.nodes
    .filter((n) => n.kind === 'group')
    .slice(0, DIAGRAM_LIMITS.groups)
    .map((g) => ({
      id: idOf(g.id),
      label: clip(g.label || 'Group', DIAGRAM_LIMITS.groupLabel),
      ...(g.parent && groupIds.has(g.parent) && g.parent !== g.id && { parent: idOf(g.parent) }),
    }));
  const kept = new Set(groups.map((g) => g.id));
  // A group too deep, or inside itself, is drawn flat rather than refused.
  const depth = (id: string, seen = new Set<string>()): number => {
    const p = groups.find((g) => g.id === id)?.parent;
    return p && !seen.has(p) ? 1 + depth(p, seen.add(id)) : 0;
  };
  for (const g of groups)
    if (depth(g.id) >= DIAGRAM_LIMITS.groupDepth - 1) delete (g as { parent?: string }).parent;

  const nodes: DiagramSpec['nodes'] = [];
  const links: DiagramSpec['links'] = [];
  for (const n of flow.nodes) {
    if (n.kind === 'group') continue;
    if (nodes.length >= DIAGRAM_LIMITS.nodes - 8) break;
    const id = idOf(n.id);
    const parent = n.parent && groupIds.has(n.parent) ? idOf(n.parent) : undefined;
    const group = parent && kept.has(parent) ? { group: parent } : {};
    const summary = n.kind === 'note' ? n.params.text : nodeSummary(n);
    nodes.push({
      id,
      label: clip(n.label || KINDS[n.kind].name, DIAGRAM_LIMITS.nodeLabel),
      kind: KIND_OF[n.kind],
      ...group,
      detail: clip(
        `${KINDS[n.kind].name}${n.disabled ? ' (switched off)' : ''}. ${summary}`,
        DIAGRAM_LIMITS.detail,
      ),
    });
    // A model's fallbacks: the models it would try next, one after another.
    if (n.kind === 'model') {
      let from = id;
      for (const [i, model] of n.params.fallbacks.entries()) {
        const to = idOf(`${n.id}.fallback.${i + 1}`);
        nodes.push({
          id: to,
          label: clip(shortModel(model), DIAGRAM_LIMITS.nodeLabel),
          kind: 'service',
          ...group,
          detail: clip(`Tried if the one before it cannot answer: ${model}`, DIAGRAM_LIMITS.detail),
        });
        links.push({ from, to, kind: 'fallback', label: i === 0 ? 'if it fails' : 'then' });
        from = to;
      }
    }
  }
  const have = new Set(nodes.map((n) => n.id));
  const seen = new Set<string>();
  for (const e of flow.edges) {
    const from = ids.get(e.from);
    const to = ids.get(e.to);
    if (!from || !to || !have.has(from) || !have.has(to)) continue;
    const key = `${from}>${to}>${e.label ?? ''}`;
    if (seen.has(key) || links.length >= DIAGRAM_LIMITS.links) continue;
    seen.add(key);
    links.push({
      from,
      to,
      kind: 'flow',
      ...(e.label && { label: clip(e.label, DIAGRAM_LIMITS.linkLabel) }),
    });
  }
  return {
    title: clip(flow.name || 'Flow', DIAGRAM_LIMITS.title),
    direction: 'right',
    nodes: nodes.length ? nodes : [{ id: 'empty', label: 'Nothing here yet', kind: 'note' }],
    links,
    groups,
  };
}
