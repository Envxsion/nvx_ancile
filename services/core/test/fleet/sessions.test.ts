/**
 * ------------------------------------------------------------------
 *  Title    |  AB1b item 3: an open engine session waiting for you, in Idle
 *  Ref      |  roadmap AB1b · services/core/src/fleet/sessions.ts · packages/contracts/src/fleet.ts
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  Through the real route GET /fleet/board: a session that
 *           |  is open with no turn running is one Idle card per
 *           |  session (the engine, the thread's title, "Waiting for
 *           |  your message", since when); it leaves Idle when a turn
 *           |  starts and when the session closes; a private
 *           |  notebook's session shows no title; a deleted notebook's
 *           |  says so; it is never in Needs you and never makes a
 *           |  desktop notice; and the board is told by an event on the
 *           |  bus, never a timer.
 *  How      |  A stand-in engine keeps the sessions of a fake bridge and
 *           |  reports them the way the two engines do: it registers
 *           |  `idleSessions` with the registry, and says `idle` and
 *           |  `closed` at the two moments the real ones do. The
 *           |  engines' own lines are proved in the engines' tests.
 * ------------------------------------------------------------------
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FleetBoard, type FleetCard, type FleetItem } from '@nvx/contracts';
import { Hono } from 'hono';
import { afterEach, describe, expect, it } from 'vitest';
import type { AppEnv } from '../../src/app';
import { MemoryEventBus } from '../../src/events/bus';
import { fleetRoutes } from '../../src/fleet/routes';
import { FleetService } from '../../src/fleet/service';
import { forwardSessions, openSession, sessionRows, type ThreadInfo } from '../../src/fleet/sessions';
import { MemoryFleetStore } from '../../src/fleet/store';
import type { IdleSession } from '../../src/guard/hooks';
import { errorHandler } from '../../src/obs/errors';
import { ago, FakeSources, NOW, row } from './support';

/** The sources of the board with the sessions read from the registry, as Core's own source reads them. */
class SessionSources extends FakeSources {
  threads = new Map<string, ThreadInfo>();
  privateThreads = new Set<string>();
  override async sessions() {
    return sessionRows(openSession.list(), this.threads, async (t) => this.privateThreads.has(t.id));
  }
}

/** A stand-in for a bridge-backed engine: it holds sessions and reports them the way the real ones do. */
class FakeEngine {
  readonly open = new Map<string, number>();
  private readonly off: () => void;
  constructor(readonly engine: string) {
    this.off = openSession.register(() => this.idleSessions());
  }
  idleSessions(): IdleSession[] {
    return [...this.open].map(([thread, since]) =>
      openSession.of(this.engine, thread, since, () => this.close(thread)),
    );
  }
  /** A turn ended and the session stayed open. */
  idle(thread: string, since: number) {
    this.open.set(thread, openSession.idle(thread, since));
  }
  close(thread: string) {
    this.open.delete(thread);
    openSession.closed(thread);
  }
  stop() {
    this.off();
  }
}

const engines: FakeEngine[] = [];
const engine = (name = 'claude_code') => {
  const e = new FakeEngine(name);
  engines.push(e);
  return e;
};
afterEach(() => {
  for (const e of engines.splice(0)) e.stop();
});

function boot(src = new SessionSources()) {
  const service = new FleetService({ sources: src, store: new MemoryFleetStore(), now: () => NOW });
  const app = new Hono<AppEnv>();
  app.onError(errorHandler);
  app.use('*', async (c, next) => {
    c.set('principal', { userId: 'owner', workspaceId: 'ws', role: 'owner', name: 'Owner', via: 'owner' });
    await next();
  });
  app.route('/api/v1', fleetRoutes({ service }));
  const get = async (query = '') => {
    const res = await app.request(`/api/v1/fleet/board${query}`);
    expect(res.status).toBe(200);
    return FleetBoard.parse(await res.json());
  };
  const thread = (id: string, over: Partial<ThreadInfo> = {}) =>
    src.threads.set(id, {
      id,
      title: `Thread ${id}`,
      notebook_id: 'nb_a',
      notebook_name: 'Alpha',
      notebook_gone: false,
      ...over,
    });
  return { src, get, thread };
}

