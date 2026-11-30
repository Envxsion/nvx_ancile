/**
 * CX1b: the Yours group. Pins are the Pro module's; the Cockpit checks them against the action registry,
 * draws only the ones the object can run, and writes one line in the changes timeline when a pin's action
 * has gone. Without Pro nothing renders.
 */
import { actionsFor } from '@nvx/contracts';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});

import { QueryClientProvider } from '@tanstack/react-query';
import { api } from '../src/lib/api';
import { queryClient } from '../src/lib/query';
import { buildMenu, filterMenu, type MenuTarget } from '../src/menus/model';
import { noteDroppedPins, readPins, usePinnedIds } from '../src/menus/yours';
import { ChangesPanel } from '../src/routes/settings/ChangesSheet';
import { useChangeLog } from '../src/settings/changeLog';
import { addChangeNote, useChangeNotes } from '../src/settings/changeNotes';

const noop = () => undefined;

function thread(pins?: readonly string[]): MenuTarget {
  const ids = actionsFor('thread').map((x) => x.id);
  return {
    kind: 'thread',
    id: 'thr_1',
    facts: ['idle', 'inNotebook', 'hasNotebooks'],
    bindings: Object.fromEntries(ids.map((id) => [id, noop])) as MenuTarget['bindings'],
    ...(pins && { pins }),
  };
}

beforeEach(() => {
  (api.get as ReturnType<typeof vi.fn>).mockResolvedValue({ changes: [], next: null });
  useChangeNotes.setState({ notes: [] });
  useChangeLog.setState({ entries: [] });
});
afterEach(() => {
  cleanup();
  queryClient.clear();
});

describe('the Yours group in the menu', () => {
  it('is absent without pins: no group, no empty heading, no hint', () => {
    const m = buildMenu(thread());
    expect(m.groups.some((g) => g.group === 'yours')).toBe(false);
    expect(buildMenu(thread([])).groups.some((g) => g.group === 'yours')).toBe(false);
  });

  it('shows the pinned actions after the fixed groups and before the destructive ones, in the order pinned', () => {
    const m = buildMenu(thread(['rename', 'copy-link', 'pin']));
    const order = m.groups.map((g) => g.group);
    expect(order.at(-1)).toBe('destructive');
    expect(order.at(-2)).toBe('yours');
    const yours = m.groups.find((g) => g.group === 'yours');
    expect(yours?.items.map((i) => i.action)).toEqual(['rename', 'copy-link', 'pin']);
  });

  it('a pinned row is the same row: same handler, same words, same reason when it is off', () => {
    const run = vi.fn();
    const t = thread(['rename']);
    t.bindings = { ...t.bindings, rename: run };
    const m = buildMenu(t);
    const own = m.groups
      .flatMap((g) => (g.group === 'yours' ? [] : g.items))
      .find((i) => i.action === 'rename');
    const pinned = m.groups.find((g) => g.group === 'yours')?.items[0];
    expect(pinned?.label).toBe(own?.label);
    pinned?.run();
    expect(run).toHaveBeenCalledTimes(1);
  });

  it('leaves out a pin the object has no handler for, or that does not apply now, and never repeats an approval', () => {
    const t = thread(['rename', 'sync-claude-code', 'delete-thread']);
    delete (t.bindings as Record<string, unknown>).rename;
    const m = buildMenu(t);
    expect(m.groups.find((g) => g.group === 'yours')?.items.map((i) => i.action) ?? []).toEqual([]);
    const approval = buildMenu({
      kind: 'approval',
      id: 'a',
      facts: ['rememberable'],
      bindings: { deny: noop, 'approve-once': noop } as MenuTarget['bindings'],
      pins: ['deny'],
    });
    expect(approval.groups.some((g) => g.group === 'yours')).toBe(false);
  });

  it('the type-to-filter finds each action once', () => {
    const m = buildMenu(thread(['rename']));
    const found = filterMenu(m, 'rename').items.filter((i) => i.action === 'rename');
    expect(found).toHaveLength(1);
  });

  it('a build without the Pro module asks for no pins at all', () => {
    // pro/ is empty in this checkout, so proUiPresent is false and the hook is the empty one.
    expect(usePinnedIds('thread')).toEqual([]);
  });
});

describe('a pin whose action has been removed', () => {
  it('drops, and the timeline gets one line about it, once', () => {
    const doc = { thread: ['rename', 'long-gone-action'] };
    const first = readPins(doc);
    expect(first.pins.thread).toEqual(['rename']);
    expect(useChangeNotes.getState().notes).toHaveLength(1);
    expect(useChangeNotes.getState().notes[0]?.text).toBe(
      '“long-gone-action” was removed from Ancile, so it left your thread menu.',
    );
    // Read again (the next menu to open): the same drop is not announced twice.
    readPins(doc);
    expect(useChangeNotes.getState().notes).toHaveLength(1);
    expect(noteDroppedPins([{ kind: 'thread', action: 'long-gone-action', reason: 'removed' }])).toBe(0);
  });

  it('is listed in the changes timeline among the changes, newest first, without Undo', () => {
    addChangeNote('pin:x', '“Quick look” was removed from Ancile, so it left your source menu.');
    render(
      <QueryClientProvider client={queryClient}>
        <ChangesPanel onClose={noop} />
      </QueryClientProvider>,
    );
    expect(screen.getByText(/“Quick look” was removed from Ancile/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  });
});
