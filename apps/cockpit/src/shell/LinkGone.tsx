/**
 * ------------------------------------------------------------------
 *  Title    |  A link that leads nowhere
 *  Ref      |  ROADMAP W1 · docs/errors.md (cockpit.link_unavailable)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A link to a thread or notebook that cannot be opened is
 *           |  never a blank page. Two cases, each in plain words:
 *           |  it was deleted (its Recently deleted entry, with
 *           |  Restore), or you cannot see it.
 *  How      |  The thread or notebook screen hands over when Core
 *           |  answers "not found" or "not allowed". This looks the
 *           |  object up in Recently deleted by kind and id: found, it
 *           |  is the first case; not found, the second. Core answers
 *           |  the same to "private", "outside your access" and "never
 *           |  existed", so the page does too.
 *  Note     |  The second case never names the object, and says so.
 *           |  A deleted object from a private notebook is named
 *           |  without its title for the same reason (a shared screen
 *           |  or a screenshot of a link page). Restore uses the same
 *           |  function as the Recently deleted list, so Undo, the
 *           |  notices and the "left behind" words are the same.
 * ------------------------------------------------------------------
 */

import { Button, buttonClass } from '@nvx/aperture';
import type { ApiError, TrashEntry } from '@nvx/contracts';
import { Link, useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { relative } from '../lib/format';
import { settingsAt } from '../lib/settingsAt';
import { goesIn, restoreEntry, useRecentlyDeleted } from '../lib/trash';
import { ErrorState } from '../ui/ErrorState';
import { Icon } from '../ui/Icon';
import { Skeleton } from '../ui/primitives';

export type LinkKind = 'thread' | 'notebook';

const WORD: Record<LinkKind, string> = { thread: 'thread', notebook: 'notebook' };

/** The words for a link to something you cannot see. Carries nothing about the object. */
export function unavailableError(): ApiError {
  return {
    error: {
      code: 'cockpit.link_unavailable',
      title: 'You can’t open this link',
      hint: 'What it points to is private, outside your access, or gone for good. NVX Ancile doesn’t say which, so nothing about it is shown. Ask whoever sent it, or search for what you need.',
      retryable: false,
      // Nothing was asked of Core that left a trace worth naming.
      trace_id: '',
      attempts: [],
      context: { service: 'cockpit' },
    },
  };
}

/** The line under the heading for a deleted object. */
export function deletedLine(
  entry: Pick<TrashEntry, 'kind' | 'title' | 'private' | 'deleted_at' | 'purge_at'>,
) {
  const what = WORD[entry.kind as LinkKind] ?? entry.kind;
  const name = entry.private
    ? `It was in a private notebook, so its name isn’t shown here.`
    : `“${entry.title}” was deleted ${relative(entry.deleted_at)}.`;
  return `${name} ${goesIn(entry)} Restore it to open this ${what} again.`;
}

export function LinkGone({
  kind,
  id,
  status,
  onRestored,
}: {
  kind: LinkKind;
  id: string;
  /** What Core answered: 404 (not found) or 403 (not allowed). */
  status: number | null;
  /** The object is back: read it again. */
  onRestored?: () => void;
}) {
  const trash = useRecentlyDeleted();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const entry = trash.data?.items.find((i) => i.kind === kind && i.id === id);

  // A 403 is never a deletion: it is the "you can't see this" case outright.
  if (status !== 403 && trash.isPending)
    return (
      <div className="linkgone">
        <Skeleton lines={3} label="Looking for it in Recently deleted" />
      </div>
    );

  if (!entry || status === 403)
    return (
      <div className="linkgone">
        <ErrorState error={unavailableError()} />
        <Link to="/" className={buttonClass({ size: 'sm' })}>
          Go to the start screen
        </Link>
      </div>
    );

  const restore = async () => {
    if (busy) return;
    setBusy(true);
    try {
      await restoreEntry(entry);
      onRestored?.();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="linkgone" role="status" data-kind={kind}>
      <Icon name={kind === 'thread' ? 'thread' : 'notebook'} size={22} />
      <h1 className="linkgone__title" data-display>
        This {WORD[kind]} was deleted
      </h1>
      <p className="linkgone__body">{deletedLine(entry)}</p>
      <div className="linkgone__actions">
        <Button type="button" variant="primary" onClick={() => void restore()} disabled={busy}>
          {busy ? 'Restoring…' : `Restore ${WORD[kind]}`}
        </Button>
        <Button type="button" onClick={() => void navigate(settingsAt('computer', 'trash'))}>
          Show in Recently deleted
        </Button>
      </div>
    </div>
  );
}