const cardsOf = (items: FleetItem[]) => items.flatMap((i) => (i.type === 'run' ? [i.card] : i.cards));
const column = (b: FleetBoard, id: string) => {
  const c = b.columns.find((x) => x.id === id);
  if (!c) throw new Error(`no column ${id}`);
  return cardsOf(c.items);
};
const sessionIn = (cards: FleetCard[], thread: string) => cards.find((c) => c.run_id === `session:${thread}`);

describe('AB1b item 3: an open session waiting for you is one Idle card', () => {
  it('shows the engine, the thread’s title, "Waiting for your message" and since when; a click can open the thread', async () => {
    const t = boot();
    t.thread('thr_a', { title: 'Fix the login bug' });
    engine().idle('thr_a', NOW - 7 * 60_000);
    const board = await t.get();
    const idle = column(board, 'idle');
    expect(idle).toHaveLength(1);
    expect(idle[0]).toMatchObject({
      run_id: 'session:thr_a',
      column: 'idle',
      state: 'open_session',
      kind: 'claude_code',
      engine: 'claude_code',
      title: 'Fix the login bug',
      thread_id: 'thr_a',
      notebook_name: 'Alpha',
      private: false,
      need: null,
      burst: null,
      at: new Date(NOW - 7 * 60_000).toISOString(),
    });
    expect(board.columns.find((c) => c.id === 'idle')?.total).toBe(1);
    // It is not a run, so it is never anything else on the board.
    for (const id of ['needs_you', 'working', 'done']) expect(column(board, id)).toEqual([]);
  });

  it('carries an ACP engine session by the engine’s ledger name, and filters and searches find it', async () => {
    const t = boot();
    t.thread('thr_b', { title: 'Port the parser' });
    engine('acp:deepseek').idle('thr_b', NOW - 60_000);
    expect(column(await t.get(), 'idle')[0]).toMatchObject({ kind: 'engine', engine: 'acp:deepseek' });
    expect(column(await t.get('?engine=acp'), 'idle')).toHaveLength(1);
    expect(column(await t.get('?engine=claude_code'), 'idle')).toHaveLength(0);
    expect(column(await t.get('?q=parser'), 'idle')).toHaveLength(1);
    expect(column(await t.get('?q=waiting+for+your+message'), 'idle')).toHaveLength(1);
  });

  it('is one card per session, not per run: a thread with several finished runs and one open session has one', async () => {
    const t = boot();
    t.thread('thr_c');
    t.src.rows = [1, 2, 3].map(() =>
      row({ status: 'succeeded', ended_at: ago(5), thread_id: 'thr_c', kind: 'claude_code', tool_calls: 2 }),
    );
    engine().idle('thr_c', NOW - 30_000);
    const board = await t.get();
    expect(column(board, 'idle')).toHaveLength(1);
    expect(column(board, 'done')).toHaveLength(3);
  });

  it('leaves Idle when a turn starts (the run is in Working) and comes back when the turn ends with the session still open', async () => {
    const t = boot();
    t.thread('thr_d');
    const e = engine();
    e.idle('thr_d', NOW - 120_000);
    expect(column(await t.get(), 'idle')).toHaveLength(1);

    // A turn starts: the run is in Working, and the session is not also waiting for a message.
    const turn = row({ status: 'running', thread_id: 'thr_d', kind: 'claude_code' });
    t.src.rows = [turn];
    const during = await t.get();
    expect(column(during, 'working').map((c) => c.run_id)).toEqual([turn.row.run_id]);
    expect(column(during, 'idle')).toEqual([]);

    // The turn ends and the engine leaves the session open.
    t.src.rows = [{ ...turn, row: { ...turn.row, status: 'succeeded', ended_at: ago(0) } }];
    e.idle('thr_d', NOW);
    expect(sessionIn(column(await t.get(), 'idle'), 'thr_d')).toBeTruthy();
  });

  it('does not list a session that is waiting behind a queued or waiting run of its thread', async () => {
    const t = boot();
    t.thread('thr_e');
    t.src.rows = [row({ status: 'queued', thread_id: 'thr_e', kind: 'claude_code' })];
    engine().idle('thr_e', NOW - 1000);
    const idle = column(await t.get(), 'idle');
    expect(idle.map((c) => c.state)).toEqual(['queued']);
  });

  it('leaves Idle when the session closes', async () => {
    const t = boot();
    t.thread('thr_f');
    const e = engine();
    e.idle('thr_f', NOW - 5_000);
    expect(column(await t.get(), 'idle')).toHaveLength(1);
    e.close('thr_f');
    expect(column(await t.get(), 'idle')).toEqual([]);
  });

  it('shows a session in a private notebook with its lock and its title, as a run there is shown', async () => {
    const t = boot();
    t.thread('thr_p', { title: 'Tax return for Ana Quispe', notebook_name: 'Family finances' });
    t.src.privateThreads.add('thr_p');
    engine().idle('thr_p', NOW - 5_000);
    const card = column(await t.get(), 'idle')[0];
    expect(card).toMatchObject({ private: true, title: 'Tax return for Ana Quispe', thread_id: 'thr_p' });
  });

  it('says a session in a deleted notebook is in one, with no notebook name, as a run does', async () => {
    const t = boot();
    t.thread('thr_g', { notebook_name: null, notebook_gone: true });
    engine().idle('thr_g', NOW - 5_000);
    expect(column(await t.get(), 'idle')[0]).toMatchObject({ notebook_gone: true, notebook_name: null });
  });

  it('leaves out a session whose thread is gone', async () => {
    const t = boot();
    engine().idle('thr_missing', NOW - 5_000);
    expect(column(await t.get(), 'idle')).toEqual([]);
  });

  it('uses the time of the board when the engine does not know since when', async () => {
    const t = boot();
    t.thread('thr_h');
    engine().idle('thr_h', 0);
    expect(column(await t.get(), 'idle')[0]?.at).toBe(new Date(NOW).toISOString());
  });
});

