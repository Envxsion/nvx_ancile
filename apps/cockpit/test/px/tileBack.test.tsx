/**
 * ------------------------------------------------------------------
 *  Title    |  Tests: the tile's back, by pointer, keyboard and long-press
 *  Ref      |  PX1 §3
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The back opens and closes by pointer (click and drag),
 *           |  by keyboard (the corner, the key) and by long-press;
 *           |  focus moves in, stays in, and returns to the corner;
 *           |  Escape closes it; a lift let go too early settles back;
 *           |  a small pane opens it as a popover; Reduced motion and
 *           |  Performance turn the corner by a cut.
 * ------------------------------------------------------------------
 */

vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => vi.fn(),
  useSearch: () => ({}),
  useRouterState: () => undefined,
  Link: ({ children }: { children: ReactNode }) => <a href="#x">{children}</a>,
}));
vi.mock('../../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/lib/api')>();
  return {
    ...real,
    api: { get: vi.fn(async () => ({})), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() },
  };
});
vi.mock('../../src/history/HistoryView', () => ({
  HistoryView: ({ kind }: { kind: string }) => <p>History of {kind}</p>,
}));
vi.mock('../../src/pro/edition', () => ({ useEdition: () => 'free' }));

import { DEFAULT_MOTION_CONTEXT } from '@nvx/aperture';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { queryClient } from '../../src/lib/query';
import { toggleBack, useBack } from '../../src/workspace/back';
import { peelPlan } from '../../src/workspace/backMotion';
import { resetWorkspace } from '../../src/workspace/store';
import { single, split, VIEW } from '../../src/workspace/tree';
import { Workspace } from '../../src/workspace/Workspace';

function event(type: string, init: Record<string, unknown>) {
  const e = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: init.clientX as number,
    clientY: init.clientY as number,
  });
  Object.defineProperty(e, 'pointerId', { value: 1 });
  Object.defineProperty(e, 'pointerType', { value: init.pointerType ?? 'mouse' });
  return e;
}
const pointer = (el: Element, type: string, init: Record<string, unknown> = {}) =>
  act(() => {
    el.dispatchEvent(event(type, { clientX: 0, clientY: 0, ...init }));
  });

function mount(sideRatio?: number) {
  resetWorkspace(
    sideRatio
      ? { ...split(single(), VIEW, 'right', 'panel:sources', sideRatio), focus: VIEW }
      : { ...split(single(), VIEW, 'right', 'panel:sources', 0.4), focus: VIEW },
  );
  return render(
    <QueryClientProvider client={queryClient}>
      <Workspace
        render={(s) => <button type="button">{`inside ${s}`}</button>}
        label={(s) => (s === VIEW ? 'The thread' : s === 'panel:sources' ? 'Sources' : s)}
        size={{ w: 1000, h: 700 }}
      />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  queryClient.clear();
  useBack.getState().close();
});
afterEach(() => {
  useBack.getState().close();
  resetWorkspace();
  vi.useRealTimers();
});

