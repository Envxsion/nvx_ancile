/**
 * ------------------------------------------------------------------
 *  Title    |  Tests: windows as AppWorkspace mounts them
 *  Ref      |  WS5a, Tests (the component as `AppWorkspace` mounts it)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  With the real router, the shell's own state and the real
 *           |  surfaces: a side panel tab floated into a window does not
 *           |  close the drawer (the shell counts a window as placed);
 *           |  the window is drawn with its own head; its keys work and
 *           |  a minimised window comes back from the bar.
 * ------------------------------------------------------------------
 */

import * as Tooltip from '@radix-ui/react-tooltip';
import { QueryClientProvider } from '@tanstack/react-query';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});
vi.mock('../../src/lib/sse', () => ({ openStream: vi.fn(() => () => undefined) }));

import { installKeys } from '../../src/keys/dispatch';
import { api } from '../../src/lib/api';
import { queryClient } from '../../src/lib/query';
import { useUi } from '../../src/state/ui';
import { AppWorkspace } from '../../src/workspace/AppWorkspace';
import { change, resetWorkspace, useWorkspace } from '../../src/workspace/store';
import { minimumOf } from '../../src/workspace/surfaces';
import { floatPane } from '../../src/workspace/windowMoves';
import { windowOf } from '../../src/workspace/windows';

const env = { room: { x: 0, y: 0, w: 1200, h: 800 }, head: 32, minOf: (s: string) => minimumOf(s) };
const layout = () => useWorkspace.getState().layout;

function mount(path: string) {
  const root = createRootRoute({
    component: () => <AppWorkspace screen={<p>The screen</p>} title="Home" />,
  });
  const thread = createRoute({ getParentRoute: () => root, path: '/t/$id', component: () => null });
  const history = createMemoryHistory({ initialEntries: [path] });
  const router = createRouter({ routeTree: root.addChildren([thread]), history });
  return render(
    <QueryClientProvider client={queryClient}>
      <Tooltip.Provider>
        <RouterProvider router={router} />
      </Tooltip.Provider>
    </QueryClientProvider>,
  );
}

const press = (key: string, extra: Partial<KeyboardEventInit> = {}) =>
  act(() => {
    fireEvent.keyDown(window, { key, ctrlKey: true, altKey: true, ...extra });
  });

// jsdom has no layout: give the workspace the room a wide window would.
beforeAll(() => {
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', { configurable: true, get: () => 1200 });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get: () => 800 });
  (globalThis as { ResizeObserver?: unknown }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});
afterAll(() => {
  Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth');
  Reflect.deleteProperty(HTMLElement.prototype, 'clientHeight');
  Reflect.deleteProperty(globalThis, 'ResizeObserver');
});

let off: () => void = () => undefined;
beforeEach(() => {
  window.scrollTo = vi.fn();
  vi.mocked(api.get).mockResolvedValue([] as never);
  off = installKeys();
  resetWorkspace();
  // A wide screen, with the side panel open on Sources beside a thread.
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1400 });
  useUi.setState({ drawerOpen: true, drawerTab: 'sources' });
});
afterEach(() => {
  off();
  queryClient.clear();
  resetWorkspace();
});

describe('windows in the app’s workspace', () => {
  it('floats a side panel tab without closing the drawer, draws its head, and keeps its keys', async () => {
    mount('/t/th1');
    await screen.findByText('The screen');
    await act(async () => undefined);
    // The shell placed the side panel beside the thread.
    expect(layout().root).toBeDefined();
    const placed = JSON.stringify(layout().root);
    expect(placed).toContain('panel:sources');
    await act(async () => {
      change((l) => floatPane(l, 'panel:sources', null, env, (s) => s).layout);
    });
    expect(windowOf(layout(), 'panel:sources')).toBeDefined();
    // The shell's own idea of the open tab is unchanged: floating is not closing.
    expect(useUi.getState().drawerOpen).toBe(true);
    expect(useUi.getState().drawerTab).toBe('sources');
    await screen.findByRole('group', { name: 'Sources: window' });
    expect(screen.getByRole('button', { name: 'Minimise Sources' })).toBeTruthy();
    // Minimise by the pane key, then bring it back by its own.
    press('m');
    expect(windowOf(layout(), 'panel:sources')?.state).toBe('minimised');
    expect(useUi.getState().drawerOpen).toBe(true);
    press('r');
    expect(windowOf(layout(), 'panel:sources')?.state).toBe('normal');
    expect(screen.getByRole('group', { name: 'Sources: window' })).toBeTruthy();
  });
});
