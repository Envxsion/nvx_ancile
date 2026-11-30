/**
 * SW2: turning a pane over to its settings moves focus into the back, and Escape turns it back. In development the
 * app runs under React StrictMode, which mounts every effect twice; the back used to give focus back to its corner
 * in the first pass and never take it again, so Escape went nowhere (the sweep found it: focus stayed on the corner).
 * Mounted as the workspace mounts it (PaneBacks), under StrictMode, opened the way a click opens it.
 */
import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from '@tanstack/react-router';
import { act, fireEvent, render } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { queryClient } from '../src/lib/query';
import { useBack } from '../src/workspace/back';
import { PaneBacks } from '../src/workspace/TileBack';

const PANE = { id: 'p1', active: 'home', tabs: ['home'], rect: { x: 0, y: 0, w: 800, h: 600 } };
const tick = () => act(() => new Promise<void>((r) => setTimeout(r, 40)));

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('{}', { status: 404, headers: { 'content-type': 'application/json' } })),
  );
});
afterEach(() => {
  useBack.getState().close();
  vi.unstubAllGlobals();
});

describe('the back of a pane', () => {
  it('takes focus when it is turned over, under StrictMode, and Escape turns it back', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRootRoute({
      component: () => <PaneBacks panes={[PANE]} head={36} label={() => 'This screen'} ws={() => host} />,
    });
    const router = createRouter({
      routeTree: root,
      history: createMemoryHistory({ initialEntries: ['/'] }),
    });
    const { container } = render(
      <StrictMode>
        <QueryClientProvider client={queryClient}>
          <RouterProvider router={router} />
        </QueryClientProvider>
      </StrictMode>,
    );
    await tick();
    const corner = container.querySelector<HTMLElement>('[data-corner="home"]');
    corner?.focus();
    act(() => useBack.getState().open('home', 'pointer'));
    await tick();
    const back = container.querySelector<HTMLElement>('.ws-back');
    expect(back, 'the back is drawn').not.toBeNull();
    expect(back?.contains(document.activeElement), 'focus is inside the back').toBe(true);
    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' });
    await tick();
    await vi.waitFor(() => expect(useBack.getState().phase).toBe('closed'));
  });
});
