/**
 * ST1a: every change to a setting is recorded with who made it and from where, can be undone from every
 * surface, goes to Core in one place and never takes a waiting change of this window's away.
 */
import { DEFAULT_PREFERENCES } from '@nvx/contracts/prefs';
import { REGISTRY, type SettingEntry } from '@nvx/contracts/settings-registry';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});

import { api } from '../src/lib/api';
import { useConnection } from '../src/lib/connection';
import { queryClient } from '../src/lib/query';
import { readEntry, writeEntry } from '../src/routes/settings/bind';
import { noteChange, silently, useChangeLog, withAuthor } from '../src/settings/changeLog';
import { adoptDoc, flushSettings, startSettingsSync } from '../src/settings/sync';
import { undoChange } from '../src/settings/undo';
import { routeOf } from '../src/state/notify';
import { usePrefs } from '../src/state/prefs';
import { useUi } from '../src/state/ui';

const mocked = api as unknown as Record<'get' | 'post' | 'put', ReturnType<typeof vi.fn>>;
const BUILT = ['look', 'reading', 'accessibility', 'notifications'];
const rows = REGISTRY.filter((e) => BUILT.includes(e.group) && (e.pref || e.local) && e.tier === 'free');

const doc = (rev = 1, values: Record<string, unknown> = {}) => ({
  scope: 'everywhere',
  rev,
  at: '2026-10-27T09:00:00.000Z',
  values,
});

beforeEach(() => {
  mocked.get.mockReset().mockResolvedValue(doc(0));
  mocked.put.mockReset().mockResolvedValue({ doc: doc(1), changes: [] });
  mocked.post.mockReset();
  usePrefs.setState({ prefs: DEFAULT_PREFERENCES, changedAt: 0 });
  useChangeLog.setState({ entries: [] });
  useConnection.setState({ status: 'online', failures: 0, since: null });
  useUi.setState({ railOpen: true, drawerOpen: true, focusMode: false });
});
afterEach(() => {
  vi.useRealTimers();
  queryClient.clear();
});

/** A value that is not the default and that the schema accepts. */
function other(e: SettingEntry): unknown {
  const c = e.control;
  if (c.kind === 'choice')
    return c.options.find((o) => JSON.stringify(o.value) !== JSON.stringify(e.default))?.value;
  if (c.kind === 'toggle') return !(e.pref ? e.default : readEntry(e));
  if (c.kind === 'range') return e.default === c.min ? c.max : c.min;
  if (e.id === 'reading.snippets') return [{ trigger: ';t', text: 'x' }];
  if (e.id === 'accessibility.shortcuts') return { 'palette.open': 'mod+k' };
  if (e.id === 'look.customCss') return 'a { }';
  // ST1e: the schedule, the two themes and a place are each one object.
  if (e.id === 'look.schedule') return { by: 'times', from: 360, to: 1200 };
  if (e.id === 'look.themes') return { day: 'ivory-silk', night: 'maroon-silk' };
  if (e.id === 'look.location') return { lat: 35.68, lon: 139.69, name: 'Tokyo, Japan' };
  // NT2: Do not disturb is a switch, a timer or hours; a timer is another value.
  if (e.id === 'notifications.dnd')
    return { on: false, until: '2030-01-01T00:00:00.000Z', schedule: null, skip: null };
  // K2a: a Keystone trigger word.
  if (e.id === 'accessibility.keystoneTriggers') return { tt: 'thread:thr_1' };
  // K4a: a command Keystone asks more of.
  if (e.id === 'accessibility.keystoneFriction') return { archive: 'hold' };
  throw new Error(`no other value for ${e.id}`);
}

describe('the change log', () => {
  it('records a change with its author and surface, and a drag is one change', () => {
    usePrefs.getState().set('appearance', { zoom: 1.1 }, { via: 'keys' });
    usePrefs.getState().set('appearance', { zoom: 1.2 }, { via: 'keys' });
    usePrefs.getState().set('appearance', { zoom: 1.3 }, { via: 'keys' });
    const [only, ...rest] = useChangeLog.getState().entries;
    expect(rest).toEqual([]);
    expect(only).toMatchObject({
      path: 'appearance.zoom',
      from: 1,
      to: 1.3,
      via: 'keys',
      scope: 'device',
      author: { kind: 'you' },
      synced: false,
    });
  });

  it('records nothing when a change ends where it began', () => {
    usePrefs.getState().set('reading', { size: 17 });
    usePrefs.getState().set('reading', { size: DEFAULT_PREFERENCES.reading.size });
    expect(useChangeLog.getState().entries).toEqual([]);
  });

  it('records an agent as itself, and keeps what a copy from Core changes out of the log', () => {
    withAuthor({ kind: 'agent', name: 'Inbox tidy', run: '4f2c' }, 'api', () =>
      usePrefs.getState().set('notifications', { sound: true }),
    );
    expect(useChangeLog.getState().entries[0]).toMatchObject({
      author: { kind: 'agent', name: 'Inbox tidy', run: '4f2c' },
      via: 'api',
    });
    const before = usePrefs.getState().prefs;
    silently(() => noteChange(before, { ...before, reading: { ...before.reading, size: 19 } }));
    noteChange(before, before);
    expect(useChangeLog.getState().entries).toHaveLength(1);
  });
});

