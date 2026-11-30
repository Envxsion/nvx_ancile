/**
 * ------------------------------------------------------------------
 *  Title    |  What agent mail says when it cannot send
 *  Ref      |  AM1 · docs/errors.md (Agent mail) · design note: agent mail rule 5
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Every way a message can fail, as an AncileError with a
 *           |  title, a hint and a code documented in docs/errors.md.
 *           |  The sending model reads title and hint as the tool's
 *           |  answer, so each says what happened and what to do next.
 *  How      |  One function per failure, so the words live here and the
 *           |  tool, the service and the tests agree on them. None of
 *           |  them carries the message text: an error is logged, and
 *           |  the text of a message is the person's data.
 *  Note     |  Plain, British, no em dashes.
 * ------------------------------------------------------------------
 */

import { AncileError, MAIL_LOOP_MAX, MAIL_TEXT_MAX, MAIL_WAITING_MAX } from '@nvx/contracts';

const mins = (ms: number) => Math.round(ms / 60_000);

/** The title of a thread, safe to put in a sentence: one line, cut short. */
export function say(title: string): string {
  const one = title.replace(/\s+/g, ' ').trim();
  return one.length > 60 ? `${one.slice(0, 59)}…` : one || 'Untitled thread';
}

export const mailInvalid = (why: string) =>
  new AncileError({
    code: 'mail.invalid',
    title: 'That message could not be sent',
    hint: `${why} Send it again with a thread (its id, or the exact title of a thread in this notebook) and some text.`,
    status: 400,
    errorClass: 'permanent',
  });

export const mailEmpty = () =>
  new AncileError({
    code: 'mail.empty',
    title: 'A message needs some text',
    hint: 'Write what the other thread should know, in a few sentences.',
    status: 422,
    errorClass: 'permanent',
  });

export const mailTooLong = (chars: number) =>
  new AncileError({
    code: 'mail.too_long',
    title: `That message is ${chars.toLocaleString('en-GB')} characters, and the limit is ${MAIL_TEXT_MAX.toLocaleString('en-GB')}`,
    hint: 'Shorten it, or put the detail in a note and send only its id in ref.',
    status: 422,
    errorClass: 'permanent',
    context: { chars, limit: MAIL_TEXT_MAX },
  });

export const mailNoSender = () =>
  new AncileError({
    code: 'mail.no_sender',
    title: 'Messages are sent from a thread',
    hint: 'This call was not made in a thread, so there is nobody to send as. Ask the person to send the message.',
    status: 422,
    errorClass: 'permanent',
  });

export const mailUnknownThread = (named: string, candidates: string[] = []) =>
  new AncileError({
    code: 'mail.unknown_thread',
    title:
      candidates.length > 1
        ? `More than one thread is called "${say(named)}"`
        : `There is no thread "${say(named)}" to send to`,
    hint:
      candidates.length > 1
        ? `Send it again with the id of one of them: ${candidates.join(', ')}.`
        : 'Name the thread by its id, or by its exact title when it is in this notebook. A thread that was deleted cannot be written to.',
    status: 404,
    errorClass: 'permanent',
    context: { candidates: candidates.length },
  });

export const mailToSelf = () =>
  new AncileError({
    code: 'mail.to_self',
    title: 'A thread cannot send a message to itself',
    hint: 'Name another thread. To remember something in this one, say it in your answer or keep a note.',
    status: 422,
    errorClass: 'permanent',
  });

export const mailCannotReceive = (title: string) =>
  new AncileError({
    code: 'mail.cannot_receive',
    title: `${say(title)} runs on an engine that cannot receive messages yet`,
    hint: 'Messages reach threads that NVX Ancile answers itself. Tell the person, who can write in that thread.',
    status: 422,
    errorClass: 'permanent',
  });

export const mailMailboxFull = (title: string) =>
  new AncileError({
    code: 'mail.mailbox_full',
    title: `${say(title)} already has ${MAIL_WAITING_MAX} messages waiting`,
    hint: 'It reads them at its next turn. Wait for that, or tell the person instead of sending more.',
    status: 429,
    errorClass: 'capacity',
    context: { limit: MAIL_WAITING_MAX },
  });

export const mailLoopGuard = (a: string, b: string, windowMs: number) =>
  new AncileError({
    code: 'mail.loop_guard',
    title: `Messages between ${say(a)} and ${say(b)} were stopped`,
    hint: `The two threads have sent each other more than ${MAIL_LOOP_MAX} messages in ${mins(windowMs)} minutes without the person. Stop sending, and tell the person what you need. Messages can go again once they write in either thread, or after ${mins(windowMs)} minutes.`,
    status: 429,
    errorClass: 'policy',
    context: { limit: MAIL_LOOP_MAX, minutes: mins(windowMs) },
  });
