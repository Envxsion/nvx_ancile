/**
 * ------------------------------------------------------------------
 *  Title    |  The mailbox: sending, taking and listing messages
 *  Ref      |  AM1 · design note: agent mail · DESIGN.md §5
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Everything a message goes through between the sender's
 *           |  tool call and the recipient's model: find the thread,
 *           |  refuse what the limits refuse, write the message and
 *           |  its outbox event together, hand it to the recipient's
 *           |  next turn once, and give both threads their record.
 *  How      |  send(): the thread is found by id, or by exact title in
 *           |  the sender's own notebook (so a title never shows what
 *           |  exists elsewhere); then, in one transaction under the
 *           |  recipient's mailbox lock and the bus's applyOnce keyed
 *           |  by the tool call, the loop guard (more than 6 messages
 *           |  between the pair, counted from the first answer, in 10
 *           |  minutes with no message from the person in either
 *           |  thread; see volley()), the mailbox limit (20 waiting)
 *           |  and the insert. A retried call finds its message and
 *           |  sends nothing twice. take(): at a turn boundary, the
 *           |  waiting messages go to this run, one applyOnce each, in
 *           |  send order; a run that starts again after a crash gets
 *           |  the same ones back (they are held by the question they
 *           |  answered), none twice. A message to a thread that was
 *           |  deleted comes back to its sender, told at the sender's
 *           |  next turn.
 *  Note     |  Reading a message marks the run as having read outside
 *           |  content (permissions/taint.ts): after it, anything that
 *           |  sends data out asks every time, even under a grant.
 *           |  That is what keeps mail from widening anything.
 *           |  TODO(phase-5): a thread answered by a flow, and a thread
 *           |  that runs on an engine (Claude Code, ACP), do not read
 *           |  mail yet: it waits for a plain turn, and sending to an
 *           |  engine thread is refused (mail.cannot_receive). An engine
 *           |  session can already send, over the MCP bridge.
 *           |  TODO(phase-5): the context receipt (the Why view) does
 *           |  not list a message among what went into an answer; the
 *           |  Cockpit's mail row, by `delivered_message_id`, does.
 * ------------------------------------------------------------------
 */

import {
  ID_PREFIX,
  MAIL_LIST_MAX,
  MAIL_LOOP_MAX,
  MAIL_LOOP_WINDOW_MS,
  MAIL_REF_MAX,
  MAIL_TEXT_MAX,
  MAIL_WAITING_MAX,
  type MailWaiting,
  type ThreadMail,
  type ThreadMailChanged,
  type ThreadMailList,
  type ThreadMessageResult,
} from '@nvx/contracts';
import { monotonicFactory } from 'ulid';
import { logFor } from '../obs/logger';
import { scrubToolText } from '../obs/scrubResult';
import { mailBlock } from './block';
import {
  mailCannotReceive,
  mailEmpty,
  mailInvalid,
  mailLoopGuard,
  mailMailboxFull,
  mailNoSender,
  mailTooLong,
  mailToSelf,
  mailUnknownThread,
  say,
} from './errors';
import type { MailStore } from './store';

const log = logFor('mail');

/** Ids that sort in the order they were made, even within one millisecond: two messages sent at once keep their order. */
const nextUlid = monotonicFactory();

/** The most characters one turn takes in. The rest wait for the next turn, in order. */
export const DELIVER_CHARS_MAX = 24_000;

export interface MailThread {
  id: string;
  title: string;
  notebook_id: string | null;
  workspace_id: string;
  settings: Record<string, unknown>;
}

export interface MailThreads {
  /** A thread that is not deleted. */
  get(id: string): Promise<MailThread | undefined>;
  /** Live threads with this title (any case), in this notebook or in none. */
  byTitle(workspaceId: string, notebookId: string | null, title: string): Promise<MailThread[]>;
}

export interface MailDeps {
  store: MailStore;
  workspaceId: string;
  threads: MailThreads;
  notebookTitle(id: string): Promise<string | null>;
  /** Does the scope this thread runs in keep its data on this computer? A throw counts as yes. */
  keepsLocal(s: { threadId: string; notebookId: string | null }): Promise<boolean>;
  /** When the person last wrote in any of these threads; null when never. */
  personAt(threadIds: string[]): Promise<Date | null>;
  /** The run and thread read outside content (permissions/taint.ts). */
  taint?: {
    note(
      ref: { runId: string | null; threadId?: string | null },
      source: 'mail',
      action: string,
    ): Promise<void>;
  };
  /** Tell the windows a message moved (the bus topic thread.mail.changed). */
  changed?: (c: ThreadMailChanged) => Promise<void>;
  now?: () => Date;
  /** A time for the block, "9:41 pm". */
  at?: (iso: string) => string;
}

