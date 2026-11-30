/**
 * ------------------------------------------------------------------
 *  Title    |  Open a history link
 *  Ref      |  HI1 section 5 (every History entry is a deep link)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Turn ancile://history/<kind>/<id>/<version> into the
 *           |  side sheet with that version selected.
 *  How      |  Parses with the contract parser; a link that is not
 *           |  one is left to whatever else handles links.
 *  Note     |  TODO(phase-5): the desktop deep-link router and the
 *           |  paste handler call this; only the sheet Copy link
 *           |  makes these today.
 * ------------------------------------------------------------------
 */

import { parseHistoryLink } from '@nvx/contracts';
import { openHistory } from './open';

/** Open from an ancile://history/... link. False when it is not one. */
export function openHistoryLink(link: string): boolean {
  const p = parseHistoryLink(link);
  if (!p) return false;
  openHistory({ kind: p.kind, id: p.object_id, version: p.version_id });
  return true;
}
