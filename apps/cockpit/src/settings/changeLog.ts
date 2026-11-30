/**
 * ------------------------------------------------------------------
 *  Title    |  Settings change log
 *  Ref      |  ST1 §5.2 (spec ST1)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every change to a setting is recorded here as it is
 *           |  made, whatever surface made it (Settings, the palette,
 *           |  a key, the title bar, a chip, an agent): who, from
 *           |  where, the old and the new value. Core keeps the long
 *           |  history; this is the window's own list, so the changes
 *           |  show and undo at once, and survive Core being away.
 *  How      |  usePrefs.set, reset and replace call noteChange with
 *           |  the preferences before and after; the leaves that
 *           |  differ become entries. A change to the same setting by
 *           |  the same author from the same surface within two
 *           |  seconds (a slider drag) is one entry, and one that
 *           |  ends where it began is no entry. `synced` says Core
 *           |  has it. withAuthor lets an agent, an extension or an
 *           |  automatic rule write as itself.
 *  Note     |  Small on purpose: this file is in the first download.
 *           |  It knows nothing of the registry. Entries hold values
 *           |  (a CSS body is a value), so they stay in this browser
 *           |  and Core's listing redacts content rows.
 * ------------------------------------------------------------------
 */

import { diffPrefs, isDevicePref } from '@nvx/contracts/prefs';
import type { ChangeAuthor } from '@nvx/contracts/settings-changes';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { useConnection } from '../lib/connection';

export interface LocalChange {
  /** Also the `client_id` Core stores it under. */
  id: string;
  at: string;
  /** The Preferences leaf. */
  path: string;
  scope: 'everywhere' | 'device';
  from: unknown;
  to: unknown;
  author: ChangeAuthor;
  via: string;
  /** The id of the change this one undid. */
  undoes: string | null;
  /** An automatic change that sits above your choice. */
  temporary: boolean;
  /** Core has it. */
  synced: boolean;
  /** Made while Core was away: it applies when Core is back, and checks for a newer value then (ST1 5.8). */
  queued?: boolean;
  /** Core did not apply it: a newer value was set elsewhere. Both are shown and the person chooses. */
  conflict?: { theirs: unknown; at: string; author: string };
}

export interface ChangeMeta {
  author?: ChangeAuthor;
  /** The surface: 'settings' (the default), 'palette', 'keys', 'titlebar', 'chip', 'drag', 'import', 'undo'. */
  via?: string;
  /** Do not record (an adopted copy from Core or another device). */
  silent?: boolean;
  undoes?: string;
  temporary?: boolean;
}

const COALESCE_MS = 2000;
const KEEP = 150;

interface LogState {
  entries: LocalChange[];
  add: (e: LocalChange) => void;
  patch: (id: string, p: Partial<LocalChange>) => void;
  markSynced: (ids: string[]) => void;
  clear: () => void;
}

export const useChangeLog = create<LogState>()(
  persist(
    (set) => ({
      entries: [],
      add: (e) => set((s) => ({ entries: [e, ...s.entries].slice(0, KEEP) })),
      patch: (id, p) => set((s) => ({ entries: s.entries.map((e) => (e.id === id ? { ...e, ...p } : e)) })),
      markSynced: (ids) =>
        set((s) => ({ entries: s.entries.map((e) => (ids.includes(e.id) ? { ...e, synced: true } : e)) })),
      clear: () => set({ entries: [] }),
    }),
    {
      name: 'nvx.ancile.setting-changes',
      version: 1,
      storage: createJSONStorage(() => localStorage),
      partialize: (s) => ({ entries: s.entries }),
    },
  ),
);

let ambient: { author: ChangeAuthor; via: string; undoes?: string } | null = null;
let quiet = 0;

/** Run `fn` and record nothing it changes (taking in a copy from Core, or writing what Core said to). */
export function silently<T>(fn: () => T): T {
  quiet++;
  try {
    return fn();
  } finally {
    quiet--;
  }
}

/**
 * Run `fn` with every setting it changes recorded as made by `author` (an agent with its run, an
 * extension, an automatic rule such as battery saver). Synchronous: a change made after an await
 * must pass its own meta.
 */
export function withAuthor<T>(author: ChangeAuthor, via: string, fn: () => T, undoes?: string): T {
  const was = ambient;
  ambient = { author, via, ...(undoes ? { undoes } : {}) };
  try {
    return fn();
  } finally {
    ambient = was;
  }
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

let seq = 0;
const newId = () =>
  `c${Date.now().toString(36)}${(seq++ % 1296).toString(36)}${Math.random().toString(36).slice(2, 7)}`;

function recordOne(
  d: { path: string; from: unknown; to: unknown },
  scope: LocalChange['scope'],
  meta: ChangeMeta,
): LocalChange | null {
  const author = meta.author ?? ambient?.author ?? { kind: 'you' as const };
  const via = meta.via ?? ambient?.via ?? (d.path.startsWith('ui.') ? 'layout' : 'settings');
  const now = Date.now();
  const log = useChangeLog.getState();
  const last = log.entries.find((e) => e.path === d.path && !e.undoes);
  if (
    last &&
    !last.synced &&
    !(meta.undoes ?? ambient?.undoes) &&
    !meta.temporary &&
    last.via === via &&
    last.author.kind === author.kind &&
    last.author.name === author.name &&
    now - Date.parse(last.at) < COALESCE_MS
  ) {
    // A drag is one change. One that ends where it began is none.
    if (same(last.from, d.to)) {
      useChangeLog.setState((s) => ({ entries: s.entries.filter((e) => e.id !== last.id) }));
      return null;
    }
    log.patch(last.id, { to: d.to, at: new Date(now).toISOString() });
    return { ...last, to: d.to };
  }
  const entry: LocalChange = {
    id: newId(),
    at: new Date(now).toISOString(),
    path: d.path,
    scope,
    from: d.from,
    to: d.to,
    author,
    via,
    undoes: meta.undoes ?? ambient?.undoes ?? null,
    temporary: meta.temporary ?? false,
    synced: false,
    ...(scope === 'everywhere' && useConnection.getState().status === 'offline' ? { queued: true } : {}),
  };
  log.add(entry);
  return entry;
}

/** Record what differs between two preferences. Returns the entries it wrote or changed. */
export function noteChange(before: unknown, after: unknown, meta: ChangeMeta = {}): LocalChange[] {
  if (meta.silent || quiet || before === after) return [];
  const out: LocalChange[] = [];
  for (const d of diffPrefs(before, after)) {
    const [g, k] = d.path.split('.') as [string, string];
    const e = recordOne(d, isDevicePref(g, k) ? 'device' : 'everywhere', meta);
    if (e) out.push(e);
  }
  return out;
}

/** Record a device value that is not a preference (`ui.railOpen`, `ui.drawerOpen`, `ui.focusMode`). */
export function noteLocal(path: string, from: unknown, to: unknown, meta: ChangeMeta = {}): void {
  if (meta.silent || quiet || same(from, to)) return;
  recordOne({ path, from, to }, 'device', meta);
}

/** The latest change to a setting that was not itself an undo, or the undo that came after it. */
export function latestFor(path: string): LocalChange | undefined {
  return useChangeLog.getState().entries.find((e) => e.path === path);
}

/** The entries made today (this computer's clock), newest first. */
export function changesToday(entries: LocalChange[] = useChangeLog.getState().entries): LocalChange[] {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  return entries.filter((e) => Date.parse(e.at) >= start.getTime());
}