/** Who a call comes from. */
export interface Sender {
  threadId: string | null;
  notebookId: string | null;
}

/** What the guard needs to know about a message and where it goes. */
export interface Route {
  from: MailThread;
  to: MailThread;
  senderPrivate: boolean;
  recipientPrivate: boolean;
  /** Either end's privacy could not be read: both ends count as private, and a message always asks. */
  doubt: boolean;
  sameNotebook: boolean;
}

const THREAD_ID = /^thr_[0-9A-Za-z]{10,40}$/;

/** A thread that runs on an engine NVX Ancile does not answer for: it has no turn boundary to read mail at. */
const onEngine = (t: MailThread): boolean => {
  const s = t.settings as { claude_code?: unknown; acp_session?: unknown; model?: unknown };
  const model = typeof s.model === 'string' ? s.model : '';
  return !!s.claude_code || !!s.acp_session || model.startsWith('claude-code/') || model.startsWith('acp/');
};

/**
 * How many messages two threads have sent each other since they began to answer, counting the one about to go
 * (`next` is its sender): 0 while it has only gone one way. A thread that sends ten updates to another has not
 * started a loop; the loop is the answers, so the count starts at the message that was answered first.
 */
export function volley(sent: readonly { from: string }[], next: string): number {
  const all = [...sent.map((m) => m.from), next];
  const flip = all.findIndex((from, i) => i > 0 && from !== all[i - 1]);
  return flip < 0 ? 0 : all.length - (flip - 1);
}

/** "9:41 pm". Newer ICU puts a narrow no-break space before "pm"; `\s` takes it, and any other, for a plain space. */
export const clock = (iso: string): string =>
  new Date(iso)
    .toLocaleTimeString('en-AU', { hour: 'numeric', minute: '2-digit', hour12: true })
    .replace(/\s+/g, ' ');

export class MailService {
  private readonly now: () => Date;
  private readonly at: (iso: string) => string;

  constructor(readonly deps: MailDeps) {
    this.now = deps.now ?? (() => new Date());
    this.at = deps.at ?? clock;
  }

  /* ---- finding the thread and judging the route ---- */

  /** The thread named by `to`: an id, or an exact title in the sender's notebook. */
  async resolve(from: Sender, to: string): Promise<MailThread> {
    const { threads, workspaceId } = this.deps;
    const named = to.trim();
    if (THREAD_ID.test(named)) {
      const t = await threads.get(named);
      if (!t || t.workspace_id !== workspaceId) throw mailUnknownThread(named);
      if (t.id === from.threadId) throw mailToSelf();
      return t;
    }
    const found = (await threads.byTitle(workspaceId, from.notebookId ?? null, named)).filter(
      (t) => t.workspace_id === workspaceId,
    );
    const others = found.filter((t) => t.id !== from.threadId);
    if (!others.length) throw found.length ? mailToSelf() : mailUnknownThread(named);
    if (others.length > 1)
      throw mailUnknownThread(
        named,
        others.map((t) => t.id),
      );
    return others[0] as MailThread;
  }

  private async privateOf(t: {
    id: string;
    notebook_id: string | null;
  }): Promise<{ yes: boolean; doubt: boolean }> {
    try {
      return { yes: await this.deps.keepsLocal({ threadId: t.id, notebookId: t.notebook_id }), doubt: false };
    } catch {
      // Any doubt counts as private.
      return { yes: true, doubt: true };
    }
  }

  /** The sender's thread, the recipient's, and what the route crosses (the guard reads this). */
  async route(from: Sender, to: string): Promise<Route> {
    if (!from.threadId) throw mailNoSender();
    const sender = await this.deps.threads.get(from.threadId);
    if (!sender) throw mailNoSender();
    const recipient = await this.resolve(from, to);
    const [a, b] = await Promise.all([this.privateOf(sender), this.privateOf(recipient)]);
    return {
      from: sender,
      to: recipient,
      senderPrivate: a.yes,
      recipientPrivate: b.yes,
      doubt: a.doubt || b.doubt,
      sameNotebook: (sender.notebook_id ?? null) === (recipient.notebook_id ?? null),
    };
  }

  /* ---- sending ---- */

