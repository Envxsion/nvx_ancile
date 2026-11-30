/**
 * FW3: the fifteen node kinds the flows contract adds. Each is runnable, has a time limit with a cap and a gate
 * class, the schemas fill in their defaults, a node's own time limit is never above its kind's cap, and a
 * template still parses.
 */
import { describe, expect, it } from 'vitest';
import {
  FLOW_TOOL_NAMES,
  FlowGraph,
  FlowNode,
  FlowTemplate,
  FW3_KINDS,
  NODE_GATE,
  NODE_TIMEOUTS,
  nodeTimeoutS,
  OUTWARD_TOOLS,
  RUNNABLE_KINDS,
} from '../src';

const pos = { x: 0, y: 0 };

describe('the FW3 node kinds', () => {
  it('are runnable, with a time limit and a gate class each', () => {
    expect(FW3_KINDS).toHaveLength(15);
    for (const k of FW3_KINDS) {
      expect(RUNNABLE_KINDS, k).toContain(k);
      expect(NODE_TIMEOUTS[k], k).toBeDefined();
      expect(NODE_GATE[k], k).toBeDefined();
    }
    // Every runnable kind has a limit, new or not.
    for (const k of RUNNABLE_KINDS) expect(NODE_TIMEOUTS[k], k).toBeDefined();
  });

  it('every limit has a default no higher than its cap', () => {
    for (const [k, t] of Object.entries(NODE_TIMEOUTS)) expect(t.default, k).toBeLessThanOrEqual(t.cap);
  });

  it('a node’s own limit is used, but never above the cap; absent, the default', () => {
    expect(nodeTimeoutS('http')).toBe(NODE_TIMEOUTS.http?.default);
    expect(nodeTimeoutS('http', 10)).toBe(10);
    expect(nodeTimeoutS('http', 100_000)).toBe(NODE_TIMEOUTS.http?.cap);
    expect(nodeTimeoutS('something_else')).toBe(120);
  });

  it('say which tool a gated node calls, and that tool is one a flow can name', () => {
    const known = new Set<string>([...FLOW_TOOL_NAMES, 'python_run', 'image_generate']);
    for (const k of FW3_KINDS) {
      const g = NODE_GATE[k];
      if (g.how === 'tool') expect(known.has(g.tool ?? ''), k).toBe(true);
      else expect(g.tool, k).toBeUndefined();
    }
  });

  it('mark every node that sends something off the computer, and its tool is outward', () => {
    for (const k of FW3_KINDS) {
      const g = NODE_GATE[k];
      if (g.how === 'tool' && g.leaves) expect(OUTWARD_TOOLS as readonly string[], k).toContain(g.tool);
    }
    expect(NODE_GATE.http.leaves).toBe(true);
    expect(NODE_GATE.notify.leaves).toBe(true);
    expect(NODE_GATE.memory_write.leaves).toBe(false);
  });

  it('fill in defaults, and refuse what cannot be right', () => {
    const http = FlowNode.parse({ id: 'h', kind: 'http', position: pos, params: { url: 'https://x.test' } });
    expect(http.kind === 'http' && http.params.method).toBe('GET');
    expect(
      FlowNode.safeParse({ id: 'w', kind: 'wait', position: pos, params: { seconds: 9999 } }).success,
    ).toBe(false);
    expect(
      FlowNode.safeParse({ id: 'f', kind: 'foreach', position: pos, params: { max_items: 500 } }).success,
    ).toBe(false);
    expect(
      FlowNode.safeParse({
        id: 'v',
        kind: 'variables',
        position: pos,
        params: { values: [{ name: 'a b', value: '' }] },
      }).success,
    ).toBe(false);
    expect(
      FlowNode.safeParse({ id: 'x', kind: 'http', position: pos, timeout_s: 0, params: {} }).success,
    ).toBe(false);
  });

  it('parse inside a graph, and a template carries its use, needs and sample', () => {
    const graph = FlowGraph.parse({
      nodes: [
        { id: 'input', kind: 'input', position: pos, params: {} },
        { id: 'k', kind: 'cost_guard', position: pos, params: { limit_usd: 0.1 } },
        { id: 'output', kind: 'output', position: pos, params: { template: '' } },
      ],
      edges: [{ id: 'a', from: 'input', to: 'k' }],
    });
    const t = FlowTemplate.parse({
      id: 'tpl_x',
      name: 'X',
      description: 'x',
      graph,
      category: 'models',
      needs: ['a key'],
      sample: 'hi',
    });
    expect(t.category).toBe('models');
    expect(
      FlowTemplate.safeParse({ id: 'a', name: 'b', description: 'c', graph, category: 'nonsense' }).success,
    ).toBe(false);
  });
});
