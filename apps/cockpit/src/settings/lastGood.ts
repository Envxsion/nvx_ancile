/**
 * ------------------------------------------------------------------
 *  Title    |  Last good copy (this browser)
 *  Ref      |  ST1 §5.4 (spec ST1) · ST1c
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The browser's cached look is a settings document too.
 *           |  When it fails to load (unreadable, from a newer
 *           |  version, a value no setting accepts) the last copy
 *           |  that worked is used at once, never the defaults, and
 *           |  the person is told.
 *  How      |  A storage for the preferences store: every write that
 *           |  is sound is kept twice (the store's key and a good
 *           |  copy); a read that is not sound returns the good copy,
 *           |  puts it back as the live one and keeps the damaged
 *           |  text, so "Show the difference" can say what was wrong.
 *  Note     |  In the first download, so it is small: it imports only
 *           |  the contract and loads the notice on demand. It never
 *           |  throws: blocked storage reads as nothing stored. A copy
 *           |  is not sound when it cannot be read, comes from a newer
 *           |  version, or does not survive the contract unchanged
 *           |  (a value the schema would swap for its default).
 * ------------------------------------------------------------------
 */

import { Preferences, prefLeaves } from '@nvx/contracts/prefs';
import type { StateStorage } from 'zustand/middleware';
import { safeLight } from './safeLoader';

/** The version of the stored preferences (usePrefs). */
export const PREFS_VERSION = 4;
export const PREFS_KEY = 'nvx.ancile.prefs';
export const GOOD_KEY = `${PREFS_KEY}.good`;
export const DAMAGED_KEY = `${PREFS_KEY}.damaged`;

const get = (k: string): string | null => {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
};
const put = (k: string, v: string): void => {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* blocked or full: the live copy still stands */
  }
};

/** Whether a stored text is not one to use. Absent is fine; older copies are brought up by the store's migration. */
export function bad(raw: string | null): boolean {
  if (raw === null) return false;
  try {
    const v = JSON.parse(raw) as { version?: number; state?: { prefs?: unknown } };
    const p = v.state?.prefs;
    if (typeof v.version !== 'number' || v.version > PREFS_VERSION) return true;
    if (p === undefined || v.version < PREFS_VERSION) return false;
    const parsed = Preferences.safeParse(p);
    if (!parsed.success) return true;
    // A value the schema had to change is damage. A key that is simply absent is not: a copy written before a
    // setting was added is whole, and the setting takes its default.
    const had = prefLeaves(p);
    const now = prefLeaves(parsed.data);
    return Object.keys(had).some((k) => JSON.stringify(had[k]) !== JSON.stringify(now[k]));
  } catch {
    return true;
  }
}

/** The storage usePrefs persists to. */
export const safeStorage: StateStorage = {
  getItem: (name) => {
    const raw = get(name);
    if (!bad(raw)) return raw;
    const good = get(GOOD_KEY);
    const ok = bad(good) ? null : good;
    put(DAMAGED_KEY, raw ?? '');
    if (ok) put(name, ok);
    queueMicrotask(() => void safeLight().then((m) => m.announceBrowser(ok)));
    return ok;
  },
  setItem: (name, value) => {
    put(name, value);
    if (!bad(value)) put(GOOD_KEY, value);
  },
  removeItem: (name) => {
    try {
      localStorage.removeItem(name);
    } catch {
      /* nothing to remove */
    }
  },
};
