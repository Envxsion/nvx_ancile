/**
 * ST1c: a settings copy that fails to load is replaced by the last good one, never the defaults; a change made
 * while Core is away is kept across a reload and goes once, oldest first, when Core is back, and a conflict
 * with a newer value waits for a choice; the safe mode bisect draws a trial without touching what is stored
 * and finds a planted bad change in at most six answers.
 */
import { DEFAULT_PREFERENCES, prefLeaves } from '@nvx/contracts/prefs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});

import { safeCssTrial, safeMode } from '../src/app/userCss';
import { api } from '../src/lib/api';
import { useConnection } from '../src/lib/connection';
import { queryClient } from '../src/lib/query';
import { drawSafe, trialPrefs, useBisect } from '../src/safe/bisect';
import { setExtensionHost } from '../src/safe/extensions';
import { leaveSafeMode } from '../src/safe/leave';
import { useChangeLog } from '../src/settings/changeLog';
import { bad, DAMAGED_KEY, GOOD_KEY, PREFS_KEY, PREFS_VERSION } from '../src/settings/lastGood';
import { flushSettings, startSettingsSync } from '../src/settings/sync';
import { applyLeaf } from '../src/settings/undo';
import { usePrefs } from '../src/state/prefs';

const mocked = api as unknown as Record<'get' | 'post' | 'put', ReturnType<typeof vi.fn>>;
const doc = (rev = 1, values: Record<string, unknown> = {}) => ({
  scope: 'everywhere',
  rev,
  at: '2026-10-31T09:00:00.000Z',
  values,
});

const stored = (prefs: unknown, changedAt = 5, version = PREFS_VERSION) =>
  JSON.stringify({ state: { prefs, changedAt, cssConsent: false }, version });

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  mocked.get.mockReset().mockResolvedValue(doc(0));
  mocked.put.mockReset().mockResolvedValue({ doc: doc(1), changes: [] });
  usePrefs.setState({ prefs: DEFAULT_PREFERENCES, changedAt: 0 });
  useChangeLog.setState({ entries: [] });
  useConnection.setState({ status: 'online', failures: 0, since: null });
});
afterEach(() => {
  vi.useRealTimers();
  queryClient.clear();
  setExtensionHost(null);
});

describe('this browser: the last good copy', () => {
  const good = { ...DEFAULT_PREFERENCES, reading: { ...DEFAULT_PREFERENCES.reading, size: 17 } };

  it('sees a sound copy as sound, and a corrupt, newer or hand-broken one as bad', () => {
    expect(bad(null)).toBe(false);
    expect(bad(stored(good))).toBe(false);
    expect(bad('{"state":')).toBe(true);
    expect(bad(JSON.stringify({ hello: 1 }))).toBe(true);
    expect(bad(stored(good, 5, PREFS_VERSION + 1))).toBe(true);
    // An older copy is the store's migration to bring up, not damage.
    expect(bad(stored(good, 5, PREFS_VERSION - 1))).toBe(false);
    const broken = { ...good, reading: { ...good.reading, size: 'huge' } };
    expect(bad(stored(broken))).toBe(true);
    // A value the schema would quietly swap for its default is damage too.
    const swapped = { ...good, reading: { ...good.reading, size: 9999 } };
    expect(bad(stored(swapped))).toBe(true);
  });

  it('loads the last good copy when the live one is corrupt, and keeps the damaged text', async () => {
    localStorage.setItem(PREFS_KEY, stored(good, 7));
    await usePrefs.persist.rehydrate();
    expect(usePrefs.getState().prefs.reading.size).toBe(17);
    // A write keeps a good copy beside the live one.
    usePrefs.getState().set('reading', { size: 18 });
    expect(JSON.parse(localStorage.getItem(GOOD_KEY) ?? '{}').state.prefs.reading.size).toBe(18);
    // The live copy is damaged by hand.
    localStorage.setItem(PREFS_KEY, '{ not json');
    await usePrefs.persist.rehydrate();
    expect(usePrefs.getState().prefs.reading.size).toBe(18);
    expect(localStorage.getItem(DAMAGED_KEY)).toBe('{ not json');
    // It was put back, so the next load is clean.
    expect(bad(localStorage.getItem(PREFS_KEY))).toBe(false);
  });

  it('loads the last good copy when a value is not one its setting accepts', async () => {
    usePrefs.getState().set('reading', { size: 16 });
    const bad = JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}');
    bad.state.prefs.reading.size = 9999;
    localStorage.setItem(PREFS_KEY, JSON.stringify(bad));
    await usePrefs.persist.rehydrate();
    expect(usePrefs.getState().prefs.reading.size).toBe(16);
  });
});