describe('undo, for every setting of the four built groups, from every surface', () => {
  const surfaces = ['settings', 'palette', 'keys', 'titlebar', 'chip'] as const;
  const authors = [
    { kind: 'you' },
    { kind: 'agent', name: 'Inbox tidy', run: '4f2c' },
    { kind: 'extension', name: 'Footnote tools' },
    { kind: 'automatic', name: 'Battery saver', until: 'until you plug in' },
    { kind: 'device', name: 'Laptop A' },
  ] as const;

  it('covers every free row that holds a value', () => {
    expect(rows.length).toBeGreaterThan(50);
  });

  it('puts every setting back to what it was, whoever changed it and wherever from', async () => {
    const stop = startSettingsSync();
    try {
      for (const e of rows) {
        for (const [i, via] of surfaces.entries()) {
          const author = authors[i % authors.length] as (typeof authors)[number];
          const was = structuredClone(readEntry(e));
          useChangeLog.setState({ entries: [] });
          writeEntry(e, other(e), { via, author });
          const made = useChangeLog.getState().entries.find((x) => x.path === (e.pref ?? e.local));
          expect(made, `${e.id} from ${via}`).toBeDefined();
          expect(made).toMatchObject({ via, author });
          expect(
            await undoChange({ id: made?.id as string, path: made?.path as string, from: made?.from }),
          ).toBe(true);
          expect(readEntry(e), `${e.id} from ${via} by ${author.kind}`).toEqual(was);
          // The undo is a change in the list of its own, naming the one it undid.
          const undo = useChangeLog.getState().entries.find((x) => x.undoes === made?.id);
          expect(undo, `${e.id} has an undo in the list`).toBeDefined();
        }
      }
    } finally {
      stop();
    }
  });
});

describe('sending changes to Core', () => {
  it('sends what follows you to the everywhere document and what belongs here to this device, once', async () => {
    vi.useFakeTimers();
    const stop = startSettingsSync();
    await vi.advanceTimersByTimeAsync(100);
    mocked.put.mockClear();
    usePrefs.getState().set('reading', { size: 17 });
    usePrefs.getState().set('appearance', { zoom: 1.2 });
    await vi.advanceTimersByTimeAsync(900);
    const calls = mocked.put.mock.calls.map((c) => c[0] as string);
    expect(calls.filter((u) => u === '/settings/everywhere')).toHaveLength(1);
    expect(calls.filter((u) => u.startsWith('/settings/device'))).toHaveLength(1);
    const everywhere = mocked.put.mock.calls.find((c) => c[0] === '/settings/everywhere')?.[1] as {
      values: Record<string, unknown>;
      changes: { path: string }[];
    };
    expect(everywhere.changes.map((c) => c.path)).toEqual(['reading.size']);
    expect(everywhere.values['reading.size']).toBe(17);
    expect(everywhere.values).not.toHaveProperty('appearance.zoom');
    expect(useChangeLog.getState().entries.every((e) => e.synced)).toBe(true);
    stop();
  });

  it('holds changes while Core is away and sends them when it is back', async () => {
    vi.useFakeTimers();
    const stop = startSettingsSync();
    await vi.advanceTimersByTimeAsync(100);
    useConnection.setState({ status: 'offline' });
    mocked.put.mockClear();
    usePrefs.getState().set('reading', { size: 18 });
    await vi.advanceTimersByTimeAsync(2000);
    expect(mocked.put).not.toHaveBeenCalled();
    expect(useChangeLog.getState().entries[0]).toMatchObject({ synced: false });
    useConnection.setState({ status: 'online' });
    await vi.advanceTimersByTimeAsync(100);
    expect(mocked.put).toHaveBeenCalled();
    expect(useChangeLog.getState().entries[0]).toMatchObject({ synced: true });
    stop();
  });

  it('takes in a newer copy but never over a change of this window that Core has not got', () => {
    usePrefs.getState().set('reading', { size: 17 });
    adoptDoc(doc(4, { 'reading.size': 14, 'reading.codeSize': 15, 'notifications.sound': true }));
    const p = usePrefs.getState().prefs;
    expect(p.reading.size).toBe(17);
    expect(p.reading.codeSize).toBe(15);
    expect(p.notifications.sound).toBe(true);
  });

  it('does nothing when Core refuses, and keeps the change for next time', async () => {
    mocked.put.mockRejectedValue(new Error('down'));
    usePrefs.getState().set('reading', { size: 16 });
    await flushSettings();
    expect(useChangeLog.getState().entries[0]).toMatchObject({ synced: false });
  });
});

describe('Do not disturb', () => {
  it('lets only an approval pop up, and keeps everything else for the centre', () => {
    usePrefs.getState().set('notifications', { dnd: true });
    expect(routeOf({ category: 'approvals' })).toBe('toast');
    expect(routeOf({ category: 'runs' })).toBe('centre');
    expect(routeOf({ category: 'health' })).toBe('centre');
    usePrefs.getState().set('notifications', { dnd: false });
    expect(routeOf({ category: 'runs' })).toBe('toast');
  });
});
