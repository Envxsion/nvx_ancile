/**
 * ------------------------------------------------------------------
 *  Title    |  The mail topics on the bus
 *  Ref      |  AM1 · mail.ts · bus.ts (IB1a) · docs/events.md
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Two topics: `thread.mail.sent` (a message was written,
 *           |  recorded in the outbox with the message itself, so the
 *           |  wake consumer sees it once) and `thread.mail.changed`
 *           |  (a message was delivered, or came back).
 *  How      |  Kept apart from bus.ts, which is in the Cockpit's first
 *           |  download. The payloads are ids and an enum, never the
 *           |  text: the text is in core.thread_mail, read by the
 *           |  routes in mail.ts. The Cockpit reads again when one
 *           |  goes by.
 *  Note     |  Trust `tool`: a message is written by another agent. No
 *           |  content field, subscribers `session`: nothing here can
 *           |  reach an extension or leave this computer.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';
import type { Topic } from './bus';
import { MailState } from './mail';

export const ThreadMailSent = z.object({
  mail_id: z.string(),
  from_thread: z.string(),
  to_thread: z.string(),
});
export type ThreadMailSent = z.infer<typeof ThreadMailSent>;

export const ThreadMailChanged = z.object({
  mail_id: z.string(),
  from_thread: z.string().nullable(),
  to_thread: z.string(),
  state: MailState,
});
export type ThreadMailChanged = z.infer<typeof ThreadMailChanged>;

const sent: Topic<ThreadMailSent> = {
  name: 'thread.mail.sent',
  kind: 'event',
  v: 1,
  schema: ThreadMailSent,
  versions: [
    {
      v: 1,
      schema: ThreadMailSent,
      fixtures: [{ mail_id: 'tml_1', from_thread: 'thr_1', to_thread: 'thr_2' }],
    },
  ],
  durability: 'durable',
  // Every message counts: a burst is not one message.
  merge: 'none',
  content: [],
  publishers: ['core'],
  subscribers: 'session',
  retention_days: 7,
  trust: 'tool',
  key: (p) => p.mail_id,
  scope: (p) => ({ thread: p.to_thread }),
};

const changed: Topic<ThreadMailChanged> = {
  name: 'thread.mail.changed',
  kind: 'event',
  v: 1,
  schema: ThreadMailChanged,
  versions: [
    {
      v: 1,
      schema: ThreadMailChanged,
      fixtures: [{ mail_id: 'tml_1', from_thread: 'thr_1', to_thread: 'thr_2', state: 'delivered' }],
    },
  ],
  durability: 'durable',
  merge: 'latest',
  content: [],
  publishers: ['core'],
  subscribers: 'session',
  retention_days: 7,
  trust: 'own',
  key: (p) => p.mail_id,
  scope: (p) => ({ thread: p.to_thread }),
};

/** AM1's topics, registered in bus.ts's TOPICS. */
export const MAIL_TOPICS = { 'thread.mail.sent': sent, 'thread.mail.changed': changed } as const;
