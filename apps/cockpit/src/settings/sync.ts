/**
 * ------------------------------------------------------------------
 *  Title    |  Settings sync
 *  Ref      |  ST1 §5.8, §9 (spec ST1)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Keep Core's copy of your settings, and the history of
 *           |  every change, in step with this window: changes go to
 *           |  Core 800 ms after the last one, and what another
 *           |  window, a device or an agent changed comes back.
 *  How      |  usePrefs calls the hook set here after every change.
 *           |  flushSettings sends the changes Core has not got yet:
 *           |  PUT /settings/everywhere for what follows you, and
 *           |  PUT /settings/device for what belongs to this
 *           |  computer (kept there only as history). A
 *           |  `setting.changed` event, a start and Core coming back
 *           |  each read the document again and take in what is new,
 *           |  never over a change of ours that Core has not got.
 *  Note     |  Small on purpose: this file is in the first download.
 *           |  While Core is away nothing is sent; the changes wait in
 *           |  the log (changeLog.ts, kept across a reload) and go,
 *           |  oldest first, when it is back or when the window next
 *           |  starts with Core there. Core answers a change that met
 *           |  a newer value set elsewhere with a conflict; it stays
 *           |  in the log with both values until the person chooses
 *           |  (safe/SettingsCards.tsx, ST1c).
 * ------------------------------------------------------------------
 */

import { isDevicePref, NEVER_SENT, Preferences, prefLeaves, withPrefLeaf } from '@nvx/contracts/prefs';
import type { PutSettingsResult, SettingsDocument } from '@nvx/contracts/settings-changes';
import { API_BASE, api } from '../lib/api';
import { useConnection } from '../lib/connection';
import { queryClient } from '../lib/query';
import { setPrefsSync, usePrefs } from '../state/prefs';
import { useUi } from '../state/ui';
import { type LocalChange, noteLocal, useChangeLog } from './changeLog';
import { safeLight } from './safeLoader';
import { UI_LEAVES, uiLeafValues } from './uiLeaves';

const DEVICE_KEY = 'nvx.ancile.device-id';
const FLUSH_MS = 800;

