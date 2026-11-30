/**
 * ------------------------------------------------------------------
 *  Title    |  The mail store: core.thread_mail
 *  Ref      |  AM1 · migration 0111_thread_mail.sql · outbox/consume.ts (applyOnce)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Keep the messages between threads and give the service
 *           |  the few questions it asks of them: what waits for a
 *           |  thread, what a run was given, what a thread sent and
 *           |  received, and how many are waiting.
 *  How      |  Two halves with one contract: Postgres, and memory for
 *           |  tests that need no database. `once` runs an effect at
 *           |  most once for a (consumer, key) pair, the way the bus's
 *           |  applyOnce does: the inbox row and the effect commit
 *           |  together, so a retry finds the row and does nothing. A
 *           |  send runs in it, with the outbox event `thread.mail.sent`
 *           |  written by the same transaction; a delivery runs in it
 *           |  per message, so a replayed turn cannot take one twice.
 *  Note     |  Row text is the person's data: nothing here logs it.
 * ------------------------------------------------------------------
 */

import type { MailKind, PayloadOf, ThreadMail } from '@nvx/contracts';
import type { Sql } from 'postgres';
import { applyOnce } from '../outbox/consume';
import type { CoreOutbox } from '../outbox/writer';

/** A message as it is written. */
export interface NewMail {
  id: string;
  workspaceId: string;
  kind: MailKind;
  fromThreadId: string | null;
  fromTitle: string;
  fromNotebookId: string | null;
  fromNotebookTitle: string | null;
  toThreadId: string;
  toTitle: string;
  toNotebookId: string | null;
  text: string;
  ref: string | null;
  /** The tool call's idempotency key; null for a notice. */
  sendKey: string | null;
  private: boolean;
  sentAt: Date;
}

export interface Announced {
  scope: { thread: string };
  correlation?: string;
}

/** What an effect run by `once` may do, all in its one transaction. */
export interface MailTxn {
  /** Takes the recipient's mailbox lock, so two senders cannot both take its last slot. */
  lock(threadId: string): Promise<void>;
  byKey(sendKey: string): Promise<ThreadMail | null>;
  /** Messages (not notices) waiting for this thread. */
  waiting(threadId: string): Promise<number>;
  /** The messages between these two threads, either way, sent since a time, oldest first: when, and from which. */
  between(a: string, b: string, since: Date): Promise<{ at: Date; from: string }[]>;
  insert(m: NewMail): Promise<ThreadMail>;
  /** A waiting message was read by this run, answering this question. */
  deliver(id: string, o: { runId: string; messageId: string; at: Date }): Promise<void>;
  /** The outbox event for a message just written, in the same transaction. */
  announced(m: ThreadMail, o: Announced): Promise<void>;
}

export interface MailStore {
  /** Run `effect` once for this consumer and key; a repeat does nothing (the bus's applyOnce). */
  once<T>(
    consumer: string,
    key: string,
    effect: (t: MailTxn) => Promise<T>,
  ): Promise<{ applied: true; value: T } | { applied: false }>;
  byKey(sendKey: string): Promise<ThreadMail | null>;
  get(id: string): Promise<ThreadMail | null>;
  /** What waits for this thread, oldest first. */
  waitingFor(threadId: string, limit: number): Promise<ThreadMail[]>;
  /**
   * What this run was given, oldest first: the messages it took, and those taken for the same question by an
   * earlier run (a run that started again, or another answer to the same question, reads the same messages).
   */
  deliveredIn(threadId: string, runId: string, messageId: string): Promise<ThreadMail[]>;
  /** What this thread sent and was not able to deliver, not yet told to a run (or told to this one). */
  returnedFor(senderThreadId: string, runId: string): Promise<ThreadMail[]>;
  markReturnedRead(ids: string[], o: { runId: string; messageId: string; at: Date }): Promise<void>;
  /** Messages this thread sent that still wait. */
  waitingFrom(senderThreadId: string): Promise<ThreadMail[]>;
  /** The recipient was deleted: the messages come back to their sender. */
  returnMail(ids: string[], at: Date): Promise<void>;
  /** A notice already told to this thread about this pair since a time? */
  hasNotice(toThreadId: string, ref: string, since: Date): Promise<boolean>;
  list(threadId: string, limit: number): Promise<{ received: ThreadMail[]; sent: ThreadMail[] }>;
  /** How many messages wait for each thread. */
  waitingCounts(): Promise<Record<string, number>>;
}

/* ---- Postgres ---------------------------------------------------------------------------------- */

