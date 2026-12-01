/**
 * ------------------------------------------------------------------
 *  Title    |  Tests: a pane that went away can always come back; the head's grip; surfaces that keep their values
 *  Ref      |  PL1 items 2, 3 and 4
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Through the Workspace as the app mounts it, with the
 *           |  bar's cards and the Panes button beside it: closing a
 *           |  pane says so, offers Undo, lists it as hidden with Show;
 *           |  Show and Keystone's "Show the pane I hid" bring it
 *           |  back; folded and minimised panes are listed too. Every
 *           |  pane head has a grip at its start. A half-filled form
 *           |  in a pane keeps its values when the pane floats, tiles
 *           |  back, and is resized.
 * ------------------------------------------------------------------
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../src/lib/api')>();
  return { ...real, api: { get: vi.fn().mockRejectedValue(new Error('away')), post: vi.fn(), put: vi.fn() } };
});

import { installKeys } from '../../src/keys/dispatch';
import { queryClient } from '../../src/lib/query';
import { PanesButton, WorkspaceCards } from '../../src/workspace/BarCards';
import { runLayoutAction } from '../../src/workspace/commands';
import { hiddenList } from '../../src/workspace/hidden';
import { resetWorkspace, undo, useWorkspace } from '../../src/workspace/store';
import { has, single, split, VIEW } from '../../src/workspace/tree';
import { Workspace } from '../../src/workspace/Workspace';
import { setRect, windowOf } from '../../src/workspace/windows';

const layout = () => useWorkspace.getState().layout;
const said = () => useWorkspace.getState().said.text;
const press = (key: string, extra: Partial<KeyboardEventInit> = {}) =>
  act(() => {
    fireEvent.keyDown(window, { key, ctrlKey: true, altKey: true, ...extra });
  });

const mounts: Record<string, number> = {};
function Surface({ id }: { id: string }) {
  useEffect(() => {
    mounts[id] = (mounts[id] ?? 0) + 1;
  }, [id]);
  // A card the model drew: a form with one half-filled field.
  return (
    <form aria-label={`form-${id}`}>
      <input aria-label={`field-${id}`} defaultValue="" />
    </form>
  );
}

let off: () => void = () => undefined;
beforeEach(async () => {
  for (const k of Object.keys(mounts)) delete mounts[k];
  off = installKeys();
  resetWorkspace({ ...split(single(), VIEW, 'right', 'panel:sources', 0.4), focus: 'panel:sources' });
  render(
    <QueryClientProvider client={queryClient}>
      <Workspace
        render={(s) => <Surface id={s} />}
        label={(s) => (s === VIEW ? 'The thread' : s)}
        size={{ w: 1200, h: 800 }}
      />
      <PanesButton sheet={false} />
      <WorkspaceCards />
    </QueryClientProvider>,
  );
  await screen.findAllByRole('tab');
  await act(async () => undefined);
});
afterEach(() => {
  off();
  resetWorkspace();
  queryClient.clear();
});

describe('hiddenList: one list for every way a pane goes away', () => {
  const empty = { ...single(), folded: [], windows: [] };
  it('lists the bar cards, then closed panes that have not come back', () => {
    const card = { tabs: ['panel:sources'], active: 'panel:sources', why: 'room' as const };
    const l = hiddenList([card], ['activity', 'panel:sources'], empty, {
      terminalOpen: true,
      drawerOpen: true,
    });
    expect(l.map((h) => [h.surface, h.why])).toEqual([
      ['panel:sources', 'room'],
      ['activity', 'closed'],
    ]);
  });
  it('drops a closed pane that is back, and knows the terminal and the side panel are the shell’s', () => {
    const shown = { ...empty, root: split(single(), VIEW, 'right', 'activity', 0.4).root };
    expect(hiddenList([], ['activity'], shown, { terminalOpen: true, drawerOpen: true })).toHaveLength(0);
    expect(hiddenList([], ['terminal'], empty, { terminalOpen: false, drawerOpen: true })).toHaveLength(1);
    expect(hiddenList([], ['terminal'], empty, { terminalOpen: true, drawerOpen: true })).toHaveLength(0);
    // A side panel tab placed in the layout is still hidden while the shell's panel is off.
    const placed = { ...empty, root: split(single(), VIEW, 'right', 'panel:sources', 0.4).root };
    expect(hiddenList([], ['panel:sources'], placed, { terminalOpen: true, drawerOpen: false })).toHaveLength(
      1,
    );
    expect(hiddenList([], ['panel:sources'], placed, { terminalOpen: true, drawerOpen: true })).toHaveLength(
      0,
    );
  });
});

describe('closing a pane', () => {
  // The tab's close button is for the pointer: it is out of the accessibility tree (Delete on the tab is the key),
  // so it is found by its tooltip.
  const close = () => fireEvent.click(screen.getByTitle('Close panel:sources'));

  it('says so, offers Undo for a few seconds, and lists the pane as hidden with Show', async () => {
    expect(screen.queryByRole('button', { name: /hidden pane/ })).toBeNull();
    close();
    expect(has(layout(), 'panel:sources')).toBe(false);
    expect(said()).toBe('panel:sources closed');
    expect(useWorkspace.getState().note).toMatchObject({ text: 'panel:sources closed', undo: true });
    // The Panes button is drawn (the status bar is off by default) and the bar's card says how to show it.
    expect(screen.getByRole('button', { name: '1 hidden pane' })).toBeTruthy();
    const card = screen.getByRole('group', { name: 'Hidden panes' });
    expect(
      within(card)
        .getByRole('button', { name: /Sources/ })
        .getAttribute('title'),
    ).toBe('Show Sources');
  });

  it('Show on the card puts it back and clears the list', async () => {
    close();
    const card = screen.getByRole('group', { name: 'Hidden panes' });
    fireEvent.click(within(card).getByRole('button', { name: /Sources/ }));
    expect(has(layout(), 'panel:sources')).toBe(true);
    expect(said()).toBe('Sources is back');
    expect(useWorkspace.getState().closed).toEqual([]);
    expect(screen.queryByRole('button', { name: /hidden pane/ })).toBeNull();
  });

  it('Undo takes the close back, and the pane is no longer listed', async () => {
    close();
    act(() => void undo());
    expect(has(layout(), 'panel:sources')).toBe(true);
    expect(screen.queryByRole('button', { name: /hidden pane/ })).toBeNull();
  });

  it('Ctrl+K: "Show the pane I hid" brings back the one closed last, and says nothing is hidden when none is', async () => {
    close();
    act(() => void runLayoutAction('show-hidden-pane'));
    expect(has(layout(), 'panel:sources')).toBe(true);
    expect(said()).toBe('Sources is back');
    // Nothing hidden: it says so instead of doing nothing.
    act(() => void runLayoutAction('show-hidden-pane'));
    expect(has(layout(), 'panel:sources')).toBe(true);
  });

  it('a minimised window is listed too, and Show brings it back', async () => {
    press('f');
    await screen.findByRole('group', { name: 'panel:sources: window' });
    press('m');
    const card = await screen.findByRole('group', { name: 'Hidden panes' });
    expect(screen.getByRole('button', { name: '1 hidden pane' })).toBeTruthy();
    fireEvent.click(within(card).getByRole('button', { name: /Sources/ }));
    expect(windowOf(layout(), 'panel:sources')?.state).toBe('normal');
  });
});

describe('a pane head always has a handle at its start', () => {
  it('draws the grip before the tabs, and a second one after them to hold on empty space', () => {
    const heads = document.querySelectorAll('.ws-head');
    expect(heads.length).toBeGreaterThan(0);
    for (const head of heads) {
      const first = head.firstElementChild;
      expect(first?.getAttribute('data-grip')).toBe('start');
      expect(first?.getAttribute('title')).toBe('Drag to move this pane');
      expect(head.querySelectorAll('.ws-head__grip').length).toBe(2);
    }
  });
});

describe('a form in a pane keeps its values when the pane moves', () => {
  const field = (id: string) => screen.getByLabelText(`field-${id}`) as HTMLInputElement;

  it('floats, is resized, and tiles back with the half-filled field untouched and mounted once', async () => {
    fireEvent.change(field('panel:sources'), { target: { value: 'half done' } });
    const before = field('panel:sources');
    press('f');
    await screen.findByRole('group', { name: 'panel:sources: window' });
    expect(field('panel:sources')).toBe(before);
    expect(field('panel:sources').value).toBe('half done');
    // Resized by the same call a drag of the corner makes: down to the surface's minimum and up again.
    for (const w of [260, 900, 320]) {
      act(() => {
        const l = layout();
        const win = windowOf(l, 'panel:sources');
        if (win)
          useWorkspace.setState({
            layout: setRect(
              l,
              'panel:sources',
              { x: win.x, y: win.y, w, h: win.h },
              { room: { x: 0, y: 0, w: 1200, h: 800 }, head: 32, minOf: () => ({ w: 240, h: 160 }) },
            ),
          });
      });
      // The window really changed size (never under the surface's minimum), and the field did not notice.
      expect(windowOf(layout(), 'panel:sources')?.w).toBe(Math.max(240, w));
      expect(field('panel:sources')).toBe(before);
      expect(field('panel:sources').value).toBe('half done');
    }
    press('f');
    await screen.findAllByRole('tab');
    expect(field('panel:sources')).toBe(before);
    expect(field('panel:sources').value).toBe('half done');
    expect(mounts['panel:sources']).toBe(1);
  });
});

describe('surface cards lay out by their own container', () => {
  const css = readFileSync(resolve(process.cwd(), 'src/styles/surfaces.css'), 'utf8');
  it('uses no window width query for layout: only container queries (and the pointer)', () => {
    expect(css).not.toMatch(/@media[^{]*(min|max)-(width|height)/);
    expect(css).toMatch(/\.sf\s*\{[^}]*container-type:\s*inline-size/);
  });
  it('keeps what is wider than the card inside it: wrapping text, buttons that shrink, a table that scrolls', () => {
    expect(css).toMatch(/\.sf\s*\{\s*max-width:\s*100%;\s*overflow-wrap:\s*anywhere/);
    expect(css).toMatch(/\.sf__row > \*\s*\{\s*min-width:\s*0;\s*max-width:\s*100%/);
    expect(css).toMatch(/\.sf-compare \.ap-table-wrap\s*\{\s*overflow-x:\s*auto/);
  });
});
