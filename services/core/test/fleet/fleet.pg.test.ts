/**
 * ------------------------------------------------------------------
 *  Title    |  AB1: the agents board on a real Postgres
 *  Ref      |  roadmap AB1 · migration 0105 · services/core/src/fleet/pg.ts
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  The real run store and ledger write the rows the board
 *           |  reads: a run that is working, one that waits for you, a
 *           |  finished one, a run in a deleted notebook; Done per
 *           |  viewer in the database; the wiring's one call gives the
 *           |  routes; and a question that waits is Needs you.
 * ------------------------------------------------------------------
 */

import { type Approval, FleetBoard, type FleetItem } from '@nvx/contracts';
import { Hono } from 'hono';
import postgres, { type Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { AppEnv } from '../../src/app';
import { MemoryEventBus } from '../../src/events/bus';
import { PgFleetSource } from '../../src/fleet/pg';
import { openSession } from '../../src/fleet/sessions';
import { PgFleetStore } from '../../src/fleet/store';
import { errorHandler } from '../../src/obs/errors';
import { PgRunLedger } from '../../src/runs/ledger';
import { PgRunStore } from '../../src/runs/store';
import { PgSurfaceStore } from '../../src/surfaces/store';
import { purgeThreads } from '../../src/threads/purge-plan';
import { wireAb1 } from '../../src/wiring/ab1';
import { uid } from '../support/stores';
import { approval } from './support';

const url = inject('pgUrl');
const owner = inject('pgOwner');

const cardsOf = (items: FleetItem[]) => items.flatMap((i) => (i.type === 'run' ? [i.card] : i.cards));

describe.skipIf(!url || !owner)('the agents board (postgres)', () => {
  let sql: Sql;
  const ws = owner?.workspaceId as string;
  let store: PgRunStore;
  let fleetStore: PgFleetStore;

  beforeAll(() => {
    sql = postgres(url as string, { max: 4, onnotice: () => {} });
    store = new PgRunStore(sql, new PgRunLedger(sql, ws));
    fleetStore = new PgFleetStore(sql, ws);
  });
  afterAll(async () => {
    await sql.end({ timeout: 5 });
  });

  async function notebook(title: string, deleted = false) {
    const id = uid('ntb');
    await sql`insert into core.notebooks (id, workspace_id, title, slug, memory_path, settings, deleted_at)
      values (${id}, ${ws}, ${title}, ${id.toLowerCase()}, ${`notebooks/${id.toLowerCase()}`}, ${sql.json({ ancile: { instructions: '', persona: '' } })},
        ${deleted ? new Date() : null})`;
    return id;
  }
  async function thread(notebookId: string | null, title = 'A thread') {
    const id = uid('thr');
    await sql`insert into core.threads (id, workspace_id, notebook_id, title) values (${id}, ${ws}, ${notebookId}, ${title})`;
    return id;
  }
  const make = async (threadId: string | null, kind: 'agent' | 'chat_turn' = 'agent') => {
    const run = {
      id: uid('run'),
      kind,
      traceId: uid('trc'),
      threadId,
      messageId: null,
      checkpoint: { plan: 'x' },
    };
    await store.create(run);
    return run.id;
  };

  const app = (over: { approvals?: Approval[]; priv?: (nb: string | null) => boolean } = {}) => {
    const a = new Hono<AppEnv>();
    a.onError(errorHandler);
    a.use('*', async (c, next) => {
      c.set('principal', {
        userId: c.req.header('x-viewer') ?? 'owner',
        workspaceId: ws,
        role: 'owner',
        name: 'O',
        via: 'owner',
      });
      await next();
    });
    a.route(
      '/api/v1',
      wireAb1({
        sql,
        owner: { workspaceId: ws },
        permissions: { pendingApprovals: async () => over.approvals ?? [] },
        scopes: {
          effective: async (ref) =>
            ({
              private: over.priv?.(ref.notebookId ?? null) ?? false,
              scope: { data_leaves_machine: true },
            }) as never,
        },
        events: new MemoryEventBus(),
        desktop: { needsYou: async () => undefined },
      }),
    );
    return async (q = '', viewer = 'owner') => {
      const res = await a.request(`/api/v1/fleet/board${q}`, { headers: { 'x-viewer': viewer } });
      expect(res.status).toBe(200);
      return FleetBoard.parse(await res.json());
    };
  };
  const ids = (b: FleetBoard, col: string) =>
    cardsOf(b.columns.find((c) => c.id === col)?.items ?? []).map((c) => c.run_id);

  it('makes core.fleet_dismissed, and Done is per viewer in the database', async () => {
    const r1 = uid('run');
    const r2 = uid('run');
    await fleetStore.dismiss('ana', [r1, r2]);
    await fleetStore.dismiss('ana', [r1]);
    expect([...(await fleetStore.dismissed('ana', [r1, r2, 'run_other']))].sort()).toEqual([r1, r2].sort());
    expect((await fleetStore.dismissed('ben', [r1, r2])).size).toBe(0);
    await fleetStore.restore('ana', [r1]);
    expect([...(await fleetStore.dismissed('ana', [r1, r2]))]).toEqual([r2]);
  });

  it('forgets dismissals older than 30 days when someone dismisses', async () => {
    const old = uid('run');
    await sql`insert into core.fleet_dismissed (workspace_id, viewer, run_id, dismissed_at)
      values (${ws}, 'ana', ${old}, now() - interval '31 days')`;
    await fleetStore.dismiss('ana', [uid('run')]);
    expect((await fleetStore.dismissed('ana', [old])).size).toBe(0);
  });

  it('forgets the dismissals of a thread’s runs when the thread is purged, and keeps the others', async () => {
    const nb = await notebook('Purge check');
    const t = await thread(nb, 'Gone for good');
    const mine = await make(t);
    const other = uid('run');
    await fleetStore.dismiss('ana', [mine, other]);
    await fleetStore.dismiss('ben', [mine]);
    expect((await fleetStore.dismissed('ana', [mine, other])).size).toBe(2);
    await purgeThreads(sql, [t]);
    expect([...(await fleetStore.dismissed('ana', [mine, other]))]).toEqual([other]);
    expect((await fleetStore.dismissed('ben', [mine])).size).toBe(0);
  });

  it('lists the runs the real store wrote: working, waiting, finished, and one in a deleted notebook', async () => {
    const nb = await notebook('Payments');
    const gone = await notebook('Old project', true);
    const tWork = await thread(nb, 'Fix retries');
    const tWait = await thread(nb, 'Tidy invoices');
    const tDone = await thread(nb, 'Write the note');
    const tGone = await thread(gone, 'Ancient work');
    const working = await make(tWork);
    const waiting = await make(tWait);
    const done = await make(tDone);
    const inGone = await make(tGone);
    for (let i = 0; i < 4; i++) await store.claim('w1', 60_000);
    const wait = await store.get(waiting);
    if (!wait) throw new Error('no run');
    await store.save({ ...wait, status: 'waiting_approval', leaseOwner: null }, { status: 'running' });
    const fin = await store.get(done);
    if (!fin) throw new Error('no run');
    await store.save({ ...fin, status: 'succeeded', leaseOwner: null }, { status: 'running' });

    const board = await app({ approvals: [approval(waiting, { thread_id: tWait })] })();
    expect(ids(board, 'working')).toEqual(expect.arrayContaining([working, inGone]));
    expect(ids(board, 'needs_you')).toContain(waiting);
    expect(ids(board, 'done')).toContain(done);
    const card = (id: string) => board.columns.flatMap((c) => cardsOf(c.items)).find((c) => c.run_id === id);
    expect(card(working)).toMatchObject({
      title: 'Fix retries',
      notebook_name: 'Payments',
      notebook_gone: false,
      state: 'working',
    });
    expect(card(waiting)).toMatchObject({ state: 'approval', need: { kind: 'approval' } });
    expect(card(inGone)).toMatchObject({ notebook_gone: true, notebook_name: null, title: 'Ancient work' });
  });

  it('says a run in a private notebook is private, and a scope it cannot read counts as private', async () => {
    const nb = await notebook('Journal');
    const t = await thread(nb, 'Private thread');
    const run = await make(t);
    await store.claim('w2', 60_000);
    const board = await app({ priv: (n) => n === nb })();
    expect(board.columns.flatMap((c) => cardsOf(c.items)).find((c) => c.run_id === run)?.private).toBe(true);
    const unreadable = new PgFleetSource({
      sql,
      workspaceId: ws,
      approvals: async () => [],
      questions: async () => [],
      merges: async () => [],
      sessions: () => [],
      isPrivate: async () => {
        throw new Error('cannot tell');
      },
    });
    const rows = (await unreadable.byIds([run]))[0];
    expect(rows?.private).toBe(true);
  });

  it('puts a question that waits in Needs you, from the real surfaces table', async () => {
    const nb = await notebook('Design');
    const t = await thread(nb, 'Drawer motion');
    const run = await make(t);
    await store.claim('w3', 60_000);
    const r = await store.get(run);
    if (!r) throw new Error('no run');
    await store.save({ ...r, status: 'waiting_approval', leaseOwner: null }, { status: 'running' });
    const surface = await new PgSurfaceStore(sql).create({
      workspaceId: ws,
      threadId: t,
      notebookId: nb,
      runId: run,
      callId: 'call_1',
      kind: 'choices',
      spec: {
        ask: 'Which motion for the drawer?',
        options: [
          { id: 'a', label: 'Slide' },
          { id: 'b', label: 'Fade' },
        ],
        default: 'a',
        wait: true,
      },
      source: 'model',
      private: false,
      tainted: false,
      wait: true,
      deadline: new Date(Date.now() + 60_000),
    });
    const board = await app()();
    const card = cardsOf(board.columns[0]?.items ?? []).find((c) => c.run_id === run);
    expect(card).toMatchObject({
      state: 'question',
      need: { kind: 'question', surface_id: surface.id, ask: 'Which motion for the drawer?' },
    });
  });

  it('lists an open engine session with its thread title and notebook; a deleted notebook is marked, a private one keeps its title with the lock, a gone thread is left out', async () => {
    const nb = await notebook('Payments');
    const gone = await notebook('Old project', true);
    const priv = await notebook('Journal');
    const tOpen = await thread(nb, 'Fix the login bug');
    const tGone = await thread(gone, 'Ancient work');
    const tPriv = await thread(priv, 'Dear diary');
    const tMissing = uid('thr');
    const since = Date.now() - 4 * 60_000;
    const off = openSession.register(() =>
      [
        ['claude_code', tOpen],
        ['acp:deepseek', tGone],
        ['claude_code', tPriv],
        ['claude_code', tMissing],
      ].map(([engine, id]) => openSession.of(engine as string, id as string, since, () => undefined)),
    );
    try {
      const board = await app({ priv: (n) => n === priv })();
      const idle = cardsOf(board.columns.find((c) => c.id === 'idle')?.items ?? []);
      const card = (id: string) => idle.find((c) => c.run_id === `session:${id}`);
      expect(card(tOpen)).toMatchObject({
        state: 'open_session',
        engine: 'claude_code',
        title: 'Fix the login bug',
        notebook_name: 'Payments',
        notebook_gone: false,
        private: false,
        at: new Date(since).toISOString(),
      });
      expect(card(tGone)).toMatchObject({
        engine: 'acp:deepseek',
        kind: 'engine',
        notebook_gone: true,
        notebook_name: null,
      });
      expect(card(tPriv)).toMatchObject({ private: true, title: 'Dear diary' });
      expect(card(tMissing)).toBeUndefined();
    } finally {
      off();
    }
  });

  it('keeps Done per viewer through the wiring, and a dismissed run stays dismissed after a restart of the service', async () => {
    const nb = await notebook('Notes');
    const t = await thread(nb, 'Write-up');
    const run = await make(t);
    await store.claim('w4', 60_000);
    const r = await store.get(run);
    if (!r) throw new Error('no run');
    await store.save({ ...r, status: 'succeeded', leaseOwner: null }, { status: 'running' });
    await fleetStore.dismiss('ana', [run]);
    expect(ids(await app()('', 'ana'), 'done')).not.toContain(run);
    // A second wiring (Core restarted) over the same database: still dismissed for her, still there for him.
    expect(ids(await app()('', 'ana'), 'done')).not.toContain(run);
    expect(ids(await app()('', 'ben'), 'done')).toContain(run);
  });
});
