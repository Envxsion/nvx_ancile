/**
 * ------------------------------------------------------------------
 *  Title    |  What a node is expected to cost
 *  Ref      |  DESIGN.md §16.6 · ROADMAP.md FW3 · spec FW34
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  One estimate per node, shown before a run, and used by
 *           |  the Cost guard node to stop a run before it passes its
 *           |  limit.
 *  How      |  A model call is about 2,000 tokens in and 600 out at the
 *           |  registry's price. An image is a flat guess. A Claude
 *           |  Code task is covered by the plan, so it is nothing here.
 *           |  A For-each costs its body times its cap; a Loop its body
 *           |  times its rounds.
 *  Note     |  Estimates are rough on purpose: they say "about", and the
 *           |  run's real cost is always recorded after.
 * ------------------------------------------------------------------
 */

import type { FlowNode, ModelConfig, NodeEstimate } from '@nvx/contracts';
import { type Graph, modelsOf } from './graph';

export const IN_TOKENS = 2_000;
export const OUT_TOKENS = 600;
/** About what one generated image costs on a hosted provider, in dollars. */
export const IMAGE_ESTIMATE_USD = 0.04;

export function callCostUsd(m: Pick<ModelConfig, 'price'> | undefined): number {
  if (!m) return 0;
  return (IN_TOKENS * m.price.input_per_mtok + OUT_TOKENS * m.price.output_per_mtok) / 1_000_000;
}

export interface EstimateDeps {
  model(id: string): Pick<ModelConfig, 'price' | 'display_name'> | undefined;
}

const round = (n: number) => Math.round(n * 1e6) / 1e6;

/** One node alone: its own calls, and for a For-each or Loop the body it repeats. */
export function estimateNode(n: FlowNode, g: Graph, deps: EstimateDeps, depth = 0): NodeEstimate {
  const base = { node_id: n.id, kind: n.kind };
  if (n.disabled) return { ...base, cost_usd: 0, note: 'Switched off' };
  const own = (id: string | undefined) => callCostUsd(id ? deps.model(id) : undefined);
  switch (n.kind) {
    case 'model':
      return { ...base, cost_usd: round(own(n.params.model)) };
    case 'manager':
      return { ...base, cost_usd: round(own(n.params.model) * 2), note: 'Two rounds, plus its workers' };
    case 'router':
    case 'classifier':
    case 'extract':
    case 'translate':
      return { ...base, cost_usd: round(own(n.params.model)) };
    case 'join':
      return { ...base, cost_usd: round(n.params.mode === 'judge' ? own(n.params.judge_model) : 0) };
    case 'factcheck':
      return { ...base, cost_usd: round(own(n.params.verifier)) };
    case 'claude_code':
      return { ...base, cost_usd: 0, note: 'Covered by your Claude Code plan' };
    case 'image':
      return { ...base, cost_usd: IMAGE_ESTIMATE_USD, note: 'About, and it depends on the provider' };
    case 'loop':
    case 'foreach': {
      const rounds = n.kind === 'loop' ? n.params.max_iterations : n.params.max_items;
      const body = (g.out.get(n.id) ?? []).find((e) => e.label === 'body');
      const target = body ? g.nodes.get(body.to) : undefined;
      const per = target && depth < 3 ? estimateNode(target, g, deps, depth + 1).cost_usd : 0;
      const judge = n.kind === 'loop' ? own(n.params.until_model) : 0;
      return {
        ...base,
        cost_usd: round((per + judge) * rounds),
        note: `Up to ${rounds} ${n.kind === 'loop' ? 'rounds' : 'items'}`,
      };
    }
    default:
      return { ...base, cost_usd: 0 };
  }
}

/** Everything a flow would run from this node on, by id (worker calls included). */
export function downstreamOf(g: Graph, start: string, done: ReadonlySet<string> = new Set()): Set<string> {
  const seen = new Set<string>();
  const todo = [start];
  while (todo.length) {
    const id = todo.pop() as string;
    for (const e of g.out.get(id) ?? []) {
      if (g.returnEdges.has(e.id) || seen.has(e.to) || done.has(e.to)) continue;
      seen.add(e.to);
      todo.push(e.to);
    }
  }
  return seen;
}

function isRepeatedBody(g: Graph, id: string): boolean {
  return (g.in.get(id) ?? []).some((e) => {
    const from = g.nodes.get(e.from);
    return g.workerEdges.has(e.id) && (from?.kind === 'loop' || from?.kind === 'foreach');
  });
}

/** The expected cost of every node still to run after `from`, counting a For-each's and Loop's body once. */
export function remainingCostUsd(
  g: Graph,
  from: string,
  deps: EstimateDeps,
  done: ReadonlySet<string>,
): number {
  let sum = 0;
  for (const id of downstreamOf(g, from, done)) {
    const n = g.nodes.get(id);
    // A body is counted by the node that repeats it; a manager's workers count on their own.
    if (!n || isRepeatedBody(g, id)) continue;
    sum += estimateNode(n, g, deps).cost_usd;
  }
  return round(sum);
}

/** Whether an estimate covers every kind with a model call (used by tests of the table). */
export const hasModel = (n: FlowNode) => modelsOf(n).length > 0;
