/**
 * XP7a item 1 in the Cockpit: a surface's own menu has one quiet item, "Copy as A2UI". It reads the surface as the
 * basic catalogue from Core, puts the messages on the clipboard and says so; a failure says what to do. The button
 * is a "more" button, not a new always-visible control.
 */
import { compileSurface, SURFACE_CATALOG, type Surface } from '@nvx/contracts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../src/lib/api';
import { useNotify } from '../src/state/notify';
import { copyAsA2ui } from '../src/surfaces/a2ui/ProvenanceMenu';
import { SurfaceHost } from '../src/surfaces/SurfaceHost';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const ID = 'sf_0123456789abcdef';
const choices = (over: Partial<Surface> = {}): Surface => ({
  id: ID,
  thread_id: 'thr_1',
  notebook_id: null,
  run_id: 'run_1',
  kind: 'choices',
  spec: (SURFACE_CATALOG.choices.example as { spec: Record<string, unknown> }).spec,
  catalog: 0,
  source: 'model',
  private: false,
  tainted: false,
  status: 'shown',
  wait: false,
  deadline: null,
  behind_gate: false,
  answer: null,
  created_at: '2026-11-24T00:00:00.000Z',
  answered_at: null,
  ...over,
});
const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });

describe('Copy as A2UI', () => {
  it('is behind a quiet "more" button on the surface, and is the one item in its menu', async () => {
    render(
      <QueryClientProvider client={client()}>
        <SurfaceHost surface={choices()} />
      </QueryClientProvider>,
    );
    const more = screen.getByRole('button', { name: 'More about this surface' });
    // Nothing else new is always visible on the surface.
    expect(screen.queryByText('Copy as A2UI')).toBeNull();
    fireEvent.pointerDown(more, { button: 0, ctrlKey: false });
    fireEvent.keyDown(more, { key: 'Enter' });
    expect(await screen.findByText('Copy as A2UI')).toBeInTheDocument();
  });

  it('reads the basic catalogue from Core and writes the messages to the clipboard', async () => {
    const messages = [
      compileSurface({
        id: ID,
        kind: 'choices',
        spec: choices().spec,
        source: 'model',
        run_id: null,
        wait: false,
        private: false,
        tainted: false,
      }),
    ];
    const get = vi.spyOn(api, 'get').mockResolvedValue({ messages });
    const write = vi.fn(async (_t: string) => undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: write }, configurable: true });
    expect(await copyAsA2ui(ID)).toBe(true);
    expect(get).toHaveBeenCalledWith(`/surfaces/${ID}/a2ui?catalog=basic`);
    const text = write.mock.calls[0]?.[0] as string;
    expect(JSON.parse(text)).toEqual(messages);
    await waitFor(() => expect(useNotify.getState().history[0]?.title).toBe('Copied as A2UI'));
  });

  it('says what to do when the clipboard refuses, and does not claim it worked', async () => {
    vi.spyOn(api, 'get').mockResolvedValue({ messages: [] });
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn(async () => Promise.reject(new Error('denied'))) },
      configurable: true,
    });
    expect(await copyAsA2ui(ID)).toBe(false);
    const n = useNotify.getState().history[0];
    expect(n?.title).toBe('Could not copy this');
    expect(n?.body).toMatch(/clipboard/);
  });
});
