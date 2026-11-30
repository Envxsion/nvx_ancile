/**
 * ------------------------------------------------------------------
 *  Title    |  Agent mail against a real Postgres
 *  Ref      |  AM1 · migration 0111_thread_mail.sql · outbox/consume.ts (applyOnce)
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  What the in-memory store promises, kept by the real one:
 *           |  a message and its outbox event commit together or not at
 *           |  all; a retried send writes nothing twice; a run takes
 *           |  each message once and again after a crash; the last
 *           |  slot of a mailbox goes to one of two senders, not both;
 *           |  a thread's mail goes with it when it is purged.
 *  How      |  Needs CORE_TEST_DATABASE_URL; the file gets a database
 *           |  of its own, migrated from the real files.
 * ------------------------------------------------------------------
 */

import { type BusEnvelope, MAIL_WAITING_MAX } from '@nvx/contracts';
import type { Sql } from 'postgres';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, inject, it, vi } from 'vitest';
import { ensureOwner, type Owner } from '../../src/db/bootstrap';
import { migrate } from '../../src/db/migrate';
import { MemoryEventBus } from '../../src/events/bus';
import { MailService } from '../../src/mail/service';
import { PgMailStore } from '../../src/mail/store';
import { MailWaker } from '../../src/mail/wake';
import { OutboxRelay } from '../../src/outbox/relay';
import { CoreOutbox } from '../../src/outbox/writer';
import { purgeThreads } from '../../src/threads/purge-plan';
import { PgThreadRepo } from '../../src/threads/repo';
import { PgMailThreads } from '../../src/wiring/am1';
import { type Throwaway, throwawayDb } from '../support/throwaway-db';

const base = inject('pgUrl');