describe('the tile’s back', () => {
  it('opens from the corner by click, as a dialog with its sections and registry rows', async () => {
    mount();
    await screen.findAllByRole('tab');
    const first = (
      await screen.findAllByRole('button', { name: /turn .* over to its settings/i })
    )[0] as HTMLElement;
    fireEvent.click(first);
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveAccessibleName(/this pane’s settings/i);
    for (const title of ['Privacy and edition', 'History', 'Layout'])
      expect(screen.getByRole('heading', { name: title })).toBeInTheDocument();
    // Rows are the Settings rows: the density row has its own name and a control.
    expect(await screen.findByText('Density')).toBeInTheDocument();
    expect(screen.getByText(/Edition: Free/)).toBeInTheDocument();
  });

  it('moves focus in, keeps Tab inside, and gives focus back to the corner on Escape', async () => {
    mount();
    await screen.findAllByRole('tab');
    const first = (
      await screen.findAllByRole('button', { name: /turn .* over to its settings/i })
    )[0] as HTMLElement;
    first.focus();
    fireEvent.click(first);
    const dialog = await screen.findByRole('dialog');
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));

    // Tab from the last control wraps to the first; Shift+Tab from the first wraps to the last.
    const controls = [...dialog.querySelectorAll<HTMLElement>('button, input, [tabindex="0"], select')];
    const firstControl = controls[0] as HTMLElement;
    const lastControl = controls[controls.length - 1] as HTMLElement;
    lastControl.focus();
    fireEvent.keyDown(lastControl, { key: 'Tab' });
    expect(document.activeElement).toBe(firstControl);
    firstControl.focus();
    fireEvent.keyDown(firstControl, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(lastControl);

    fireEvent.keyDown(document.activeElement as Element, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.activeElement).toBe(first);
  });

  it('closes with "Turn back"', async () => {
    mount();
    await screen.findAllByRole('tab');
    fireEvent.click(
      (await screen.findAllByRole('button', { name: /turn .* over to its settings/i }))[0] as HTMLElement,
    );
    fireEvent.click(await screen.findByRole('button', { name: 'Turn back' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('opens and closes by the key alone', async () => {
    mount();
    await screen.findAllByRole('tab');
    act(() => toggleBack(VIEW, 'key'));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    act(() => toggleBack(VIEW, 'key'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('stays turned when the corner is lifted far enough and let go', async () => {
    mount();
    await screen.findAllByRole('tab');
    const c = (
      await screen.findAllByRole('button', { name: /turn .* over to its settings/i })
    )[0] as HTMLElement;
    pointer(c, 'pointerdown', { clientX: 0, clientY: 0 });
    pointer(c, 'pointermove', { clientX: -300, clientY: 300 });
    expect(useBack.getState().phase).toBe('peeking');
    pointer(c, 'pointermove', { clientX: -500, clientY: 500 });
    pointer(c, 'pointerup', { clientX: -500, clientY: 500 });
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(useBack.getState().phase).toBe('open');
  });

  it('settles back when let go too early', async () => {
    mount();
    await screen.findAllByRole('tab');
    const c = (
      await screen.findAllByRole('button', { name: /turn .* over to its settings/i })
    )[0] as HTMLElement;
    pointer(c, 'pointerdown', { clientX: 0, clientY: 0 });
    pointer(c, 'pointermove', { clientX: -20, clientY: 20 });
    pointer(c, 'pointerup', { clientX: -20, clientY: 20 });
    await waitFor(() => expect(useBack.getState().phase).toBe('closed'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('opens on a long press with touch, and not on a short tap-and-move', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    mount();
    await screen.findAllByRole('tab');
    const c = (
      await screen.findAllByRole('button', { name: /turn .* over to its settings/i })
    )[0] as HTMLElement;
    pointer(c, 'pointerdown', { pointerType: 'touch' });
    act(() => void vi.advanceTimersByTime(200));
    expect(useBack.getState().phase).toBe('closed');
    act(() => void vi.advanceTimersByTime(300));
    expect(useBack.getState().phase).toBe('open');
    expect(useBack.getState().how).toBe('touch');
  });

  it('opens a pane too small for its back as a popover, which Escape closes', async () => {
    // A side pane of about 290 px: over its own minimum (240), under the back's (320).
    mount(0.29);
    await screen.findAllByRole('tab');
    const corners = await screen.findAllByRole('button', { name: /turn .* over to its settings/i });
    const small = corners.find((c) => c.getAttribute('data-corner') === 'panel:sources') as HTMLElement;
    expect(small).toBeDefined();
    fireEvent.click(small);
    const dialog = await screen.findByRole('dialog');
    // The popover is drawn outside the workspace (a portal), not as a layer inside the pane.
    expect(document.querySelector('.ws')?.contains(dialog)).toBe(false);
    fireEvent.keyDown(dialog, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('turns by a cut under Reduced motion and in Performance, and moves otherwise', () => {
    const full = DEFAULT_MOTION_CONTEXT;
    expect(peelPlan('open', { ...full, motion: 'full' }).moves).toBe(true);
    expect(peelPlan('open', { ...full, motion: 'reduced' })).toEqual({
      moves: false,
      ms: 0,
      easing: 'linear',
    });
    expect(peelPlan('closed', { ...full, motion: 'still' }).moves).toBe(false);
    expect(peelPlan('open', { ...full, fidelity: 'performance' }).moves).toBe(false);
  });
});