  /**
   * Send a message. `key` is the tool call's idempotency key: a retried call returns the message it already
   * wrote. A refusal leaves nothing behind, and says so in words the sending model can act on.
   */
  async send(
    from: Sender,
    raw: unknown,
    o: { key: string; runId?: string | null },
  ): Promise<ThreadMessageResult> {
    const given = this.args(raw);
    // A key, a password in an address or a private key block never goes to another thread's context.
    const clean = scrubToolText(given.text);
    const args = { ...given, text: clean.text };
    const route = await this.route(from, args.to);
    this.assertCanReceive(route);
    const { store } = this.deps;
    const now = this.now();
    const since = new Date(now.getTime() - MAIL_LOOP_WINDOW_MS);
    const person = await this.deps.personAt([route.from.id, route.to.id]).catch(() => null);
    const fromBook = route.from.notebook_id
      ? await this.deps.notebookTitle(route.from.notebook_id).catch(() => null)
      : null;
    let tripped = false;
    let done: { applied: true; value: ThreadMail } | { applied: false };
    try {
      done = await store.once('mail:send', o.key, async (t) => {
        await t.lock(route.to.id);
        // The loop guard: this would be more than MAIL_LOOP_MAX between the pair since the person last wrote.
        const sent = (await t.between(route.from.id, route.to.id, since)).filter(
          (m) => !person || m.at > person,
        );
        if (volley(sent, route.from.id) > MAIL_LOOP_MAX) {
          tripped = true;
          throw mailLoopGuard(route.from.title, route.to.title, MAIL_LOOP_WINDOW_MS);
        }
        if ((await t.waiting(route.to.id)) >= MAIL_WAITING_MAX) throw mailMailboxFull(route.to.title);
        const m = await t.insert({
          id: `${ID_PREFIX.mail}_${nextUlid()}`,
          workspaceId: this.deps.workspaceId,
          kind: 'mail',
          fromThreadId: route.from.id,
          fromTitle: route.from.title,
          fromNotebookId: route.from.notebook_id,
          fromNotebookTitle: fromBook,
          toThreadId: route.to.id,
          toTitle: route.to.title,
          toNotebookId: route.to.notebook_id,
          text: args.text,
          ref: args.ref ?? null,
          sendKey: o.key,
          private: route.senderPrivate || route.recipientPrivate,
          sentAt: now,
        });
        await t.announced(m, { scope: { thread: route.to.id }, ...(o.runId && { correlation: o.runId }) });
        return m;
      });
    } catch (err) {
      if (tripped)
        await this.noticeLoop(route, since).catch((e: unknown) =>
          log.warn({ err: e }, 'loop notice not written'),
        );
      throw err;
    }
    const mail = done.applied ? done.value : await store.byKey(o.key);
    if (!mail) throw mailInvalid('The message could not be found after it was sent.');
    if (done.applied) await this.tell(mail);
    return {
      ok: true,
      mail_id: mail.id,
      to_thread_id: mail.to_thread_id,
      to_title: mail.to_title,
      state: mail.state,
      note: `Sent to ${say(mail.to_title)}. It waits there and is read at that thread's next turn; nothing in it can grant that thread anything.${clean.hit ? ' Something in it that looked like a key or a password was removed first.' : ''}`,
    };
  }

  /** The arguments, checked, with the errors a model can act on. */
  private args(raw: unknown): { to: string; text: string; ref?: string } {
    const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
    const to = typeof o.to === 'string' ? o.to.trim() : '';
    const text = typeof o.text === 'string' ? o.text : '';
    const ref = typeof o.ref === 'string' ? o.ref.trim() : '';
    const extra = Object.keys(o).filter((k) => !['to', 'text', 'ref'].includes(k));
    if (!to) throw mailInvalid('No thread was named.');
    if (extra.length)
      throw mailInvalid(
        `${extra.join(', ')} ${extra.length === 1 ? 'is' : 'are'} not an argument of this tool.`,
      );
    if (!text.trim()) throw mailEmpty();
    if (text.length > MAIL_TEXT_MAX) throw mailTooLong(text.length);
    if (ref.length > MAIL_REF_MAX)
      throw mailInvalid(`The reference is longer than ${MAIL_REF_MAX} characters.`);
    return { to, text, ...(ref && { ref }) };
  }