interface Row {
  id: string;
  kind: MailKind;
  from_thread_id: string | null;
  from_title: string;
  from_notebook_id: string | null;
  from_notebook_title: string | null;
  to_thread_id: string;
  to_title: string;
  to_notebook_id: string | null;
  text: string;
  ref: string | null;
  sent_at: Date;
  state: ThreadMail['state'];
  delivered_at: Date | null;
  delivered_message_id: string | null;
  returned_reason: 'thread_deleted' | null;
  private: boolean;
}

const iso = (d: Date | null) => (d ? d.toISOString() : null);

export function mailOf(r: Row): ThreadMail {
  return {
    id: r.id,
    kind: r.kind,
    from_thread_id: r.from_thread_id,
    from_title: r.from_title,
    from_notebook_id: r.from_notebook_id,
    from_notebook_title: r.from_notebook_title,
    to_thread_id: r.to_thread_id,
    to_title: r.to_title,
    to_notebook_id: r.to_notebook_id,
    text: r.text,
    ref: r.ref,
    sent_at: r.sent_at.toISOString(),
    state: r.state,
    delivered_at: iso(r.delivered_at),
    delivered_message_id: r.delivered_message_id,
    returned_reason: r.returned_reason,
    private: r.private,
  };
}

class PgTxn implements MailTxn {
  constructor(
    private readonly tx: Sql,
    private readonly outbox: Pick<CoreOutbox, 'enqueue'>,
  ) {}

  async lock(threadId: string) {
    await this.tx`select pg_advisory_xact_lock(hashtext(${`mail:${threadId}`}))`;
  }

  async byKey(sendKey: string) {
    const [r] = await this.tx<Row[]>`select * from core.thread_mail where send_key = ${sendKey}`;
    return r ? mailOf(r) : null;
  }

  async waiting(threadId: string) {
    const [r] = await this.tx<{ n: string }[]>`
      select count(*)::text as n from core.thread_mail
      where to_thread_id = ${threadId} and state = 'waiting' and kind = 'mail'`;
    return Number(r?.n ?? 0);
  }

  async between(a: string, b: string, since: Date) {
    const rows = await this.tx<{ sent_at: Date; from_thread_id: string }[]>`
      select sent_at, from_thread_id from core.thread_mail
      where kind = 'mail' and sent_at >= ${since}
        and ((from_thread_id = ${a} and to_thread_id = ${b}) or (from_thread_id = ${b} and to_thread_id = ${a}))
      order by sent_at, id`;
    return rows.map((r) => ({ at: r.sent_at, from: r.from_thread_id }));
  }

  async insert(m: NewMail) {
    const [r] = await this.tx<Row[]>`
      insert into core.thread_mail (id, workspace_id, kind, from_thread_id, from_title, from_notebook_id,
        from_notebook_title, to_thread_id, to_title, to_notebook_id, text, ref, send_key, sent_at, private)
      values (${m.id}, ${m.workspaceId}, ${m.kind}, ${m.fromThreadId}, ${m.fromTitle}, ${m.fromNotebookId},
        ${m.fromNotebookTitle}, ${m.toThreadId}, ${m.toTitle}, ${m.toNotebookId}, ${m.text}, ${m.ref},
        ${m.sendKey}, ${m.sentAt}, ${m.private})
      returning *`;
    return mailOf(r as Row);
  }

  async deliver(id: string, o: { runId: string; messageId: string; at: Date }) {
    await this.tx`
      update core.thread_mail
      set state = 'delivered', delivered_at = ${o.at}, delivered_run_id = ${o.runId}, delivered_message_id = ${o.messageId}
      where id = ${id} and state = 'waiting'`;
  }

  async announced(m: ThreadMail, o: Announced) {
    const payload: PayloadOf<'thread.mail.sent'> = {
      mail_id: m.id,
      from_thread: m.from_thread_id ?? '',
      to_thread: m.to_thread_id,
    };
    await this.outbox.enqueue(this.tx, 'thread.mail.sent', payload, {
      scope: o.scope,
      principal: `agent:${m.from_thread_id ?? 'ancile'}`,
      ...(o.correlation && { correlation: o.correlation }),
    });
  }
}

export class PgMailStore implements MailStore {
  constructor(
    private readonly sql: Sql,
    private readonly outbox: Pick<CoreOutbox, 'enqueue'>,
  ) {}

  once<T>(consumer: string, key: string, effect: (t: MailTxn) => Promise<T>) {
    return applyOnce(this.sql, consumer, key, (tx) => effect(new PgTxn(tx, this.outbox)));
  }

  async byKey(sendKey: string) {
    const [r] = await this.sql<Row[]>`select * from core.thread_mail where send_key = ${sendKey}`;
    return r ? mailOf(r) : null;
  }

  async get(id: string) {
    const [r] = await this.sql<Row[]>`select * from core.thread_mail where id = ${id}`;
    return r ? mailOf(r) : null;
  }

