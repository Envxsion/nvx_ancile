/**
 * DI1 item 6: Ancile's own data drawn with no model call. A flow and the chain of models one answer went
 * through become diagrams by plain code, pass the same checker a model's diagram does, and are drawn by the
 * one viewer from the places a person meets them: the flow editor's toolbar and the answer's receipt.
 */
import { checkDiagram, type Explain, type FlowGraph, type FlowNode, type Usage } from '@nvx/contracts';
import * as Tooltip from '@radix-ui/react-tooltip';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const real = await importOriginal<typeof import('@tanstack/react-router')>();
  return { ...real, Link: ({ children }: { children?: ReactNode }) => <a href="/x">{children}</a> };
});
vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});

import { FlowDiagramDialog, liveLinks } from '../src/diagrams/FlowDiagram';
import { chainToDiagram } from '../src/diagrams/fromChain';
import { flowToDiagram } from '../src/diagrams/fromFlow';
import { readNudges, writeNudges } from '../src/diagrams/nudges';
import { emptyGraph } from '../src/flows/graph';
import { newNode } from '../src/flows/kinds';
import { FALLBACK_TEMPLATES } from '../src/flows/templates';
import { api } from '../src/lib/api';
import { loadDemo } from '../src/lib/demoData';
import { toMessageView } from '../src/lib/mappers';
import { queryClient } from '../src/lib/query';
import type { MessageView } from '../src/lib/types';
import { Receipt } from '../src/receipt/Receipt';
import { useUi } from '../src/state/ui';
import { preloadLazyHosts } from '../src/ui/lazyHost';

await loadDemo();
const mocked = api as unknown as Record<'get' | 'post' | 'put' | 'patch' | 'del', ReturnType<typeof vi.fn>>;

const at = (n: number) => ({ x: n * 300, y: 0 });
const graph = (): FlowGraph => {
  const model = newNode('model', 'main', at(1)) as Extract<FlowNode, { kind: 'model' }>;
  const group = { ...newNode('group', 'team', at(0)), label: 'The team' } as FlowNode;
  return {
    ...emptyGraph(),
    nodes: [
      newNode('input', 'input', at(0)),
      {
        ...model,
        label: 'Draft',
        params: {
          ...model.params,
          model: 'anthropic/claude-sonnet-5',
          fallbacks: ['openai/gpt-5', 'ollama/llama3'],
        },
      },
      { ...newNode('router', 'pick', at(2)), label: 'Pick a route' } as FlowNode,
      { ...newNode('output', 'output', at(3)), label: '<b>Answer</b>' } as FlowNode,
      group,
    ],
    edges: [
      { id: 'e1', from: 'input', to: 'main' },
      { id: 'e2', from: 'main', to: 'pick' },
      { id: 'e3', from: 'pick', to: 'output', label: 'simple' },
      { id: 'e4', from: 'pick', to: 'ghost' },
    ],
  };
};