describe('AB1b item 3: the board learns of it from an event, never a timer', () => {
  it('says on the bus when a session goes idle and when it closes, with ids and a flag only', async () => {
    const bus = new MemoryEventBus();
    const seen: unknown[] = [];
    bus.listen(
      {
        name: 'test.sessions',
        access: 'service',
        reach: 'this_machine',
        topics: ['fleet.session.changed'],
        merge: 'off',
      },
      (m) => {
        seen.push(m.payload);
      },
    );
    const stop = forwardSessions(bus);
    const e = engine();
    e.idle('thr_i', NOW);
    e.close('thr_i');
    await bus.idle();
    expect(seen).toEqual([
      { thread: 'thr_i', open: true },
      { thread: 'thr_i', open: false },
    ]);
    stop();
    e.idle('thr_i', NOW);
    await bus.idle();
    expect(seen).toHaveLength(2);
  });

  it('keeps no timer of its own: the moves are the engines’ own turn ends and closes', () => {
    for (const file of ['sessions.ts', 'board.ts', 'service.ts'])
      expect(readFileSync(join(import.meta.dirname, '../../src/fleet', file), 'utf8')).not.toMatch(
        /setInterval|setTimeout/,
      );
    const e = engine();
    e.idle('thr_j', NOW);
    expect(openSession.list().map((s) => s.thread_id)).toEqual(['thr_j']);
  });

  it('survives a source that throws and a listener that throws', () => {
    const off = openSession.register(() => {
      throw new Error('boom');
    });
    const stop = openSession.listen(() => {
      throw new Error('boom');
    });
    const e = engine();
    expect(() => e.idle('thr_k', NOW)).not.toThrow();
    expect(openSession.list().map((s) => s.thread_id)).toEqual(['thr_k']);
    off();
    stop();
  });
});
