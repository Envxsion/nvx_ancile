/**
 * ------------------------------------------------------------------
 *  Title    |  Memory: one entry as the API shows it
 *  Ref      |  memory/service.ts · M10 (states and source labels)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Turn an indexed entry into the view the Cockpit reads:
 *           |  its state as of now, why, where it came from, and the
 *           |  entry's own fields.
 *  How      |  A pure function over states.ts statusOf. Kept out of
 *           |  service.ts so that file stays under its line cap.
 * ------------------------------------------------------------------
 */

import type { MemoryEntryView } from '@nvx/contracts';
import type { IndexedEntry } from './index';
import { statusOf } from './states';

export function entryView(e: IndexedEntry, now: Date = new Date()): MemoryEntryView {
  const s = statusOf(e, now);
  return {
    state: s.effective,
    state_reason: s.reason,
    source_label: s.label,
    links: s.links,
    valid_from: s.validFrom,
    valid_to: s.validTo,
    cites: s.cites,
    key: e.key,
    text: e.text,
    section: e.section,
    superseded: e.superseded,
    confidence: e.confidence,
    src: e.src,
    at: e.at,
    superseded_by: e.supersededBy,
    occurrence: e.occurrence,
    by_you: e.byYou,
  };
}