  async waitingFor(threadId: string, limit: number) {
    const rows = await this.sql<Row[]>`
      select * from core.thread_mail
      where to_thread_id = ${threadId} and state = 'waiting'
      order by sent_at, id limit ${limit}`;
    return rows.map(mailOf);
  }

  async deliveredIn(threadId: string, runId: string, messageId: string) {
    const rows = await this.sql<Row[]>`
      select * from core.thread_mail
      where to_thread_id = ${threadId} and (delivered_run_id = ${runId} or delivered_message_id = ${messageId})
      order by sent_at, id`;
    return rows.map(mailOf);
  }

  async returnedFor(senderThreadId: string, runId: string) {
    const rows = await this.sql<Row[]>`
      select * from core.thread_mail
      where from_thread_id = ${senderThreadId} and state = 'returned' and kind = 'mail'
        and (returned_run_id is null or returned_run_id = ${runId})
      order by sent_at, id`;
    return rows.map(mailOf);
  }

  async markReturnedRead(ids: string[], o: { runId: string; messageId: string; at: Date }) {
    if (!ids.length) return;
    await this.sql`
      update core.thread_mail
      set returned_run_id = ${o.runId}, returned_message_id = ${o.messageId}
      where id in ${this.sql(ids)} and returned_run_id is null`;
  }

  async waitingFrom(senderThreadId: string) {
    const rows = await this.sql<Row[]>`
      select * from core.thread_mail
      where from_thread_id = ${senderThreadId} and state = 'waiting' and kind = 'mail'
      order by sent_at, id`;
    return rows.map(mailOf);
  }

  async returnMail(ids: string[], at: Date) {
    if (!ids.length) return;
    await this.sql`
      update core.thread_mail
      set state = 'returned', returned_at = ${at}, returned_reason = 'thread_deleted'
      where id in ${this.sql(ids)} and state = 'waiting'`;
  }

  async hasNotice(toThreadId: string, ref: string, since: Date) {
    const [r] = await this.sql<{ one: number }[]>`
      select 1 as one from core.thread_mail
      where kind = 'notice' and to_thread_id = ${toThreadId} and ref = ${ref} and sent_at >= ${since} limit 1`;
    return !!r;
  }

  async list(threadId: string, limit: number) {
    const received = await this.sql<Row[]>`
      select * from core.thread_mail
      where to_thread_id = ${threadId} order by sent_at desc, id desc limit ${limit}`;
    const sent = await this.sql<Row[]>`
      select * from core.thread_mail
      where from_thread_id = ${threadId} and kind = 'mail' order by sent_at desc, id desc limit ${limit}`;
    return { received: received.map(mailOf).reverse(), sent: sent.map(mailOf).reverse() };
  }

  async waitingCounts() {
    const rows = await this.sql<{ to_thread_id: string; n: string }[]>`
      select to_thread_id, count(*)::text as n from core.thread_mail where state = 'waiting' group by 1`;
    return Object.fromEntries(rows.map((r) => [r.to_thread_id, Number(r.n)]));
  }
}

/* ---- memory (tests with no database) -------------------------------------------------------- */

interface Held extends ThreadMail {
  sendKey: string | null;
  deliveredRun: string | null;
  returnedRun: string | null;
  workspaceId: string;
}

export class MemoryMailStore implements MailStore {
  readonly rows: Held[] = [];
  /** The events the sends wrote, as the outbox would hold them. */
  readonly events: { topic: string; payload: unknown; scope: { thread: string } }[] = [];
  private readonly applied = new Set<string>();

  private txn(): MailTxn {
    return {
      lock: async () => undefined,
      byKey: async (k) => this.byKey(k),
      waiting: async (t) =>
        this.rows.filter((r) => r.to_thread_id === t && r.state === 'waiting' && r.kind === 'mail').length,
      between: async (a, b, since) =>
        this.rows
          .filter(
            (r) =>
              r.kind === 'mail' &&
              Date.parse(r.sent_at) >= since.getTime() &&
              ((r.from_thread_id === a && r.to_thread_id === b) ||
                (r.from_thread_id === b && r.to_thread_id === a)),
          )
          .map((r) => ({ at: new Date(r.sent_at), from: r.from_thread_id as string, id: r.id }))
          .sort((x, y) => x.at.getTime() - y.at.getTime() || x.id.localeCompare(y.id))
          .map(({ at, from }) => ({ at, from })),
      insert: async (m) => {
        const held: Held = {
          id: m.id,
          kind: m.kind,
          from_thread_id: m.fromThreadId,
          from_title: m.fromTitle,
          from_notebook_id: m.fromNotebookId,
          from_notebook_title: m.fromNotebookTitle,
          to_thread_id: m.toThreadId,
          to_title: m.toTitle,
          to_notebook_id: m.toNotebookId,
          text: m.text,
          ref: m.ref,
          sent_at: m.sentAt.toISOString(),
          state: 'waiting',
          delivered_at: null,
          delivered_message_id: null,
          returned_reason: null,
          private: m.private,
          sendKey: m.sendKey,
          deliveredRun: null,
          returnedRun: null,
          workspaceId: m.workspaceId,
        };
        this.rows.push(held);
        return view(held);
      },
      deliver: async (id, o) => {
        const r = this.rows.find((x) => x.id === id && x.state === 'waiting');
        if (!r) return;
        r.state = 'delivered';
        r.delivered_at = o.at.toISOString();
        r.deliveredRun = o.runId;
        r.delivered_message_id = o.messageId;
      },
      announced: async (m, o) => {
        this.events.push({
          topic: 'thread.mail.sent',
          payload: { mail_id: m.id, from_thread: m.from_thread_id ?? '', to_thread: m.to_thread_id },
          scope: o.scope,
        });
      },
    };
  }

