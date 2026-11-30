/**
 * IB1b against a real Postgres (needs CORE_TEST_DATABASE_URL; the file gets a database of its own).
 * IB1 section 11, each invariant a test that can fail: 3 atomic, 4 applied once, 5 no privacy widening,
 * 8 bounded, 9 quiet at rest, 10 per-key order, plus the doorbell, poison messages, the cap, pruning,
 * Knowledge's stream and a cursor that is ahead of the database.
 */
import type { BusEnvelope, KnowledgeEmbedConfig } from '@nvx/contracts';
import { Hono } from 'hono';
import type { Sql } from 'postgres';
import { ulid } from 'ulid';
import { afterAll, beforeAll, beforeEach, describe, expect, inject, it, vi } from 'vitest';
import type { AppEnv } from '../../src/app';
import { migrate } from '../../src/db/migrate';
import { MemoryEventBus } from '../../src/events/bus';
import { applyOnce, consume } from '../../src/outbox/consume';
import { OutboxRelay } from '../../src/outbox/relay';
import { busStreamRoutes, busSystemRoutes } from '../../src/outbox/routes';
import { busProbe, busStatus, describeBus } from '../../src/outbox/status';
import { getCursor, ORIGIN, parkedCount, pruneCore, setCursor } from '../../src/outbox/store';
import { CoreOutbox } from '../../src/outbox/writer';
import { type Throwaway, throwawayDb } from '../support/throwaway-db';

const base = inject('pgUrl');
const FAST = { delaysMs: [0, 0], sleep: async () => undefined };

const spec = (id: string) => ({
  model_id: id,
  via: 'fastembed' as const,
  provider_model: 'BAAI/bge-small-en-v1.5',
  display_name: 'BGE small',
  dim: 384,
  local: true,
  multilingual: false,
  max_tokens: null,
});
const config = (id = 'local/bge-small-en-v1.5'): KnowledgeEmbedConfig => ({
  primary: spec(id),
  local: spec(id),
});

