/**
 * The artifact windows as a person meets them: docked at the right by default, moved and sized by key, put away as a
 * chip and brought back, made a tab in the main area, maximised, closed, filling a room too small to dock in, and
 * giving the focus back with Esc without closing. The room is a stand-in (jsdom lays nothing out): a layer 1000 by
 * 700 px, or smaller where a test says so.
 */
import { TooltipProvider } from '@nvx/aperture';
import type { ParsedArtifact } from '@nvx/contracts';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ArtifactWindows } from '../src/artifacts/ArtifactWindows';
import { openArtifact, useArtifacts } from '../src/artifacts/store';
import { queryClient } from '../src/lib/query';
import { resetContextEngine } from '../src/runtime/context';

let roomW = 1000;
let roomH = 700;

const observers = new Set<() => void>();
class FakeObserver {
  constructor(private cb: () => void) {}
  observe() {
    observers.add(this.cb);
    this.cb();
  }
  unobserve() {}
  disconnect() {
    observers.delete(this.cb);
  }
}
/** The room changed size: every observer is told, as the browser's resize observer would. */
const remeasure = () =>
  act(() => {
    for (const cb of observers) cb();
  });

const art = (key: string, type: ParsedArtifact['type'] = 'html'): ParsedArtifact => ({
  key,
  type,
  title: `Title ${key}`,
  language: null,
  content: `<p>${key}</p>`,
  complete: true,
  start: 0,
  end: 1,
});
const open = (key: string, type: ParsedArtifact['type'] = 'html') =>
  act(() => openArtifact({ threadId: null, messageId: 'm1', artifact: art(key, type) }));

const win = (key: string) => screen.getByRole('complementary', { name: `Artifact: Title ${key}` });
const state = (key: string) => useArtifacts.getState().windows.find((w) => w.open.artifact.key === key);
/** A floating window's saved rectangle: it is there once the window has been drawn floating. */
const floatRect = (key: string) => {
  const r = state(key)?.rect;
  if (!r) throw new Error('the window has no rectangle yet');
  return r;
};

