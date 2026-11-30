/**
 * ------------------------------------------------------------------
 *  Title    |  Undo a setting change
 *  Ref      |  ST1 §5.2 (spec ST1)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One way to undo a change, from any surface: the
 *           |  changes list, a row's why chain, a toast, the tray, a
 *           |  quick control. The setting goes back to what it was
 *           |  before that change, and the undo is itself a change in
 *           |  the list.
 *  How      |  A change Core has stored is undone by Core
 *           |  (POST /settings/changes/:id/undo), which answers with
 *           |  the document or, for a value that lives on this
 *           |  computer, the value to write here. A change Core has
 *           |  not got yet is undone here, as a new change that says
 *           |  which one it undid.
 * ------------------------------------------------------------------
 */

import { Preferences, withPrefLeaf } from '@nvx/contracts/prefs';
import type { SettingsDocument, UndoResult } from '@nvx/contracts/settings-changes';
import { api } from '../lib/api';
import { queryClient } from '../lib/query';
import { usePrefs } from '../state/prefs';
import { type ChangeMeta, silently, withAuthor } from './changeLog';
import { adoptDoc, flushSettings } from './sync';
import { UI_LEAVES } from './uiLeaves';

export interface UndoTarget {
  /** A Core id (`chg_…`), or this window's own id for a change Core does not have yet. */
  id: string;
  path: string;
  /** The value to put back. */
  from: unknown;
  /** Core holds no value for it (custom CSS): undo it here. */
  local?: boolean;
}

/** Whether Core has this change (its ids start `chg_`). */
export const isStored = (id: string) => id.startsWith('chg_');

/** Write one setting here, as a change of its own (an undo), without asking Core. */
export function applyLeaf(path: string, value: unknown, meta: ChangeMeta): void {
  const leaf = UI_LEAVES[path];
  if (leaf) {
    const set = () => leaf.set(value);
    if (meta.silent) silently(set);
    else withAuthor(meta.author ?? { kind: 'you' }, meta.via ?? 'undo', set, meta.undoes);
    return;
  }
  const before = usePrefs.getState().prefs;
  const next = Preferences.safeParse(withPrefLeaf(before, path, value));
  if (next.success) usePrefs.getState().replace(next.data, meta);
}

/** Put the setting back to what it was before `target`. Returns false when it could not be undone. */
export async function undoChange(target: UndoTarget): Promise<boolean> {
  if (target.local || !isStored(target.id)) {
    applyLeaf(target.path, target.from, { via: 'undo', undoes: target.id });
    await flushSettings();
    return true;
  }
  try {
    const res = await api.post<UndoResult>(`/settings/changes/${encodeURIComponent(target.id)}/undo`, {});
    if (res.doc) adoptDoc(res.doc);
    if (res.apply) {
      // The value lives on this computer: Core recorded the undo and tells us what to write.
      applyLeaf(res.apply.path, res.apply.value, { silent: true });
    }
    void queryClient.invalidateQueries({ queryKey: ['settings'] });
    // A value Core holds (its path is the row's id): what shows it reads it again.
    void import('../routes/settings/held').then((m) => m.refreshHeld(target.path));
    return true;
  } catch {
    return false;
  }
}

/** Go back to how everything was at `at` (ISO time). Returns the document, or null when Core had nothing that old. */
export async function restoreAt(at: string): Promise<SettingsDocument | null> {
  try {
    const res = await api.post<{ doc: SettingsDocument }>('/settings/restore', { at });
    adoptDoc(res.doc);
    void queryClient.invalidateQueries({ queryKey: ['settings'] });
    return res.doc;
  } catch {
    return null;
  }
}
