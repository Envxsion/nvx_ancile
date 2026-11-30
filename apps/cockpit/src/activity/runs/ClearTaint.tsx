/**
 * ------------------------------------------------------------------
 *  Title    |  Clear a thread's outside-text mark
 *  Ref      |  GH1g B19 · DESIGN §5.15 · FB-review-16nov T6
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A thread that read a page asks before it sends anything
 *           |  out, for ever. This is the person's way to say "I have
 *           |  checked it": one quiet link beside "Read from outside"
 *           |  in the run record, then a reason, kept in the thread's
 *           |  history, then the mark is gone for the thread's later
 *           |  runs. Reading a page again brings it back.
 *  How      |  `ClearTaintView` is pure (props only), so the gallery
 *           |  can draw it; `useClearThreadTaint` posts to
 *           |  /safety/threads/:id/taint/clear (the paired window's
 *           |  alone, so a script cannot do it).
 *  Note     |  Quiet by default (QU1): nothing shows until the link is
 *           |  used.
 * ------------------------------------------------------------------
 */

import { Button, Input } from '@nvx/aperture';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../../lib/api';

export function useClearThreadTaint() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (a: { threadId: string; reason: string }) =>
      api.post<{ thread_id: string; cleared: boolean }>(
        `/safety/threads/${encodeURIComponent(a.threadId)}/taint/clear`,
        { reason: a.reason },
      ),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['runs'] }),
  });
}

export interface ClearTaintViewProps {
  /** The person's reason is sent to the thread's history. */
  onClear: (reason: string) => Promise<unknown>;
  /** Set while the request is out. */
  busy?: boolean;
  /** Plain words when it failed. */
  error?: string | null;
  /** Start with the form open (the gallery). */
  startOpen?: boolean;
}

export function ClearTaintView({
  onClear,
  busy = false,
  error = null,
  startOpen = false,
}: ClearTaintViewProps) {
  const [open, setOpen] = useState(startOpen);
  const [reason, setReason] = useState('');
  const ready = reason.trim().length >= 3;
  if (!open)
    return (
      <Button
        variant="quiet"
        size="sm"
        onClick={() => setOpen(true)}
        title="You have checked what this thread read, and trust it again"
      >
        Clear for this thread
      </Button>
    );
  return (
    <form
      className="rl-clear"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready && !busy) void onClear(reason.trim());
      }}
    >
      <label className="rl-clear__label" htmlFor="rl-clear-reason">
        Why can this thread be trusted again?
      </label>
      <Input
        id="rl-clear-reason"
        size="sm"
        value={reason}
        maxLength={300}
        onChange={(e) => setReason(e.target.value)}
        placeholder="For example: I read the page myself"
      />
      {error ? (
        <p className="rl-clear__error" role="alert">
          {error}
        </p>
      ) : null}
      <span className="rl-clear__actions">
        <Button type="submit" variant="primary" size="sm" disabled={!ready || busy}>
          Clear the mark
        </Button>
        <Button type="button" variant="quiet" size="sm" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </span>
    </form>
  );
}

export function ClearTaint({ threadId }: { threadId: string }) {
  const clear = useClearThreadTaint();
  return (
    <ClearTaintView
      busy={clear.isPending}
      error={
        clear.isError
          ? 'It could not be cleared. Check that you are in the paired window, then try again.'
          : null
      }
      onClear={(reason) => clear.mutateAsync({ threadId, reason }).catch(() => undefined)}
    />
  );
}
