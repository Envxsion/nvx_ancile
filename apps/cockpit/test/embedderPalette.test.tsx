/**
 * SR4 in the palette (Ctrl+K): "Change meaning search" is always there; "Cancel re-embedding" and
 * "Resume re-embedding" are there only when they apply. No shortcut is added for any of them.
 */
import * as Tooltip from '@radix-ui/react-tooltip';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const nav = vi.hoisted(() => ({ navigate: vi.fn() }));
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => nav.navigate,
  useRouterState: ({ select }: { select: (s: unknown) => unknown }) =>
    select({ location: { pathname: '/' } }),
  Link: ({ children }: { children: ReactNode }) => <a href="#x">{children}</a>,
}));
vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return {
    ...real,
    api: {
      get: vi.fn().mockRejectedValue(new Error('offline')),
      post: vi.fn().mockResolvedValue({}),
      put: vi.fn().mockResolvedValue({}),
      patch: vi.fn().mockResolvedValue({}),
      del: vi.fn().mockResolvedValue({}),
    },
  };
});

import { DEFAULT_PREFERENCES } from '@nvx/contracts';
import { BINDINGS } from '../src/keys/registry';
import { api } from '../src/lib/api';
import { queryClient } from '../src/lib/query';
import { Palette } from '../src/palette/Palette';
import { SETTINGS_INDEX } from '../src/palette/settingsIndex';
import {
  EMBED_CONFIG_KEY,
  EMBED_STATUS_KEY,
  useEmbedderFocus,
  useEmbedStopped,
} from '../src/sources/embedder';
import { usePrefs } from '../src/state/prefs';
import { useUi } from '../src/state/ui';
import { BGE_M3, configOf, M3_KEY, runningStatus, statusOf } from './embedFixtures';

const wrap = (ui: ReactNode) =>
  render(
    <QueryClientProvider client={queryClient}>
      <Tooltip.Provider>{ui}</Tooltip.Provider>
    </QueryClientProvider>,
  );

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as never;
  queryClient.clear();
  nav.navigate.mockReset();
  vi.mocked(api.post).mockReset();
  useEmbedStopped.getState().set(null);
  useEmbedderFocus.getState().clear();
  usePrefs.setState({ prefs: DEFAULT_PREFERENCES });
  // The commands list, with sample data so nothing is asked of a Core.
  useUi.setState({ demo: true, paletteOpen: true, paletteScope: 'commands', paletteQuery: '' });
});
afterEach(() => useUi.setState({ paletteOpen: false }));

const entry = (name: RegExp) => screen.queryByRole('option', { name });
const open = async () => {
  wrap(<Palette />);
  await screen.findByRole('option', { name: /Change meaning search/ });
};

describe('the meaning-search commands', () => {
  it('only "Change meaning search" is there when nothing is re-embedding', async () => {
    queryClient.setQueryData(EMBED_STATUS_KEY, statusOf());
    await open();
    expect(entry(/Cancel re-embedding/)).toBeNull();
    expect(entry(/Resume re-embedding/)).toBeNull();
  });

  it('offers Cancel, and not Resume, while it runs', async () => {
    queryClient.setQueryData(EMBED_STATUS_KEY, runningStatus());
    await open();
    expect(entry(/Cancel re-embedding/)).toBeInTheDocument();
    expect(entry(/Resume re-embedding/)).toBeNull();
  });

  it('offers both while it waits for Ollama', async () => {
    queryClient.setQueryData(
      EMBED_STATUS_KEY,
      statusOf({ reembed: { status: 'paused', target_model_key: M3_KEY, reason: 'ollama_down' } }),
    );
    await open();
    expect(entry(/Cancel re-embedding/)).toBeInTheDocument();
    expect(entry(/Resume re-embedding/)).toBeInTheDocument();
  });

  it('offers Resume, and not Cancel, after a cancel that left a model to carry on with', async () => {
    queryClient.setQueryData(EMBED_STATUS_KEY, statusOf());
    useEmbedStopped.getState().set({ targetKey: M3_KEY, modelId: BGE_M3.model_id, percent: 42 });
    await open();
    expect(entry(/Resume re-embedding/)).toBeInTheDocument();
    expect(entry(/Cancel re-embedding/)).toBeNull();
  });

  it('Cancel re-embedding asks Core to stop and closes the palette', async () => {
    queryClient.setQueryData(EMBED_STATUS_KEY, runningStatus());
    queryClient.setQueryData(EMBED_CONFIG_KEY, configOf());
    vi.mocked(api.post).mockResolvedValue(statusOf());
    await open();
    fireEvent.click(await screen.findByRole('option', { name: /Cancel re-embedding/ }));
    await waitFor(() => expect(vi.mocked(api.post).mock.calls[0]?.[0]).toBe('/knowledge/embeddings/cancel'));
    expect(useUi.getState().paletteOpen).toBe(false);
    // It remembers where it stopped, so the Settings line can say so and Resume can carry on.
    await waitFor(() => expect(useEmbedStopped.getState().stopped).toMatchObject({ percent: 42 }));
  });

  it('Change meaning search opens Settings → Knowledge and memory and asks for the row', async () => {
    queryClient.setQueryData(EMBED_STATUS_KEY, statusOf());
    await open();
    fireEvent.click(screen.getByRole('option', { name: /Change meaning search/ }));
    expect(nav.navigate).toHaveBeenCalledWith({
      to: '/settings/$group',
      params: { group: 'knowledge' },
      hash: 'embedding',
    });
    expect(useEmbedderFocus.getState().request).not.toBeNull();
    expect(useEmbedderFocus.getState().request?.model).toBeNull();
  });

  it('Settings search finds the row by the words people use, and opens it the same way', async () => {
    const def = SETTINGS_INDEX.find((s) => s.key === 'meaning-search');
    expect(def).toMatchObject({ kind: 'opens', group: 'knowledge', address: 'embedding', row: 'embedder' });
    for (const word of ['embedding', 'meaning', 'bge', 'multilingual', 'ollama'])
      expect(`${def?.label} ${def?.words}`.toLowerCase(), word).toContain(word);
    useUi.setState({ paletteScope: 'settings' });
    wrap(<Palette />);
    await act(() => new Promise((r) => setTimeout(r, 30)));
    fireEvent.click(await screen.findByRole('option', { name: /Meaning search model/ }));
    expect(nav.navigate).toHaveBeenCalledWith({
      to: '/settings/$group',
      params: { group: 'knowledge' },
      hash: 'embedding',
    });
    expect(useEmbedderFocus.getState().request).not.toBeNull();
  });

  it('adds no keyboard shortcut', () => {
    expect(BINDINGS.some((b) => /embed|meaning/i.test(`${b.id} ${b.label}`))).toBe(false);
  });
});
