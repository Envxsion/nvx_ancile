/**
 * FE1: the flow editor's toolbar answers to the editor's own width, not the window's. A side pane or a narrow
 * window leave it under 900 px, and it used to be cut after "Ready" with Try and Save off the screen.
 *
 *   900 px and up  every tool in one row
 *   560 to 899     the way back, the name, undo, Add, the check, Try and Save stay; the rest are behind "More"
 *   under 560      a phone: every tool, in two rows
 *
 * jsdom has no layout, so the editor's measured width is stood in for. The canvas library is stood in for too.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Flow } from '@nvx/contracts';
import * as Tooltip from '@radix-ui/react-tooltip';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@xyflow/react', async (importOriginal) => {
  const real = await importOriginal<typeof import('@xyflow/react')>();
  const flow = {
    fitView: () => undefined,
    zoomIn: () => undefined,
    zoomOut: () => undefined,
    getNodes: () => [],
    getNodesBounds: () => ({ x: 0, y: 0, width: 0, height: 0 }),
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

const flow = (): Flow =>
  ({
    ...emptyGraph(),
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
    nodes: [newNode('input', 'input', { x: 0, y: 0 }), newNode('output', 'output', { x: 300, y: 0 })],
    edges: [{ id: 'e1', from: 'input', to: 'output' }],
  }) as Flow;

const realRect = HTMLElement.prototype.getBoundingClientRect;
/** The editor measures this wide; everything else has no layout. */
const editorWidth = (px: number) => {
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement) {
    const w = this.classList.contains('feditor') ? px : 0;
    return { x: 0, y: 0, left: 0, top: 0, right: w, bottom: 600, width: w, height: 600, toJSON: () => ({}) };
  };
};

async function open() {
  await preloadLazyHosts();
  render(
    <QueryClientProvider client={queryClient}>
      <Tooltip.Provider>
        <FlowEditor flowId="flow_1" />
      </Tooltip.Provider>
    </QueryClientProvider>,
  );
  await screen.findByRole('button', { name: 'Save' });
}

const has = (name: string) => screen.queryByRole('button', { name }) !== null;
const KEPT = ['Undo', 'Redo', 'Add', 'Try', 'Save'];
const BEHIND = [
  'Tidy the layout',
  'Zoom to fit',
  'See it as a diagram',
  'Close routing calls',
  'Versions',
  'Shortcuts',
];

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
afterEach(() => {
  HTMLElement.prototype.getBoundingClientRect = realRect;
});

describe('the flow editor toolbar', () => {
  it('shows every tool in one row when the editor is 900 px wide or more', async () => {
    editorWidth(1000);
    await open();
    expect(document.querySelector('.feditor')?.getAttribute('data-tools')).toBe('full');
    for (const n of [...KEPT, ...BEHIND]) expect(has(n), n).toBe(true);
    expect(has('More')).toBe(false);
  });

  it('keeps Try, Save and the rest of the short list at 834 px of window, and puts the others behind More', async () => {
    editorWidth(605);
    await open();
    expect(document.querySelector('.feditor')?.getAttribute('data-tools')).toBe('more');
    for (const n of KEPT) expect(has(n), n).toBe(true);
    for (const n of BEHIND) expect(has(n), n).toBe(false);
    expect(screen.getByText('Ready')).toBeInTheDocument();
  });

  it('opens More to tidy, fit, the diagram, the close calls, the versions and the shortcuts', async () => {
    editorWidth(700);
    await open();
    const more = screen.getByRole('button', { name: 'More' });
    await act(async () => {
      fireEvent.pointerDown(more, { button: 0, pointerType: 'mouse' });
      fireEvent.keyDown(more, { key: 'Enter' });
    });
    for (const n of [
      'Tidy the layout',
      'Zoom to fit',
      'See it as a diagram',
      'Close routing calls',
      'Versions and publishing',
      'Shortcuts',
    ])
      expect(await screen.findByRole('menuitem', { name: new RegExp(n) }), n).toBeInTheDocument();
    // What is behind it still works: the diagram opens from the menu.
    fireEvent.click(screen.getByRole('menuitem', { name: /See it as a diagram/ }));
    expect(await screen.findByRole('dialog', { name: 'Flow as a diagram' })).toBeInTheDocument();
  });

  it('keeps the phone as it was: every tool, wrapped to two rows, no More', async () => {
    editorWidth(390);
    await open();
    expect(document.querySelector('.feditor')?.getAttribute('data-tools')).toBe('wrap');
    for (const n of [...KEPT, ...BEHIND]) expect(has(n), n).toBe(true);
    expect(has('More')).toBe(false);
  });

  it('is decided by the stylesheet from the editor width, not by a window media query', () => {
    // flows.css states the three forms on data-tools; the old rule on the window's width is gone for the toolbar.
    const css = readFileSync(join(__dirname, '../src/styles/flows.css'), 'utf8');
    expect(css).toMatch(/\.feditor\[data-tools='wrap'\] \.ftool\s*\{[^}]*flex-wrap:\s*wrap/);
    const small = css.slice(css.indexOf('/* --- Small screens'));
    expect(small).not.toMatch(/\.ftool\b/);
  });
});