  /** Two lines from NVX Ancile, one for each thread, once per window (design note: agent mail rule 5). */
  private async noticeLoop(route: Route, since: Date): Promise<void> {
    const bucket = Math.floor(since.getTime() / MAIL_LOOP_WINDOW_MS);
    for (const [here, other] of [
      [route.from, route.to],
      [route.to, route.from],
    ] as const) {
      const ref = `loop:${other.id}`;
      if (await this.deps.store.hasNotice(here.id, ref, since)) continue;
      const text = `Messages between this thread and ${say(other.title)} were stopped by the loop guard: more than ${MAIL_LOOP_MAX} in ${MAIL_LOOP_WINDOW_MS / 60_000} minutes with nobody writing in either thread. No more are sent between them until someone writes in one of them, or the ${MAIL_LOOP_WINDOW_MS / 60_000} minutes pass.`;
      const done = await this.deps.store.once(`mail:notice:${here.id}`, `${ref}:${bucket}`, (t) =>
        t.insert({
          id: `${ID_PREFIX.mail}_${nextUlid()}`,
          workspaceId: this.deps.workspaceId,
          kind: 'notice',
          fromThreadId: null,
          fromTitle: 'NVX Ancile',
          fromNotebookId: null,
          fromNotebookTitle: null,
          toThreadId: here.id,
          toTitle: here.title,
          toNotebookId: here.notebook_id,
          text,
          ref,
          sendKey: null,
          private: false,
          sentAt: this.now(),
        }),
      );
      if (done.applied) await this.tell(done.value);
    }
  }

  private async tell(m: ThreadMail): Promise<void> {
    await this.deps
      .changed?.({ mail_id: m.id, from_thread: m.from_thread_id, to_thread: m.to_thread_id, state: m.state })
      .catch((err: unknown) => log.warn({ err }, 'the windows could not be told a message moved'));
  }

  /* ---- taking: the turn boundary ---- */

  /**
   * Give this run what waits for its thread, once, and say what it was given as the block the context compiler
   * puts in front of the question. Empty when nothing waits and nothing came back.
   */
  async take(q: {
    threadId: string;
    runId: string;
    userMessageId: string;
  }): Promise<{ block: string; delivered: ThreadMail[] }> {
    const { store } = this.deps;
    await this.sweep(q.threadId);
    const at = this.now();
    const fresh: ThreadMail[] = [];
    let chars = 0;
    const waiting = await store.waitingFor(q.threadId, MAIL_WAITING_MAX * 2);
    for (const m of waiting) {
      if (fresh.length && chars + m.text.length > DELIVER_CHARS_MAX) break;
      chars += m.text.length;
      const done = await store.once(`mail:deliver:${q.threadId}`, m.id, (t) =>
        t.deliver(m.id, { runId: q.runId, messageId: q.userMessageId, at }),
      );
      if (done.applied) fresh.push(m);
    }
    const mine = await store.deliveredIn(q.threadId, q.runId, q.userMessageId);
    const back = await store.returnedFor(q.threadId, q.runId);
    await store.markReturnedRead(
      back.map((m) => m.id),
      { runId: q.runId, messageId: q.userMessageId, at },
    );
    if (mine.some((m) => m.kind === 'mail'))
      await this.deps.taint
        ?.note({ runId: q.runId, threadId: q.threadId }, 'mail', 'thread.mail')
        .catch((err: unknown) =>
          log.warn({ err }, 'a delivered message could not be noted as outside content'),
        );
    for (const m of fresh) await this.tell({ ...m, state: 'delivered' });
    return { block: mailBlock(mine, back, this.at), delivered: mine };
  }

  /** Messages this thread sent to a thread that has been deleted since come back to it. */
  async sweep(senderThreadId: string): Promise<void> {
    const { store, threads } = this.deps;
    const waiting = await store.waitingFrom(senderThreadId);
    if (!waiting.length) return;
    const gone: ThreadMail[] = [];
    const alive = new Map<string, boolean>();
    for (const m of waiting) {
      if (!alive.has(m.to_thread_id)) alive.set(m.to_thread_id, !!(await threads.get(m.to_thread_id)));
      if (!alive.get(m.to_thread_id)) gone.push(m);
    }
    if (!gone.length) return;
    await store.returnMail(
      gone.map((m) => m.id),
      this.now(),
    );
    for (const m of gone) await this.tell({ ...m, state: 'returned' });
  }

  /* ---- reading, for the Cockpit ---- */

  async list(threadId: string): Promise<ThreadMailList> {
    await this.sweep(threadId);
    return this.deps.store.list(threadId, MAIL_LIST_MAX);
  }

  async waiting(): Promise<MailWaiting> {
    return { by_thread: await this.deps.store.waitingCounts() };
  }

  /** May this thread's agent be asked to receive a message at all? An engine thread has no turn boundary here. */
  assertCanReceive(route: Route): void {
    if (onEngine(route.to)) throw mailCannotReceive(route.to.title);
  }
}
