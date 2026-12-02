/**
 * ------------------------------------------------------------------
 *  Title    |  Connect this browser
 *  Ref      |  DESIGN.md §4.1, §5.8 · docs/api.md (Calling the API) ·
 *           |  docs/permissions.md (Owner actions)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Core answers only its owner. A browser is connected by a
 *           |  confirm, once, and keeps that for 400 days. Until then
 *           |  every call comes back 401 auth.local_key_required, and
 *           |  this screen says so, in place of a workspace of failed
 *           |  requests. It also holds the moment after `pnpm pair`,
 *           |  while the request waits for someone to confirm it.
 *  How      |  Any API answer with that code raises the gate
 *           |  (lib/api.ts); the shell then renders only this screen.
 *           |  In a browser it says to run `pnpm pair` in the NVX
 *           |  Ancile folder, which opens this browser again and asks
 *           |  for a confirm. In the desktop app the window connects
 *           |  itself on start, so it says to restart. A link that was
 *           |  spent or too old comes back to `/?pair=failed`, a full
 *           |  queue to `/?pair=busy`, and a request waiting for its
 *           |  confirm to `/?pairing=waiting`, where the screen shows
 *           |  the match code and asks Core how it stands every two
 *           |  seconds until it is answered. A browser holding a
 *           |  sign-in of the old kind (auth.session_replaced) is told
 *           |  why it must connect once more.
 *  Note     |  It reuses the start-up screen's layout (pages.css). It
 *           |  does not use the query client, so it works before any
 *           |  provider is mounted.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import { PairStatus } from '@nvx/contracts/session';
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { isDesktop } from '../lib/runtime';
import { Icon } from '../ui/Icon';
import { useConnectGate } from './connect-state';

export { useConnectGate };

const POLL_MS = 2000;

/** A path on this site, nothing else: where the browser goes once it is paired. */
const safePath = (p: string): string => (p.startsWith('/') && !p.startsWith('//') ? p : '/');

const params = () =>
  typeof window === 'undefined' ? new URLSearchParams() : new URLSearchParams(window.location.search);

const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

/** The request this browser started with `pnpm pair`: its match code, and what it is waiting for. */
function WaitingForConfirm() {
  const [status, setStatus] = useState<PairStatus | null>(null);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = async () => {
      try {
        const next = await api.get('/session/pair/status', PairStatus);
        if (stopped) return;
        setStatus(next);
        // The answer that says "approved" also set this browser's session cookie: go in.
        if (next.status === 'approved') {
          window.location.assign(safePath(next.next));
          return;
        }
        if (next.status !== 'waiting') return;
      } catch {
        // Core did not answer this time; ask again.
      }
      if (!stopped) timer = setTimeout(() => void tick(), POLL_MS);
    };
    void tick();
    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    };
  }, []);

  const ended = status !== null && status.status !== 'waiting';
  return (
    <main className="startup" id="main" aria-labelledby="connect-title">
      <section className="startup__card m-glass">
        <span className="startup__icon" aria-hidden="true">
          <Icon name={ended ? 'lock' : 'clock'} size={22} />
        </span>
        <h1 id="connect-title" className="startup__title">
          {status?.status === 'declined'
            ? 'Not connected'
            : status?.status === 'expired'
              ? 'That request ended'
              : 'Waiting for you to confirm'}
        </h1>
        {status?.status === 'declined' ? (
          <p className="mute startup__lede">The request was declined, so this browser was not connected.</p>
        ) : status?.status === 'expired' ? (
          <p className="mute startup__lede">
            It waited too long, or it was already answered. Nothing was connected.
          </p>
        ) : (
          <>
            <p className="mute startup__lede">
              Open NVX Ancile in a window that is already connected, and choose Pair this browser. Check that
              it shows this match code.
            </p>
            <p className="startup__folder">
              <span className="mute">Match code </span>
              <code>{status?.match_code ?? '....'}</code>
            </p>
            <p className="mute startup__note" role="status">
              {status ? `Waiting for ${clock(status.expires_in_s)} more. ` : ''}If no browser is connected
              yet, answer the question in the terminal where you ran pnpm pair.
            </p>
          </>
        )}
        {ended ? (
          <div className="startup__actions">
            <Button type="button" variant="primary" onClick={() => window.location.assign('/')}>
              <Icon name="regenerate" size={14} /> Try again
            </Button>
          </div>
        ) : null}
      </section>
    </main>
  );
}

export function ConnectScreen() {
  const desktop = isDesktop();
  const replaced = useConnectGate((s) => s.replaced);
  const q = params();
  if (q.get('pairing') === 'waiting') return <WaitingForConfirm />;
  const failed = q.get('pair') === 'failed';
  const busy = q.get('pair') === 'busy';
  return (
    <main className="startup" id="main" aria-labelledby="connect-title">
      <section className="startup__card m-glass">
        <span className="startup__icon" aria-hidden="true">
          <Icon name="lock" size={22} />
        </span>
        <h1 id="connect-title" className="startup__title">
          Connect this browser
        </h1>
        {failed ? (
          <p className="startup__status" role="status">
            <Icon name="clock" size={14} /> That link was used or has expired. Links work once, for a minute.
          </p>
        ) : null}
        {busy ? (
          <p className="startup__status" role="status">
            <Icon name="clock" size={14} /> Five browsers are already waiting to be connected. Answer them, or
            wait two minutes, then try again.
          </p>
        ) : null}
        {replaced ? (
          <p className="startup__status" role="status">
            <Icon name="lock" size={14} /> This browser was connected the old way, which NVX Ancile no longer
            accepts. It now asks you to confirm each browser, so nothing else on this computer can sign in as
            you. It takes one click, once.
          </p>
        ) : null}
        <p className="mute startup__lede">
          {desktop
            ? "This window isn't connected to NVX Ancile yet."
            : 'NVX Ancile only answers you, and this browser has not been connected to it yet.'}
        </p>
        {desktop ? (
          <p>Quit NVX Ancile from the tray menu and open it again. The window connects itself on start.</p>
        ) : (
          <>
            <p>In the NVX Ancile folder, run:</p>
            <p className="startup__folder">
              <code>pnpm pair</code>
            </p>
            <p className="mute startup__note">
              It opens this browser again and waits for you to confirm it, in a window that is already
              connected or, if there is none, in the terminal. You do this once for each browser. The desktop
              app connects itself.
            </p>
          </>
        )}
        <div className="startup__actions">
          <Button type="button" variant="primary" onClick={() => window.location.assign('/')}>
            <Icon name="regenerate" size={14} /> Try again
          </Button>
        </div>
      </section>
    </main>
  );
}
