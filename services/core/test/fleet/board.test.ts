/**
 * ------------------------------------------------------------------
 *  Title    |  AB1: the agents board, through GET /fleet/board
 *  Ref      |  roadmap AB1 · services/core/src/fleet/ · packages/contracts/src/fleet.ts
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  Items 1 to 3 of the brief, through the real route: four
 *           |  columns from run records, Needs you from what waits for
 *           |  a person, Done per viewer, Interrupted never Done, a
 *           |  deleted notebook, an extension's run, bursts that never
 *           |  hide a card that needs you, and hundreds of runs.
 * ------------------------------------------------------------------
 */

import { FleetBoard, FleetDismissResult, type FleetItem, type LedgerKind } from '@nvx/contracts';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import type { AppEnv } from '../../src/app';
import { fleetRoutes } from '../../src/fleet/routes';
import { FleetService } from '../../src/fleet/service';
import { MemoryFleetStore } from '../../src/fleet/store';
import { errorHandler } from '../../src/obs/errors';
import { ago, approval, ended, FakeSources, NOW, row } from './support';

function boot(src = new FakeSources()) {
  const store = new MemoryFleetStore();
  const service = new FleetService({ sources: src, store, now: () => NOW });
  const app = new Hono<AppEnv>();
  app.onError(errorHandler);
  app.use('*', async (c, next) => {
    c.set('principal', {
      userId: c.req.header('x-viewer') ?? 'owner',
      workspaceId: 'ws',
      role: 'owner',
      name: 'Owner',
      via: 'owner',
    });
    await next();
  });
  app.route('/api/v1', fleetRoutes({ service }));
  const get = async (query = '', viewer = 'owner') => {
    const res = await app.request(`/api/v1/fleet/board${query}`, { headers: { 'x-viewer': viewer } });
    expect(res.status).toBe(200);
    return FleetBoard.parse(await res.json());
  };
  const post = async (path: string, body: unknown, viewer = 'owner') =>
    app.request(`/api/v1${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-viewer': viewer },
      body: JSON.stringify(body),
    });
  return { src, service, store, app, get, post };
}

const col = (b: FleetBoard, id: string) => {
  const c = b.columns.find((x) => x.id === id);
  if (!c) throw new Error(`no column ${id}`);
  return c;
};
const cardsOf = (items: FleetItem[]) => items.flatMap((i) => (i.type === 'run' ? [i.card] : i.cards));
const ids = (b: FleetBoard, id: string) => cardsOf(col(b, id).items).map((c) => c.run_id);

describe('AB1 item 1: the board from run records', () => {
  it('has the four columns in order, empty when nothing ran', async () => {
    const { get } = boot();
    const b = await get();
    expect(b.columns.map((c) => c.id)).toEqual(['needs_you', 'working', 'done', 'idle']);
    expect(b.columns.every((c) => c.total === 0 && c.items.length === 0 && !c.more)).toBe(true);
  });

  it('puts each run in the column its status gives, across every notebook', async () => {
    const t = boot();
    const working = row({ status: 'running' }, { notebook_name: 'Beta' });
    const queued = row({ status: 'queued', notebook_id: 'nb_b' });
    const waitingNode = row({ status: 'waiting_compute' });
    const done = ended('succeeded');
    const failed = ended('failed', { error_code: 'model.failed' });
    const stopped = ended('cancelled', { stopped_by: 'person' });
    t.src.rows = [working, queued, waitingNode, done, failed, stopped];
    const b = await t.get();
    expect(ids(b, 'working')).toEqual([working.row.run_id]);
    expect(ids(b, 'idle').sort()).toEqual([queued.row.run_id, waitingNode.row.run_id].sort());
    expect(ids(b, 'done').sort()).toEqual([done.row.run_id, failed.row.run_id, stopped.row.run_id].sort());
    const state = (id: string) => cardsOf(col(b, 'done').items).find((c) => c.run_id === id)?.state;
    expect(state(done.row.run_id)).toBe('done');
    expect(state(failed.row.run_id)).toBe('failed');
    expect(state(stopped.row.run_id)).toBe('stopped');
    expect(cardsOf(col(b, 'working').items)[0]).toMatchObject({ notebook_name: 'Beta', engine: 'gateway' });
  });

  it('carries every kind of run the brief names, and leaves a plain finished answer off', async () => {
    const t = boot();
    const kinds: LedgerKind[] = ['agent', 'claude_code', 'engine', 'flow_try', 'automation', 'research'];
    for (const kind of kinds)
      t.src.rows.push(row({ status: 'running', kind, engine: kind === 'engine' ? 'acp:codex' : 'gateway' }));
    // A chat answer with no tool use is just an answer: not an agent's work once it is over.
    const plain = ended('succeeded', { kind: 'chat_turn', tool_calls: 0, approvals: 0 });
    const withTools = ended('succeeded', { kind: 'chat_turn', tool_calls: 4 });
    const failedChat = ended('failed', { kind: 'chat_turn', tool_calls: 0, error_code: 'x' });
    const live = row({ status: 'running', kind: 'chat_turn', tool_calls: 0 });
    const compute = ended('succeeded', { kind: 'compute' });
    t.src.rows.push(plain, withTools, failedChat, live, compute);
    const b = await t.get();
    expect(ids(b, 'working')).toHaveLength(kinds.length + 1);
    expect(ids(b, 'done').sort()).toEqual([withTools.row.run_id, failedChat.row.run_id].sort());
    expect(JSON.stringify(b)).not.toContain(plain.row.run_id);
    expect(JSON.stringify(b)).not.toContain(compute.row.run_id);
  });

  it('shows a run of an extension by its id, and a run in a deleted notebook as that', async () => {
    const t = boot();
    t.src.rows = [
      row({ status: 'running', extension_id: 'ext:weather', engine: 'ext:weather', kind: 'extension' }),
      row({ status: 'running' }, { notebook_gone: true, notebook_name: null }),
    ];
    const cards = cardsOf(col(await t.get(), 'working').items);
    expect(cards.find((c) => c.extension_id === 'ext:weather')?.engine).toBe('ext:weather');
    expect(cards.find((c) => c.notebook_gone)).toMatchObject({ notebook_name: null, notebook_gone: true });
  });

  it('says a card is private, and still lists it for the person in their own window', async () => {
    const t = boot();
    t.src.rows = [row({ status: 'running' }, { private: true })];
    expect(cardsOf(col(await t.get(), 'working').items)[0]?.private).toBe(true);
  });

  it('searches titles, notebooks, models, engines and what an approval asks for; filters by notebook, engine, model and kind', async () => {
    const t = boot();
    const a = row(
      { status: 'running', notebook_id: 'nb_a', models: ['anthropic/sonnet'], engine: 'claude_code' },
      { title: 'Fix the payments retry', notebook_name: 'Payments' },
    );
    const b = row(
      { status: 'running', notebook_id: 'nb_b', models: ['openai/gpt'], engine: 'acp:codex', kind: 'engine' },
      { title: 'Draft the launch note', notebook_name: 'Launch' },
    );
    const c = row({ status: 'waiting_approval' }, { title: 'Tidy files', notebook_name: 'Home' });
    t.src.rows = [a, b, c];
    t.src.approvalsList = [approval(c.row.run_id, { resource: 'fs:/work/invoices/2026.csv' })];
    const idsOf = async (q: string) => {
      const board = await t.get(q);
      return board.columns.flatMap((x) => cardsOf(x.items).map((card) => card.run_id));
    };
    expect(await idsOf('?q=payments')).toEqual([a.row.run_id]);
    expect(await idsOf('?q=LAUNCH')).toEqual([b.row.run_id]);
    expect(await idsOf('?q=gpt')).toEqual([b.row.run_id]);
    expect(await idsOf('?q=invoices')).toEqual([c.row.run_id]);
    expect(await idsOf('?q=nothing-like-this')).toEqual([]);
    expect(await idsOf('?notebook=nb_b')).toEqual([b.row.run_id]);
    expect(await idsOf('?engine=claude_code')).toEqual([a.row.run_id]);
    expect(await idsOf('?model=openai/gpt')).toEqual([b.row.run_id]);
    expect(await idsOf('?kind=engine')).toEqual([b.row.run_id]);
    // The filters' menus are counted over the whole board, so choosing one does not empty the others.
    const board = await t.get('?notebook=nb_b');
    expect(board.facets.notebooks.map((f) => f.id).sort()).toEqual(['nb_a', 'nb_b']);
    expect(board.facets.engines.map((f) => f.id).sort()).toEqual(['acp:codex', 'claude_code', 'gateway']);
  });

  it('refuses a query that is not valid, in words', async () => {
    const t = boot();
    const res = await t.app.request('/api/v1/fleet/board?limit=9999');
    expect(res.status).toBe(400);
  });
});

describe('AB1 item 1: Done is per viewer, and a crash is never Done', () => {
  it('dismisses Done for the viewer who pressed it and for no one else', async () => {
    const t = boot();
    const a = ended('succeeded');
    const b = ended('succeeded');
    t.src.rows = [a, b];
    const res = await t.post('/fleet/dismiss', { run_ids: [a.row.run_id] }, 'ana');
    expect(res.status).toBe(200);
    expect(FleetDismissResult.parse(await res.json()).dismissed).toEqual([a.row.run_id]);
    expect(ids(await t.get('', 'ana'), 'done')).toEqual([b.row.run_id]);
    expect(ids(await t.get('', 'ben'), 'done').sort()).toEqual([a.row.run_id, b.row.run_id].sort());
    // Undo puts it back for her.
    await t.post('/fleet/restore', { run_ids: [a.row.run_id] }, 'ana');
    expect(ids(await t.get('', 'ana'), 'done')).toHaveLength(2);
  });

  it('does not dismiss a run that is working or waiting: it says which it kept', async () => {
    const t = boot();
    const live = row({ status: 'running' });
    const waits = row({ status: 'waiting_approval' });
    const done = ended('failed');
    t.src.rows = [live, waits, done];
    t.src.approvalsList = [approval(waits.row.run_id)];
    const res = await t.post('/fleet/dismiss', {
      run_ids: [live.row.run_id, waits.row.run_id, done.row.run_id, 'run_unknown'],
    });
    const out = FleetDismissResult.parse(await res.json());
    expect(out.dismissed).toEqual([done.row.run_id]);
    expect(out.kept.sort()).toEqual([live.row.run_id, waits.row.run_id, 'run_unknown'].sort());
    const b = await t.get();
    expect(ids(b, 'working')).toEqual([live.row.run_id]);
    expect(ids(b, 'needs_you')).toEqual([waits.row.run_id]);
  });

  it('reads a run Ancile lost or the watchdog killed as Stopped by Ancile in Ended, never Interrupted or Done', async () => {
    const t = boot();
    const vanished = ended('failed', { error_code: 'run.vanished' });
    const killed = ended('cancelled', { stopped_by: 'watchdog' });
    const stoppedByYou = ended('cancelled', { stopped_by: 'person' });
    const failed = ended('failed', { error_code: 'model.failed' });
    t.src.rows = [vanished, killed, stoppedByYou, failed];
    const b = await t.get();
    const state = (id: string) =>
      cardsOf(b.columns.flatMap((c) => c.items)).find((c) => c.run_id === id)?.state;
    expect(state(vanished.row.run_id)).toBe('stopped_by_ancile');
    expect(state(killed.row.run_id)).toBe('stopped_by_ancile');
    expect(state(stoppedByYou.row.run_id)).toBe('stopped');
    expect(state(failed.row.run_id)).toBe('failed');
    expect(ids(b, 'done').sort()).toEqual(
      [failed.row.run_id, killed.row.run_id, stoppedByYou.row.run_id, vanished.row.run_id].sort(),
    );
    // Nothing that ended is called Interrupted (that is a run you can still carry on) or Done (it did not finish).
    const ended_ = cardsOf(col(b, 'done').items);
    expect(ended_.filter((c) => c.state === 'interrupted' || c.state === 'done')).toEqual([]);
    expect(ids(b, 'needs_you')).toEqual([]);
  });

  it('reads a run waiting on Retry or Stop as Interrupted, in Needs you, and says what it had done', async () => {
    const t = boot();
    const waiting = row({ status: 'interrupted', effects_total: 2 });
    const vanished = ended('failed', { error_code: 'run.vanished' });
    t.src.rows = [waiting, vanished];
    const b = await t.get();
    expect(ids(b, 'needs_you')).toEqual([waiting.row.run_id]);
    const card = cardsOf(col(b, 'needs_you').items)[0];
    expect(card?.state).toBe('interrupted');
    expect(card?.need).toEqual({ kind: 'interrupted', effects_total: 2 });
    // The same word names no run in Ended.
    expect(cardsOf(col(b, 'done').items).map((c) => c.state)).toEqual(['stopped_by_ancile']);
  });

  it('folds runs Ancile stopped in one request under the same words', async () => {
    const t = boot();
    t.src.rows = [1, 2].map((i) =>
      ended('failed', { error_code: 'run.vanished', trace_id: 'trace_fan' }, { title: `T${i}` }),
    );
    const b = await t.get();
    const only = col(b, 'done').items[0];
    expect(only?.type).toBe('burst');
    expect(only?.type === 'burst' && only.label).toBe('2 agents stopped by Ancile');
  });
});

describe('AB1 item 2: Needs you', () => {
  it('lists an approval with what it asks, a floor by its own state, and counts the others of the run', async () => {
    const t = boot();
    const a = row({ status: 'waiting_approval' });
    const f = row({ status: 'waiting_approval' });
    t.src.rows = [a, f];
    t.src.approvalsList = [
      approval(a.row.run_id, { created_at: ago(9) }),
      approval(a.row.run_id, { id: 'apr_second', created_at: ago(3), resource: 'fs:/work/b.md' }),
      approval(f.row.run_id, {
        why: { rule: 'floor.protected_path', text: 'This folder is protected.' },
        tier: 'critical',
      }),
    ];
    const cards = cardsOf(col(await t.get(), 'needs_you').items);
    const ca = cards.find((c) => c.run_id === a.row.run_id);
    expect(ca).toMatchObject({ state: 'approval', column: 'needs_you' });
    expect(ca?.need).toMatchObject({
      kind: 'approval',
      approval_id: `apr_${a.row.run_id}`,
      tool: 'fs_write',
      more: 1,
    });
    const cf = cards.find((c) => c.run_id === f.row.run_id);
    expect(cf?.state).toBe('floor');
    expect(cf?.need).toMatchObject({
      kind: 'approval',
      tier: 'critical',
      why: { rule: 'floor.protected_path' },
    });
  });

  it('lists a question that waits, and a finished worktree run that waits for a merge decision', async () => {
    const t = boot();
    const q = row({ status: 'waiting_approval' });
    const m = ended('succeeded');
    const mi = ended('cancelled', { stopped_by: 'watchdog' });
    t.src.rows = [q, m, mi];
    t.src.questionsList = [
      {
        id: 'sf_1',
        run_id: q.row.run_id,
        thread_id: q.row.thread_id,
        ask: 'Which motion for the drawer?',
        deadline: ago(-20),
      },
    ];
    t.src.mergesList = [
      { worktree_id: 'wt_1', run_id: m.row.run_id, branch: 'ancile/abc-fix', interrupted: false },
      { worktree_id: 'wt_2', run_id: mi.row.run_id, branch: 'ancile/def-try', interrupted: true },
    ];
    const b = await t.get();
    const cards = cardsOf(col(b, 'needs_you').items);
    expect(cards.find((c) => c.run_id === q.row.run_id)).toMatchObject({
      state: 'question',
      need: { kind: 'question', surface_id: 'sf_1', ask: 'Which motion for the drawer?' },
    });
    expect(cards.find((c) => c.run_id === m.row.run_id)).toMatchObject({
      state: 'merge',
      need: { kind: 'merge', worktree_id: 'wt_1', branch: 'ancile/abc-fix', interrupted: false },
    });
    expect(cards.find((c) => c.run_id === mi.row.run_id)?.need).toMatchObject({
      kind: 'merge',
      interrupted: true,
    });
    // A run that waits for a decision is not also in Done.
    expect(ids(b, 'done')).toEqual([]);
  });

  it('lists a run the watchdog marked stalled, and orders the column by who has waited longest', async () => {
    const t = boot();
    const stalled = row({ status: 'running', stalled: true, queued_at: ago(50), started_at: ago(49) });
    const older = row({ status: 'waiting_approval', started_at: ago(40) });
    const newer = row({ status: 'waiting_approval', started_at: ago(4) });
    t.src.rows = [newer, stalled, older];
    t.src.approvalsList = [
      approval(older.row.run_id, { created_at: ago(30) }),
      approval(newer.row.run_id, { created_at: ago(1) }),
    ];
    const b = await t.get();
    expect(ids(b, 'needs_you')).toEqual([stalled.row.run_id, older.row.run_id, newer.row.run_id]);
    expect(cardsOf(col(b, 'needs_you').items)[0]).toMatchObject({
      state: 'stalled',
      need: { kind: 'stalled' },
    });
    expect(ids(b, 'working')).toEqual([]);
  });

  it('shows an approval that arrived while the board was closed the first time the board is read', async () => {
    const t = boot();
    const r = row({ status: 'running' });
    t.src.rows = [r];
    expect(ids(await t.get(), 'working')).toEqual([r.row.run_id]);
    // The run asked and the board was not open: nothing was pushed, and nothing needs to be.
    r.row.status = 'waiting_approval';
    t.src.approvalsList = [approval(r.row.run_id)];
    const b = await t.get();
    expect(ids(b, 'needs_you')).toEqual([r.row.run_id]);
    expect(ids(b, 'working')).toEqual([]);
    expect(cardsOf(col(b, 'needs_you').items)[0]?.need).toMatchObject({ kind: 'approval' });
  });

  it('keeps a paused run in Needs you while its ask is not in the list yet, rather than showing it as working', async () => {
    const t = boot();
    const r = row({ status: 'waiting_approval' });
    t.src.rows = [r];
    const b = await t.get();
    expect(ids(b, 'needs_you')).toEqual([r.row.run_id]);
    expect(cardsOf(col(b, 'needs_you').items)[0]).toMatchObject({ state: 'approval', need: null });
  });
});

describe('AB1 item 3: bursts and scale', () => {
  it('folds the runs of one request into one card that opens to each', async () => {
    const t = boot();
    const fan = ['a', 'b', 'c'].map((k) =>
      row({ status: 'running', trace_id: 'trace_fan', engine: k === 'a' ? 'claude_code' : 'gateway' }),
    );
    const alone = row({ status: 'running' });
    t.src.rows = [...fan, alone];
    const b = await t.get();
    const items = col(b, 'working').items;
    const burst = items.find((i) => i.type === 'burst');
    expect(burst).toMatchObject({ type: 'burst', count: 3, label: '3 agents working', state: 'working' });
    expect(burst?.type === 'burst' && burst.cards.map((c) => c.run_id).sort()).toEqual(
      fan.map((f) => f.row.run_id).sort(),
    );
    expect(items).toHaveLength(2);
    expect(col(b, 'working').total).toBe(4);
  });

  it("folds an automation firing's children, but not two answers in one thread, and never a card that needs you", async () => {
    const t = boot();
    const kids = [1, 2].map(() => row({ status: 'running', parent_run_id: 'run_parent', kind: 'agent' }));
    // Two turns of one thread sharing a trace are not a burst.
    const sameThread = [1, 2].map(() =>
      row({ status: 'running', trace_id: 'trace_thread', thread_id: 'thr_same' }),
    );
    // Three runs from one request, one of which needs you: that one stands alone in Needs you.
    const fan = [1, 2, 3].map(() => row({ status: 'waiting_approval', trace_id: 'trace_ask' }));
    t.src.rows = [...kids, ...sameThread, ...fan];
    t.src.approvalsList = fan.map((f) => approval(f.row.run_id));
    const b = await t.get();
    const working = col(b, 'working').items;
    expect(working.filter((i) => i.type === 'burst')).toHaveLength(1);
    expect(working.filter((i) => i.type === 'run')).toHaveLength(2);
    const needs = col(b, 'needs_you').items;
    expect(needs).toHaveLength(3);
    expect(needs.every((i) => i.type === 'run')).toBe(true);
  });

  it('folds Done runs of one request too, and a dismissed burst leaves for that viewer', async () => {
    const t = boot();
    const fan = [1, 2, 3].map(() => ended('succeeded', { trace_id: 'trace_done' }));
    t.src.rows = fan;
    const b = await t.get('', 'ana');
    expect(col(b, 'done').items).toHaveLength(1);
    expect(col(b, 'done').items[0]).toMatchObject({ type: 'burst', label: '3 agents done' });
    await t.post('/fleet/dismiss', { run_ids: fan.map((f) => f.row.run_id) }, 'ana');
    expect(col(await t.get('', 'ana'), 'done').items).toHaveLength(0);
  });

  it('keeps hundreds of runs small: each column is cut at the limit and says how many there are', async () => {
    const t = boot();
    for (let i = 0; i < 300; i++) t.src.rows.push(ended('succeeded', { ended_at: ago(5 + i / 100) }));
    for (let i = 0; i < 40; i++) t.src.rows.push(row({ status: 'running' }));
    const b = await t.get('?limit=25');
    expect(col(b, 'done')).toMatchObject({ total: 300, more: true });
    expect(col(b, 'done').items).toHaveLength(25);
    expect(col(b, 'working')).toMatchObject({ total: 40, more: true });
    expect(JSON.stringify(b).length).toBeLessThan(60_000);
    // The newest Done first.
    const at = cardsOf(col(b, 'done').items).map((c) => c.at);
    expect([...at].sort().reverse()).toEqual(at);
  });

  it('says when it read fewer runs than there are', async () => {
    const t = boot();
    t.src.cap = 5;
    for (let i = 0; i < 8; i++) t.src.rows.push(row({ status: 'running' }));
    const b = await t.get();
    expect(b.capped).toBe(true);
    expect(col(b, 'working').total).toBe(5);
  });
});
