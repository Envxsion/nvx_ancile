/**
 * ------------------------------------------------------------------
 *  Title    |  "A browser asks to be paired"
 *  Ref      |  docs/permissions.md (Owner actions) · docs/getting-started.md
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A browser is paired only when a person confirms it, in a
 *           |  window that is already connected. This is that question:
 *           |  where the request came from, the match code the new
 *           |  browser shows too, and two answers.
 *  How      |  Mounted once in the shell. It shows the oldest waiting
 *           |  request. Pair this browser makes the session; Decline
 *           |  refuses it. Escape hides the question in this window
 *           |  and answers nothing: it keeps waiting for two minutes,
 *           |  and another window can still answer it.
 *  Note     |  Pressing outside the box does not close it, so a stray
 *           |  click cannot answer or hide a question about who may act
 *           |  as you.
 * ------------------------------------------------------------------
 */

import { Button, Dialog } from '@nvx/aperture';
import type { PairingRequest } from '@nvx/contracts/session';
import { useState } from 'react';
import { declineBrowser, failedTo, pairBrowser, usePairingAsks } from './api';
import '../styles/pairing.css';

export function PairingAskView({
  ask,
  busy,
  onPair,
  onDecline,
  onLater,
}: {
  ask: PairingRequest;
  busy: boolean;
  onPair: () => void;
  onDecline: () => void;
  onLater: () => void;
}) {
  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o) onLater();
      }}
      onPointerDownOutside={(e) => e.preventDefault()}
      close={false}
      size="sm"
      title="A browser asks to be paired"
      description="A browser on this computer asks to be paired as you. Pair it?"
      footer={
        <>
          <Button type="button" onClick={onDecline} disabled={busy}>
            Decline
          </Button>
          <Button type="button" variant="primary" onClick={onPair} busy={busy}>
            Pair this browser
          </Button>
        </>
      }
    >
      <dl className="pair-ask">
        <div>
          <dt>Browser</dt>
          <dd>{ask.browser}</dd>
        </div>
        <div>
          <dt>Opened at</dt>
          <dd>{ask.address}</dd>
        </div>
        {ask.asked_by ? (
          <div>
            <dt>Asked for by</dt>
            <dd>{ask.asked_by}</dd>
          </div>
        ) : null}
        <div>
          <dt>Match code</dt>
          <dd>
            <code data-num>{ask.match_code}</code> The browser waiting shows the same four digits.
          </dd>
        </div>
      </dl>
      <p className="mute">
        Once paired, it can approve requests and change permissions as you. If you did not just run pnpm pair,
        choose Decline.
      </p>
    </Dialog>
  );
}

export function PairingAskHost() {
  const asks = usePairingAsks();
  const [later, setLater] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const ask = (asks.data ?? []).find((a) => !later.has(a.id));
  if (!ask) return null;

  const answer = async (run: (id: string) => Promise<void>, what: string) => {
    setBusy(true);
    try {
      await run(ask.id);
    } catch (e) {
      failedTo(what, e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <PairingAskView
      key={ask.id}
      ask={ask}
      busy={busy}
      onPair={() => void answer(pairBrowser, 'Pairing')}
      onDecline={() => void answer(declineBrowser, 'Declining')}
      onLater={() => setLater((s) => new Set(s).add(ask.id))}
    />
  );
}
