/**
 * ------------------------------------------------------------------
 *  Title    |  Make default
 *  Ref      |  CX1 §3 (spec CX1) · CX1b
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  "Make default" on a chip: write what the chip shows
 *           |  to its row in Models › Defaults, for every thread
 *           |  that has not chosen its own.
 *  How      |  Through the binding the Settings page uses
 *           |  (routes/settings/bind), recorded as coming from the
 *           |  chip so the changes list can say so and undo it.
 *           |  Loaded when the item is chosen: the registry and the
 *           |  held-setting bindings are not in the composer's
 *           |  first download.
 * ------------------------------------------------------------------
 */

import { entryById } from '@nvx/contracts/settings-registry';
import { writeEntry } from '../routes/settings/bind';

/** Write `value` to the default row `rowId`. Returns false for a row the registry does not have. */
export function makeDefault(rowId: string, value: unknown): boolean {
  const entry = entryById(rowId);
  if (!entry) return false;
  writeEntry(entry, value, { via: 'chip' });
  return true;
}
