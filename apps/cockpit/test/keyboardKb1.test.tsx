/**
 * KB1 (Free): Ctrl+1 to 9 open pinned items, Ctrl+Tab switches between recent places, F6 moves between the
 * parts of the window, A and D answer an approval (a critical one needs a held A), and a keymap can be a
 * preset, exported or imported without leaving two actions on one key. A browser that keeps Ctrl+Tab and
 * Ctrl+1 gets alternatives; an input method that is composing never triggers a key.
 */
import { QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const nav = vi.hoisted(() => ({ navigate: vi.fn(), path: '/t/thr_a' }));
vi.mock('@tanstack/react-router', () => ({
  useNavigate: () => nav.navigate,
  useRouterState: ({ select }: { select: (s: unknown) => unknown }) =>
    select({ location: { pathname: nav.path } }),
  Link: ({ children }: { children: ReactNode }) => <a href="#link">{children}</a>,
}));
vi.mock('../src/app/protected', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/app/protected')>();
  return { ...real, useVisibilityCheck: () => true };
});
vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return {
    ...real,
    api: {
      get: vi.fn().mockResolvedValue([]),
      post: vi.fn().mockResolvedValue({}),
      put: vi.fn(),
      patch: vi.fn(),
      del: vi.fn(),
    },
  };
});

import { checkKeyActions, KEY_ACTIONS, KEY_BINDINGS } from '@nvx/contracts';
import { ApprovalDialog } from '../src/approvals/ApprovalDialog';
import { HOLD_MS } from '../src/approvals/useHold';
import { KB1_BROWSER, keptBy, movedKeys } from '../src/keys/browser';
import { installKeys, onKeyDown, useBinding } from '../src/keys/dispatch';
import { exportKeymap, PRESETS, parseKeymap, presetOf, tidy, validKeys } from '../src/keys/keymaps';
import {
  focusRegion,
  nextRegion,
  pinnedPlaces,
  presentRegions,
  type RegionId,
  stillThere,
} from '../src/keys/nav';
import { placeOfPath, visited } from '../src/keys/places';
import {
  BINDINGS,
  effectiveBindings,
  findConflicts,
  keysFor,
  normalise,
  setBrowserSafe,
} from '../src/keys/registry';
import { Switcher } from '../src/keys/Switcher';
import { useSwitcher } from '../src/keys/switcherState';
import { api } from '../src/lib/api';
import { queryClient } from '../src/lib/query';
import type { PendingApproval } from '../src/lib/types';
import { useUi } from '../src/state/ui';

const post = vi.mocked(api.post);

const press = (
  init: KeyboardEventInit & { key: string },
  target: Element | Window | Document = document.body,
) => fireEvent.keyDown(target, init);

describe('the keys come from the action registry', () => {
  it('has a registry action for every KB1 key, with the same key, and nothing else is left over', () => {
    expect(checkKeyActions()).toEqual([]);
    for (const b of KEY_BINDINGS) {
      const def = BINDINGS.find((x) => x.id === b.binding);
      expect(def?.keys, b.binding).toBe(b.keys);
    }
    expect(KEY_ACTIONS.map((x) => x.id)).toContain('switch-recent');
  });

  it('has no two actions on one key, with or without the browser alternatives', () => {
    expect(findConflicts(effectiveBindings())).toEqual([]);
    setBrowserSafe(KB1_BROWSER);
    try {
      expect(findConflicts(effectiveBindings())).toEqual([]);
    } finally {
      setBrowserSafe({});
    }
  });
});

describe('where a browser keeps Ctrl+Tab and Ctrl+1', () => {
  afterEach(() => setBrowserSafe({}));

  it('moves the KB1 keys in every browser, and leaves the desktop app as it is', () => {
    expect(movedKeys(false, 'chrome')).toEqual(KB1_BROWSER);
    expect(movedKeys(false, 'firefox')['switcher.open']).toBe('alt+q');
    expect(movedKeys(true, 'opera')['zoom.in']).toBe('alt+=');
    expect(movedKeys(true, 'opera')['pinned.open1']).toBe('alt+shift+1');
    expect(movedKeys(true, 'desktop')).toEqual({});
    expect(movedKeys(false, 'desktop')).toEqual({});
  });

  it('puts the alternatives in force, and none sits on a key the browser keeps', () => {
    setBrowserSafe(movedKeys(false, 'chrome'));
    expect(keysFor('switcher.open')).toBe('alt+q');
    expect(keysFor('pinned.open3')).toBe('alt+shift+3');
    expect(keysFor('focus.next')).toBe('alt+shift+f');
    const kept = keptBy('chrome');
    const stuck = effectiveBindings().filter((b) => kept.has(normalise(b.keys).split(' ')[0] ?? ''));
    expect(stuck.map((b) => `${b.id}=${b.keys}`)).toEqual([]);
  });

  it('the desktop app keeps Ctrl+Tab, Ctrl+1 and F6', () => {
    expect(keysFor('switcher.open')).toBe('mod+tab');
    expect(keysFor('pinned.open1')).toBe('mod+1');
    expect(keysFor('focus.next')).toBe('f6');
  });
});