/** This computer's name for the history: made once, kept in this browser. */
export function deviceId(): string {
  try {
    const have = localStorage.getItem(DEVICE_KEY);
    if (have) return have;
    const id = `d${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(DEVICE_KEY, id);
    return id;
  } catch {
    return 'default';
  }
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const isDevicePath = (path: string) =>
  path.startsWith('ui.') || isDevicePref(...(path.split('.') as [string, string]));

/** The settings that live in the UI store, as leaves. */
const uiLeaves = uiLeafValues;

const rev: Record<'everywhere' | 'device', number | undefined> = { everywhere: undefined, device: undefined };
const known = new Set<string>();
let lastFetched = 0;

const neverSent = (path: string) => (NEVER_SENT as readonly string[]).includes(path);

function toInput(c: LocalChange) {
  // Custom CSS stays in this browser: Core is told that it changed, not what it changed to.
  const withheld = neverSent(c.path);
  return {
    client_id: c.id,
    at: c.at,
    path: c.path,
    ...(withheld ? {} : { from: c.from, to: c.to }),
    ...(c.queued ? { queued: true } : {}),
    author: c.author,
    via: c.via,
    undoes: c.undoes,
    temporary: c.temporary,
  };
}

function remember(res: PutSettingsResult): void {
  for (const c of res.changes) known.add(c.id);
  if (known.size > 400) for (const id of [...known].slice(0, 200)) known.delete(id);
}

let flushing = false;
let again = false;
let timer: ReturnType<typeof setTimeout> | undefined;

/** Send the changes Core has not got. Quiet on failure: they stay in the log and go next time. */
export async function flushSettings(): Promise<void> {
  if (useConnection.getState().status === 'offline') return;
  if (flushing) {
    again = true;
    return;
  }
  flushing = true;
  try {
    // Oldest first, so a setting changed twice while Core was away ends on the second change. A change that
    // met a newer value waits for the person's choice.
    const all = useChangeLog
      .getState()
      .entries.filter((e) => !e.synced && !e.conflict)
      .reverse();
    const prefs = usePrefs.getState().prefs;
    const leaves = { ...prefLeaves(prefs), ...uiLeaves() };
    for (const scope of ['everywhere', 'device'] as const) {
      const pending = all.filter((e) => e.scope === scope);
      if (!pending.length && scope === 'device') continue;
      if (!pending.length && rev.everywhere !== undefined) continue;
      const values = Object.fromEntries(
        Object.entries(leaves).filter(([p]) => isDevicePath(p) === (scope === 'device') && !neverSent(p)),
      );
      const url = scope === 'device' ? `/settings/device?device=${deviceId()}` : '/settings/everywhere';
      const res = await api.put<PutSettingsResult>(url, {
        values,
        changes: pending.map(toInput),
        ...(scope === 'device'
          ? { device: deviceId() }
          : rev.everywhere !== undefined
            ? { base_rev: rev.everywhere }
            : {}),
      });
      remember(res);
      rev[scope] = res.doc.rev;
      // A change Core did not apply (a newer value was set elsewhere) waits, with both values, for a choice.
      const asked = res.conflicts ?? [];
      for (const c of asked)
        useChangeLog
          .getState()
          .patch(c.client_id, { conflict: { theirs: c.theirs, at: c.theirs_at, author: c.theirs_author } });
      useChangeLog
        .getState()
        .markSynced(pending.filter((e) => !asked.some((c) => c.client_id === e.id)).map((e) => e.id));
    }
    void queryClient.invalidateQueries({ queryKey: ['settings', 'changes'] });
  } catch {
    // Core is away or refused: the changes wait in the log and go with the next one.
  } finally {
    flushing = false;
    if (again) {
      again = false;
      scheduleFlush();
    }
  }
}

export function scheduleFlush(delay = FLUSH_MS): void {
  clearTimeout(timer);
  timer = setTimeout(() => void flushSettings(), delay);
}

/** Take in a document read from Core: its values, except where a change of ours is still on its way. */
export function adoptDoc(doc: SettingsDocument): void {
  rev.everywhere = doc.rev;
  const waiting = new Set(
    useChangeLog
      .getState()
      .entries.filter((e) => !e.synced && e.scope === 'everywhere')
      .map((e) => e.path),
  );
  let next = usePrefs.getState().prefs;
  const now = leavesOf(next);
  for (const [path, value] of Object.entries(doc.values)) {
    if (waiting.has(path) || isDevicePath(path) || !(path in now) || same(now[path], value)) continue;
    next = withPrefLeaf(next, path, value);
  }
  if (next === usePrefs.getState().prefs) return;
  const parsed = Preferences.safeParse(next);
  if (!parsed.success) return;
  // Not a change of ours: set directly, so nothing is recorded or sent back.
  usePrefs.setState({
    prefs: parsed.data,
    changedAt: Math.max(usePrefs.getState().changedAt, Date.parse(doc.at) || 0),
  });
}

const leavesOf = (p: unknown) => prefLeaves(p);

/** Read the everywhere document and take it in. A first sync (nothing written through here yet) sends instead. */
export async function pullSettings(): Promise<void> {
  if (useConnection.getState().status === 'offline') return;
  const doc = await api.get<SettingsDocument>('/settings/everywhere');
  lastFetched = Date.now();
  if (doc.rev === 0) {
    // Core has only the copy it seeded from the old place: this window is the truth until it has written.
    rev.everywhere = 0;
    scheduleFlush(50);
    return;
  }
  adoptDoc(doc);
  void queryClient.invalidateQueries({ queryKey: ['settings'] });
  // Core used its last good copy (ST1 5.4): say so, once.
  const lost = doc.recovered;
  if (lost) void safeLight().then((m) => m.announceRecovery(Date.parse(lost.copy_at ?? ''), 'Core'));
  // A change kept across a reload (made while Core was away) goes now, not at the next change.
  if (useChangeLog.getState().entries.some((e) => !e.synced && !e.conflict)) scheduleFlush(50);
}

let pulling: ReturnType<typeof setTimeout> | undefined;

/**
 * A value Core holds (memory, models, privacy) changed: the Settings code that shows it reads it again.
 * That code (routes/settings/held.ts) sets this when it loads, so a window that never opened Settings
 * carries none of it.
 */
let heldListener: ((settingId: string) => void) | null = null;
export const listenForHeld = (fn: ((settingId: string) => void) | null): void => {
  heldListener = fn;
};

/** A `setting.changed` event: another window, a device, an agent or an undo. Ours are already known. */
export function onSettingChanged(e: { change_id: string; scope: string; setting?: string }): void {
  void queryClient.invalidateQueries({ queryKey: ['settings', 'changes'] });
  if (e.setting) heldListener?.(e.setting);
  if (known.has(e.change_id) || e.scope === 'device') return;
  clearTimeout(pulling);
  pulling = setTimeout(() => void pullSettings().catch(() => undefined), 250);
}

/**
 * Wire usePrefs to Core and keep it there. Returns a cleanup. Called once from the app's runtime
 * after startPrefs.
 */
export function startSettingsSync(): () => void {
  setPrefsSync({
    changed: () => scheduleFlush(),
    leaving: () => {
      const pending = useChangeLog.getState().entries.filter((e) => !e.synced && e.scope === 'everywhere');
      if (!pending.length) return;
      // The page is going: keepalive lets the request outlive it.
      void fetch(`${API_BASE}/settings/everywhere`, {
        method: 'PUT',
        keepalive: true,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          values: Object.fromEntries(
            Object.entries(prefLeaves(usePrefs.getState().prefs)).filter(([p]) => !isDevicePath(p)),
          ),
          changes: pending.map(toInput),
        }),
      }).catch(() => undefined);
    },
  });
  void pullSettings().catch(() => undefined);

  // The window's own settings live in the UI store (the layout toggles, the default model); they are settings too.
  const unUi = useUi.subscribe((s, prev) => {
    for (const [path, leaf] of Object.entries(UI_LEAVES)) {
      const now = leaf.get(s);
      const was = leaf.get(prev);
      if (now === was) continue;
      noteLocal(path, was, now);
      scheduleFlush();
    }
  });

  // Core is back: send what waited, and read what changed meanwhile.
  let was = useConnection.getState().status;
  const unConn = useConnection.subscribe((s) => {
    if (s.status === was) return;
    const back = was === 'offline' && s.status === 'online';
    was = s.status;
    if (back && Date.now() - lastFetched > 1000) {
      void flushSettings()
        .then(() => pullSettings())
        .catch(() => undefined);
    }
  });

  return () => {
    setPrefsSync(null);
    unUi();
    unConn();
    clearTimeout(timer);
    clearTimeout(pulling);
  };
}
