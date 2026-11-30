/**
 * ------------------------------------------------------------------
 *  Title    |  The link card: one tap to reach a folder
 *  Ref      |  RP2b item 4
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  When NVX Ancile works out that a notebook needs a
 *           |  folder, or a tool could not reach one the person
 *           |  already has, it asks once, in plain words: "I can't
 *           |  reach payments-api yet. Link it?" with the answer one
 *           |  tap away, never a bare failure.
 *  How      |  `LinkCard` draws one waiting offer. "Link it" links it
 *           |  as offered (read only unless the offer was for a
 *           |  write); "Read and write" links it with write access
 *           |  (an offer for reading only); "Not now" says no, and two
 *           |  answers in a row of one kind teach NVX Ancile. `Offers`
 *           |  draws every card waiting in a notebook (nothing at all
 *           |  when none is).
 *  Note     |  Quiet by default (QU1): no card, no words. The path is
 *           |  never shown, only the folder's name. Buttons say what
 *           |  happens.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import { useState } from 'react';
import { answerOffer, offerQuestion, type ReachOffer, useNotebookFolders } from '../lib/reach';
import { Icon } from '../ui/Icon';
import '../styles/reach.css';

export function LinkCard({
  offer,
  onAnswer = answerOffer,
}: {
  offer: ReachOffer;
  onAnswer?: (o: ReachOffer, answer: 'yes' | 'no', mode?: 'read' | 'write') => Promise<void> | void;
}) {
  const [busy, setBusy] = useState(false);
  const q = offerQuestion(offer);
  const answer = async (a: 'yes' | 'no', mode?: 'read' | 'write') => {
    setBusy(true);
    try {
      await onAnswer(offer, a, mode);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="rc" role="group" aria-label={q.title} data-busy={busy || undefined}>
      <Icon name="folder" size={13} className="rc__icon" />
      <div className="rc__text">
        <p className="rc__title">{q.title}</p>
        {q.detail ? <p className="rc__why">{q.detail}</p> : null}
      </div>
      <div className="rc__actions">
        <Button type="button" size="sm" variant="primary" disabled={busy} onClick={() => void answer('yes')}>
          Link it
        </Button>
        {offer.mode === 'read' ? (
          <Button type="button" size="sm" disabled={busy} onClick={() => void answer('yes', 'write')}>
            Read and write
          </Button>
        ) : null}
        <Button type="button" size="sm" variant="quiet" disabled={busy} onClick={() => void answer('no')}>
          Not now
        </Button>
      </div>
    </div>
  );
}

/** Every card waiting in a notebook; nothing at all when none is. */
export function Offers({ notebookId, threadId }: { notebookId: string; threadId?: string | null }) {
  const q = useNotebookFolders(notebookId, threadId);
  const offers = q.data?.offers ?? [];
  if (offers.length === 0) return null;
  return (
    <div className="rc-list">
      {offers.map((o) => (
        <LinkCard key={o.id} offer={o} />
      ))}
    </div>
  );
}
