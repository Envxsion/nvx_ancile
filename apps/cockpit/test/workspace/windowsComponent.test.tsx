/**
 * ------------------------------------------------------------------
 *  Title    |  Tests: floating windows as the workspace draws them
 *  Ref      |  WS5a, Tests (the component; suspended windows; the keys)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Float a pane by its key, minimise and bring back, maximise
 *           |  and restore, step and snap by key, cycle, drag by the head
 *           |  with the landing place drawn, tile back with Shift; a
 *           |  suspended window is not rendered and a surface never
 *           |  remounts as it floats or tiles back; one live region says
 *           |  what moved. Through the real keymap and the real Workspace.
 * ------------------------------------------------------------------
 */

import { act, fireEvent, render, screen } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installKeys, useBinding } from '../../src/keys/dispatch';
import { change, focusSurface, resetWorkspace, useWorkspace } from '../../src/workspace/store';
import { minimumOf } from '../../src/workspace/surfaces';
import { groupOf, open, single, split, surfacesOf, VIEW } from '../../src/workspace/tree';
import { Workspace } from '../../src/workspace/Workspace';
import { setRect, windowOf } from '../../src/workspace/windows';

const ROOM = { x: 0, y: 0, w: 1200, h: 800 };
const env = { room: ROOM, head: 32, minOf: (s: string) => minimumOf(s) };

const press = (key: string, extra: Partial<KeyboardEventInit> = {}) =>
  act(() => {
    fireEvent.keyDown(window, { key, ctrlKey: true, altKey: true, ...extra });
  });

const layout = () => useWorkspace.getState().layout;
const said = () => useWorkspace.getState().said.text;

/** Which surfaces are mounted, and how many times each was (a remount would count twice). */
const mounts: Record<string, number> = {};
/** A key a thread has, to show which surface a plain key reaches. */
const hits: string[] = [];
function Surface({ id }: { id: string }) {
  useBinding('message.edit', () => hits.push(id));
  useEffect(() => {
    mounts[id] = (mounts[id] ?? 0) + 1;
  }, [id]);
  return <p data-testid={`content-${id}`}>{id}</p>;
}

let off: () => void = () => undefined;
beforeEach(async () => {
  for (const k of Object.keys(mounts)) delete mounts[k];
  off = installKeys();
  // The screen, Sources, and a thread beside them.
  resetWorkspace({ ...split(single(), VIEW, 'right', 'panel:sources', 0.4), focus: 'panel:sources' });
  render(
    <Workspace
      render={(s) => <Surface id={s} />}
      label={(s) => (s === VIEW ? 'The thread' : s === 'thread:t1' ? 'Second thread' : s)}
      size={{ w: 1200, h: 800 }}
    />,
  );
  // The heads and the keys are a chunk of their own: wait for them as a person would see them.
  await screen.findAllByRole('tab');
  await act(async () => undefined);
});
afterEach(() => {
  off();
  resetWorkspace();
});

/** The float key focuses the surface on the next frame (as the app does): let it land before the next step. */
const settle = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 40));
  });

const floatSources = async () => {
  press('f');
  await screen.findByRole('group', { name: 'panel:sources: window' });
  await settle();
};

describe('floating a pane by key', () => {
  it('lifts the focused pane into a window, said once in the live region, keeping the others tiled', async () => {
    expect(surfacesOf(layout().root)).toContain('panel:sources');
    await floatSources();
    expect(surfacesOf(layout().root)).not.toContain('panel:sources');
    expect(layout().windows.map((w) => w.surface)).toEqual(['panel:sources']);
    expect(said()).toBe('panel:sources is now a window');
    expect(screen.getByRole('status')).toHaveAttribute('aria-live', 'polite');
    // The window is a raised layer with its own head and four buttons.
    for (const name of [
      'Put panel:sources back in the tiles',
      'Minimise panel:sources',
      'Maximise panel:sources',
      'Close panel:sources',
    ])
      expect(screen.getByRole('button', { name })).toBeTruthy();
  });

  it('puts it back with the same key, and nothing was remounted on the way', async () => {
    await floatSources();
    press('f');
    expect(layout().windows).toEqual([]);
    expect(groupOf(layout().root, 'panel:sources')).toBeDefined();
    expect(said()).toBe('panel:sources is back in the tiles');
    expect(mounts['panel:sources']).toBe(1);
  });

  it('never floats the screen', () => {
    press('ArrowLeft');
    expect(layout().focus).toBe(VIEW);
    press('f');
    expect(layout().windows).toEqual([]);
    expect(said()).toMatch(/stays in the tiles/);
  });

  it('draws nothing floating until a pane is floated: one window is the default', () => {
    expect(document.querySelector('.ws-window')).toBeNull();
    expect(layout().windows).toEqual([]);
  });
});

