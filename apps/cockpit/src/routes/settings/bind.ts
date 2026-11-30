/**
 * ------------------------------------------------------------------
 *  Title    |  Row bindings
 *  Ref      |  ST1 §5.1 (spec ST1)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Read and write the value a registry row stands for,
 *           |  whichever store keeps it: a preference, or one of the
 *           |  layout toggles the window keeps (sidebar, side panel,
 *           |  focus mode). One way in for the page, search results,
 *           |  the palette and the undo, so they never disagree.
 *  How      |  A row names its place: `pref` (a Preferences leaf) or
 *           |  `local` (a UI-store key). Writes go through
 *           |  usePrefs.set, so each is recorded with its author and
 *           |  surface and can be undone.
 * ------------------------------------------------------------------
 */

import type { PrefGroup } from '@nvx/contracts/prefs';
import type { SettingEntry } from '@nvx/contracts/settings-registry';
import { type ChangeMeta, withAuthor } from '../../settings/changeLog';
import { UI_LEAVES } from '../../settings/uiLeaves';
import { usePrefs } from '../../state/prefs';
import { useUi } from '../../state/ui';
import { useHeld, writeHeld } from './held';

type Json = Record<string, unknown>;

/** The value at a Preferences leaf path. */
export function leafAt(prefs: unknown, path: string): unknown {
  let at: unknown = prefs;
  for (const part of path.split('.')) {
    if (at === null || typeof at !== 'object') return undefined;
    at = (at as Json)[part];
  }
  return at;
}

const uiLeaf = (e: SettingEntry) => (e.local ? UI_LEAVES[e.local] : undefined);

/** The row's value now, re-reading when it changes. */
export function useEntryValue(entry: SettingEntry): unknown {
  const pref = usePrefs((s) => (entry.pref ? leafAt(s.prefs, entry.pref) : undefined));
  const ui = useUi((s) => uiLeaf(entry)?.get(s));
  // A held row's value is read from Core; the query is off for every other row.
  const held = useHeld(entry);
  return entry.pref ? pref : entry.held ? held.value : ui;
}

/** The row's value now, once (for code outside React). */
export function readEntry(entry: SettingEntry): unknown {
  if (entry.pref) return leafAt(usePrefs.getState().prefs, entry.pref);
  return uiLeaf(entry)?.get(useUi.getState());
}

/** Set a row. `meta` names who did it and from where; with none it is you, from Settings. */
export function writeEntry(entry: SettingEntry, value: unknown, meta?: ChangeMeta): void {
  if (entry.pref) {
    const [g, k, sub] = entry.pref.split('.') as [PrefGroup, string, string | undefined];
    const cur = usePrefs.getState().prefs[g] as Json;
    const patch = sub ? { [k]: { ...(cur[k] as Json), [sub]: value } } : { [k]: value };
    usePrefs.getState().set(g, patch as never, meta);
    return;
  }
  if (entry.held) {
    void writeHeld(entry, value);
    return;
  }
  const leaf = uiLeaf(entry);
  // The window's own settings are recorded as they change (settings/sync.ts); who made it rides along.
  if (leaf) withAuthor(meta?.author ?? { kind: 'you' }, meta?.via ?? 'settings', () => leaf.set(value));
}

/** Whether the row differs from its default. A row with no stored default (a panel) never does. */
export function useEntryChanged(entry: SettingEntry): boolean {
  const v = useEntryValue(entry);
  return (!!entry.pref || entry.held) && JSON.stringify(v) !== JSON.stringify(entry.default);
}

/** Put a row back to its default. */
export function resetEntry(entry: SettingEntry, meta?: ChangeMeta): void {
  if (entry.pref || entry.held) writeEntry(entry, structuredClone(entry.default), meta);
}