describe.skipIf(!base)('the outbox between services (postgres)', () => {
  let db: Throwaway;
  let sql: Sql;
  let bus: MemoryEventBus;
  let outbox: CoreOutbox;
  let relay: OutboxRelay | null = null;
  const privateNotebooks = new Set<string>();

  const knowledgeRow = (over: Record<string, unknown> = {}) => ({
    id: ulid(),
    topic: 'source.progress',
    v: 1,
    key: 'src_1',
    collapsing: true,
    scope: {},
    principal: 'service:knowledge',
    trust: 'own',
    payload: { source_id: 'src_1', status: 'embedding', stage: 'embedding', message: 'Embedding' },
    ...over,
  });

  /** What Knowledge's own insert does (its table is only read by Core). */
  async function knowledgeWrite(rows: ReturnType<typeof knowledgeRow>[], notify = true) {
    await sql.begin(async (tx) => {
      for (const r of rows)
        await tx`
          insert into knowledge.bus_outbox (id, topic, v, key, collapsing, scope, principal, trust, payload)
          values (${r.id}, ${r.topic}, ${r.v}, ${r.key}, ${r.collapsing}, ${tx.json(r.scope as never)},
                  ${r.principal}, ${r.trust}, ${tx.json(r.payload as never)})
          on conflict (topic, key) where collapsing do update set
            seq = nextval('knowledge.bus_outbox_seq'), txid = (pg_current_xact_id()::text::bigint),
            id = excluded.id, payload = excluded.payload, scope = excluded.scope, at = now()`;
      if (notify) await tx`select pg_notify('ancile_bus_knowledge', '')`;
    });
  }

  const heard = (b: MemoryEventBus, name: string, reach: 'this_machine' | 'may_leave', topics: string[]) => {
    const got: BusEnvelope[] = [];
    const l = b.listen({ name, reach, topics, merge: 'off', maxQueue: 50_000 }, (m) => void got.push(m));
    return { got, l };
  };

  const startRelay = async (over: Partial<ConstructorParameters<typeof OutboxRelay>[0]> = {}) => {
    relay = new OutboxRelay({ sql, bus, retry: FAST, recheckMs: 20, ...over });
    await relay.start();
    await relay.idle();
    return relay;
  };

  beforeAll(async () => {
    db = await throwawayDb(base as string, 'ancile_coretest_outbox');
    sql = db.sql;
    await migrate(sql);
    await sql`create schema if not exists knowledge`;
    await sql`create sequence if not exists knowledge.bus_outbox_seq`;
    await sql.unsafe(
      `create table if not exists knowledge.bus_outbox (like core.bus_outbox including defaults including indexes)`,
    );
    await sql.unsafe(
      `alter table knowledge.bus_outbox alter column seq set default nextval('knowledge.bus_outbox_seq')`,
    );
    await sql.unsafe(`alter table knowledge.bus_outbox alter column privacy drop not null`);
  });

  afterAll(async () => {
    await relay?.stop();
    await db?.drop();
  });

  beforeEach(async () => {
    await relay?.stop();
    relay = null;
    privateNotebooks.clear();
    await sql`truncate core.bus_outbox, core.bus_cursors, core.bus_inbox, core.bus_parked, core.bus_counters, knowledge.bus_outbox`;
    bus = new MemoryEventBus({
      privacy: { isPrivate: (id) => privateNotebooks.has(id), notebookOf: () => null },
    });
    outbox = new CoreOutbox({ bus });
  });

  /* ---- 3 atomic ---- */

  describe('3 atomic: a change and its message commit together or not at all', () => {
    it('a rolled-back transaction leaves no message, a committed one leaves exactly one', async () => {
      await expect(
        sql.begin(async (tx) => {
          await tx`insert into core.settings (key, value) values ('ib1b.test', '1'::jsonb)`;
          await outbox.enqueue(tx as unknown as Sql, 'embed.config.changed', config());
          throw new Error('the change failed after the message was written');
        }),
      ).rejects.toThrow(/after the message/);
      expect(await sql`select 1 from core.bus_outbox`).toHaveLength(0);
      expect(await sql`select 1 from core.settings where key = 'ib1b.test'`).toHaveLength(0);

      await sql.begin(async (tx) => {
        await tx`insert into core.settings (key, value) values ('ib1b.test', '1'::jsonb)`;
        await outbox.enqueue(tx as unknown as Sql, 'embed.config.changed', config());
      });
      expect(await sql`select 1 from core.bus_outbox`).toHaveLength(1);
      expect(await sql`select 1 from core.settings where key = 'ib1b.test'`).toHaveLength(1);
      await sql`delete from core.settings where key = 'ib1b.test'`;
    });

    it('a message that is not valid throws inside the transaction and takes the change with it', async () => {
      await expect(
        sql.begin(async (tx) => {
          await tx`insert into core.settings (key, value) values ('ib1b.test2', '1'::jsonb)`;
          await outbox.enqueue(tx as unknown as Sql, 'embed.config.changed', { primary: 1 } as never);
        }),
      ).rejects.toMatchObject({ code: 'bus.payload_invalid' });
      expect(await sql`select 1 from core.settings where key = 'ib1b.test2'`).toHaveLength(0);
      await expect(
        sql.begin((tx) => outbox.enqueue(tx as unknown as Sql, 'made.up' as never, {} as never)),
      ).rejects.toMatchObject({ code: 'bus.topic_undeclared' });
    });

    it('delivers a committed message once, to the bus, with its own id', async () => {
      const r = await startRelay();
      const { got } = heard(bus, 'win', 'this_machine', ['embed.config.changed']);
      await sql.begin((tx) => outbox.enqueue(tx as unknown as Sql, 'embed.config.changed', config()));
      await vi.waitFor(() => expect(got).toHaveLength(1));
      await r.idle();
      const [row] = await sql<{ id: string }[]>`select id from core.bus_outbox`;
      expect(got[0]?.id).toBe(row?.id);
      expect(got[0]?.privacy).toBe('standard');
      expect(got[0]?.principal).toBe('service:core');
    });
  });

  /* ---- the doorbell ---- */

  describe('the doorbell', () => {
    it('a doorbell missed while disconnected is made up from the cursor on reconnect', async () => {
      const r = await startRelay();
      const { got } = heard(bus, 'win', 'this_machine', ['embed.config.changed']);
      // A row written with the bell muted (a raw insert), then the listener's connection cut.
      await sql`
        insert into core.bus_outbox (id, topic, v, key, collapsing, scope, privacy, principal, trust, payload)
        values ('01KQ0000000000000000000001', 'embed.config.changed', 1, 'embed.config', true, '{}', 'standard',
                'service:core', 'own', ${sql.json(config('local/while-away') as never)})
        on conflict (topic, key) where collapsing do update set
          seq = nextval('core.bus_outbox_seq'), txid = (pg_current_xact_id()::text::bigint),
          id = excluded.id, payload = excluded.payload`;
      await new Promise((resolve) => setTimeout(resolve, 150));
      expect(got).toHaveLength(0);
      await sql`select pg_terminate_backend(pid) from pg_stat_activity
                where pid <> pg_backend_pid() and query ilike 'listen%ancile_bus%'`;
      await vi.waitFor(() => expect(got).toHaveLength(1), { timeout: 8000 });
      expect(((got[0] as BusEnvelope).payload as KnowledgeEmbedConfig).primary.model_id).toBe(
        'local/while-away',
      );
      expect(r.cursor('core').seq).not.toBe('0');
    });

    it('4 applied once on the bus side: a restart replays from the cursor and the relay does not repeat what it sent', async () => {
      const first = await startRelay();
      const { got } = heard(bus, 'win', 'this_machine', ['source.version.replaced']);
      const rows = [1, 2, 3].map((n) =>
        knowledgeRow({
          topic: 'source.version.replaced',
          key: `s${n}`,
          collapsing: false,
          payload: { source_id: `s${n}`, from_version: 1, to_version: 2, added_words: 1, removed_words: 0 },
        }),
      );
      await knowledgeWrite(rows);
      await vi.waitFor(() => expect(got).toHaveLength(3));
      await first.stop();
      // A crash after the batch but before the cursor was saved: the cursor is put back.
      await setCursor(sql, 'relay:knowledge', ORIGIN);
      const again = await startRelay();
      await again.idle();
      // A new relay has no memory of the ids it sent, so the replay reaches the bus again (at least once)...
      expect(got.length).toBeGreaterThanOrEqual(3);
      // ...and one relay never repeats itself when it is rung again.
      const n = got.length;
      again.ring();
      await again.idle();
      expect(got.length).toBe(n);
    });
  });

  /* ---- 4 applied once ---- */

  describe('4 applied once: a replay changes nothing', () => {
    it('replaying the whole outbox twice to a durable consumer leaves identical state', async () => {
      await sql`create table if not exists core.ib1b_total (k text primary key, n int not null)`;
      await sql`truncate core.ib1b_total`;
      const messages = Array.from({ length: 5 }, (_, i) => ({
        id: `m${i}`,
        topic: 'embed.config.changed',
        n: i + 1,
      }));
      const apply = async () => {
        const out: string[] = [];
        for (const m of messages)
          out.push(
            await consume(sql, 'test:total', m, async (tx) => {
              await tx`insert into core.ib1b_total (k, n) values ('sum', ${m.n})
                       on conflict (k) do update set n = core.ib1b_total.n + ${m.n}`;
            }),
          );
        return out;
      };
      expect(await apply()).toEqual(Array(5).fill('applied'));
      const once = await sql`select n from core.ib1b_total where k = 'sum'`;
      expect(await apply()).toEqual(Array(5).fill('duplicate'));
      expect(await sql`select n from core.ib1b_total where k = 'sum'`).toEqual(once);
      expect(once[0]?.n).toBe(15);
      await sql`drop table core.ib1b_total`;
    });

    it('the inbox row and the effect are one transaction: a failed effect leaves no inbox row', async () => {
      await expect(
        applyOnce(sql, 'test:x', 'id-1', async () => {
          throw new Error('boom');
        }),
      ).rejects.toThrow('boom');
      expect(await sql`select 1 from core.bus_inbox where consumer = 'test:x'`).toHaveLength(0);
      expect(await applyOnce(sql, 'test:x', 'id-1', async () => 7)).toEqual({ applied: true, value: 7 });
      expect(await applyOnce(sql, 'test:x', 'id-1', async () => 8)).toEqual({ applied: false });
      // The same id for another consumer is its own message.
      expect(await applyOnce(sql, 'test:y', 'id-1', async () => 9)).toEqual({ applied: true, value: 9 });
    });
  });

  /* ---- poison messages ---- */

  describe('poison messages', () => {
    it('a consumer that fails three times parks the message, and the stream moves on', async () => {
      const seen: string[] = [];
      let triesAtB = 0;
      const results: string[] = [];
      for (const id of ['A', 'B', 'C'])
        results.push(
          await consume(
            sql,
            'test:poison',
            { id, topic: 'embed.config.changed' },
            async () => {
              if (id === 'B') {
                triesAtB += 1;
                throw new Error('cannot apply B');
              }
              seen.push(id);
            },
            FAST,
          ),
        );
      expect(results).toEqual(['applied', 'parked', 'applied']);
      expect(triesAtB).toBe(3);
      expect(seen).toEqual(['A', 'C']);
      const [p] = await sql<{ attempts: number; error: string; state: string }[]>`
        select attempts, error, state from core.bus_parked where message_id = 'B'`;
      expect(p).toMatchObject({ attempts: 3, error: 'cannot apply B', state: 'parked' });
      // B has no inbox row, so a retry after a fix can still apply it.
      expect(await sql`select 1 from core.bus_inbox where message_id = 'B'`).toHaveLength(0);
    });

    it('the relay parks a Knowledge row it cannot deliver and carries on with the next', async () => {
      await startRelay();
      const { got } = heard(bus, 'win', 'this_machine', ['source.progress']);
      await knowledgeWrite([
        knowledgeRow({
          key: 'good1',
          payload: { source_id: 'good1', status: 'embedding', stage: 'embedding', message: 'a' },
        }),
        knowledgeRow({ key: 'bad', payload: { nonsense: true } }),
        knowledgeRow({
          key: 'good2',
          payload: { source_id: 'good2', status: 'ready', stage: 'ready', message: 'b' },
        }),
      ]);
      await vi.waitFor(() => expect(got).toHaveLength(2));
      expect(got.map((m) => m.key)).toEqual(['good1', 'good2']);
      const parked = await sql<{ consumer: string; attempts: number; topic: string }[]>`
        select consumer, attempts, topic from core.bus_parked`;
      expect(parked).toEqual([{ consumer: 'relay:knowledge', attempts: 3, topic: 'source.progress' }]);
      // Health says so, in plain words, and names no content.
      const status = await busStatus({ sql, relay: relay as OutboxRelay });
      expect(status.parked).toHaveLength(1);
      expect(describeBus(status)).toBe('One message could not be applied and was set aside.');
      await expect(
        busProbe({ sql, relay: relay as OutboxRelay }).check(new AbortController().signal),
      ).rejects.toThrow(/set aside/);
    });

    it('a topic Knowledge does not publish is refused, not relayed', async () => {
      await startRelay();
      const { got } = heard(bus, 'win', 'this_machine', ['embed.config.changed']);
      await knowledgeWrite([
        knowledgeRow({ topic: 'embed.config.changed', key: 'embed.config', payload: config() }),
      ]);
      await vi.waitFor(async () => expect(await parkedCount(sql)).toBe(1));
      expect(got).toHaveLength(0);
    });

    it('retrying a parked message runs it again; dismissing clears it from Health', async () => {
      const r = await startRelay();
      await knowledgeWrite([knowledgeRow({ key: 'bad', payload: { nonsense: true } })]);
      await vi.waitFor(async () => expect(await parkedCount(sql)).toBe(1));
      const app = new Hono<AppEnv>().route('/', busSystemRoutes({ sql, relay: r, bus }));
      app.onError((err, c) =>
        c.json(
          { code: (err as { code?: string }).code },
          ((err as { status?: number }).status ?? 500) as 409,
        ),
      );
      const [p] = await sql<{ id: string }[]>`select id::text as id from core.bus_parked`;
      const retry = await app.request(`/system/bus/parked/core/${p?.id}/retry`, { method: 'POST' });
      expect(retry.status).toBe(409);
      expect(await parkedCount(sql)).toBe(1);
      const dismiss = await app.request(`/system/bus/parked/core/${p?.id}/dismiss`, { method: 'POST' });
      expect(dismiss.status).toBe(200);
      expect(await parkedCount(sql)).toBe(0);
      expect((await app.request('/system/bus/parked/core/9999/dismiss', { method: 'POST' })).status).toBe(
        404,
      );
      const status = (await (await app.request('/system/bus')).json()) as { parked: unknown[] };
      expect(status.parked).toHaveLength(0);
    });
  });

  /* ---- 10 order ---- */

  describe('10 order: per key, never global', () => {
    it('messages for one key arrive in the order they were written', async () => {
      await startRelay();
      const { got } = heard(bus, 'win', 'this_machine', ['source.version.replaced']);
      const rows = Array.from({ length: 40 }, (_, i) =>
        knowledgeRow({
          topic: 'source.version.replaced',
          key: i % 2 ? 'odd' : 'even',
          collapsing: false,
          payload: {
            source_id: i % 2 ? 'odd' : 'even',
            from_version: i,
            to_version: i + 1,
            added_words: i,
            removed_words: 0,
          },
        }),
      );
      await knowledgeWrite(rows.slice(0, 20));
      await knowledgeWrite(rows.slice(20));
      await vi.waitFor(() => expect(got).toHaveLength(40));
      for (const key of ['odd', 'even']) {
        const mine = got
          .filter((m) => m.key === key)
          .map((m) => (m.payload as { from_version: number }).from_version);
        expect(mine).toEqual([...mine].sort((a, b) => a - b));
        expect(mine).toHaveLength(20);
      }
    });

    it('a slow writer is never stepped over: a later commit waits for an earlier open transaction', async () => {
      await startRelay();
      const { got } = heard(bus, 'win', 'this_machine', ['source.version.replaced']);
      const mk = (n: number) =>
        knowledgeRow({
          topic: 'source.version.replaced',
          key: `k${n}`,
          collapsing: false,
          payload: {
            source_id: `k${n}`,
            from_version: n,
            to_version: n + 1,
            added_words: 0,
            removed_words: 0,
          },
        });
      let release!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      let started!: () => void;
      const begun = new Promise<void>((resolve) => {
        started = resolve;
      });
      // A writes first (its row has the lower number and the lower transaction) and commits last.
      const slow = sql.begin(async (tx) => {
        const r = mk(1);
        await tx`insert into knowledge.bus_outbox (id, topic, v, key, collapsing, scope, principal, trust, payload)
                 values (${r.id}, ${r.topic}, 1, ${r.key}, false, '{}', ${r.principal}, ${r.trust}, ${tx.json(r.payload as never)})`;
        started();
        await gate;
        await tx`select pg_notify('ancile_bus_knowledge', '')`;
      });
      await begun;
      await knowledgeWrite([mk(2)]); // commits first, rings
      await new Promise((resolve) => setTimeout(resolve, 200));
      expect(got).toHaveLength(0); // would have been delivered (and 1 skipped for good) without the horizon
      expect(relay?.waiting).toBe(true);
      release();
      await slow;
      await vi.waitFor(() => expect(got).toHaveLength(2));
      expect(got.map((m) => m.key)).toEqual(['k1', 'k2']);
    });
  });

  /* ---- 5 privacy ---- */

  describe('5 no privacy widening', () => {
    const cfg = config();

    it("a private scope's message is stamped private in the outbox and never reaches a may-leave subscriber", async () => {
      privateNotebooks.add('nb_secret');
      await startRelay();
      const mine = heard(bus, 'this-machine', 'this_machine', ['embed.config.changed']);
      const away = heard(bus, 'may-leave', 'may_leave', ['embed.config.changed']);
      await sql.begin((tx) =>
        outbox.enqueue(tx as unknown as Sql, 'embed.config.changed', cfg, {
          scope: { notebook: 'nb_secret' },
        }),
      );
      await vi.waitFor(() => expect(mine.got).toHaveLength(1));
      await relay?.idle();
      expect(mine.got[0]?.privacy).toBe('private');
      expect(away.got).toHaveLength(0);
      expect(away.l.stats().withheld).toBe(1);
      const [row] = await sql<{ privacy: string }[]>`select privacy from core.bus_outbox`;
      expect(row?.privacy).toBe('private');
    });

    it('a message written standard that is private by the time it is relayed is still withheld', async () => {
      // Written while the notebook was ordinary; the relay is not running yet.
      await sql.begin((tx) =>
        outbox.enqueue(tx as unknown as Sql, 'embed.config.changed', cfg, {
          scope: { notebook: 'nb_later' },
        }),
      );
      expect((await sql<{ privacy: string }[]>`select privacy from core.bus_outbox`)[0]?.privacy).toBe(
        'standard',
      );
      privateNotebooks.add('nb_later');
      bus.forgetPrivacy();
      const mine = heard(bus, 'this-machine', 'this_machine', ['embed.config.changed']);
      const away = heard(bus, 'may-leave', 'may_leave', ['embed.config.changed']);
      await startRelay();
      await vi.waitFor(() => expect(mine.got).toHaveLength(1));
      expect(mine.got[0]?.privacy).toBe('private');
      expect(away.got).toHaveLength(0);
    });

    it("Knowledge's row for a private notebook is stamped private by Core, whatever Knowledge said", async () => {
      privateNotebooks.add('nb_kn');
      await startRelay();
      const mine = heard(bus, 'this-machine', 'this_machine', ['source.progress']);
      const away = heard(bus, 'may-leave', 'may_leave', ['source.progress']);
      await knowledgeWrite([knowledgeRow({ scope: { notebooks: ['nb_ok', 'nb_kn'] } })]);
      await vi.waitFor(() => expect(mine.got).toHaveLength(1));
      expect(mine.got[0]?.privacy).toBe('private');
      expect(away.got).toHaveLength(0);
      // An ordinary notebook's progress reaches a may-leave subscriber, without its words.
      await knowledgeWrite([
        knowledgeRow({
          key: 'src_2',
          scope: { notebooks: ['nb_open'] },
          payload: { source_id: 'src_2', status: 'ready', stage: 'ready', message: 'my private words' },
        }),
      ]);
      await vi.waitFor(() => expect(away.got).toHaveLength(1));
      expect(JSON.stringify(away.got[0])).not.toContain('my private words');
    });
  });

  describe('when Core cannot tell, it is private', () => {
    it('a list of notebooks that was cut short, or that cannot be read, makes the row private; a missing one makes it ordinary', async () => {
      await startRelay();
      const mine = heard(bus, 'this-machine', 'this_machine', ['source.progress']);
      const away = heard(bus, 'may-leave', 'may_leave', ['source.progress']);
      const send = (key: string, scope: Record<string, unknown>) =>
        knowledgeWrite([
          knowledgeRow({
            key,
            scope,
            payload: { source_id: key, status: 'ready', stage: 'ready', message: 'm' },
          }),
        ]);
      await send('cut', { notebooks_truncated: true });
      await send('odd', { notebooks: [1, 2] });
      await send('none', {});
      await send('empty', { notebooks: [] });
      await vi.waitFor(() => expect(mine.got).toHaveLength(4));
      const privacy = Object.fromEntries(mine.got.map((m) => [m.key, m.privacy]));
      expect(privacy).toEqual({ cut: 'private', odd: 'private', none: 'standard', empty: 'standard' });
      expect(away.got.map((m) => m.key).sort()).toEqual(['empty', 'none']);
    });

    it('a message whose id is not a ULID is refused before a window could choke on it', async () => {
      await startRelay();
      const { got } = heard(bus, 'win', 'this_machine', ['source.progress']);
      await knowledgeWrite([
        knowledgeRow({
          id: 'not-a-ulid',
          key: 'x',
          payload: { source_id: 'x', status: 'ready', stage: 'ready', message: 'm' },
        }),
      ]);
      await vi.waitFor(async () => expect(await parkedCount(sql)).toBe(1));
      expect(got).toHaveLength(0);
    });
  });

  /* ---- 8 bounded, storm ---- */

  describe('8 bounded: a storm during a big ingest', () => {
    it('10,000 progress messages for one source are one row, and the sender never waits', async () => {
      const start = performance.now();
      for (let i = 0; i < 100; i++)
        await sql.begin(async (tx) => {
          for (let j = 0; j < 100; j++) await knowledgeWriteIn(tx as unknown as Sql, i * 100 + j);
        });
      const ms = performance.now() - start;
      const [n] = await sql<{ n: string }[]>`select count(*)::text as n from knowledge.bus_outbox`;
      expect(Number(n?.n)).toBe(1);
      const [last] = await sql<{ payload: { done: number } }[]>`select payload from knowledge.bus_outbox`;
      expect(last?.payload.done).toBe(9_999);
      console.log(`[storm] 10,000 collapsing writes: ${ms.toFixed(0)} ms, 1 row left`);

      async function knowledgeWriteIn(tx: Sql, i: number) {
        const r = knowledgeRow({
          payload: {
            source_id: 'src_1',
            status: 'embedding',
            stage: 'embedding',
            message: 'p',
            done: i,
            total: 10_000,
          },
        });
        await tx`
          insert into knowledge.bus_outbox (id, topic, v, key, collapsing, scope, principal, trust, payload)
          values (${ulid()}, ${r.topic}, 1, ${r.key}, true, '{}', ${r.principal}, ${r.trust}, ${tx.json(r.payload as never)})
          on conflict (topic, key) where collapsing do update set
            seq = nextval('knowledge.bus_outbox_seq'), txid = (pg_current_xact_id()::text::bigint),
            id = excluded.id, payload = excluded.payload, at = now()`;
      }
    }, 120_000);

    it('10,000 messages that all matter reach a lossless listener in order; a slow one drops by count, not silently', async () => {
      const lossless = heard(bus, 'lossless', 'this_machine', ['notification']);
      const small = bus.listen(
        { name: 'small', topics: ['notification'], merge: 'off', maxQueue: 500 },
        async () => {
          await new Promise((resolve) => setImmediate(resolve));
        },
      );
      const t0 = performance.now();
      for (let i = 0; i < 100; i++)
        await sql.begin(async (tx) => {
          for (let j = 0; j < 100; j++)
            await outbox.enqueue(tx as unknown as Sql, 'notification', {
              id: `ntf_${i * 100 + j}`,
              level: 'info',
              title: 'x',
            } as never);
        });
      const written = performance.now() - t0;
      expect((await sql<{ n: string }[]>`select count(*)::text as n from core.bus_outbox`)[0]?.n).toBe(
        '10000',
      );
      const heapBefore = process.memoryUsage().heapUsed;
      const t1 = performance.now();
      await startRelay({ batch: 500 });
      await vi.waitFor(() => expect(lossless.got).toHaveLength(10_000), { timeout: 60_000 });
      const relayed = performance.now() - t1;
      await bus.idle({ timeoutMs: 20_000 });
      const heapMb = (process.memoryUsage().heapUsed - heapBefore) / 1e6;
      const ids = lossless.got.map((m) => (m.payload as { id: string }).id);
      expect(ids).toEqual(Array.from({ length: 10_000 }, (_, i) => `ntf_${i}`));
      const stats = small.stats();
      expect(stats.delivered + stats.dropped + stats.failed).toBe(10_000);
      console.log(
        `[storm] 10,000 distinct messages: written ${written.toFixed(0)} ms, relayed ${relayed.toFixed(0)} ms, ` +
          `heap +${heapMb.toFixed(1)} MB, lossless delivered ${lossless.got.length}, slow listener delivered ${stats.delivered} dropped ${stats.dropped} (counted)`,
      );
    }, 180_000);
  });

  /* ---- the cap ---- */

  describe('the outbox has a size cap and says so in Health', () => {
    it('the change commits, the message is dropped and counted, and Health says the bus is full', async () => {
      const small = new CoreOutbox({ bus, cap: 3 });
      let last = '';
      for (let i = 0; i < 5; i++)
        await sql.begin(async (tx) => {
          await tx`insert into core.settings (key, value) values (${`ib1b.cap${i}`}, '1'::jsonb)`;
          last = await small.enqueue(tx as unknown as Sql, 'notification', {
            id: `n${i}`,
            level: 'info',
            title: 'x',
          } as never);
        });
      expect(last).toBe('dropped');
      expect(await sql`select 1 from core.bus_outbox`).toHaveLength(3);
      expect(await sql`select 1 from core.settings where key like 'ib1b.cap%'`).toHaveLength(5);
      const r = new OutboxRelay({ sql, bus });
      const status = await busStatus({ sql, relay: r, cap: 3 });
      const mine = status.outboxes.find((o) => o.service === 'core');
      expect(mine).toMatchObject({ rows: 3, dropped: 2, full: true });
      expect(describeBus(status)).toMatch(/Core outbox is full/);
      await sql`delete from core.settings where key like 'ib1b.cap%'`;
    });
  });

  /* ---- 9 quiet at rest ---- */

  describe('9 quiet at rest', () => {
    it('with nothing happening the relay holds no timer and asks the database for nothing', async () => {
      const r = await startRelay();
      expect(r.waiting).toBe(false);
      const spy = vi.spyOn(globalThis, 'setTimeout');
      const before = r.counts.relayed;
      await new Promise((resolve) => setTimeout(resolve, 300));
      const mine = spy.mock.calls.filter((c) => c[1] === 20 || c[1] === 250);
      spy.mockRestore();
      expect(mine).toHaveLength(0);
      expect(r.waiting).toBe(false);
      expect(r.counts.relayed).toBe(before);
    });
  });

  /* ---- restore, pruning, Knowledge's stream ---- */

  describe('keeping the outbox tidy and honest', () => {
    it('a cursor ahead of the database (a restore into a new cluster) is reset, and the rows are delivered', async () => {
      await sql.begin((tx) => outbox.enqueue(tx as unknown as Sql, 'embed.config.changed', config()));
      await setCursor(sql, 'relay:core', { txid: '99999999999', seq: '99999999999' });
      const { got } = heard(bus, 'win', 'this_machine', ['embed.config.changed']);
      await startRelay();
      await vi.waitFor(() => expect(got).toHaveLength(1));
    });

    it('a Knowledge that has not migrated yet is not an error', async () => {
      await sql`alter table knowledge.bus_outbox rename to bus_outbox_away`;
      try {
        const r = await startRelay();
        r.ring();
        await r.idle();
        expect(r.counts.errors).toBe(0);
      } finally {
        await relay?.stop();
        await sql`alter table knowledge.bus_outbox_away rename to bus_outbox`;
      }
    });

    it('prunes relayed rows older than their retention, keeps the rest, and remembers where it pruned to', async () => {
      const r = await startRelay();
      for (let i = 0; i < 3; i++)
        await sql.begin((tx) =>
          outbox.enqueue(tx as unknown as Sql, 'notification', {
            id: `old${i}`,
            level: 'info',
            title: 'x',
          } as never),
        );
      await vi.waitFor(async () => expect((await getCursor(sql, 'relay:core')).seq).not.toBe('0'));
      await r.idle();
      await sql`update core.bus_outbox set at = now() - interval '10 days' where payload->>'id' = 'old0'`;
      await sql`update core.bus_outbox set at = now() - interval '10 days' where payload->>'id' = 'old1'`;
      const removed = await pruneCore(sql, r.cursor('core'));
      expect(removed).toBe(2);
      expect((await sql`select 1 from core.bus_outbox`).length).toBe(1);
      expect((await getCursor(sql, 'pruned:core')).seq).not.toBe('0');
    });

    it('does not prune a row the relay has not passed, however old', async () => {
      await sql.begin((tx) =>
        outbox.enqueue(tx as unknown as Sql, 'notification', { id: 'x', level: 'info', title: 'x' } as never),
      );
      await sql`update core.bus_outbox set at = now() - interval '30 days'`;
      expect(await pruneCore(sql, ORIGIN)).toBe(0);
    });
  });

  describe('Knowledge subscribes through Core: an internal stream with a cursor', () => {
    const frames = async (res: Response, want: number, stop?: AbortController) => {
      const out: { event: string; id?: string; data: string }[] = [];
      const reader = (res.body as ReadableStream<Uint8Array>).getReader();
      const dec = new TextDecoder();
      let buf = '';
      while (out.length < want) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value);
        let i = buf.indexOf('\n\n');
        while (i >= 0) {
          const block = buf.slice(0, i);
          buf = buf.slice(i + 2);
          i = buf.indexOf('\n\n');
          if (block.startsWith(':')) continue;
          const f: { event: string; id?: string; data: string } = { event: 'message', data: '' };
          for (const line of block.split('\n')) {
            if (line.startsWith('event:')) f.event = line.slice(6).trim();
            else if (line.startsWith('id:')) f.id = line.slice(3).trim();
            else if (line.startsWith('data:')) f.data += line.slice(5).trim();
          }
          out.push(f);
        }
      }
      stop?.abort();
      await reader.cancel().catch(() => undefined);
      return out;
    };

    it('resumes from the cursor it last saw: nothing is lost and nothing repeats across a restart', async () => {
      const r = await startRelay();
      const app = new Hono<AppEnv>().route('/', busStreamRoutes({ sql, relay: r, recheckMs: 20 }));
      for (let i = 0; i < 5; i++)
        await sql.begin((tx) =>
          outbox.enqueue(tx as unknown as Sql, 'notification', {
            id: `s${i}`,
            level: 'info',
            title: 'x',
          } as never),
        );
      // First connection takes hello + 3, then "Knowledge restarts".
      const a = await frames(await app.request('/bus/stream?consumer=knowledge'), 4);
      expect(a[0]?.event).toBe('hello');
      expect(JSON.parse(a[0]?.data as string)).toMatchObject({ gap: false });
      const idsA = a.slice(1).map((f) => (JSON.parse(f.data) as { payload: { id: string } }).payload.id);
      expect(idsA).toEqual(['s0', 's1', 's2']);
      const cursor = a[3]?.id as string;
      const b = await frames(await app.request(`/bus/stream?consumer=knowledge&after=${cursor}`), 3);
      const idsB = b.slice(1).map((f) => (JSON.parse(f.data) as { payload: { id: string } }).payload.id);
      expect(idsB).toEqual(['s3', 's4']);
    });

    it('a message written while it is connected arrives at once, on the doorbell', async () => {
      const r = await startRelay();
      const app = new Hono<AppEnv>().route('/', busStreamRoutes({ sql, relay: r, recheckMs: 20 }));
      const pending = frames(
        await app.request('/bus/stream?consumer=knowledge&topics=embed.config.changed'),
        2,
      );
      await new Promise((resolve) => setTimeout(resolve, 100));
      await sql.begin((tx) =>
        outbox.enqueue(tx as unknown as Sql, 'embed.config.changed', config('local/live')),
      );
      const got = await pending;
      expect(JSON.parse(got[1]?.data as string).payload.primary.model_id).toBe('local/live');
    });

    it('tells a consumer that is behind what was pruned that it missed something', async () => {
      const r = await startRelay();
      const app = new Hono<AppEnv>().route('/', busStreamRoutes({ sql, relay: r }));
      await setCursor(sql, 'pruned:core', { txid: '500', seq: '500' });
      const told = vi.fn();
      const app2 = new Hono<AppEnv>().route('/', busStreamRoutes({ sql, relay: r, onConnect: told }));
      const f = await frames(await app2.request('/bus/stream?consumer=knowledge&after=1.1'), 1);
      expect(JSON.parse(f[0]?.data as string).gap).toBe(true);
      expect(told).toHaveBeenCalledWith('knowledge', { gap: true });
      const g = await frames(await app.request('/bus/stream?consumer=knowledge&after=900.900'), 1);
      expect(JSON.parse(g[0]?.data as string).gap).toBe(false);
    });

    it('refuses a consumer it does not know and a cursor it never gave out', async () => {
      const r = await startRelay();
      const app = new Hono<AppEnv>().route('/', busStreamRoutes({ sql, relay: r }));
      app.onError((err, c) => c.json({ code: (err as { code?: string }).code }, 400));
      expect((await app.request('/bus/stream?consumer=somebody')).status).toBe(400);
      expect((await app.request('/bus/stream?consumer=knowledge&after=nonsense')).status).toBe(400);
      expect((await app.request('/bus/stream?consumer=knowledge&topics=made.up')).status).toBe(400);
    });
  });
});