describe('minimise, bring back, maximise', () => {
  it('minimises a window to the bar: its frame goes, a card is published, a light surface is not rendered', async () => {
    await floatSources();
    press('m');
    expect(layout().windows[0]?.state).toBe('minimised');
    expect(screen.queryByRole('group', { name: 'panel:sources: window' })).toBeNull();
    // Sources is not one that keeps its place while hidden, so it is not drawn at all (suspended).
    expect(screen.queryByTestId('content-panel:sources')).toBeNull();
    expect(useWorkspace.getState().cards.list).toContainEqual({
      tabs: ['panel:sources'],
      active: 'panel:sources',
      why: 'minimised',
    });
    expect(said()).toBe('panel:sources minimised to the bar');
    expect(layout().focus).not.toBe('panel:sources');
  });

  it('brings the last minimised window back where it was, in front and in focus', async () => {
    await floatSources();
    const before = windowOf(layout(), 'panel:sources');
    press('m');
    press('r');
    await screen.findByRole('group', { name: 'panel:sources: window' });
    expect(windowOf(layout(), 'panel:sources')).toEqual({ ...before, state: 'normal' });
    expect(layout().focus).toBe('panel:sources');
    expect(said()).toBe('panel:sources is back');
    press('r');
    expect(said()).toBe('No minimised window to bring back.');
  });

  it('keeps a thread mounted, hidden, while it is minimised: nothing remounts when it comes back', async () => {
    // A second thread beside the first: three panes fit in this room.
    act(() => {
      change((l) => open(l, 'thread:t1'));
    });
    act(() => focusSurface('thread:t1'));
    expect(layout().focus).toBe('thread:t1');
    press('f');
    await screen.findByRole('group', { name: 'Second thread: window' });
    press('m');
    const hidden = document.querySelector('[data-surface="thread:t1"]');
    expect(hidden).not.toBeNull();
    expect(hidden).toHaveAttribute('hidden');
    press('r');
    expect(document.querySelector('[data-surface="thread:t1"]')).not.toHaveAttribute('hidden');
    expect(mounts['thread:t1']).toBe(1);
  });

  it('maximises to the whole workspace and restores to the rectangle it had', async () => {
    await floatSources();
    const before = windowOf(layout(), 'panel:sources');
    press('Enter');
    expect(windowOf(layout(), 'panel:sources')?.state).toBe('maximised');
    expect(said()).toBe('panel:sources maximised');
    expect(screen.getByRole('button', { name: 'Restore panel:sources' })).toBeTruthy();
    const frame = document.querySelector('.ws-window') as HTMLElement;
    expect(frame.style.width).toBe('1200px');
    expect(frame.style.height).toBe('800px');
    press('Enter');
    expect(windowOf(layout(), 'panel:sources')).toEqual(before);
    expect(said()).toBe('panel:sources restored');
  });
});

describe('moving and sizing by key', () => {
  it('steps a window 32 px with the move keys, larger and smaller with the size keys', async () => {
    await floatSources();
    const w0 = windowOf(layout(), 'panel:sources');
    // Sources floats from the right-hand pane, so it starts against the right edge and cannot pass it.
    press('ArrowRight', { shiftKey: true });
    expect(windowOf(layout(), 'panel:sources')?.x).toBe(w0?.x);
    press('ArrowLeft', { shiftKey: true });
    expect(windowOf(layout(), 'panel:sources')?.x).toBe((w0?.x ?? 0) - 32);
    press('ArrowDown', { shiftKey: true });
    expect(windowOf(layout(), 'panel:sources')?.y).toBe((w0?.y ?? 0) + 32);
    press('ArrowUp', { shiftKey: true });
    press('ArrowUp', { shiftKey: true });
    press('ArrowUp', { shiftKey: true });
    // The window stays in the room: it stops at the top edge.
    expect(windowOf(layout(), 'panel:sources')?.y).toBe(0);
    press(']');
    expect(windowOf(layout(), 'panel:sources')?.w).toBe((w0?.w ?? 0) + 48);
    press('[');
    press('[');
    expect(windowOf(layout(), 'panel:sources')?.w).toBe((w0?.w ?? 0) - 48);
    expect(said()).toBe('panel:sources smaller');
  });

  it('never lets the window under its minimum or its head out of the room', async () => {
    await floatSources();
    for (let i = 0; i < 40; i++) press('[');
    const min = minimumOf('panel:sources');
    expect(windowOf(layout(), 'panel:sources')?.w).toBe(min.w);
    expect(windowOf(layout(), 'panel:sources')?.h).toBe(min.h + 32);
    for (let i = 0; i < 80; i++) press('ArrowDown', { shiftKey: true });
    const w = windowOf(layout(), 'panel:sources');
    expect((w?.y ?? 0) + 32).toBeLessThanOrEqual(800);
  });

  it('snaps with the snap keys: a half, a third, then a quarter', async () => {
    await floatSources();
    press('H', { shiftKey: true });
    expect(windowOf(layout(), 'panel:sources')).toMatchObject({ x: 0, y: 0, w: 600, h: 800 });
    expect(said()).toBe('panel:sources snapped to the left half');
    press('H', { shiftKey: true });
    expect(windowOf(layout(), 'panel:sources')).toMatchObject({ x: 0, w: 400 });
    press('H', { shiftKey: true });
    press('H', { shiftKey: true });
    press('K', { shiftKey: true });
    expect(windowOf(layout(), 'panel:sources')).toMatchObject({ x: 0, y: 0, w: 600, h: 400 });
    expect(said()).toBe('panel:sources snapped to the top left quarter');
  });
});

