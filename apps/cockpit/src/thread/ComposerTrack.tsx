/**
 * ------------------------------------------------------------------
 *  Title    |  The composer's track
 *  Ref      |  design note: calm thread · docs/ux.md (The composer's track)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One row of small pills floating over the foot of the
 *           |  conversation, just above the message box, for everything
 *           |  that is true of this thread but does not stop you:
 *           |  queued, near a limit, a cost, a sleeping node. Each pill
 *           |  opens its whole notice, with its buttons, in a popover.
 *           |  Only a notice that stops the next turn stands inline, one
 *           |  at a time, in <TrackBlocker>.
 *  How      |  Notices register with thread/trackStore.tsx; the order
 *           |  and the overflow come from thread/track.ts. The row is
 *           |  absolutely placed over the thread's bottom padding
 *           |  (thread.css reserves --track-h there, with or without
 *           |  pills), so a pill arriving moves nothing. The row is
 *           |  in the tab order before the message box; a popover
 *           |  closes with Esc and gives focus back to its pill. A
 *           |  polite live region says what arrived, once, never what
 *           |  was already there when the thread opened.
 *  Note     |  Pills sit on a hairline and a tint; only the popover is
 *           |  a raised layer. Violet is not a status here: warm tones
 *           |  are for notices that want you, calm ones for the rest.
 * ------------------------------------------------------------------
 */

import { Popover } from '@nvx/aperture';
import { useEffect, useRef, useState } from 'react';
import { Icon } from '../ui/Icon';
import { arrivals, arrivalWords, type TrackNotice } from './track';
import { useArranged } from './trackStore';
import '../styles/track.css';

/** What was already on the thread when it opened is not news: arrivals inside this window are not announced. */
export const SETTLE_MS = 800;

function Pill({ n }: { n: TrackNotice }) {
  const count = n.count && n.count > 1 ? n.count : null;
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button
          type="button"
          className="track__pill"
          data-tone={n.tone ?? 'calm'}
          title={n.label}
          aria-label={`${n.label}. Show details`}
        >
          <Icon name={n.icon} size={13} className="track__icon" />
          <span className="track__label">{n.label}</span>
          {count ? (
            <span className="track__count" data-text="badge" aria-hidden="true">
              {count}
            </span>
          ) : null}
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="track-pop" side="top" align="start" sideOffset={8} collisionPadding={12}>
          {n.body}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

function MoreChip({ more }: { more: TrackNotice[] }) {
  return (
    <Popover.Root>
      <Popover.Trigger asChild>
        <button
          type="button"
          className="track__pill track__more"
          data-tone={
            more.some((n) => n.tone === 'fail')
              ? 'fail'
              : more.some((n) => n.tone === 'warn')
                ? 'warn'
                : 'calm'
          }
          title={more.map((n) => n.label).join(', ')}
          aria-label={`${more.length} more ${more.length === 1 ? 'notice' : 'notices'}. Show them`}
        >
          <span data-num>+{more.length}</span>
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="track-pop" side="top" align="start" sideOffset={8} collisionPadding={12}>
          {more.map((n) => (
            <section key={n.id} className="track-pop__item" aria-label={n.label}>
              <h3 className="track-pop__head">
                <Icon name={n.icon} size={13} />
                {n.label}
              </h3>
              {n.body}
            </section>
          ))}
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** The row of pills, and the live region that says what arrived. */
export function ComposerTrack() {
  const { items, pills, more } = useArranged();
  const born = useRef(Date.now());
  const seen = useRef<Set<string>>(new Set());
  const [said, setSaid] = useState('');

  useEffect(() => {
    const r = arrivals(seen.current, items);
    const gone = [...seen.current].some((id) => !r.seen.has(id));
    seen.current = r.seen;
    if (Date.now() - born.current < SETTLE_MS) return;
    if (r.fresh.length) setSaid(arrivalWords(r.fresh));
    else if (gone) setSaid('');
  }, [items]);

  return (
    <div className="track" data-has={pills.length ? '' : undefined}>
      {pills.length ? (
        <div className="thread__measure" data-wide>
          <div className="track__row" role="group" aria-label="Notices for this thread">
            {pills.map((n) => (
              <Pill key={n.id} n={n} />
            ))}
            {more.length ? <MoreChip more={more} /> : null}
          </div>
        </div>
      ) : null}
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {said}
      </div>
    </div>
  );
}

/** The blocker that stands above the message box: the most urgent, alone. */
export function TrackBlocker() {
  const { inline } = useArranged();
  if (!inline) return null;
  return (
    <div className="track__blocker" key={inline.id} data-notice={inline.id}>
      {inline.body}
    </div>
  );
}