describe.skipIf(!base)('agent mail (postgres)', () => {
  let db: Throwaway;
  let sql: Sql;
  let owner: Owner;
  let repo: PgThreadRepo;
  let mail: MailService;
  let store: PgMailStore;
  const N = { research: 'nbk_RESEARCH', vault: 'nbk_VAULT' };
  let n = 0;

  const thread = async (title: string, notebook: string | null = N.research) => {
    const t = await repo.createThread({
      id: `thr_PGMAIL${String(++n).padStart(18, '0')}`,
      workspace_id: owner.workspaceId,
      title,
      notebook_id: notebook,
    });
    return t.id;
  };
  const send = (from: string, to: string, text: string, key = `k_${++n}`) =>
    mail.send({ threadId: from, notebookId: N.research }, { to, text }, { key });

  beforeAll(async () => {
    db = await throwawayDb(base as string, 'ancile_coretest_mail');
    sql = db.sql;
    await migrate(sql);
    owner = await ensureOwner(sql);
    for (const [id, title] of [
      [N.research, 'Research'],
      [N.vault, 'Vault'],
    ] as const)
      await sql`insert into core.notebooks (id, workspace_id, title, slug, memory_path)
        values (${id}, ${owner.workspaceId}, ${title}, ${id.toLowerCase()}, ${`notebooks/${id}`})`;
    repo = new PgThreadRepo(sql);
  });

  afterAll(async () => {
    await db?.drop();
  });

  beforeEach(async () => {
    await sql`truncate core.thread_mail, core.bus_outbox, core.bus_inbox`;
    const outbox = new CoreOutbox({ bus: new MemoryEventBus() });
    store = new PgMailStore(sql, outbox);
    mail = new MailService({
      store,
      workspaceId: owner.workspaceId,
      threads: new PgMailThreads(sql),
      notebookTitle: async (id) =>
        (await sql<{ title: string }[]>`select title from core.notebooks where id = ${id}`)[0]?.title ?? null,
      keepsLocal: async () => false,
      personAt: async (ids) => {
        const [r] = await sql<{ at: Date | null }[]>`
          select max(created_at) as at from core.messages
          where thread_id in ${sql(ids)} and role = 'user' and provenance->>'typed_by_person' = 'true'`;
        return r?.at ?? null;
      },
    });
  });

  it('sends in one transaction with its outbox event, which names the message and no text', async () => {
    const a = await thread('Drift report');
    const b = await thread('Writing');
    const r = await send(a, b, 'the quartz figure is seventy-seven');
    const rows = await sql<{ topic: string; key: string; payload: Record<string, string>; scope: unknown }[]>`
      select topic, key, payload, scope from core.bus_outbox`;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      topic: 'thread.mail.sent',
      key: r.mail_id,
      payload: { mail_id: r.mail_id, from_thread: a, to_thread: b },
      scope: { thread: b },
    });
    expect(JSON.stringify(rows[0]?.payload)).not.toContain('quartz');
    const [m] = await sql<
      { text: string; state: string; private: boolean }[]
    >`select text, state, private from core.thread_mail`;
    expect(m).toMatchObject({ text: 'the quartz figure is seventy-seven', state: 'waiting', private: false });
  });

  it('leaves no message, no event and no inbox row when a refusal rolls the send back', async () => {
    const a = await thread('Drift report');
    const b = await thread('Writing');
    await expect(send(a, b, '   ')).rejects.toMatchObject({ code: 'mail.empty' });
    // A refusal inside the transaction: the mailbox is full.
    for (let i = 0; i < MAIL_WAITING_MAX; i++) await send(await thread(`Sender ${i}`), b, `m${i}`);
    const before = {
      mail: (await sql`select 1 from core.thread_mail`).length,
      events: (await sql`select 1 from core.bus_outbox`).length,
      inbox: (await sql`select 1 from core.bus_inbox where consumer = 'mail:send'`).length,
    };
    await expect(send(a, b, 'one too many', 'run_x:1')).rejects.toMatchObject({ code: 'mail.mailbox_full' });
    expect({
      mail: (await sql`select 1 from core.thread_mail`).length,
      events: (await sql`select 1 from core.bus_outbox`).length,
      inbox: (await sql`select 1 from core.bus_inbox where consumer = 'mail:send'`).length,
    }).toEqual(before);
    // A retry of that same call, once there is room, goes through: the refusal marked nothing as applied.
    await mail.take({ threadId: b, runId: 'run_b', userMessageId: 'msg_b' });
    await expect(send(a, b, 'one too many', 'run_x:1')).resolves.toMatchObject({ ok: true });
  });

  it('writes nothing twice when the same tool call is tried again (applyOnce)', async () => {
    const a = await thread('Drift report');
    const b = await thread('Writing');
    const first = await send(a, b, 'once', 'run_1:3');
    const again = await send(a, b, 'once', 'run_1:3');
    expect(again.mail_id).toBe(first.mail_id);
    expect(await sql`select 1 from core.thread_mail`).toHaveLength(1);
    expect(await sql`select 1 from core.bus_outbox`).toHaveLength(1);
  });

  it('keeps a send key to one message, even where the inbox row is gone', async () => {
    const a = await thread('Drift report');
    const b = await thread('Writing');
    await send(a, b, 'x', 'run_2:1');
    await sql`truncate core.bus_inbox`;
    await expect(send(a, b, 'x', 'run_2:1')).rejects.toBeDefined();
    expect(await sql`select 1 from core.thread_mail`).toHaveLength(1);
  });

  it('gives the last slot of a mailbox to one of two senders, not both', async () => {
    const to = await thread('Writing');
    const senders = await Promise.all(
      Array.from({ length: MAIL_WAITING_MAX + 5 }, (_, i) => thread(`Sender ${i}`)),
    );
    const results = await Promise.allSettled(senders.map((s, i) => send(s, to, `from ${i}`)));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(MAIL_WAITING_MAX);
    expect(
      results.filter(
        (r) => r.status === 'rejected' && (r.reason as { code?: string }).code === 'mail.mailbox_full',
      ),
    ).toHaveLength(5);
    expect((await sql`select 1 from core.thread_mail where state = 'waiting'`).length).toBe(MAIL_WAITING_MAX);
  });

  it('hands a run its messages once, in send order, and the same ones if the run starts again', async () => {
    const a = await thread('Drift report');
    const c = await thread('Third');
    const b = await thread('Writing');
    await send(a, b, 'first');
    await new Promise((r) => setTimeout(r, 5));
    await send(c, b, 'second');
    const run = { threadId: b, runId: 'run_1', userMessageId: 'msg_1' };
    const taken = await mail.take(run);
    expect(taken.delivered.map((m) => m.text)).toEqual(['first', 'second']);
    const again = await mail.take(run);
    expect(again.block).toBe(taken.block);
    expect((await mail.take({ threadId: b, runId: 'run_2', userMessageId: 'msg_2' })).block).toBe('');
    expect((await mail.take({ threadId: b, runId: 'run_3', userMessageId: 'msg_1' })).block).toBe(
      taken.block,
    );
    const [r] = await sql<{ state: string; delivered_message_id: string; delivered_run_id: string }[]>`
      select state, delivered_message_id, delivered_run_id from core.thread_mail order by sent_at limit 1`;
    expect(r).toEqual({ state: 'delivered', delivered_message_id: 'msg_1', delivered_run_id: 'run_1' });
  });

  it('returns a message to its sender when the recipient was deleted, and tells it once', async () => {
    const a = await thread('Drift report');
    const b = await thread('Writing');
    await send(a, b, 'are you there?');
    await repo.deleteThread(b);
    const turn = await mail.take({ threadId: a, runId: 'run_s', userMessageId: 'msg_s' });
    expect(turn.block).toContain('Not delivered');
    expect((await mail.take({ threadId: a, runId: 'run_t', userMessageId: 'msg_t' })).block).toBe('');
    const list = await mail.list(a);
    expect(list.sent[0]).toMatchObject({ state: 'returned', returned_reason: 'thread_deleted' });
  });

  it('finds a thread by exact title in its own notebook only, never a deleted one', async () => {
    const a = await thread('Drift report');
    const w = await thread('Proofreading');
    await thread('Proofreading in the vault', N.vault);
    const vaultTwin = await thread('Proofreading', N.vault);
    expect((await send(a, 'proofreading', 'by title')).to_thread_id).toBe(w);
    await expect(send(a, 'Proofreading in the vault', 'x')).rejects.toMatchObject({
      code: 'mail.unknown_thread',
    });
    await repo.deleteThread(w);
    await expect(send(a, 'Proofreading', 'x')).rejects.toMatchObject({ code: 'mail.unknown_thread' });
    // The twin in the vault is reachable only by id, from anywhere.
    expect((await send(a, vaultTwin, 'by id')).to_thread_id).toBe(vaultTwin);
  });

  it('counts what waits for each thread', async () => {
    const a = await thread('Drift report');
    const b = await thread('Writing');
    await send(a, b, 'one');
    await send(a, b, 'two');
    expect(await mail.waiting()).toEqual({ by_thread: { [b]: 2 } });
  });

  describe('through the bus, to what wakes a thread', () => {
    const FAST = { delaysMs: [0, 0], sleep: async () => undefined };
    let relay: OutboxRelay | null = null;
    afterEach(async () => {
      await relay?.stop();
      relay = null;
    });

    /** What the relay hands a listener on the in-process bus. */
    async function heard() {
      const bus = new MemoryEventBus();
      const got: BusEnvelope[] = [];
      bus.listen({ name: 'test-wake', topics: ['thread.mail.sent'], merge: 'off' }, (m) => void got.push(m));
      relay = new OutboxRelay({ sql, bus, retry: FAST, recheckMs: 20 });
      await relay.start();
      await relay.idle();
      return { bus, got };
    }

    it('reaches a listener once, as the sending thread, with its ids and no text', async () => {
      const { bus, got } = await heard();
      const a = await thread('Drift report');
      const b = await thread('Writing');
      const r = await send(a, b, 'the figures changed');
      // The doorbell rings at commit; the relay reads from its cursor and the bus hands it on.
      relay?.ring();
      await vi.waitFor(() => expect(got).toHaveLength(1), { timeout: 5_000 });
      await bus.idle();
      expect(got).toHaveLength(1);
      expect(got[0]).toMatchObject({
        topic: 'thread.mail.sent',
        principal: `agent:${a}`,
        trust: 'tool',
        scope: { thread: b },
        key: r.mail_id,
        payload: { mail_id: r.mail_id, from_thread: a, to_thread: b },
      });
      expect(JSON.stringify(got[0])).not.toContain('the figures changed');
    });

    it('wakes a thread that allows it, once, whatever the bus does with the message', async () => {
      const a = await thread('Drift report');
      const b = await thread('Writing');
      await sql`update core.threads set settings = settings || '{"mail_wake": true}'::jsonb where id = ${b}`;
      const started: string[] = [];
      const threads = new PgMailThreads(sql);
      const waker = new MailWaker({
        store,
        threads,
        autonomy: { for: () => ({ tier: 'auto' }) },
        keepsLocal: async () => false,
        busy: async () => false,
        start: async (t, mailId) => void started.push(`${t.id}:${mailId}`),
      });
      const r = await send(a, b, 'wake up');
      const payload = { mail_id: r.mail_id, from_thread: a, to_thread: b };
      expect(await waker.onSent(payload)).toBe('woke');
      // The relay delivers at least once: the same message again does nothing.
      expect(await waker.onSent(payload)).toBe('again');
      expect(started).toEqual([`${b}:${r.mail_id}`]);
      // And a thread that did not allow it is not woken, however many times it hears.
      const c = await thread('Not allowed');
      const r2 = await send(a, c, 'hello');
      expect(await waker.onSent({ mail_id: r2.mail_id, from_thread: a, to_thread: c })).toBe('off');
      expect(started).toHaveLength(1);
    });
  });

  it('goes with a thread when it is purged, whichever end it was', async () => {
    const a = await thread('Drift report');
    const b = await thread('Writing');
    const c = await thread('Third');
    await send(a, b, 'a to b');
    await send(b, c, 'b to c');
    await send(c, a, 'c to a');
    await sql.begin((tx) => purgeThreads(tx as unknown as Sql, [b]));
    const left = await sql<{ text: string }[]>`select text from core.thread_mail order by text`;
    expect(left.map((m) => m.text)).toEqual(['c to a']);
  });
});