describe('a surface’s own keys', () => {
  it('go to the window in focus only, even when the screen is the one tile left', async () => {
    hits.length = 0;
    await floatSources();
    expect(surfacesOf(layout().root)).toEqual([VIEW]);
    act(() => {
      fireEvent.keyDown(window, { key: 'e' });
    });
    expect(hits).toEqual(['panel:sources']);
    act(() => focusSurface(VIEW));
    act(() => {
      fireEvent.keyDown(window, { key: 'e' });
    });
    expect(hits).toEqual(['panel:sources', VIEW]);
  });
});

describe('cycling and focus', () => {
  it('cycles the windows left to right and says which, one has the focus', async () => {
    await floatSources();
    press('ArrowRight', { shiftKey: true });
    // A second window, further left.
    await act(async () => change((l) => open(l, 'usage')));
    press('f');
    await screen.findByRole('group', { name: 'usage: window' });
    await settle();
    await act(async () => change((l) => setRect(l, 'usage', { x: 10, y: 10, w: 400, h: 300 }, env)));
    press('.');
    expect(layout().focus).toBe('panel:sources');
    expect(said()).toBe('panel:sources, window 2 of 2');
    press('.');
    expect(layout().focus).toBe('usage');
    press('/');
    expect(layout().focus).toBe('panel:sources');
    expect(document.querySelectorAll('.ws-window[data-focused]')).toHaveLength(1);
  });

  it('raises a window on click and keeps one in focus', async () => {
    await floatSources();
    await act(async () => change((l) => open(l, 'usage')));
    press('f');
    await screen.findByRole('group', { name: 'usage: window' });
    await settle();
    await act(async () =>
      change((l) =>
        setRect(
          setRect(l, 'panel:sources', { x: 100, y: 100, w: 400, h: 300 }, env),
          'usage',
          { x: 700, y: 100, w: 400, h: 300 },
          env,
        ),
      ),
    );
    expect(layout().windows.map((w) => w.surface)).toEqual(['panel:sources', 'usage']);
    const sources = document.querySelector('[data-surface="panel:sources"]') as HTMLElement;
    const frame = document.querySelector('[data-window="panel:sources"]') as HTMLElement;
    const inPage = () =>
      Array.from(document.querySelectorAll('.ws > [data-window], .ws > [data-surface]')).map(
        (n) => n.getAttribute('data-window') ?? n.getAttribute('data-surface'),
      );
    const before = inPage();
    act(() => {
      fireEvent.pointerDown(sources);
    });
    expect(layout().windows.map((w) => w.surface)).toEqual(['usage', 'panel:sources']);
    expect(layout().focus).toBe('panel:sources');
    // Raised by stacking order alone: no node of the page moved (a moved node loses a held pointer and its scroll).
    expect(inPage()).toEqual(before);
    expect(document.querySelector('[data-surface="panel:sources"]')).toBe(sources);
    expect(document.querySelector('[data-window="panel:sources"]')).toBe(frame);
    const z = (el: Element) => Number.parseInt((el as HTMLElement).style.getPropertyValue('--wz'), 10);
    expect(z(frame)).toBeGreaterThan(z(document.querySelector('[data-window="usage"]') as Element));
  });
});

