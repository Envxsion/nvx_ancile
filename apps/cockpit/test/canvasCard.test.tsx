/**
 * CMP1b: a live canvas, mounted as the app mounts it (the real SurfaceHost on a stored surface). The page runs in the
 * artifact sandbox with the network off and nothing else allowed; the card is the same frame as every other surface
 * with an icon to open it larger; a page that fails its checks is the failed-surface state and never a blank; a
 * runtime error the page reports is said under it; a copy or download it asks for waits for the person; a thread
 * with several does not start them all at once.
 */
import {
  CANVAS_LIMITS,
  checkSurface,
  normaliseSurfaceCall,
  SURFACE_CATALOG,
  type Surface,
} from '@nvx/contracts';
import { ARTIFACT_CHANNEL } from '@nvx/contracts/artifacts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useArtifacts } from '../src/artifacts/store';
import { SurfaceHost } from '../src/surfaces/SurfaceHost';
import { useSurfaceStore } from '../src/surfaces/store';
import { preloadLazyHosts } from '../src/ui/lazyHost';

const ID = 'sf_cnv1abcdef012345';
const PAGE =
  '<canvas id="c" width="320" height="200"></canvas><script>requestAnimationFrame(function f(){requestAnimationFrame(f)})</script>';

beforeEach(() => {
  // Artifact windows (shell build): closing every window is the empty state; `full` became a window mode.
  useArtifacts.getState().closeAll();
  useArtifacts.setState({ placements: {} });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useSurfaceStore.setState({ flights: {} });
});

const kept = (spec: Record<string, unknown>): Record<string, unknown> => {
  const c = checkSurface(normaliseSurfaceCall({ kind: 'canvas', spec }).call);
  if (!c.ok) throw new Error(c.problems.map((p) => p.message).join('; '));
  return c.call.spec as unknown as Record<string, unknown>;
};

const stored = (spec: Record<string, unknown>, over: Partial<Surface> = {}): Surface => ({
  id: ID,
  thread_id: 'thr_1',
  notebook_id: null,
  run_id: 'run_1',
  kind: 'canvas',
  spec: kept(spec),
  catalog: 0,
  source: 'model',
  private: false,
  tainted: false,
  status: 'shown',
  wait: false,
  deadline: null,
  behind_gate: false,
  answer: null,
  created_at: '2026-11-25T01:00:00.000Z',
  answered_at: null,
  ...over,
});

const client = () => new QueryClient({ defaultOptions: { queries: { retry: false } } });
const wrap = (ui: ReactNode) => <QueryClientProvider client={client()}>{ui}</QueryClientProvider>;

const mount = async (s: Surface) => {
  await preloadLazyHosts();
  const r = render(wrap(<SurfaceHost surface={s} />));
  await waitFor(() => expect(document.querySelector('.cv')).not.toBeNull());
  return r;
};

/** A message from the page's own window, as the frame host forwards it, with the nonce the document carries. */
const fromPage = (frame: HTMLIFrameElement, nonce: string, body: Record<string, unknown>) =>
  act(async () => {
    window.dispatchEvent(
      new MessageEvent('message', {
        data: { channel: ARTIFACT_CHANNEL, nonce, ...body },
        origin: 'null',
        source: frame.contentWindow,
      }),
    );
  });

/** crypto.getRandomValues is fixed, so the frame's nonce is known to the test (as the page would know its own). */
const NONCE = 'abababababababababababab';
const fixNonce = () =>
  vi.spyOn(crypto, 'getRandomValues').mockImplementation(((a: Uint8Array) => {
    a.fill(0xab);
    return a;
  }) as never);

