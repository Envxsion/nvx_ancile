/**
 * DI1 item 6, from the place a person meets it: the flow editor's toolbar has "See it as a diagram", and it
 * opens the flow as it is in the editor now, drawn by the one viewer. The canvas library is stood in for
 * (it needs a layout engine a test page does not have); everything else is the real editor.
 */
import type { Flow } from '@nvx/contracts';
import * as Tooltip from '@radix-ui/react-tooltip';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@xyflow/react', async (importOriginal) => {
  const real = await importOriginal<typeof import('@xyflow/react')>();
  const flow = {
    fitView: () => undefined,
    zoomIn: () => undefined,
    zoomOut: () => undefined,
    getNodes: () => [],
    getViewport: () => ({ x: 0, y: 0, zoom: 1 }),
    setViewport: () => undefined,
    screenToFlowPosition: (p: unknown) => p,
    setCenter: () => undefined,
  };
  return {
    ...real,
    ReactFlow: () => <div data-testid="canvas" />,
    ReactFlowProvider: ({ children }: { children?: React.ReactNode }) => <>{children}</>,
    MiniMap: () => null,
    Background: () => null,
    Controls: () => null,
    useReactFlow: () => flow,
    useNodesInitialized: () => true,
  };
});
vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});

import { FlowEditor } from '../src/flows/FlowEditor';
import { emptyGraph } from '../src/flows/graph';
import { newNode } from '../src/flows/kinds';
import { useEditor } from '../src/flows/store';
import { api } from '../src/lib/api';
import { queryClient } from '../src/lib/query';
import { preloadLazyHosts } from '../src/ui/lazyHost';

const mocked = api as unknown as Record<'get' | 'post' | 'put' | 'patch' | 'del', ReturnType<typeof vi.fn>>;

const flow = (): Flow => {
  const g = emptyGraph();
  const model = newNode('model', 'draft', { x: 300, y: 0 });
  return {
    ...g,
    id: 'flow_1',
    name: 'Draft and check',
    description: '',
    scope: 'workspace',
    scope_ref: null,
    version: 1,
    active: true,
    published_version: 1,
    created_at: '2026-11-22T00:00:00Z',
    updated_at: '2026-11-22T00:00:00Z',
    nodes: [
      newNode('input', 'input', { x: 0, y: 0 }),
      { ...model, label: 'Writer' } as never,
      newNode('output', 'output', { x: 600, y: 0 }),
    ],
    edges: [
      { id: 'e1', from: 'input', to: 'draft' },
      { id: 'e2', from: 'draft', to: 'output' },
    ],
  } as Flow;
};

beforeEach(() => {
  queryClient.clear();
  for (const f of Object.values(mocked)) f.mockReset();
  mocked.get.mockImplementation(async (path: string) => {
    if (path === '/flows/flow_1') return flow();
    throw new Error(`no answer for ${path}`);
  });
  mocked.post.mockRejectedValue(new Error('offline'));
  useEditor.setState({ meta: null });
});

describe('the flow editor', () => {
  it('opens the flow as a diagram from its toolbar, drawn from the flow as it is now', async () => {
    await preloadLazyHosts();
    render(
      <QueryClientProvider client={queryClient}>
        <Tooltip.Provider>
          <FlowEditor flowId="flow_1" />
        </Tooltip.Provider>
      </QueryClientProvider>,
    );
    const open = await screen.findByRole('button', { name: 'See it as a diagram' });
    expect(screen.queryByRole('dialog', { name: 'Flow as a diagram' })).toBeNull();
    fireEvent.click(open);
    expect(await screen.findByRole('dialog', { name: 'Flow as a diagram' })).toBeInTheDocument();
    // Its own nodes, in the one viewer.
    expect(await screen.findByText('Writer')).toBeInTheDocument();
    expect(screen.getByText('Message in')).toBeInTheDocument();
    expect(screen.getByText('Answer')).toBeInTheDocument();
  });
});