describe('a change made while Core is away', () => {
  it('is kept as queued, survives a reload, and goes once, oldest first, when Core is back', async () => {
    vi.useFakeTimers();
    const stop = startSettingsSync();
    await vi.advanceTimersByTimeAsync(100);
    useConnection.setState({ status: 'offline' });
    mocked.put.mockClear();
    usePrefs.getState().set('reading', { size: 17 }, { via: 'a' });
    usePrefs.getState().set('reading', { size: 18 }, { via: 'b' });
    expect(useChangeLog.getState().entries.every((e) => e.queued && !e.synced)).toBe(true);
    stop();

    // A reload in between: the log comes back from the browser.
    const saved = localStorage.getItem('nvx.ancile.setting-changes') ?? '';
    useChangeLog.setState({ entries: [] });
    localStorage.setItem('nvx.ancile.setting-changes', saved);
    await useChangeLog.persist.rehydrate();
    expect(useChangeLog.getState().entries).toHaveLength(2);

    const stop2 = startSettingsSync();
    await vi.advanceTimersByTimeAsync(100);
    expect(mocked.put).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(5000);
    useConnection.setState({ status: 'online' });
    await vi.advanceTimersByTimeAsync(2000);
    const sent = mocked.put.mock.calls
      .filter((c) => c[0] === '/settings/everywhere')
      .flatMap((c) => (c[1] as { changes: { to: unknown; queued?: boolean }[] }).changes);
    expect(sent.map((c) => c.to)).toEqual([17, 18]);
    expect(sent.every((c) => c.queued)).toBe(true);
    expect(useChangeLog.getState().entries.every((e) => e.synced)).toBe(true);

    // Sent again, Core would answer the same ids; nothing further is sent from here.
    mocked.put.mockClear();
    await flushSettings();
    expect(mocked.put.mock.calls.flatMap((c) => (c[1] as { changes: unknown[] }).changes)).toHaveLength(0);
    stop2();
  });

  it('goes at the next start when Core is there, not only at the next change', async () => {
    useConnection.setState({ status: 'offline' });
    usePrefs.getState().set('reading', { size: 19 });
    useConnection.setState({ status: 'online' });
    vi.useFakeTimers();
    mocked.get.mockResolvedValue(doc(3, { 'reading.size': 15.5 }));
    const stop = startSettingsSync();
    await vi.advanceTimersByTimeAsync(1000);
    const sent = mocked.put.mock.calls.flatMap((c) => (c[1] as { changes: { to: unknown }[] }).changes);
    expect(sent.map((c) => c.to)).toEqual([19]);
    // Core's older value did not win over the change waiting to go.
    expect(usePrefs.getState().prefs.reading.size).toBe(19);
    stop();
  });

  it('waits for a choice when Core says a newer value was set elsewhere, and keeps both', async () => {
    useConnection.setState({ status: 'offline' });
    usePrefs.getState().set('reading', { size: 17 });
    useConnection.setState({ status: 'online' });
    const id = useChangeLog.getState().entries[0]?.id ?? '';
    mocked.put.mockResolvedValue({
      doc: doc(2, { 'reading.size': 19 }),
      changes: [],
      conflicts: [
        {
          client_id: id,
          setting: 'reading.textSize',
          path: 'reading.size',
          mine: 17,
          theirs: 19,
          theirs_at: '2026-10-31T09:30:00.000Z',
          theirs_author: 'Laptop A',
        },
      ],
    });
    await flushSettings();
    const e = useChangeLog.getState().entries[0];
    expect(e?.synced).toBe(false);
    expect(e?.conflict).toMatchObject({ theirs: 19, author: 'Laptop A' });
    // Mine still stands on screen until the person chooses, and the entry is not sent again by itself.
    expect(usePrefs.getState().prefs.reading.size).toBe(17);
    mocked.put.mockClear();
    await flushSettings();
    expect(mocked.put).not.toHaveBeenCalled();
  });
});

