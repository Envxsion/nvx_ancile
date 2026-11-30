/**
 * ------------------------------------------------------------------
 *  Title    |  Agent mail: what the Cockpit reads
 *  Ref      |  AM1 · packages/contracts/src/mail.ts · docs/api.md (Agent mail)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Query keys and reads for a thread's mail (what it was
 *           |  sent, and what it sent) and for the count of messages
 *           |  waiting on each thread, with the 12-hour clock the
 *           |  rows use.
 *  How      |  Read when something changed, never on a timer:
 *           |  lib/events.ts marks `mailKeys.all` stale when a message
 *           |  is written (`thread.mail.sent`) or moves
 *           |  (`thread.mail.changed`). A thread that is not on screen
 *           |  has no observer, so it asks for nothing.
 *  Note     |  There is no call that sends: only an agent's
 *           |  `thread_message`, through the permission gate, does.
 * ------------------------------------------------------------------
 */

import { MailWaiting, type ThreadMail, ThreadMailList } from '@nvx/contracts/mail';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';

export const mailKeys = {
  all: ['mail'] as const,
  thread: (id: string) => ['mail', 'thread', id] as const,
  waiting: ['mail', 'waiting'] as const,
};

/** A thread's mail: what it received (waiting or read) and what it sent. Nothing is asked while no thread is open. */
export function useThreadMail(threadId: string | null | undefined) {
  return useQuery({
    queryKey: mailKeys.thread(threadId ?? ''),
    queryFn: () => api.get(`/threads/${threadId}/mail`, ThreadMailList),
    enabled: !!threadId,
    // A change is announced on the bus; between announcements the answer holds.
    staleTime: 60_000,
    retry: false,
  });
}

/** How many messages wait for one thread's next turn: 0 for none. Rows share one request. */
export function useWaitingCount(threadId: string): number {
  return (
    useQuery({
      queryKey: mailKeys.waiting,
      queryFn: () => api.get('/mail/waiting', MailWaiting),
      staleTime: 60_000,
      retry: false,
      select: (d) => d.by_thread[threadId] ?? 0,
    }).data ?? 0
  );
}

/** "9:41 pm", in the person's own clock. */
export const clockOf = (iso: string): string =>
  new Date(iso).toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true });

/** The messages a thread read, by the question each was read with: shown just before it. */
export function readBefore(received: readonly ThreadMail[] | undefined): Map<string, ThreadMail[]> {
  const out = new Map<string, ThreadMail[]>();
  for (const m of received ?? []) {
    if (m.state !== 'delivered' || !m.delivered_message_id) continue;
    out.set(m.delivered_message_id, [...(out.get(m.delivered_message_id) ?? []), m]);
  }
  return out;
}

/** The messages still waiting for a thread's next turn, oldest first. */
export const stillWaiting = (received: readonly ThreadMail[] | undefined): ThreadMail[] =>
  (received ?? []).filter((m) => m.state === 'waiting');