beforeEach(() => {
  roomW = 1000;
  roomH = 700;
  vi.stubGlobal('ResizeObserver', FakeObserver);
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('art-layer') ? roomW : 0;
  });
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
    return this.classList.contains('art-layer') ? roomH : 0;
  });
  localStorage.clear();
  useArtifacts.getState().closeAll();
  useArtifacts.setState({ placements: {} });
  // A started context engine is not needed; the hooks read the window once.
  resetContextEngine();
  render(
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <main id="main" tabIndex={-1}>
          <ArtifactWindows />
        </main>
      </TooltipProvider>
    </QueryClientProvider>,
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('a window opens', () => {
  it('docked at the right, with its head, its controls and an edge to size it by', async () => {
    open('a');
    const w = await screen.findByRole('complementary', { name: 'Artifact: Title a' });
    expect(w).toHaveAttribute('data-mode', 'dock-right');
    expect(within(w).getByRole('button', { name: /Move the window/ })).toBeInTheDocument();
    expect(within(w).getByRole('button', { name: 'Place this window' })).toBeInTheDocument();
    expect(within(w).getByRole('button', { name: 'Minimise to a chip' })).toBeInTheDocument();
    expect(within(w).getByRole('button', { name: 'Maximise the window' })).toBeInTheDocument();
    expect(within(w).getByRole('button', { name: 'Close the artifact' })).toBeInTheDocument();
    expect(within(w).getByRole('separator', { name: /Resize the window/ })).toBeInTheDocument();
  });

  it('is bound by its room: the layer is the main area’s, never the page', () => {
    open('a');
    expect(document.querySelector('.art-layer')).toHaveAttribute('data-layer-room');
    expect(document.querySelector('#main')?.contains(document.querySelector('.art-win'))).toBe(true);
  });

  it('two at once: each in its own window, the newer docked and the older floating, the newer in front', async () => {
    open('a');
    open('b');
    await screen.findByRole('complementary', { name: 'Artifact: Title b' });
    expect(win('a')).toHaveAttribute('data-mode', 'float');
    expect(win('b')).toHaveAttribute('data-mode', 'dock-right');
    const z = (key: string) => Number(win(key).style.zIndex);
    expect(z('b')).toBeGreaterThan(z('a'));
    // A press anywhere in the older one brings it to the front.
    fireEvent.pointerDown(win('a'));
    expect(Number(win('a').style.zIndex)).toBeGreaterThan(Number(win('b').style.zIndex));
  });
});

describe('by key', () => {
  it('moves a floating window with the arrow keys, 16 px at a time and 64 with Shift, never out of the room', async () => {
    open('a');
    const id = useArtifacts.getState().focusId as string;
    act(() => useArtifacts.getState().place(id, 'float'));
    const grip = within(await screen.findByRole('complementary', { name: 'Artifact: Title a' })).getByRole(
      'button',
      { name: /Move the window/ },
    );
    const at = () => floatRect('a');
    const x0 = at().x;
    fireEvent.keyDown(grip, { key: 'ArrowLeft' });
    expect(at().x).toBe(x0 - 16);
    fireEvent.keyDown(grip, { key: 'ArrowLeft', shiftKey: true });
    expect(at().x).toBe(x0 - 16 - 64);
    for (let i = 0; i < 200; i++) fireEvent.keyDown(grip, { key: 'ArrowRight', shiftKey: true });
    expect(at().x + at().w).toBeLessThanOrEqual(roomW);
    for (let i = 0; i < 200; i++) fireEvent.keyDown(grip, { key: 'ArrowUp', shiftKey: true });
    expect(at().y).toBe(0);
  });

  it('sizes it with Alt and the arrows, and not under the minimum', async () => {
    open('a');
    act(() => useArtifacts.getState().place(useArtifacts.getState().focusId as string, 'float'));
    const grip = within(await screen.findByRole('complementary', { name: 'Artifact: Title a' })).getByRole(
      'button',
      { name: /Move the window/ },
    );
    const w0 = floatRect('a').w;
    fireEvent.keyDown(grip, { key: 'ArrowLeft', altKey: true });
    expect(floatRect('a').w).toBe(w0 - 16);
    for (let i = 0; i < 100; i++) fireEvent.keyDown(grip, { key: 'ArrowLeft', altKey: true, shiftKey: true });
    expect(floatRect('a').w).toBe(320);
  });

  it('sizes a dock with the arrows along its axis, from its separator', async () => {
    open('a');
    const edge = within(await screen.findByRole('complementary', { name: 'Artifact: Title a' })).getByRole(
      'separator',
      { name: /Resize the window/ },
    );
    const d0 = state('a')?.dock as number;
    // A right dock grows toward the middle: left.
    fireEvent.keyDown(edge, { key: 'ArrowLeft' });
    expect(state('a')?.dock).toBe(d0 + 16);
    fireEvent.keyDown(edge, { key: 'ArrowRight', shiftKey: true });
    expect(state('a')?.dock).toBe(d0 + 16 - 64);
    // Along the other axis it does nothing.
    fireEvent.keyDown(edge, { key: 'ArrowUp' });
    expect(state('a')?.dock).toBe(d0 + 16 - 64);
  });

  it('Esc gives the focus back to what opened the window and leaves the window where it is', async () => {
    const card = document.createElement('button');
    card.textContent = 'card';
    document.body.append(card);
    card.focus();
    open('a');
    const w = await screen.findByRole('complementary', { name: 'Artifact: Title a' });
    within(w).getByRole('button', { name: 'Place this window' }).focus();
    fireEvent.keyDown(within(w).getByRole('button', { name: 'Place this window' }), { key: 'Escape' });
    expect(document.activeElement).toBe(card);
    expect(state('a')).toBeDefined();
    card.remove();
  });
});

describe('put away, tabbed, maximised, closed', () => {
  it('minimises to a chip, and a press on the chip brings the window back where it was', async () => {
    open('a');
    const w = await screen.findByRole('complementary', { name: 'Artifact: Title a' });
    fireEvent.click(within(w).getByRole('button', { name: 'Minimise to a chip' }));
    expect(screen.queryByRole('complementary', { name: 'Artifact: Title a' })).not.toBeInTheDocument();
    const chip = screen.getByRole('button', { name: 'Show Title a' });
    fireEvent.click(chip);
    expect(await screen.findByRole('complementary', { name: 'Artifact: Title a' })).toHaveAttribute(
      'data-mode',
      'dock-right',
    );
  });

  it('maximises and restores', async () => {
    open('a');
    const w = await screen.findByRole('complementary', { name: 'Artifact: Title a' });
    fireEvent.click(within(w).getByRole('button', { name: 'Maximise the window' }));
    expect(win('a')).toHaveAttribute('data-mode', 'max');
    fireEvent.click(within(win('a')).getByRole('button', { name: 'Restore the window' }));
    expect(win('a')).toHaveAttribute('data-mode', 'dock-right');
  });

  it('becomes a tab in the main area: a strip with the conversation first, and back to a window from the menu', async () => {
    open('a');
    act(() => useArtifacts.getState().place(useArtifacts.getState().focusId as string, 'tab'));
    const tabs = await screen.findByRole('tablist', { name: 'The main area' });
    expect(within(tabs).getByRole('tab', { name: 'Conversation' })).toHaveAttribute('aria-selected', 'false');
    expect(within(tabs).getByRole('tab', { name: /Title a/ })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(within(tabs).getByRole('tab', { name: 'Conversation' }));
    expect(useArtifacts.getState().activeTab).toBeNull();
    fireEvent.click(within(tabs).getByRole('tab', { name: /Title a/ }));
    expect(useArtifacts.getState().activeTab).toBe(useArtifacts.getState().focusId);
    // The window is still drawn while the conversation shows: its frame keeps its state.
    fireEvent.click(within(tabs).getByRole('tab', { name: 'Conversation' }));
    expect(document.querySelector('.art-win')).toHaveAttribute('hidden');
  });

  it('closes', async () => {
    open('a');
    const w = await screen.findByRole('complementary', { name: 'Artifact: Title a' });
    fireEvent.click(within(w).getByRole('button', { name: 'Close the artifact' }));
    expect(useArtifacts.getState().windows).toHaveLength(0);
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument();
  });

  it('tells the shell how much of the main area the dock takes, and gives it back when it goes', async () => {
    open('a');
    await screen.findByRole('complementary', { name: 'Artifact: Title a' });
    const main = document.getElementById('main') as HTMLElement;
    expect(main.style.getPropertyValue('--art-r')).toBe(`${state('a')?.dock}px`);
    act(() => useArtifacts.getState().closeAll());
    expect(Number.parseInt(main.style.getPropertyValue('--art-r') || '0', 10)).toBe(0);
  });
});

describe('a room that cannot hold the window', () => {
  it('draws a dock that would leave the conversation too little as filling the room', async () => {
    roomW = 500;
    remeasure();
    open('a');
    const w = await screen.findByRole('complementary', { name: 'Artifact: Title a' });
    expect(w).toHaveAttribute('data-mode', 'max');
    expect(w).toHaveAttribute('data-asked', 'dock-right');
    expect(w.style.width).toBe('500px');
    // No keyboard grip to move what cannot move; the window still closes and minimises.
    expect(within(w).queryByRole('button', { name: /Move the window/ })).not.toBeInTheDocument();
    expect(within(w).getByRole('button', { name: 'Close the artifact' })).toBeInTheDocument();
  });

  it('keeps a floating window inside a room that shrinks, and gives it its place back when the room returns', async () => {
    open('a');
    const id = useArtifacts.getState().focusId as string;
    act(() => {
      useArtifacts.getState().place(id, 'float');
      useArtifacts
        .getState()
        .setRect(id, { x: 600, y: 300, w: 380, h: 380 }, { x: 0, y: 0, w: 1000, h: 700 }, true);
    });
    await screen.findByRole('complementary', { name: 'Artifact: Title a' });
    roomW = 700;
    roomH = 500;
    remeasure();
    const w = win('a');
    expect(Number.parseInt(w.style.left, 10) + Number.parseInt(w.style.width, 10)).toBeLessThanOrEqual(700);
    expect(Number.parseInt(w.style.top, 10) + Number.parseInt(w.style.height, 10)).toBeLessThanOrEqual(500);
    // What was saved is untouched: it comes back with the room.
    expect(state('a')?.rect).toEqual({ x: 600, y: 300, w: 380, h: 380 });
    roomW = 1000;
    roomH = 700;
    remeasure();
    expect(win('a').style.left).toBe('600px');
  });
});
