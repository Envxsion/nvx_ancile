/**
 * ------------------------------------------------------------------
 *  Title    |  Ctrl K: the status line and the foot
 *  Ref      |  Clarity pass (25 Nov) · design note: clarity pass
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Two things under the list that were one squeezed row:
 *           |  what is worth knowing (places that did not answer in
 *           |  time, Core being away, a private notebook) and the keys
 *           |  that work on the selected row.
 *  How      |  The status lines come first, one sentence each, only
 *           |  while they are true; "Try again" is on the one that
 *           |  can be mended. Under them the foot: one quiet line of
 *           |  hintsFor() with readable caps. Nothing here is a
 *           |  result, so nothing here is in the list's tab order.
 *  Note     |  "Some places didn't answer in time: Bookmarks,
 *           |  Sources and 5 more." names three and counts the rest;
 *           |  the whole list is its title.
 * ------------------------------------------------------------------
 */

import { Button, CommandFoot, CommandHint, CommandStatus } from '@nvx/aperture';
import { Icon } from '../ui/Icon';
import type { Hint } from './hints';

export interface PaletteStatus {
  id: 'slow' | 'away' | 'private';
  text: string;
  /** The whole sentence, when `text` is shortened. */
  title?: string;
  /** Asks again; the line says "Try again". */
  retry?: () => void;
}

const NAMED = 3;

/** The status lines the bar has to show now. */
export function statusesFor(c: {
  slow: readonly string[];
  away: boolean;
  privateHere: boolean;
  retry: () => void;
}): PaletteStatus[] {
  const out: PaletteStatus[] = [];
  if (c.slow.length) {
    const shown = c.slow.slice(0, NAMED).join(', ');
    const more = c.slow.length - NAMED;
    out.push({
      id: 'slow',
      text: `Some places didn’t answer in time: ${shown}${more > 0 ? ` and ${more} more` : ''}.`,
      title: `Some places didn’t answer in time: ${c.slow.join(', ')}.`,
      retry: c.retry,
    });
  }
  if (c.away) out.push({ id: 'away', text: 'Core is away, so only what this window holds is shown.' });
  if (c.privateHere)
    out.push({ id: 'private', text: 'Private notebook: nothing typed leaves this computer.' });
  return out;
}

const ICON = { slow: 'clock', away: 'info', private: 'lock' } as const;

export function PaletteFoot({
  hints,
  statuses,
}: {
  hints: readonly Hint[];
  statuses: readonly PaletteStatus[];
}) {
  return (
    <>
      {statuses.map((s) => (
        <CommandStatus
          key={s.id}
          tone={s.id === 'slow' ? 'warn' : 'note'}
          icon={<Icon name={ICON[s.id]} size={14} />}
          {...(s.title ? { title: s.title } : {})}
          action={
            s.retry ? (
              <Button type="button" variant="link" onClick={s.retry}>
                Try again
              </Button>
            ) : undefined
          }
        >
          {s.text}
        </CommandStatus>
      ))}
      {hints.length ? (
        <CommandFoot data-text="meta" aria-label="Keys for this row">
          {hints.map((h) => (
            <CommandHint key={h.id} keys={h.keys.map((k) => <kbd key={k}>{k}</kbd>)}>
              {h.label}
            </CommandHint>
          ))}
        </CommandFoot>
      ) : null}
    </>
  );
}
