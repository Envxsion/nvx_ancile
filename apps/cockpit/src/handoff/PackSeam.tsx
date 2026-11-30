/**
 * ------------------------------------------------------------------
 *  Title    |  The seam of a thread that started from a handoff pack
 *  Ref      |  ROADMAP.md CC5
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The first message of a thread started from a pack is
 *           |  the pack's text (as data, for the model). This is the
 *           |  one quiet line under it that says so in the person's
 *           |  own clock: "Continued from a handoff written at 2:10 pm".
 *  How      |  Reads `provenance.handoff_pack`. If the repository had
 *           |  moved on when it was loaded, the line says that too.
 *  Note     |  Meta text (12 px), no colour, no icon: a seam, not an
 *           |  alert.
 * ------------------------------------------------------------------
 */

import type { PackProvenance } from '@nvx/contracts';
import { seamWords } from './api';
import '../styles/handoff.css';

export function PackSeam({ seed }: { seed: PackProvenance }) {
  return (
    <p className="handoff__seam" data-text="meta" data-tour="pack-seam">
      {seamWords(seed.written_at)}
      {seed.stale === 'moved_on' ? '. The repository had moved on when it was loaded.' : ''}
    </p>
  );
}
