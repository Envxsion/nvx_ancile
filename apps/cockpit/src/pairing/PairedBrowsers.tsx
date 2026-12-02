/**
 * ------------------------------------------------------------------
 *  Title    |  Settings > This computer > Paired browsers
 *  Ref      |  docs/permissions.md (Owner actions) · docs/getting-started.md
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every browser and window that can act as you, so one you
 *           |  do not know can be taken off the list.
 *  How      |  A name ("Chrome on Windows"), how it was paired, when,
 *           |  and when it was last used. Remove signs it out at once.
 *           |  Removing the one you are using asks first, then lands on
 *           |  the connect screen.
 *  Note     |  Core records when a browser was last used at most once a
 *           |  minute, so the time can be a minute behind.
 * ------------------------------------------------------------------
 */

import { Button, ConfirmDialog } from '@nvx/aperture';
import type { PairedBrowser } from '@nvx/contracts/session';
import { useState } from 'react';
import { notify } from '../state/notify';
import { Skeleton } from '../ui/primitives';
import { failedTo, removeBrowser, usePairedBrowsers } from './api';
import '../styles/pairing.css';

const HOW: Record<PairedBrowser['how'], string> = {
  confirmed: 'Confirmed in a connected window',
  terminal: 'Confirmed in the terminal',
  desktop: 'The desktop app',
  test: 'A test browser',
};

const when = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });

export function PairedBrowsersView({
  items,
  loading = false,
  busy = null,
  onRemove,
}: {
  items: readonly PairedBrowser[] | undefined;
  loading?: boolean;
  /** The id being removed. */
  busy?: string | null;
  onRemove: (b: PairedBrowser) => void;
}) {
  if (loading && !items) return <Skeleton lines={2} label="Reading the paired browsers" />;
  if (!items?.length) return <p className="mute">No browser is paired.</p>;
  return (
    <ul className="paired" aria-label="Paired browsers">
      {items.map((b) => (
        <li key={b.id} className="paired__row">
          <div className="paired__what">
            <span className="paired__name">
              {b.name}
              {b.current ? <span className="paired__here"> (this one)</span> : null}
            </span>
            <span className="mute paired__meta">
              {HOW[b.how]}, {when(b.paired_at)}. Last used {when(b.last_seen_at)}.
            </span>
          </div>
          <Button type="button" size="sm" onClick={() => onRemove(b)} busy={busy === b.id}>
            Remove
          </Button>
        </li>
      ))}
    </ul>
  );
}

export function PairedBrowsers() {
  const list = usePairedBrowsers();
  const [busy, setBusy] = useState<string | null>(null);
  const [asking, setAsking] = useState<PairedBrowser | null>(null);

  const remove = async (b: PairedBrowser) => {
    setBusy(b.id);
    try {
      const out = await removeBrowser(b.id);
      if (out.signed_out) {
        // This window just lost its own session: the next load is the connect screen.
        window.location.assign('/');
        return;
      }
      notify({ level: 'success', title: `${b.name} was removed`, body: 'It is signed out.' });
    } catch (e) {
      failedTo('Removing the browser', e);
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="st-paired">
      <PairedBrowsersView
        items={list.data}
        loading={list.isLoading}
        busy={busy}
        onRemove={(b) => (b.current ? setAsking(b) : void remove(b))}
      />
      <ConfirmDialog
        copy={
          asking
            ? {
                title: 'Remove this browser?',
                body: 'You will be signed out here. To come back, connect this browser again with pnpm pair.',
                action: 'Remove and sign out',
                keep: 'Keep it',
                tone: 'primary',
              }
            : null
        }
        onConfirm={() => asking && void remove(asking)}
        onClose={() => setAsking(null)}
      />
    </div>
  );
}
