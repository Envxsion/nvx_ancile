/**
 * ------------------------------------------------------------------
 *  Title    |  A setting, seen from a chip
 *  Ref      |  CX1 §3 · ST1 §5.9 · CX1b
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Read and change one registry row from somewhere that
 *           |  is not the Settings page: the quick settings panel, a
 *           |  chip. Every such place goes through here, so none of
 *           |  them keeps a copy of the value and two views of one
 *           |  setting cannot disagree.
 *  How      |  `useSetting(id)` reads the row through the same
 *           |  binding the Settings page uses (routes/settings/bind)
 *           |  and writes through it too, recorded as coming from the
 *           |  chip so the changes list can say so and undo it.
 *           |  `useWindowSession` says whether this window holds the
 *           |  paired browser's session: without it a privacy or
 *           |  safety row is read-only here.
 *  Note     |  Loaded with the panel or the thread, never with the
 *           |  first download.
 * ------------------------------------------------------------------
 */

import { entryById, type SettingEntry } from '@nvx/contracts/settings-registry';
import { resetEntry, useEntryChanged, useEntryValue, writeEntry } from '../routes/settings/bind';
import { formatValue } from '../routes/settings/model';
import { type Rights, rights } from './chipModel';
import { useWindowSession } from './session';

export { useWindowSession };

export interface SettingView extends Rights {
  entry: SettingEntry;
  value: unknown;
  /** The value in plain words. */
  words: string;
  changed: boolean;
  /** The default, in plain words. */
  defaultWords: string;
  /** Change it. Returns false, and changes nothing, when this window may not. */
  set: (v: unknown) => boolean;
  reset: () => boolean;
}

/** The row `id`. Throws on an id the registry does not have: a test checks every one the Cockpit names. */
export function useSetting(id: string, fromWindow?: boolean): SettingView {
  const entry = entryById(id);
  if (!entry) throw new Error(`chips: ${id} is not a row of the settings registry`);
  const session = useWindowSession();
  const value = useEntryValue(entry);
  const changed = useEntryChanged(entry);
  const r = rights(entry, fromWindow ?? session);
  return {
    ...r,
    entry,
    value,
    words: formatValue(entry, value),
    changed,
    defaultWords: formatValue(entry, entry.default),
    set: (v) => {
      if (!r.canWrite) return false;
      writeEntry(entry, v, { via: 'chip' });
      return true;
    },
    reset: () => {
      if (!r.canWrite) return false;
      resetEntry(entry, { via: 'chip' });
      return true;
    },
  };
}