describe('a key does nothing while an input method is composing', () => {
  beforeEach(() => installKeysFor());
  let off: () => void = () => undefined;
  function installKeysFor() {
    off = installKeys();
  }
  afterEach(() => off());

  it('fires on a plain press, not during composition', () => {
    const fn = vi.fn();
    renderHook(() => useBinding('pinned.open1', fn));
    press({ key: '1', ctrlKey: true, isComposing: true });
    press({ key: '1', ctrlKey: true, keyCode: 229 });
    expect(fn).not.toHaveBeenCalled();
    press({ key: '1', ctrlKey: true });
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('does not fire a plain letter while composing either', () => {
    const fn = vi.fn();
    renderHook(() => useBinding('thread.quick', fn));
    onKeyDown(new KeyboardEvent('keydown', { key: 'n', isComposing: true }));
    expect(fn).not.toHaveBeenCalled();
  });
});

describe('pinned items, recent places and the parts of the window', () => {
  it('numbers pinned threads first, then pinned notebooks, leaving archived ones out', () => {
    const threads = [
      { id: 't1', pinned: true },
      { id: 't2' },
      { id: 't3', pinned: true, archived: true },
      { id: 't4', pinned: true },
    ];
    const notebooks = [{ id: 'n1', pinned: true }, { id: 'n2' }];
    expect(pinnedPlaces(threads, notebooks)).toEqual([
      { kind: 'thread', id: 't1' },
      { kind: 'thread', id: 't4' },
      { kind: 'notebook', id: 'n1' },
    ]);
  });

  it('reads a thread or notebook from the address', () => {
    expect(placeOfPath('/t/thr_1')).toEqual({ kind: 'thread', id: 'thr_1' });
    expect(placeOfPath('/n/nbk_1/flow')).toEqual({ kind: 'notebook', id: 'nbk_1' });
    expect(placeOfPath('/settings/look')).toBeNull();
  });

  it('keeps recent places most recent first, once each, and drops those that are gone', () => {
    let list = visited([], { kind: 'thread', id: 'a' });
    list = visited(list, { kind: 'thread', id: 'b' });
    list = visited(list, { kind: 'notebook', id: 'n' });
    list = visited(list, { kind: 'thread', id: 'a' });
    expect(list.map((p) => p.id)).toEqual(['a', 'n', 'b']);
    expect(stillThere(list, { threads: new Set(['a']), notebooks: new Set(['n']) }).map((p) => p.id)).toEqual(
      ['a', 'n'],
    );
    expect(
      visited(
        Array.from({ length: 30 }, (_, i) => ({ kind: 'thread' as const, id: `t${i}` })),
        list[0] ?? { kind: 'thread', id: 'x' },
      ).length,
    ).toBe(20);
  });

  it('goes round the regions in order, forwards and back, and starts at the first', () => {
    const all: RegionId[] = ['rail', 'main', 'drawer', 'status'];
    expect(nextRegion(all, 'rail', 1)).toBe('main');
    expect(nextRegion(all, 'status', 1)).toBe('rail');
    expect(nextRegion(all, 'rail', -1)).toBe('status');
    expect(nextRegion(all, null, 1)).toBe('rail');
    expect(nextRegion(all, null, -1)).toBe('status');
    // A closed drawer is not a stop.
    expect(nextRegion(['rail', 'main', 'status'], 'main', 1)).toBe('status');
    expect(nextRegion([], 'main', 1)).toBeNull();
  });

  it('moves real focus to a region and skips ones that are not on screen', () => {
    document.body.innerHTML = `
      <nav class="rail" aria-label="Notebooks and threads"><a href="#x">One</a></nav>
      <main id="main" tabindex="-1"><button type="button">Hello</button></main>
      <aside class="drawer" data-open="false" aria-label="Context panel"></aside>
      <footer class="statusbar"></footer>`;
    const box = { width: 100, height: 40 } as DOMRect;
    const spy = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(box);
    try {
      // The closed drawer says so (data-open=false) and is not a stop.
      expect(presentRegions()).toEqual(['rail', 'main', 'status']);
      expect(focusRegion('rail')?.className).toBe('rail');
      expect(document.activeElement?.className).toBe('rail');
      expect(focusRegion('main')?.id).toBe('main');
      expect(document.activeElement?.id).toBe('main');
    } finally {
      spy.mockRestore();
      document.body.innerHTML = '';
    }
  });
});

describe('the recent-items switcher', () => {
  const recent = [
    { kind: 'thread', id: 'thr_a' },
    { kind: 'thread', id: 'thr_b' },
    { kind: 'notebook', id: 'nbk_c' },
  ];
  const wrap = (ui: ReactNode) =>
    render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);

  beforeEach(() => {
    nav.navigate.mockClear();
    nav.path = '/t/thr_a';
    localStorage.setItem('nvx.ancile.recent-places', JSON.stringify(recent));
    useSwitcher.getState().close();
  });
  afterEach(() => {
    useSwitcher.getState().close();
    localStorage.clear();
    queryClient.clear();
  });

  it('opens on the place before this one, goes on with Tab and back with Shift+Tab, and chooses when Ctrl is let go', async () => {
    wrap(<Switcher />);
    act(() => useSwitcher.getState().start('mod'));
    await screen.findByRole('listbox', { name: 'Recent places' });
    const options = () => screen.getAllByRole('option');
    expect(options()).toHaveLength(3);
    // Where you are is first; the key lands on the one before.
    expect(options()[1]?.getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(window, { key: 'Tab', ctrlKey: true });
    expect(options()[2]?.getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(window, { key: 'Tab', ctrlKey: true, shiftKey: true });
    fireEvent.keyDown(window, { key: 'Tab', ctrlKey: true, shiftKey: true });
    expect(options()[0]?.getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(window, { key: 'Tab', ctrlKey: true });
    expect(options()[1]?.getAttribute('aria-selected')).toBe('true');
    // Letting go of Ctrl chooses it.
    fireEvent.keyUp(window, { key: 'Control' });
    await waitFor(() =>
      expect(nav.navigate).toHaveBeenCalledWith({ to: '/t/$threadId', params: { threadId: 'thr_b' } }),
    );
    expect(useSwitcher.getState().open).toBe(false);
  });

  it('Escape leaves without going anywhere', async () => {
    wrap(<Switcher />);
    act(() => useSwitcher.getState().start('mod'));
    await screen.findByRole('listbox', { name: 'Recent places' });
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(useSwitcher.getState().open).toBe(false);
    fireEvent.keyUp(window, { key: 'Control' });
    expect(nav.navigate).not.toHaveBeenCalled();
  });

  it('a tap that is over before it draws still switches to the place before', async () => {
    // The key is down and up again before the switcher's code has arrived.
    act(() => {
      useSwitcher.getState().start('mod');
      fireEvent.keyUp(window, { key: 'Control' });
    });
    wrap(<Switcher />);
    await waitFor(() =>
      expect(nav.navigate).toHaveBeenCalledWith({ to: '/t/$threadId', params: { threadId: 'thr_b' } }),
    );
  });

  it('opens a notebook with a click, and goes round with Alt+Q in a browser', async () => {
    wrap(<Switcher />);
    act(() => useSwitcher.getState().start('alt'));
    await screen.findByRole('listbox', { name: 'Recent places' });
    fireEvent.keyDown(window, { key: 'q', altKey: true });
    expect(screen.getAllByRole('option')[2]?.getAttribute('aria-selected')).toBe('true');
    fireEvent.click(screen.getAllByRole('option')[2] as HTMLElement);
    expect(nav.navigate).toHaveBeenCalledWith({ to: '/n/$notebookId', params: { notebookId: 'nbk_c' } });
  });

  it('does not react to keys while an input method is composing', async () => {
    wrap(<Switcher />);
    act(() => useSwitcher.getState().start('mod'));
    await screen.findByRole('listbox', { name: 'Recent places' });
    fireEvent.keyDown(window, { key: 'Tab', ctrlKey: true, isComposing: true });
    expect(screen.getAllByRole('option')[1]?.getAttribute('aria-selected')).toBe('true');
  });

  it('draws nothing until it is opened', () => {
    wrap(<Switcher />);
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('A and D on an approval', () => {
  const approval = (tier: 'gated' | 'critical' = 'gated'): PendingApproval => ({
    id: 'apr_1',
    runId: 'run_1',
    threadId: 'thr_1',
    tool: 'fs_write',
    action: 'fs.write',
    resource: 'fs:/workspace/a.md',
    tier,
    argsPreview: 'path: a.md',
    suggestions: ['fs:/workspace/a.md'],
    reason: 'The agent wants to write a file.',
  });
  const wrap = (ui: ReactNode) =>
    render(<QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>);
  let off: () => void = () => undefined;

  beforeEach(() => {
    post.mockClear();
    off = installKeys();
    queryClient.clear();
    useUi.setState({ approvalOpen: true, approvalFocus: 'apr_1', demo: false });
  });
  afterEach(() => {
    off();
    vi.useRealTimers();
  });

  it('A takes the same path as a click on Approve once', async () => {
    const first = wrap(<ApprovalDialog approval={approval()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Approve once' }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    const click = post.mock.calls[0];
    // The card closes after an answer: ask again, and answer with the key.
    first.unmount();
    post.mockClear();
    useUi.setState({ approvalOpen: true, approvalFocus: 'apr_1' });
    wrap(<ApprovalDialog approval={approval()} />);
    press({ key: 'a' });
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post.mock.calls[0]).toEqual(click);
    expect(click).toEqual(['/approvals/apr_1', { decision: 'approve', scope: 'once' }]);
  });

  it('D takes the same path as a click on Decline', async () => {
    const first = wrap(<ApprovalDialog approval={approval()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Decline' }));
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    const click = post.mock.calls[0];
    first.unmount();
    post.mockClear();
    useUi.setState({ approvalOpen: true, approvalFocus: 'apr_1' });
    wrap(<ApprovalDialog approval={approval()} />);
    press({ key: 'd' });
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post.mock.calls[0]).toEqual(click);
    expect(click).toEqual(['/approvals/apr_1', { decision: 'deny', scope: 'once' }]);
  });

  it('answers only once, whatever Remember says, so a key never makes a standing permission', async () => {
    wrap(<ApprovalDialog approval={approval()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Remember this' }));
    fireEvent.click(screen.getByRole('radio', { name: /Always/ }));
    press({ key: 'a' });
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post.mock.calls[0]?.[1]).toEqual({ decision: 'approve', scope: 'once' });
  });

  it('does nothing while typing in a box, or while composing', () => {
    wrap(<ApprovalDialog approval={approval()} />);
    const box = document.createElement('input');
    document.body.appendChild(box);
    box.focus();
    press({ key: 'a' }, box);
    press({ key: 'a', isComposing: true });
    press({ key: 'd', keyCode: 229 });
    expect(post).not.toHaveBeenCalled();
    box.remove();
  });

  it('a critical request needs A held for a second, and a tap does nothing', async () => {
    vi.useFakeTimers();
    wrap(<ApprovalDialog approval={approval('critical')} />);
    // A tap: down and up at once.
    press({ key: 'a' });
    fireEvent.keyUp(window, { key: 'a' });
    await act(async () => void vi.advanceTimersByTime(HOLD_MS + 200));
    expect(post).not.toHaveBeenCalled();
    // Held for half the time, then let go.
    press({ key: 'a' });
    await act(async () => void vi.advanceTimersByTime(HOLD_MS / 2));
    expect(screen.getByRole('button', { name: 'Keep holding A' })).toBeTruthy();
    fireEvent.keyUp(window, { key: 'a' });
    await act(async () => void vi.advanceTimersByTime(HOLD_MS));
    expect(post).not.toHaveBeenCalled();
    // Held for the whole time: it answers, once, the way a click does.
    press({ key: 'a' });
    await act(async () => void vi.advanceTimersByTime(HOLD_MS + 100));
    expect(post).toHaveBeenCalledTimes(1);
    expect(post).toHaveBeenCalledWith('/approvals/apr_1', { decision: 'approve', scope: 'once' });
  });

  it('D declines a critical request at once', async () => {
    wrap(<ApprovalDialog approval={approval('critical')} />);
    press({ key: 'd' });
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    expect(post.mock.calls[0]).toEqual(['/approvals/apr_1', { decision: 'deny', scope: 'once' }]);
  });

  it('losing the window cancels a hold', async () => {
    vi.useFakeTimers();
    wrap(<ApprovalDialog approval={approval('critical')} />);
    press({ key: 'a' });
    await act(async () => void vi.advanceTimersByTime(HOLD_MS / 2));
    fireEvent.blur(window);
    await act(async () => void vi.advanceTimersByTime(HOLD_MS));
    expect(post).not.toHaveBeenCalled();
  });
});

describe('keymaps', () => {
  it('every preset names real shortcuts and leaves no two actions on one key', () => {
    for (const p of PRESETS) {
      for (const [id, keys] of Object.entries(p.overrides)) {
        expect(
          BINDINGS.some((b) => b.id === id),
          `${p.id}: ${id}`,
        ).toBe(true);
        expect(validKeys(keys), `${p.id}: ${keys}`).toBe(true);
      }
      const effective = BINDINGS.map((b) => ({ ...b, keys: p.overrides[b.id] ?? b.keys }));
      expect(findConflicts(effective), p.id).toEqual([]);
    }
    expect(PRESETS.map((p) => p.name)).toEqual(['Default', 'Vim-style', 'Mac-style']);
  });

  it('knows which preset a set of keys is, and when it is your own', () => {
    expect(presetOf({})?.id).toBe('default');
    expect(presetOf(PRESETS[1]?.overrides ?? {})?.id).toBe('vim');
    expect(presetOf({ 'rail.toggle': 'alt+mod+s', 'drawer.toggle': 'mod+alt+i' })?.id).toBe('mac');
    expect(presetOf({ 'rail.toggle': 'mod+alt+x' })).toBeNull();
    // Repeating a default changes nothing.
    expect(tidy({ 'palette.open': 'mod+k' })).toEqual({});
  });

  it('exports only what differs, and reads it back the same', () => {
    const mine = { 'question.next': 'j', 'question.prev': 'k', 'palette.open': 'mod+k' };
    const text = exportKeymap(mine, 'Mine');
    const file = JSON.parse(text);
    expect(file).toMatchObject({ format: 'nvx-ancile-keymap', version: 1, name: 'Mine' });
    expect(file.bindings).toEqual({ 'question.next': 'j', 'question.prev': 'k' });
    const back = parseKeymap(text);
    expect(back).toMatchObject({
      ok: true,
      name: 'Mine',
      overrides: { 'question.next': 'j', 'question.prev': 'k' },
    });
  });

  it('refuses a file that would put two actions on one key, naming them', () => {
    const r = parseKeymap(
      JSON.stringify({ format: 'nvx-ancile-keymap', version: 1, bindings: { 'question.next': 'mod+k' } }),
    );
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.problems[0]).toContain('would both use Ctrl+K');
    // Two imported keys that clash with each other.
    const both = parseKeymap(
      JSON.stringify({
        format: 'nvx-ancile-keymap',
        version: 1,
        bindings: { 'question.next': 'x', 'question.prev': 'x' },
      }),
    );
    expect(both.ok).toBe(false);
  });

  it('refuses what is not a keymap, keys that cannot be read, and a newer version', () => {
    expect(parseKeymap('not json').ok).toBe(false);
    expect(parseKeymap('{"hello":1}').ok).toBe(false);
    expect(parseKeymap('{"format":"nvx-ancile-keymap","version":2,"bindings":{}}').ok).toBe(false);
    const bad = parseKeymap(
      '{"format":"nvx-ancile-keymap","version":1,"bindings":{"question.next":"ctrl+++"}}',
    );
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.problems[0]).toContain('cannot be read');
    expect(
      parseKeymap(
        `{"format":"nvx-ancile-keymap","version":1,"bindings":{"question.next":"j"}}${' '.repeat(100_001)}`,
      ).ok,
    ).toBe(false);
  });

  it('leaves out shortcuts this version does not have, and says so', () => {
    const r = parseKeymap(
      JSON.stringify({
        format: 'nvx-ancile-keymap',
        version: 1,
        bindings: { 'question.next': 'j', 'future.thing': 'mod+9' },
      }),
    );
    expect(r).toMatchObject({ ok: true, overrides: { 'question.next': 'j' } });
    if (r.ok) expect(r.notes[0]).toContain('future.thing');
  });

  it('reads two chords in a row, and refuses three', () => {
    expect(validKeys('g n')).toBe(true);
    expect(validKeys('mod+shift+o')).toBe(true);
    expect(validKeys('f12')).toBe(true);
    expect(validKeys('g n x')).toBe(false);
    expect(validKeys('super+x')).toBe(false);
  });
});