describe('suspended windows', () => {
  it('does not render a window another one wholly covers, and draws it again when it is uncovered', async () => {
    await floatSources();
    await act(async () => change((l) => open(l, 'usage')));
    press('f');
    await screen.findByRole('group', { name: 'usage: window' });
    await settle();
    await act(async () =>
      change((l) => setRect(l, 'panel:sources', { x: 100, y: 100, w: 400, h: 300 }, env)),
    );
    // Usage, in front, now covers Sources entirely.
    await act(async () => change((l) => setRect(l, 'usage', { x: 80, y: 80, w: 600, h: 500 }, env)));
    expect(screen.queryByRole('group', { name: 'panel:sources: window' })).toBeNull();
    expect(screen.queryByTestId('content-panel:sources')).toBeNull();
    expect(screen.getByTestId('content-usage')).toBeTruthy();
    // Moved aside: it is drawn again.
    await act(async () => change((l) => setRect(l, 'usage', { x: 700, y: 10, w: 400, h: 300 }, env)));
    await screen.findByRole('group', { name: 'panel:sources: window' });
    expect(screen.getByTestId('content-panel:sources')).toBeTruthy();
  });
});

describe('dragging a window by its head', () => {
  const head = () => document.querySelector('.ws-window__head') as HTMLElement;
  /** jsdom has no PointerEvent: a plain event that carries what the handlers read. */
  const pointer = (
    type: 'pointerdown' | 'pointermove' | 'pointerup',
    x: number,
    y: number,
    extra: Record<string, unknown> = {},
  ) =>
    act(() => {
      const e = new Event(type, { bubbles: true, cancelable: true });
      for (const [k, v] of Object.entries({
        clientX: x,
        clientY: y,
        button: 0,
        pointerId: 1,
        shiftKey: false,
        ...extra,
      }))
        Object.defineProperty(e, k, { value: v });
      head().dispatchEvent(e);
    });

  beforeEach(async () => {
    if (!Element.prototype.setPointerCapture) {
      Element.prototype.setPointerCapture = () => undefined;
      Element.prototype.releasePointerCapture = () => undefined;
    }
    await floatSources();
  });

  it('follows the pointer and lands where it is let go, as one undo step', () => {
    const w0 = windowOf(layout(), 'panel:sources');
    const past = useWorkspace.getState().past.length;
    // Away from every edge, so nothing snaps: 200 px left and 100 px down.
    pointer('pointerdown', 600, 120);
    pointer('pointermove', 400, 220);
    // While held, the layout has not changed; only the live rectangle moved.
    expect(windowOf(layout(), 'panel:sources')).toEqual(w0);
    expect((document.querySelector('.ws-window') as HTMLElement).style.transform).toBe(
      `translate(${(w0?.x ?? 0) - 200}px, ${(w0?.y ?? 0) + 100}px)`,
    );
    pointer('pointerup', 400, 220);
    expect(windowOf(layout(), 'panel:sources')).toMatchObject({
      x: (w0?.x ?? 0) - 200,
      y: (w0?.y ?? 0) + 100,
    });
    expect(useWorkspace.getState().past.length).toBe(past + 1);
    expect(useWorkspace.getState().drag).toBeNull();
  });

  it('draws the place it will land at an edge, and lands there', () => {
    pointer('pointerdown', 200, 120);
    pointer('pointermove', 4, 400);
    const drag = useWorkspace.getState().drag;
    expect(drag?.window).toEqual({ tile: false });
    expect(drag?.targets[0]).toMatchObject({ kind: 'snap', rect: { x: 0, y: 0, w: 600, h: 800 } });
    pointer('pointerup', 4, 400);
    expect(windowOf(layout(), 'panel:sources')).toMatchObject({ x: 0, y: 0, w: 600, h: 800 });
  });

  it('shows the tiler’s own drop targets with Shift, and a drop tiles the window back', () => {
    pointer('pointerdown', 200, 120);
    pointer('pointermove', 300, 400, { shiftKey: true });
    expect(useWorkspace.getState().drag?.window).toEqual({ tile: true });
    expect(useWorkspace.getState().drag?.targets[0]?.kind).toMatch(/split|stack|dock/);
    pointer('pointerup', 300, 400, { shiftKey: true });
    expect(layout().windows).toEqual([]);
    expect(groupOf(layout().root, 'panel:sources')).toBeDefined();
  });

  it('puts it back on Escape, leaving the layout as it was', () => {
    const w0 = windowOf(layout(), 'panel:sources');
    pointer('pointerdown', 200, 120);
    pointer('pointermove', 500, 500);
    act(() => {
      fireEvent.keyDown(window, { key: 'Escape' });
    });
    expect(windowOf(layout(), 'panel:sources')).toEqual(w0);
    expect(useWorkspace.getState().drag).toBeNull();
  });

  it('does not pick a window up for a press that never moves', () => {
    const w0 = windowOf(layout(), 'panel:sources');
    pointer('pointerdown', 200, 120);
    pointer('pointerup', 200, 120);
    expect(windowOf(layout(), 'panel:sources')).toEqual(w0);
  });
});
