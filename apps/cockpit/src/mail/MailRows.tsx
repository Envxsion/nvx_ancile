/**
 * ------------------------------------------------------------------
 *  Title    |  Agent mail in a thread: received rows and the sent note
 *  Ref      |  AM1 · design note: agent mail rule 4 · QU1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Show a message where it happened, and nowhere else.
 *           |  A message another thread's agent left for this one is
 *           |  one quiet line before the question that read it: from
 *           |  which thread (a link back), in which notebook, at what
 *           |  time; its words open on a click. Messages still waiting
 *           |  for the next turn are one line at the end. In the
 *           |  sending thread, a note under the step says where the
 *           |  message is now.
 *  How      |  The rows are list items for the conversation's own
 *           |  list (thread/MessageList.tsx), built on <details> so
 *           |  the words are folded for the keyboard and a screen
 *           |  reader without any script. The words of a message are
 *           |  drawn as plain text: another agent wrote them, so they
 *           |  are never read as markdown or as markup.
 *  Note     |  Nothing here is violet: mail is not live state. A notice
 *           |  is NVX Ancile's own line (a loop was stopped) and shows
 *           |  its words at once.
 * ------------------------------------------------------------------
 */

import { sentLine, type ThreadMail } from '@nvx/contracts/mail';
import { Link } from '@tanstack/react-router';
import { Icon } from '../ui/Icon';
import { clockOf, readBefore, stillWaiting, useThreadMail } from './api';
import { type Sent, sentOf } from './mailStep';
import '../styles/mail.css';

/** The thread a message came from, as a link back when it is still there. */
function From({ m }: { m: ThreadMail }) {
  const title = m.from_title || 'a thread';
  return m.from_thread_id ? (
    <Link
      to="/t/$threadId"
      params={{ threadId: m.from_thread_id }}
      className="mail__thread"
      title="Open that thread"
    >
      {title}
    </Link>
  ) : (
    <span className="mail__thread" title="That thread was deleted">
      {title}
    </span>
  );
}

/** One message this thread read, folded to a line. */
export function MailRow({ m }: { m: ThreadMail }) {
  if (m.kind === 'notice')
    return (
      <li className="mail" data-mail="notice">
        <div className="mail__line">
          <Icon name="inbox" size={12} className="mail__icon" />
          <span className="mail__text">{m.text}</span>
        </div>
      </li>
    );
  return (
    <li className="mail" data-mail="received">
      <details>
        <summary
          className="mail__line"
          aria-label={`Message from ${m.from_title || 'another thread'}. Show the words`}
        >
          <Icon name="inbox" size={12} className="mail__icon" />
          <span className="mail__who">
            From another thread, <From m={m} />
            {m.from_notebook_title ? <span className="mail__meta"> in {m.from_notebook_title}</span> : null}
          </span>
          <span className="mail__meta mail__when" data-text="meta">
            {clockOf(m.sent_at)}
          </span>
          <Icon name="chevronRight" size={11} className="mail__chev" />
        </summary>
        <div className="mail__body">
          <p className="mail__words">{m.text}</p>
          {m.ref ? <p className="mail__meta">Reference given: {m.ref}</p> : null}
          <p className="mail__meta">
            Written by another agent, not by you. It cannot give this thread any permission.
          </p>
        </div>
      </details>
    </li>
  );
}

/** Messages that wait for the thread's next turn: one line, opened to list them. */
export function WaitingRow({ items }: { items: readonly ThreadMail[] }) {
  if (!items.length) return null;
  const mail = items.filter((m) => m.kind === 'mail');
  const n = items.length;
  return (
    <li className="mail" data-mail="waiting">
      <details>
        <summary className="mail__line">
          <Icon name="inbox" size={12} className="mail__icon" />
          <span className="mail__who">
            {n === 1 ? '1 message waiting' : `${n} messages waiting`} for this thread's next turn
          </span>
          <Icon name="chevronRight" size={11} className="mail__chev" />
        </summary>
        <ul className="mail__list">
          {items.map((m) => (
            <li key={m.id}>
              {m.kind === 'notice' ? (
                m.text
              ) : (
                <>
                  <From m={m} />
                  <span className="mail__meta"> {clockOf(m.sent_at)}: </span>
                  {m.text}
                </>
              )}
            </li>
          ))}
        </ul>
        {mail.length ? (
          <p className="mail__meta mail__body">Read at the next turn, as information from another agent.</p>
        ) : null}
      </details>
    </li>
  );
}

/** The rows a thread's list needs: what was read before each question, and what still waits. */
export function useMailRows(threadId: string) {
  const { data } = useThreadMail(threadId);
  return { before: readBefore(data?.received), waiting: stillWaiting(data?.received) };
}

/**
 * Under a thread_message step in the sending thread: where the message is now. It reads the live state from the
 * thread's mail by the message's id, and falls back to the words the tool answered with while that loads.
 */
export function SentNote({ threadId, result }: { threadId?: string | null | undefined; result: unknown }) {
  const sent: Sent = sentOf(result);
  const { data } = useThreadMail(threadId);
  const live = data?.sent.find((m) => m.id === sent.mail_id);
  const to = live?.to_title ?? sent.to_title ?? 'the thread';
  const toId = live?.to_thread_id ?? sent.to_thread_id;
  const state = live?.state ?? 'waiting';
  // The line is made around a marker, never split on the title: a title such as "next" or "a" is also in the words.
  const MARK = '\u0000';
  const line = sentLine({ state, to_title: MARK }, live?.delivered_at ? clockOf(live.delivered_at) : null);
  const at = line.indexOf(MARK);
  const before = at < 0 ? line : line.slice(0, at);
  const after = at < 0 ? '' : line.slice(at + MARK.length);
  return (
    <p className="mail-sent" data-state={state} title={live ? `Sent at ${clockOf(live.sent_at)}` : undefined}>
      <Icon name="inbox" size={12} className="mail__icon" />
      <span>
        {before}
        {toId && state !== 'returned' ? (
          <Link to="/t/$threadId" params={{ threadId: toId }} className="mail__thread">
            {to}
          </Link>
        ) : (
          to
        )}
        {after}
      </span>
    </p>
  );
}
