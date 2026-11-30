/**
 * ------------------------------------------------------------------
 *  Title    |  What a shell command deletes or moves away
 *  Ref      |  LB5 report · GH1b A13 (floor.own_install) · GH1g
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  `floor.own_install` (supply.ts) asks when a shell command
 *           |  writes into Ancile's own config or data folder. A command
 *           |  that deletes, or moves something away, changes that
 *           |  folder as much, and the undo store (<data>/undo) and the
 *           |  lab snapshots (<data>/lab-snapshots) live there. This
 *           |  names the paths such a command removes.
 *  How      |  deletedBy() reads one command from the shell reader
 *           |  (auto/shell.ts): rm, rmdir, rd, del, erase, Remove-Item
 *           |  and the like name everything they are given; mv and
 *           |  Move-Item name everything but the destination; find
 *           |  with -delete (or -exec rm) names its start folders.
 *  Note     |  Words only. A path built at run time is left to the
 *           |  reader's "cannot be read" rules and to interpreter code
 *           |  (supply.ts reads those words too).
 * ------------------------------------------------------------------
 */

import type { Cmd } from './auto/shell';

const DELETES = /^(rm|rmdir|rd|del|erase|remove-item|ri|unlink|rimraf|shred|srm|trash)$/;
const MOVES = /^(mv|move|move-item|mi)$/;
/** cmd's switches (`/s`, `/q`) are not paths; a POSIX path is longer. */
const SWITCH = /^\/[a-z?]$/i;

/** The paths this command removes or moves away, as written. */
export function deletedBy(c: Cmd): string[] {
  const a = c.args.map((w) => w.value);
  const pos = a.filter((x) => !x.startsWith('-') && !SWITCH.test(x));
  if (DELETES.test(c.name)) return pos;
  if (MOVES.test(c.name)) return pos.length >= 2 ? pos.slice(0, -1) : [];
  if (
    c.name === 'find' &&
    (a.includes('-delete') || /-exec(dir)?\s*$/.test(a.join(' ')) || a.includes('rm'))
  ) {
    const out: string[] = [];
    for (const x of a) {
      if (x.startsWith('-') || x === '(' || x === '!') break;
      out.push(x);
    }
    return out;
  }
  return [];
}