describe('safe mode', () => {
  it('stays on for the tab after ?safe=1 and ends when left', async () => {
    expect(safeMode()).toBe(false);
    sessionStorage.setItem('nvx.ancile.safe', '1');
    expect(safeMode()).toBe(true);
    const assign = vi.fn();
    Object.defineProperty(window, 'location', {
      value: { ...window.location, assign, search: '' },
      configurable: true,
    });
    leaveSafeMode();
    // DR1: Core is told to start normally first (it may be away: the start page loads either way).
    await vi.waitFor(() => expect(assign).toHaveBeenCalledWith('/'));
    expect(sessionStorage.getItem('nvx.ancile.safe')).toBeNull();
  });

  /** Plant a bad change among many, and answer as a person would: broken only when the bad one is on. */
  it('finds a planted bad change in at most 6 steps, draws only, and restores everything', () => {
    const planted = 'accessibility.targets';
    // 30 settings changed since the last good start: pick leaves that are plain numbers and booleans.
    const base = prefLeaves(DEFAULT_PREFERENCES);
    const paths = Object.entries(base)
      .filter(([p, v]) => typeof v === 'boolean' && !p.startsWith('advanced.') && !p.startsWith('keyboard.'))
      .map(([p]) => p)
      .slice(0, 30);
    const bad = paths[17] as string;
    let next = DEFAULT_PREFERENCES;
    const entries = paths.map((p, i) => ({
      id: `c${i}`,
      at: new Date(Date.now() - (paths.length - i) * 1000).toISOString(),
      path: p,
      scope: 'everywhere' as const,
      from: base[p],
      to: !base[p],
      author: { kind: 'you' as const },
      via: 'settings',
      undoes: null,
      temporary: false,
      synced: true,
    }));
    for (const e of entries) next = applyOne(next, e.path, e.to);
    usePrefs.setState({ prefs: next });
    useChangeLog.setState({ entries: [...entries].reverse() });
    const before = JSON.stringify(usePrefs.getState().prefs);
    const logBefore = JSON.stringify(useChangeLog.getState().entries);
    void planted;

    const stop = drawSafe();
    useBisect.getState().start();
    let answers = 0;
    while (!useBisect.getState().run?.found && !useBisect.getState().run?.none) {
      const run = useBisect.getState().run;
      if (!run) throw new Error('the run ended');
      const drawn = trialPrefs(usePrefs.getState().prefs, useBisect.getState().held, new Set(run.trial));
      // "Broken" exactly when the bad change is on in what is drawn.
      const broken = JSON.stringify(prefLeaves(drawn)[bad]) === JSON.stringify(!base[bad]);
      useBisect.getState().answer(broken ? 'broken' : 'fine');
      answers++;
      expect(answers).toBeLessThanOrEqual(6);
    }
    expect(useBisect.getState().run?.found?.id).toBe(`set:${bad}`);
    expect(useBisect.getState().run?.steps).toBeLessThanOrEqual(6);

    useBisect.getState().stop();
    stop();
    expect(safeCssTrial()).toBe(false);
    // Nothing stored or logged moved.
    expect(JSON.stringify(usePrefs.getState().prefs)).toBe(before);
    expect(JSON.stringify(useChangeLog.getState().entries)).toBe(logBefore);
  });

  it('turns custom CSS and extensions on only when a step has them on', () => {
    const calls: unknown[] = [];
    setExtensionHost({
      list: () => [
        { id: 'a', name: 'Alpha' },
        { id: 'b', name: 'Beta' },
      ],
      setOff: (off) => calls.push(off === 'all' ? 'all' : [...off].sort()),
    });
    usePrefs.setState({
      prefs: { ...DEFAULT_PREFERENCES, advanced: { ...DEFAULT_PREFERENCES.advanced, css: 'a { }' } },
      cssConsent: true,
    });
    const stop = drawSafe();
    expect(calls.at(-1)).toBe('all');
    useBisect.getState().start();
    const run = useBisect.getState().run;
    // Suspects: the CSS, then the two extensions; the first half (CSS and Alpha) is on.
    expect(run?.all.map((s) => s.id)).toEqual(['css', 'ext:a', 'ext:b']);
    expect(safeCssTrial()).toBe(true);
    expect(calls.at(-1)).toEqual(['b']);
    useBisect.getState().stop();
    stop();
  });

  it('puts a found setting back the way it was, as a change by safe mode', () => {
    usePrefs.getState().set('reading', { size: 19 });
    applyLeaf('reading.size', 15.5, { via: 'safe mode', author: { kind: 'automatic', name: 'Safe mode' } });
    expect(usePrefs.getState().prefs.reading.size).toBe(15.5);
    expect(useChangeLog.getState().entries[0]).toMatchObject({
      via: 'safe mode',
      author: { kind: 'automatic', name: 'Safe mode' },
    });
  });
});

function applyOne(p: typeof DEFAULT_PREFERENCES, path: string, v: unknown): typeof DEFAULT_PREFERENCES {
  const [g, k] = path.split('.') as [keyof typeof DEFAULT_PREFERENCES, string];
  return { ...p, [g]: { ...(p[g] as object), [k]: v } } as typeof DEFAULT_PREFERENCES;
}
