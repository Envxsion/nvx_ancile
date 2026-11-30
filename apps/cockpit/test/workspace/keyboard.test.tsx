/**
 * ------------------------------------------------------------------
 *  Title    |  Tests: the workspace by keyboard alone
 *  Ref      |  WS4, Tests (keyboard only) · WS4a.md §2 (the keys)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Split, move, focus, maximise and close without a mouse,
 *           |  through the real keymap and dispatch; the composer's
 *           |  keys stay the composer's; a screen reader hears each
 *           |  change; only the pane in use gets a thread's keys.
 * ------------------------------------------------------------------
 */

import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installKeys, useBinding } from '../../src/keys/dispatch';
import { resetWorkspace, useWorkspace } from '../../src/workspace/store';
import { groupOf, groupsOf, single, split, surfacesOf, VIEW } from '../../src/workspace/tree';
import { Workspace } from '../../src/workspace/Workspace';

const press = (key: string, extra: Partial<KeyboardEventInit> = {}) =>
  act(() => {
    fireEvent.keyDown(window, { key, ctrlKey: true, altKey: true, ...extra });
  });

const layout = () => useWorkspace.getState().layout;

/** A stand-in surface: its name, and a key of its own a thread would have. */
const hits: string[] = [];
function Surface({ id }: { id: string }) {
  useBinding('message.edit', () => hits.push(id));
  return <p>{id}</p>;
}

let off: () => void = () => undefined;
beforeEach(async () => {
  hits.length = 0;
  off = installKeys();
  resetWorkspace({ ...split(single(), VIEW, 'right', 'panel:sources', 0.4), focus: VIEW });
  render(
    <Workspace
      render={(s) => <Surface id={s} />}
      label={(s) => (s === VIEW ? 'The thread' : s)}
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

describe('the workspace by keyboard', () => {
  it('moves focus left and right, and round in order', () => {
    expect(layout().focus).toBe(VIEW);
    press('ArrowRight');
    expect(layout().focus).toBe('panel:sources');
    press('ArrowLeft');
    expect(layout().focus).toBe(VIEW);
    press('n');
    expect(layout().focus).toBe('panel:sources');
    press('n');
    expect(layout().focus).toBe(VIEW);
    press('l');
    expect(layout().focus).toBe('panel:sources');
  });

  it('splits, moves and closes without a mouse', () => {
    press('\\');
    expect(groupsOf(layout().root)).toHaveLength(3);
    const pick = layout().focus as string;
    expect(pick).toMatch(/^pick:/);
    expect(surfacesOf(layout().root)).toEqual([VIEW, pick, 'panel:sources']);
    // Move the new pane right: it swaps with Sources.
    press('ArrowRight', { shiftKey: true });
    expect(surfacesOf(layout().root)).toEqual([VIEW, 'panel:sources', pick]);
    // Close it.
    press('w');
    expect(surfacesOf(layout().root)).toEqual([VIEW, 'panel:sources']);
    expect(useWorkspace.getState().said.text).toBe(`${pick} closed`);
  });

  it('maximises and restores, stacks as a tab and takes it out again', () => {
    press('ArrowRight');
    press('Enter');
    expect(layout().maximised).toBe('panel:sources');
    press('Enter');
    expect(layout().maximised).toBeNull();
    press('t');
    expect(groupsOf(layout().root)).toHaveLength(1);
    expect(groupOf(layout().root, VIEW)?.tabs).toEqual([VIEW, 'panel:sources']);
    press('u');
    expect(groupsOf(layout().root)).toHaveLength(2);
  });

  it('never closes the screen itself', () => {
    press('w');
    expect(surfacesOf(layout().root)).toEqual([VIEW, 'panel:sources']);
  });

  it('reads each change out in a polite live region', () => {
    press('ArrowRight', { shiftKey: true });
    const live = screen.getByRole('status');
    expect(live).toHaveAttribute('aria-live', 'polite');
    expect(live).toHaveTextContent('The thread moved to the right of panel:sources');
  });

  it('leaves typing alone: a Ctrl+Alt chord is the tiler’s, a plain key in a box is the box’s', () => {
    const box = document.createElement('textarea');
    document.body.appendChild(box);
    box.focus();
    act(() => {
      fireEvent.keyDown(box, { key: 'e' });
    });
    expect(hits).toEqual([]);
    box.remove();
  });

  it('gives a thread’s own keys to the pane in use only', () => {
    act(() => {
      fireEvent.keyDown(window, { key: 'e' });
    });
    expect(hits).toEqual([VIEW]);
    press('ArrowRight');
    act(() => {
      fireEvent.keyDown(window, { key: 'e' });
    });
    expect(hits).toEqual([VIEW, 'panel:sources']);
  });
});
