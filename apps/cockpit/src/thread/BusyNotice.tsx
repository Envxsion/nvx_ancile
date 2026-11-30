/**
 * ------------------------------------------------------------------
 *  Title    |  Another window is sending
 *  Ref      |  docs/api.md (One sender at a time) · thread/busy-store.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  When Core refused a send because another window is
 *           |  sending in this thread (thread.busy), say so above the
 *           |  composer and offer "Send as a branch": the message goes
 *           |  once that window's turn ends, from the message it was
 *           |  answering, so it never lands after a turn you did not
 *           |  see.
 *  How      |  While waiting, each time the thread's view is read
 *           |  again: when it has no running turn the message is sent.
 *           |  The window stream reads it again whenever a run in this
 *           |  thread moves (lib/events.ts), so nothing polls. Refused
 *           |  again, it keeps waiting, for ten minutes at most. A turn
 *           |  paused on a request also offers "Decline and send".
 *  Note     |  Your text stays in the composer until it is sent.
 * ------------------------------------------------------------------
 */

import { Button, IconButton } from '@nvx/aperture';
import { useEffect, useRef } from 'react';
import { DECLINE } from '../approvals/words';
import { ApiCallError, api } from '../lib/api';
import { keys } from '../lib/data';
import { queryClient } from '../lib/query';
import type { PendingApproval, ThreadView } from '../lib/types';
import { notify } from '../state/notify';
import { Icon } from '../ui/Icon';
import { type BusySend, clearBusy, useBusyStore } from './busy-store';
import { RANK } from './track';
import { TrackItem } from './trackStore';
import '../styles/cclive.css';

/** How long a message waits for the other window's turn to end, at most. */
export const BUSY_WAIT_MS = 10 * 60_000;

/** Decline what this thread is waiting on, then send once its turn ends. */
async function declineAndSend(threadId: string, busy: BusySend) {
  const waiting = (queryClient.getQueryData<PendingApproval[]>(keys.approvals) ?? []).filter(
    (a) => a.threadId === threadId,
  );
  try {
    if (waiting.length)
      await api.post('/approvals/batch', { approval_ids: waiting.map((a) => a.id), decision: 'deny' });
  } catch (error) {
    notify({
      level: 'error',
      title: error instanceof ApiCallError ? error.body.error.title : 'Could not decline the request',
      body:
        error instanceof ApiCallError
          ? error.body.error.hint
          : 'Check that NVX Ancile is running, then try again.',
    });
    return;
  }
  void queryClient.invalidateQueries({ queryKey: keys.approvals });
  useBusyStore.getState().set(threadId, { ...busy, state: 'waiting', since: Date.now() });
}

export function BusyNotice({ threadId, onSent }: { threadId: string; onSent: () => void }) {
  const busy = useBusyStore((s) => s.byThread[threadId]);
  const sending = useRef(false);

  // Waiting: whenever the thread's view is read again, send if it has no running turn. One try per
  // reading, so a refusal (the other window started another turn) never turns into a loop; the next
  // reading comes with the next run event for this thread.
  useEffect(() => {
    if (busy?.state !== 'waiting') return;
    const check = () => {
      const view = queryClient.getQueryData<ThreadView>(keys.thread(threadId));
      if (view?.activeRun || sending.current) return;
      sending.current = true;
      void busy
        .again()
        .then((ok) => {
          if (ok) {
            clearBusy(threadId);
            onSent();
          }
        })
        .finally(() => {
          sending.current = false;
        });
    };
    check();
    const off = queryClient.getQueryCache().subscribe((event) => {
      if (event.type !== 'updated' || event.action.type !== 'success') return;
      const key = event.query.queryKey;
      if (key[0] === 'thread' && key[1] === threadId) check();
    });
    // Giving up is one timer for the time that is left, not a clock that ticks.
    const left = Math.max(0, BUSY_WAIT_MS - (Date.now() - (busy.since ?? Date.now())));
    const giveUp = setTimeout(
      () => useBusyStore.getState().set(threadId, { ...busy, state: 'refused', since: null }),
      left,
    );
    return () => {
      off();
      clearTimeout(giveUp);
    };
  }, [busy, threadId, onSent]);

  if (!busy) return <TrackItem id="busy" n={null} />;
  const waiting = busy.state === 'waiting';
  const approval = busy.reason === 'approval';
  // Refused: the message cannot go until you choose, so it stands above the box. Waiting: you chose, it is a pill.
  const body = (
    <div className="cc-notice" data-kind="thread_busy" role={waiting ? 'status' : 'alert'}>
      <Icon name={waiting ? 'clock' : 'branch'} size={14} className="cc-notice__icon" />
      <div className="cc-notice__text">
        {waiting ? (
          <p>
            Your message sends as a branch when {approval ? 'this turn' : "the other window's turn"} ends.
          </p>
        ) : approval ? (
          <p>
            <strong>Waiting for your approval above.</strong> Answer it, decline it and send, or send yours as
            a branch.
          </p>
        ) : (
          <p>
            <strong>Another window is sending in this thread.</strong> Wait for it to finish, or send yours as
            a branch.
          </p>
        )}
      </div>
      <div className="cc-notice__acts">
        {waiting ? (
          <Button type="button" size="sm" onClick={() => clearBusy(threadId)}>
            Don't send
          </Button>
        ) : (
          <>
            {approval ? (
              <Button type="button" size="sm" onClick={() => void declineAndSend(threadId, busy)}>
                {DECLINE} and send
              </Button>
            ) : null}
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() =>
                useBusyStore.getState().set(threadId, { ...busy, state: 'waiting', since: Date.now() })
              }
            >
              Send as a branch
            </Button>
          </>
        )}
        {waiting ? null : (
          <IconButton type="button" size="xs" label="Dismiss" onClick={() => clearBusy(threadId)}>
            <Icon name="close" size={11} />
          </IconButton>
        )}
      </div>
    </div>
  );
  return (
    <TrackItem
      id="busy"
      n={{
        tier: waiting ? 'pill' : 'blocker',
        rank: waiting ? RANK.busyWaiting : RANK.busy,
        icon: waiting ? 'clock' : 'branch',
        label: waiting
          ? 'Sends when the turn ends'
          : approval
            ? 'Waiting for your approval'
            : 'Another window is sending',
        tone: waiting ? 'calm' : 'warn',
        body,
      }}
    />
  );
}