describe('a flow as a diagram', () => {
  it('draws what the flow does, with each model’s fallbacks as a chain of "falls back to" links', () => {
    const g = graph();
    const spec = flowToDiagram({ name: 'My flow', nodes: g.nodes, edges: g.edges });
    expect(spec.title).toBe('My flow');
    expect(spec.nodes.map((n) => [n.id, n.kind])).toEqual([
      ['input', 'actor'],
      ['main', 'service'],
      ['main.fallback.1', 'service'],
      ['main.fallback.2', 'service'],
      ['pick', 'decision'],
      ['output', 'step'],
    ]);
    expect(spec.nodes.find((n) => n.id === 'main.fallback.2')?.label).toBe('llama3');
    expect(spec.links.filter((l) => l.kind === 'fallback').map((l) => `${l.from}>${l.to}`)).toEqual([
      'main>main.fallback.1',
      'main.fallback.1>main.fallback.2',
    ]);
    // The route's name rides on the link; an edge to a node that is not there is dropped.
    expect(spec.links.find((l) => l.from === 'pick')?.label).toBe('simple');
    expect(spec.links.some((l) => l.to === 'ghost')).toBe(false);
    expect(spec.groups).toEqual([{ id: 'team', label: 'The team' }]);
    // Text from the flow stays text.
    expect(spec.nodes.find((n) => n.id === 'output')?.label).toBe('<b>Answer</b>');
  });

  it('passes the checker a model’s diagram passes (a stray node apart, which a draft may have)', () => {
    const g = graph();
    const c = checkDiagram(flowToDiagram({ name: 'My flow', nodes: g.nodes, edges: g.edges }));
    expect(c.ok).toBe(true);
    for (const t of FALLBACK_TEMPLATES) {
      const r = checkDiagram(flowToDiagram({ name: t.name, nodes: t.graph.nodes, edges: t.graph.edges }));
      expect(r.ok, t.id).toBe(true);
    }
  });

  it('cuts a long label to the limit and makes an awkward id safe', () => {
    const g = graph();
    const long = { ...newNode('http', 'a b/c', at(1)), label: 'x'.repeat(100) } as FlowNode;
    const spec = flowToDiagram({
      name: 'n'.repeat(300),
      nodes: [...g.nodes, long],
      edges: [...g.edges, { id: 'e', from: 'input', to: 'a b/c' }],
    });
    expect(spec.nodes.find((n) => n.id === 'a_b_c')?.label.length).toBe(48);
    expect(spec.title.length).toBe(120);
    const c = checkDiagram(spec);
    expect(c.ok, c.ok ? '' : JSON.stringify(c.problems)).toBe(true);
  });

  it('draws an empty flow as a note, not as nothing', () => {
    expect(flowToDiagram({ name: 'Empty', nodes: [], edges: [] }).nodes).toEqual([
      { id: 'empty', label: 'Nothing here yet', kind: 'note' },
    ]);
  });

  it('moves the links into the node that is running, and no others', () => {
    const edges = graph().edges;
    const live = {
      nodes: { main: { status: 'running' }, pick: { status: 'done' }, output: { status: 'waiting' } },
    } as never;
    // A node that is working, and one that waits on an answer, both have a live link into them.
    expect([...liveLinks(edges, live)].sort()).toEqual(['input>main', 'pick>output']);
    expect(liveLinks(edges, null).size).toBe(0);
  });

  it('opens from a dialog, drawn by the one viewer, and keeps nudges on this computer under the flow', async () => {
    localStorage.clear();
    const g = graph();
    render(
      <FlowDiagramDialog
        flowId="flow_1"
        name="My flow"
        nodes={g.nodes}
        edges={g.edges}
        onClose={() => undefined}
      />,
    );
    expect(await screen.findByText('Draft')).toBeInTheDocument();
    expect(screen.getByText('llama3')).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'Flow as a diagram' })).toBeInTheDocument();
    const node = document.querySelector('[data-node="pick"]') as Element;
    fireEvent.keyDown(node, { key: 'ArrowRight', altKey: true });
    expect(readNudges('flow:flow_1')).toEqual({ pick: { dx: 8, dy: 0 } });
  });
});

describe('nudges kept on this computer', () => {
  it('round-trip, drop what is not nudges, and clear when nothing is moved', () => {
    localStorage.clear();
    writeNudges('k', { a: { dx: 1, dy: 2 } });
    expect(readNudges('k')).toEqual({ a: { dx: 1, dy: 2 } });
    localStorage.setItem('ancile.diagram.nudges.bad', '{"a":{"dx":"far"}}');
    expect(readNudges('bad')).toEqual({});
    writeNudges('k', {});
    expect(readNudges('k')).toEqual({});
    expect(localStorage.getItem('ancile.diagram.nudges.k')).toBeNull();
  });

  it('remember at most sixty diagrams, the oldest forgotten', () => {
    localStorage.clear();
    for (let i = 0; i < 65; i++) writeNudges(`d${i}`, { a: { dx: i + 1, dy: 0 } });
    expect(readNudges('d0')).toEqual({});
    expect(readNudges('d4')).toEqual({});
    expect(readNudges('d5')).toEqual({ a: { dx: 6, dy: 0 } });
    expect(readNudges('d64')).toEqual({ a: { dx: 65, dy: 0 } });
  });
});

