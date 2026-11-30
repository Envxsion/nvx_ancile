/**
 * ------------------------------------------------------------------
 *  Title    |  Agent mail between threads
 *  Ref      |  AM1 · design note: agent mail · DESIGN.md §5
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  What one thread's agent says to another thread and what
 *           |  the Cockpit shows of it: the `thread_message` tool's
 *           |  arguments, the mail record, the limits, and the lists
 *           |  the Cockpit reads.
 *  How      |  A message is a row (core.thread_mail) written in one
 *           |  transaction with the outbox event `thread.mail.sent`
 *           |  (mail-topics.ts). It waits until the recipient's next
 *           |  turn, which reads it through the context compiler as
 *           |  data in a fenced block. A message to a thread that was
 *           |  deleted comes back to the sender. A notice (`kind:
 *           |  notice`) is NVX Ancile's own line, never an agent's.
 *  Note     |  Mail text is tool-trust content: it can never approve,
 *           |  change a permission, a scope or the autonomy tier, or
 *           |  count as the person's instruction. The limits below are
 *           |  the note's numbers: change one here and the tool, the
 *           |  store, the Cockpit and docs/api.md follow.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';

/** Messages waiting for one thread at most; a full mailbox refuses the next one. */
export const MAIL_WAITING_MAX = 20;
/** Characters in one message at most. */
export const MAIL_TEXT_MAX = 4_000;
/** The longest reference a message may carry (a note id, a message id, a short pointer). */
export const MAIL_REF_MAX = 200;
/** The loop guard: more than this many messages between two threads... */
export const MAIL_LOOP_MAX = 6;
/** ...within this long, with no message from the person in either thread, stops the pair. */
export const MAIL_LOOP_WINDOW_MS = 10 * 60_000;
/** Mail rows one list answers with, each way. */
export const MAIL_LIST_MAX = 100;

/** The action the permission gate sees (config/tools.yaml `tools.thread.message`, a scope's tool list). */
export const MAIL_ACTION = 'thread.message';
/** The tool's name as a model sees it. */
export const MAIL_TOOL = 'thread_message';

/**
 * `thread_message { to, text, ref? }`. `to` is a thread id (`thr_…`) or the exact title of a thread in the
 * sender's own notebook. A thread in another notebook is named by its id only, so a title never reveals
 * whether a thread exists elsewhere.
 */
export const ThreadMessageArgs = z
  .object({
    to: z.string().trim().min(1).max(200),
    text: z.string().max(MAIL_TEXT_MAX),
    ref: z.string().trim().max(MAIL_REF_MAX).optional(),
  })
  .strict();
export type ThreadMessageArgs = z.infer<typeof ThreadMessageArgs>;

/** waiting: not read yet. delivered: the recipient's turn read it. returned: the recipient was deleted first. */
export const MailState = z.enum(['waiting', 'delivered', 'returned']);
export type MailState = z.infer<typeof MailState>;

/** mail: an agent's message. notice: NVX Ancile's own line (a loop stopped), never from an agent. */
export const MailKind = z.enum(['mail', 'notice']);
export type MailKind = z.infer<typeof MailKind>;

export const ThreadMail = z.object({
  id: z.string(),
  kind: MailKind,
  /** The sending thread; null for a notice, or after the sender was deleted for good. */
  from_thread_id: z.string().nullable(),
  /** The sender's title when it was sent (a title may change later). */
  from_title: z.string(),
  from_notebook_id: z.string().nullable(),
  from_notebook_title: z.string().nullable(),
  to_thread_id: z.string(),
  to_title: z.string(),
  to_notebook_id: z.string().nullable(),
  text: z.string(),
  ref: z.string().nullable(),
  sent_at: z.string(),
  state: MailState,
  delivered_at: z.string().nullable(),
  /** The question the delivering turn answered: the Cockpit shows the mail before it. */
  delivered_message_id: z.string().nullable(),
  returned_reason: z.literal('thread_deleted').nullable(),
  /** Either end keeps its data on this computer. */
  private: z.boolean(),
});
export type ThreadMail = z.infer<typeof ThreadMail>;

/** `GET /threads/:id/mail`: what this thread received (waiting or read) and what it sent, newest last. */
export const ThreadMailList = z.object({
  received: z.array(ThreadMail),
  sent: z.array(ThreadMail),
});
export type ThreadMailList = z.infer<typeof ThreadMailList>;

/** `GET /mail/waiting`: how many messages wait for each thread's next turn (threads with none are left out). */
export const MailWaiting = z.object({ by_thread: z.record(z.string(), z.number().int().positive()) });
export type MailWaiting = z.infer<typeof MailWaiting>;

/** What `thread_message` answers when it worked: the model reads this; nothing in it can be an instruction. */
export const ThreadMessageResult = z.object({
  ok: z.literal(true),
  mail_id: z.string(),
  to_thread_id: z.string(),
  to_title: z.string(),
  state: MailState,
  note: z.string(),
});
export type ThreadMessageResult = z.infer<typeof ThreadMessageResult>;

/** The words under a delivered message and the sender's sent note (design note: agent mail rule 4). */
export function sentLine(m: Pick<ThreadMail, 'state' | 'to_title'>, at: string | null): string {
  if (m.state === 'returned') return `Not delivered: the thread ${m.to_title} was deleted`;
  if (m.state === 'delivered') return `Sent to ${m.to_title}, delivered${at ? ` at ${at}` : ''}`;
  return `Sent to ${m.to_title}, waiting for its next turn`;
}
