/**
 * ------------------------------------------------------------------
 *  Title    |  One home per fact: the status bar without the model or the context meter
 *  Ref      |  design note: calm chrome · docs/ux.md (Where things live)
 *  ID       |  cockpit/test
 * ------------------------------------------------------------------
 *  Purpose  |  The model and the context meter live in the composer,
 *           |  so the status bar names neither, whatever is set. What
 *           |  has no other home stays: approvals, health and the
 *           |  clock. At the right end the lamps say their word and
 *           |  the sky dial sits inside the time.
 *  How      |  The real bar over a stand-in for Core. A saved
 *           |  preference that still says model or context is read
 *           |  without them (the schema drops what it no longer has).
 * ------------------------------------------------------------------
 */

import { DEFAULT_PREFERENCES, Preferences } from '@nvx/contracts/prefs';
import { entryById } from '@nvx/contracts/settings-registry';
import * as Tooltip from '@radix-ui/react-tooltip';
import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@tanstack/react-router', async (importOriginal) => {
  const real = await importOriginal<typeof import('@tanstack/react-router')>();
  return {
    ...real,
    useNavigate: () => vi.fn(),
    useRouter: () => ({ navigate: vi.fn() }),
    useParams: () => ({}),
    useRouterState: () => '/',
    Link: ({
      children,
      to,
      params: _params,
      search: _search,
      hash: _hash,
      preload: _preload,
      ...rest
    }: {
      children: ReactNode;
      to: string;
      params?: unknown;
      search?: unknown;
      hash?: string;
      preload?: unknown;
      [k: string]: unknown;
    }) => (
      <a href={to} {...rest}>
        {children}
      </a>
    ),
  };
});
vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});

import { api } from '../src/lib/api';
import { queryClient } from '../src/lib/query';
import { useDeviceUse } from '../src/runtime/deviceUse';
import { StatusBar } from '../src/shell/StatusBar';
import { usePrefs } from '../src/state/prefs';
import { useUi } from '../src/state/ui';

const get = vi.mocked(api.get);

function mount() {
  return render(
    <QueryClientProvider client={queryClient}>
      <Tooltip.Provider>
        <StatusBar />
      </Tooltip.Provider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  get.mockReset();
  // A Core with nothing going on: no plan, no service to report, no fabric (the plan segment is drawn instead).
  get.mockImplementation((async (path: string) => {
    if (path === '/claude-code/plan-limits') return { available: false, windows: [] };
    if (path === '/system/health') return { services: [] };
    if (path.startsWith('/fabric')) throw new Error('not here');
    return { items: [] };
  }) as never);
  useUi.setState({ demo: false });
  useDeviceUse.setState({ counts: { microphone: 0, camera: 0, network: 0 } });
  usePrefs.setState({
    prefs: Preferences.parse({
      ...DEFAULT_PREFERENCES,
      appearance: { ...DEFAULT_PREFERENCES.appearance, statusBar: true },
      layout: {
        ...DEFAULT_PREFERENCES.layout,
        // What an older install saved: the schema reads it without the two it no longer has.
        status: {
          model: true,
          context: true,
          usage: true,
          node: true,
          approvals: true,
          health: true,
          clock: true,
        },
      },
    }),
  });
  window.matchMedia = ((q: string) => ({
    matches: false,
    media: q,
    addEventListener() {},
    removeEventListener() {},
  })) as never;
});
afterEach(() => {
  queryClient.clear();
  vi.restoreAllMocks();
});

describe('the status bar keeps what has no other home', () => {
  it('names no model and shows no context meter, even for a saved preference that asks for them', async () => {
    const { container } = mount();
    await screen.findByRole('contentinfo', { name: 'Status' }).catch(() => undefined);
    await waitFor(() => expect(container.querySelector('.statusbar')).not.toBeNull());
    expect(container.querySelector('[data-seg="model"]')).toBeNull();
    expect(container.querySelector('[data-seg="context"]')).toBeNull();
    expect(container.querySelector('[data-tour="context-meter"]')).toBeNull();
    expect(screen.queryByText(/^context$/)).toBeNull();
    expect(screen.queryByRole('button', { name: /Change model/ })).toBeNull();
  });

  it('still shows health, and the time with the sky dial inside it as one segment', async () => {
    const { container } = mount();
    await waitFor(() => expect(container.querySelector('[data-health]')).not.toBeNull());
    const time = container.querySelector('.status-time') as HTMLElement;
    expect(time).not.toBeNull();
    expect(time.querySelector('.lc-dial')).not.toBeNull();
    expect(time.querySelector('[data-seg="clock"]')).not.toBeNull();
    expect(time.getAttribute('title')).toContain('time');
  });

  it('gives each lamp that is lit its word, so no glyph there has to be guessed at', async () => {
    useDeviceUse.setState({ counts: { microphone: 1, camera: 0, network: 1 } });
    const { container } = mount();
    await waitFor(() => expect(container.querySelector('.px-lamps')).not.toBeNull());
    const words = [...container.querySelectorAll('.px-lamp__word')].map((w) => w.textContent);
    expect(words).toEqual(['Network', 'Microphone']);
    expect(container.querySelector('.px-lamps')?.getAttribute('data-words')).not.toBeNull();
  });
});

describe('the preferences and settings that carried them', () => {
  it('no longer have a model or a context switch, and an old saved value is dropped on read', () => {
    const read = Preferences.parse({ layout: { status: { model: false, context: false, clock: true } } });
    expect(Object.keys(read.layout.status).sort()).toEqual(
      ['approvals', 'clock', 'health', 'node', 'usage'].sort(),
    );
    expect(read.layout.status.clock).toBe(true);
    expect(entryById('look.lamp.model')).toBeUndefined();
    expect(entryById('look.lamp.context')).toBeUndefined();
    expect(entryById('look.lamp.usage')).toBeDefined();
  });
});