describe('the models an answer tried', () => {
  it('goes from your message through each model that could not answer to the one that did', () => {
    const spec = chainToDiagram({
      attempts: [
        { name: 'Claude Opus 5.5', reason: 'rate_limited' },
        { name: 'GPT-5', reason: 'timeout' },
      ],
      answeredBy: 'Claude Sonnet 5',
    });
    expect(spec.nodes.map((n) => n.label)).toEqual([
      'Your message',
      'Claude Opus 5.5',
      'GPT-5',
      'Claude Sonnet 5',
    ]);
    expect(spec.links.map((l) => [l.from, l.to, l.kind, l.label])).toEqual([
      ['ask', 'try1', 'flow', undefined],
      ['try1', 'try2', 'fallback', 'rate limited'],
      ['try2', 'answer', 'fallback', 'timed out'],
    ]);
    expect(checkDiagram(spec).ok).toBe(true);
  });
});

describe('in the receipt', () => {
  const usage: Usage = {
    input_tokens: 1000,
    output_tokens: 200,
    cached_tokens: 0,
    cache_write_tokens: 0,
    cache_reported: true,
    cost_usd: 0.01,
    rates: { input: 3, cached: 0.3, cache_write: 3.75, output: 15 },
    billing: { kind: 'key', payer: 'anthropic' },
    ms: 1000,
  } as Usage;
  const answer = (): MessageView =>
    toMessageView({
      id: 'a1',
      thread_id: 't1',
      parent_id: 'u1',
      role: 'assistant',
      parts: [{ type: 'text', text: 'Hello' }],
      model_id: 'anthropic/claude-opus-5-5',
      requested_model_id: null,
      status: 'complete',
      edit_of_id: null,
      provenance: { route: { kind: 'model', from: 'thread' } },
      usage,
      run_id: null,
      trace_id: 'tr',
      created_at: '2026-10-07T08:31:12Z',
    } as never) as MessageView;
  const explain = (attempts: Explain['attempts']): Explain =>
    ({
      message_id: 'a1',
      thread_id: 't1',
      status: 'complete',
      trace_id: 'tr',
      run_id: null,
      model: { id: 'anthropic/claude-opus-5-5', name: 'Claude Opus 5.5', requested: null, chain: [] },
      attempts,
      memory: null,
      retrieval: null,
      retrieval_error: null,
      tools: [],
      compaction: null,
      usage: null,
      factcheck: null,
      error: null,
      recovered: [],
      flow: null,
      scope: null,
      links: [],
      origin: 'ancile',
      trace_url: '/admin/traces?trace=tr',
    }) as unknown as Explain;
  const wrap = (ui: ReactNode) =>
    render(
      <QueryClientProvider client={queryClient}>
        <Tooltip.Provider>{ui}</Tooltip.Provider>
      </QueryClientProvider>,
    );

  // M11: the receipt also reads /messages/:id/context; an answer with no receipt is a 404 there, not the explain object.
  const explainOnly = (body: unknown) =>
    mocked.get.mockImplementation(async (path: string) => {
      if (/\/context$/.test(path)) throw Object.assign(new Error('Not found'), { status: 404 });
      return body;
    });

  beforeEach(() => {
    queryClient.clear();
    for (const f of Object.values(mocked)) f.mockReset();
    window.scrollTo = vi.fn() as never;
    useUi.setState({ receiptOpen: null, receiptScroll: null, demo: false });
  });

  it('offers the chain when a model could not answer, and draws it on request', async () => {
    explainOnly(
      explain([{ model: 'anthropic/claude-sonnet-5', reason: 'rate_limited', detail: '429' }] as never),
    );
    await preloadLazyHosts();
    wrap(<Receipt m={answer()} threadId="t1" />);
    useUi.getState().showReceipt('a1');
    const open = await screen.findByRole('button', { name: 'Show the models it tried' });
    expect(screen.queryByText('Your message')).toBeNull();
    fireEvent.click(open);
    expect(await screen.findByText('Your message')).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByText(/Opus 5\.5/).length).toBeGreaterThan(1));
    expect(screen.getByRole('button', { name: 'Hide the models it tried' })).toBeInTheDocument();
  });

  it('says nothing when no model failed', async () => {
    explainOnly(explain([]));
    wrap(<Receipt m={answer()} threadId="t1" />);
    useUi.getState().showReceipt('a1');
    await screen.findByText('Answered by');
    expect(screen.queryByRole('button', { name: /models it tried/ })).toBeNull();
  });
});
