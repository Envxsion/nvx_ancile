/**
 * ------------------------------------------------------------------
 *  Title    |  Targets in use: the help mark and the object menu
 *  Ref      |  UR1 · aperture/context.css · runtime/context.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The two places the target tokens are proved: the
 *           |  Settings help mark grows its hit area at once and
 *           |  opens on a hovering pen as on a mouse, never on a
 *           |  finger passing; the object menu is drawn for the
 *           |  input that opened it.
 * ------------------------------------------------------------------
 */

import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadMenu } from '../src/menus/loader';
import type { MenuTarget } from '../src/menus/model';
import { LONG_PRESS_MS, resetMenuGestures, useObjectMenu } from '../src/menus/useObjectMenu';
import { HelpMark } from '../src/routes/settings/HelpMark';
import { resetContextEngine } from '../src/runtime/context';
import { usePrefs } from '../src/state/prefs';

/** jsdom has no PointerEvent: a plain event that carries what the handlers read. */
function pointer(el: Element, type: string, props: Record<string, unknown>) {
  const e = new Event(type, { bubbles: true, cancelable: true });
  for (const [k, v] of Object.entries(props)) Object.defineProperty(e, k, { value: v });
  act(() => void el.dispatchEvent(e));
}

const entry = {
  id: 'appearance.world',
  label: 'World',
  line: 'Day, Night, or both on a schedule.',
  help: 'The world is the ground everything sits on.',
  guide: 'look',
} as const;

beforeAll(async () => {
  await loadMenu();
  // The popover measures its trigger; the test window has no observer of sizes.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});
beforeEach(() => {
  resetContextEngine();
  resetMenuGestures();
  usePrefs.setState((s) => ({ prefs: { ...s.prefs, advanced: { ...s.prefs.advanced, hints: true } } }));
});
afterEach(() => vi.useRealTimers());

describe('the help mark', () => {
  it('carries a hit area drawn outside the layout', () => {
    render(<HelpMark entry={entry} />);
    const mark = screen.getByRole('button', { name: 'About World' });
    expect(mark.classList.contains('st-help')).toBe(true);
    expect(mark.classList.contains('hit-area')).toBe(true);
  });

  it('opens after a rest for a hovering pen and a mouse, never for a finger passing over', () => {
    vi.useFakeTimers();
    render(<HelpMark entry={entry} />);
    const mark = screen.getByRole('button', { name: 'About World' });
    const over = (pointerType: string, buttons = 0) => pointer(mark, 'pointerover', { pointerType, buttons });
    const out = (pointerType: string) => pointer(mark, 'pointerout', { pointerType, buttons: 0 });

    over('touch');
    act(() => void vi.advanceTimersByTime(600));
    expect(screen.queryByText('Read more in the guide')).toBeNull();
    out('touch');

    // A pen pressed on the glass is not hovering.
    over('pen', 1);
    act(() => void vi.advanceTimersByTime(600));
    expect(screen.queryByText('Read more in the guide')).toBeNull();
    out('pen');

    over('pen', 0);
    act(() => void vi.advanceTimersByTime(600));
    expect(screen.getByText('Read more in the guide')).toBeInTheDocument();
  });
});

describe('the object menu', () => {
  function Host() {
    const target: MenuTarget = {
      kind: 'thread',
      id: 'thr_1',
      facts: ['idle'],
      bindings: {},
    };
    const m = useObjectMenu(() => target);
    return (
      <div>
        <button type="button" {...m.bind} data-testid="row">
          A thread
        </button>
        {m.node}
      </div>
    );
  }

  it('is drawn for touch when a finger opened it, and for the pointer when a right-click did', () => {
    vi.useFakeTimers();
    render(<Host />);
    const row = screen.getByTestId('row');
    pointer(row, 'pointerdown', { pointerType: 'touch', button: 0, clientX: 30, clientY: 30, pointerId: 1 });
    act(() => void vi.advanceTimersByTime(LONG_PRESS_MS + 1));
    const root = () => document.querySelector('.omenu-root') as HTMLElement;
    expect(root().dataset).toMatchObject({ sizedFor: 'touch', hit: 'touch' });
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    // The context menu a long press also fires is ignored for a moment; a right-click after it is its own.
    act(() => void vi.advanceTimersByTime(800));
    expect(document.querySelector('.omenu-root')).toBeNull();

    fireEvent.contextMenu(row, { clientX: 40, clientY: 50, button: 2 });
    expect(root().dataset).toMatchObject({ sizedFor: 'fine', hit: 'fine' });
  });
});