describe('a canvas in the surface frame', () => {
  it('runs the page in a sandbox with scripts only and the network off, in the same frame as every other card', async () => {
    await mount(stored({ title: '3D Raspberry Pi', html: PAGE, note: 'Drag to turn it.' }));
    const fig = document.querySelector('figure.sf') as HTMLElement;
    expect(fig.dataset.kind).toBe('canvas');
    expect(fig.querySelector('.sf__prov')?.textContent).toMatch(/Drawn by the model, runs in a sandbox/);
    expect(screen.getByRole('heading', { name: '3D Raspberry Pi' })).toBeInTheDocument();
    expect(screen.getByText('Drag to turn it.')).toBeInTheDocument();
    const frame = await screen.findByTitle('3D Raspberry Pi');
    expect(frame).toHaveAttribute('sandbox', 'allow-scripts');
    expect(frame.getAttribute('sandbox')).not.toContain('allow-same-origin');
    expect(frame).toHaveAttribute('data-network', 'off');
    expect(frame).toHaveAttribute('referrerpolicy', 'no-referrer');
  });

  it('gives the page the height it asked for, or 420 pixels', async () => {
    await mount(stored({ title: 'Default', html: PAGE }));
    expect((document.querySelector('.cv__stage') as HTMLElement).style.height).toBe(
      `${CANVAS_LIMITS.heightDefault}px`,
    );
    cleanup();
    await mount(stored({ title: 'Short', html: PAGE, height: 300 }));
    expect((document.querySelector('.cv__stage') as HTMLElement).style.height).toBe('300px');
  });

  it('opens the same page larger in the artifact panel: its code, copy and download, the network still off', async () => {
    await mount(stored({ title: 'Orbits', html: PAGE }));
    expect(screen.getByRole('button', { name: 'Open larger' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open larger' }));
    const open = useArtifacts.getState().open;
    expect(open?.threadId).toBe('thr_1');
    expect(open?.artifact).toMatchObject({
      key: `canvas-${ID}`,
      type: 'html',
      title: 'Orbits',
      language: 'html',
      content: PAGE,
      complete: true,
    });
  });

  it('says what a page that fails its checks did wrong, and draws no frame (never a blank)', async () => {
    await preloadLazyHosts();
    const bad = {
      ...stored({ title: 'Pi', html: PAGE }),
      spec: {
        title: 'Pi',
        html: '<script src="https://cdn.jsdelivr.net/npm/three@0.160/build/three.min.js"></script>',
      },
    } as Surface;
    render(wrap(<SurfaceHost surface={bad} />));
    expect(await screen.findByText(/did not pass its checks/)).toBeInTheDocument();
    expect(screen.getByText(/runs with no network, so it cannot load a script/)).toBeInTheDocument();
    expect(document.querySelector('iframe')).toBeNull();
    expect(document.querySelector('figure.sf')?.getAttribute('data-state')).toBe('failed');
  });

  it('keeps the page and says what it reports when it fails to run', async () => {
    fixNonce();
    await mount(stored({ title: 'Broken', html: PAGE }));
    const frame = (await screen.findByTitle('Broken')) as HTMLIFrameElement;
    await fromPage(frame, NONCE, { kind: 'error', message: 'x is not defined' });
    expect(screen.getByRole('status')).toHaveTextContent('The canvas reported an error: x is not defined');
    expect(screen.getByTitle('Broken')).toBeInTheDocument();
  });

  it('holds a copy the page asks for until the person accepts, and ignores a message with the wrong nonce', async () => {
    fixNonce();
    const write = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: write } });
    await mount(stored({ title: 'Tool', html: PAGE }));
    const frame = (await screen.findByTitle('Tool')) as HTMLIFrameElement;
    await fromPage(frame, 'ffffffffffffffffffffffff', { kind: 'copy', text: 'not mine' });
    expect(screen.queryByText(/wants to copy/)).toBeNull();
    await fromPage(frame, NONCE, { kind: 'copy', text: 'hello world' });
    expect(screen.getByText('The artifact wants to copy 11 characters.')).toBeInTheDocument();
    expect(write).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByText(/wants to copy/)).toBeNull();
    expect(write).not.toHaveBeenCalled();
  });
});

describe('three cards in one answer', () => {
  it('start the page only when a card is near the screen, so a thread of them does not run them all', async () => {
    const watching: { cb: (e: { isIntersecting: boolean }[]) => void; el: Element }[] = [];
    class FakeObserver {
      constructor(private cb: (e: { isIntersecting: boolean }[]) => void) {}
      observe(el: Element) {
        watching.push({ cb: this.cb, el });
      }
      disconnect() {}
      unobserve() {}
    }
    vi.stubGlobal('IntersectionObserver', FakeObserver);
    await preloadLazyHosts();
    const first = stored({ title: 'First', html: PAGE });
    const second = { ...stored({ title: 'Second', html: PAGE }), id: 'sf_cnv2abcdef012345' } as Surface;
    const third = { ...stored({ title: 'Third', html: PAGE }), id: 'sf_cnv3abcdef012345' } as Surface;
    render(
      wrap(
        <div>
          <SurfaceHost surface={first} />
          <SurfaceHost surface={second} />
          <SurfaceHost surface={third} />
        </div>,
      ),
    );
    await waitFor(() => expect(document.querySelectorAll('.cv__stage')).toHaveLength(3));
    expect(document.querySelectorAll('figure.sf')).toHaveLength(3);
    // Each has its own title, its own icon, and a box of the right height already; none has started.
    for (const t of ['First', 'Second', 'Third']) {
      const card = screen.getByRole('heading', { name: t }).closest('figure') as HTMLElement;
      expect(within(card).getByRole('button', { name: 'Open larger' })).toBeInTheDocument();
      expect((card.querySelector('.cv__stage') as HTMLElement).style.height).toBe('420px');
    }
    expect(document.querySelector('iframe')).toBeNull();
    // The first comes near: only it starts.
    await act(async () => {
      const w = watching.find((x) => (x.el as HTMLElement).closest('figure')?.textContent?.includes('First'));
      w?.cb([{ isIntersecting: true }]);
    });
    expect(screen.getByTitle('First')).toBeInTheDocument();
    expect(screen.queryByTitle('Second')).toBeNull();
    expect(screen.queryByTitle('Third')).toBeNull();
  });
});

describe('the catalogue’s own example', () => {
  it('draws as it is written', async () => {
    const ex = SURFACE_CATALOG.canvas.example as { spec: Record<string, unknown> };
    await mount({ ...stored(ex.spec) });
    expect(await screen.findByTitle('A turning square')).toBeInTheDocument();
  });
});