  async once<T>(consumer: string, key: string, effect: (t: MailTxn) => Promise<T>) {
    const mark = `${consumer}|${key}`;
    if (this.applied.has(mark)) return { applied: false } as const;
    // An effect that throws leaves no mark and no row, as a rolled-back transaction does.
    const before = this.rows.length;
    const events = this.events.length;
    try {
      const value = await effect(this.txn());
      this.applied.add(mark);
      return { applied: true, value } as const;
    } catch (err) {
      this.rows.length = before;
      this.events.length = events;
      throw err;
    }
  }

  async byKey(sendKey: string) {
    const r = this.rows.find((x) => x.sendKey === sendKey);
    return r ? view(r) : null;
  }

  async get(id: string) {
    const r = this.rows.find((x) => x.id === id);
    return r ? view(r) : null;
  }

  async waitingFor(threadId: string, limit: number) {
    return this.rows
      .filter((r) => r.to_thread_id === threadId && r.state === 'waiting')
      .sort(bySent)
      .slice(0, limit)
      .map(view);
  }

  async deliveredIn(threadId: string, runId: string, messageId: string) {
    return this.rows
      .filter(
        (r) =>
          r.to_thread_id === threadId && (r.deliveredRun === runId || r.delivered_message_id === messageId),
      )
      .sort(bySent)
      .map(view);
  }

  async returnedFor(senderThreadId: string, runId: string) {
    return this.rows
      .filter(
        (r) =>
          r.from_thread_id === senderThreadId &&
          r.state === 'returned' &&
          r.kind === 'mail' &&
          (r.returnedRun === null || r.returnedRun === runId),
      )
      .sort(bySent)
      .map(view);
  }

  async markReturnedRead(ids: string[], o: { runId: string }) {
    for (const r of this.rows) if (ids.includes(r.id) && r.returnedRun === null) r.returnedRun = o.runId;
  }

  async waitingFrom(senderThreadId: string) {
    return this.rows
      .filter((r) => r.from_thread_id === senderThreadId && r.state === 'waiting' && r.kind === 'mail')
      .sort(bySent)
      .map(view);
  }

  async returnMail(ids: string[]) {
    for (const r of this.rows)
      if (ids.includes(r.id) && r.state === 'waiting') {
        r.state = 'returned';
        r.returned_reason = 'thread_deleted';
      }
  }

  async hasNotice(toThreadId: string, ref: string, since: Date) {
    return this.rows.some(
      (r) =>
        r.kind === 'notice' &&
        r.to_thread_id === toThreadId &&
        r.ref === ref &&
        Date.parse(r.sent_at) >= since.getTime(),
    );
  }

  async list(threadId: string, limit: number) {
    const received = this.rows
      .filter((r) => r.to_thread_id === threadId)
      .sort(bySent)
      .slice(-limit);
    const sent = this.rows
      .filter((r) => r.from_thread_id === threadId && r.kind === 'mail')
      .sort(bySent)
      .slice(-limit);
    return { received: received.map(view), sent: sent.map(view) };
  }

  async waitingCounts() {
    const out: Record<string, number> = {};
    for (const r of this.rows)
      if (r.state === 'waiting') out[r.to_thread_id] = (out[r.to_thread_id] ?? 0) + 1;
    return out;
  }
}

const bySent = (a: ThreadMail, b: ThreadMail) =>
  a.sent_at.localeCompare(b.sent_at) || a.id.localeCompare(b.id);

/** A held row as the API shape (without the store's own fields). */
function view(h: Held): ThreadMail {
  const { sendKey: _k, deliveredRun: _d, returnedRun: _r, workspaceId: _w, ...mail } = h;
  return mail;
}
