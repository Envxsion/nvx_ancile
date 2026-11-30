/**
 * ------------------------------------------------------------------
 *  Title    |  CC5: the handoff pack as main.ts wires it
 *  Ref      |  services/core/src/wiring/cc5.ts
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  `wireHandoff` over a real database and a real event
 *           |  bus: a task state that moves on the bus writes a
 *           |  checkpoint pack (and not while a run is going, nor
 *           |  with the setting off), the routes keep packs in
 *           |  Postgres, Claude Code's text hook serves a pack or a
 *           |  run's record as before, and an engine that takes over
 *           |  gets the pack as its summary.
 *  How      |  Runs only with CORE_TEST_DATABASE_URL. Models, the
 *           |  gateway and the task state are fakes; nothing leaves
 *           |  this machine.
 * ------------------------------------------------------------------
 */

import { type HandoffPackView, hasStateBeyondTitle, type TaskStateRow } from '@nvx/contracts';
import { Hono } from 'hono';
import postgres, { type Sql } from 'postgres';
import { afterAll, afterEach, beforeAll, describe, expect, inject, it } from 'vitest';
import type { AppEnv } from '../../src/app';
import { MemoryEventBus } from '../../src/events/bus';
import { errorHandler } from '../../src/obs/errors';
import { MemorySettings } from '../../src/settings';
import { emptyState } from '../../src/taskstate/fold';
import { MemoryThreadRepo } from '../../src/threads/repo';
import { wireHandoff } from '../../src/wiring/cc5';
import { uid } from '../support/stores';

const url = inject('pgUrl');
const owner = inject('pgOwner');

const richState = (thread: string, closed: boolean): TaskStateRow => ({
  run_id: 'run_1',
  thread_id: thread,
  notebook_id: null,
  private: false,
  base_run_id: null,
  last_seq: 4,
  v: 1,
  rev: 4,
  updated_at: '2026-11-22T03:00:00.000Z',
  state: {
    ...emptyState(),
    goal: { text: 'Ship the release', source: 'person', trust: 'person' },
    items: [{ item_id: 'a', kind: 'todo', text: 'Cut the beta', open: !closed, seq: 2 }],
    next: 'Tag it',
  },
});

describe.skipIf(!url || !owner)('wireHandoff', () => {
  let sql: Sql;
  const ws = (owner as { workspaceId: string } | null)?.workspaceId ?? '';
  beforeAll(() => {
    sql = postgres(url as string, { max: 4, onnotice: () => {} });
  });
  const stops: (() => void)[] = [];
  afterEach(() => {
    for (const s of stops.splice(0)) s();
  });
  afterAll(async () => {
    await sql.end({ timeout: 5 });
  });

  async function rig(over: { running?: () => boolean; closed?: boolean; settings?: MemorySettings } = {}) {
    const threads = new MemoryThreadRepo();
    const thread = uid('thr');
    await threads.createThread({ id: thread, workspace_id: ws, title: 'Release work', notebook_id: null });
    const bus = new MemoryEventBus();
    const settings = over.settings ?? new MemorySettings();
    const handed: string[] = [];
    const appended: unknown[] = [];
    let row: TaskStateRow | null = richState(thread, over.closed ?? true);
    const cc5 = wireHandoff({
      sql,
      owner: { workspaceId: ws },
      threads,
      taskService: { currentRow: async () => row },
      taskStates: {
        get: async () => row,
        append: async (_ctx: unknown, e: unknown) => void appended.push(e),
      } as never,
      handover: {
        handTo: async (runId: string) => {
          handed.push(runId);
          return { text: `RECORD ${runId}`, note: 'given as text' };
        },
      } as never,
      runs: { activeForThread: async () => (over.running?.() ? [{}] : []) },
      registry: { chain: () => [] } as never,
      gateway: { stream: async function* () {} } as never,
      settings,
      events: bus,
      needToKnow: { crossing: async () => ({ verdict: 'allow', info: {} }) } as never,
      taint: { carry: async () => null } as never,
      cloudOk: async () => true,
      folders: () => ({ resolveProjectFolder: async () => ({ state: 'none' }) }) as never,
      notebookSources: async () => [],
      checkpointDelayMs: 20,
    });
    stops.push(cc5.stop);
    const app = new Hono<AppEnv>();
    app.onError(errorHandler);
    for (const r of cc5.routes) app.route('/', r);
    const call = async <T>(method: string, path: string, body?: unknown) => {
      const res = await app.request(path, {
        method,
        headers: { 'content-type': 'application/json' },
        ...(body !== undefined && { body: JSON.stringify(body) }),
      });
      const text = await res.text();
      return { status: res.status, body: (text ? JSON.parse(text) : null) as T };
    };
    const moved = () => bus.publishMessage('task.state.changed', { thread, run: 'run_1', rev: 5 });
    const packs = async () =>
      (await call<{ packs: HandoffPackView[] }>('GET', `/threads/${thread}/handoff-packs`)).body.packs;
    const until = async (pred: () => Promise<boolean>) => {
      for (let i = 0; i < 100; i++) {
        if (await pred()) return;
        await new Promise((r) => setTimeout(r, 20));
      }
    };
    return {
      cc5,
      thread,
      call,
      moved,
      packs,
      until,
      handed,
      appended,
      setRow: (r: TaskStateRow | null) => (row = r),
      threads,
    };
  }

  it('keeps a pack written through the routes in Postgres', async () => {
    const { call, thread, packs } = await rig();
    const res = await call<HandoffPackView>('POST', `/threads/${thread}/handoff-packs`, {});
    expect(res.status).toBe(201);
    const stored =
      await sql`select trigger, thread_id from core.handoff_packs where id = ${res.body.pack.id}`;
    expect(stored[0]).toMatchObject({ trigger: 'person', thread_id: thread });
    expect((await packs()).map((p) => p.pack.id)).toEqual([res.body.pack.id]);
  });

  it('writes a checkpoint pack when the task state moves on the bus and nothing is running', async () => {
    const { moved, packs, until } = await rig();
    await moved();
    await until(async () => (await packs()).length > 0);
    const made = await packs();
    expect(made).toHaveLength(1);
    expect(made[0]?.pack.trigger).toBe('checkpoint');
    expect(made[0]?.pack.body.done).toEqual(['Cut the beta']);
  });

  it('waits while a run is going, writes once it has stopped, and not when switched off', async () => {
    let running = true;
    const a = await rig({ running: () => running });
    await a.moved();
    await new Promise((r) => setTimeout(r, 120));
    expect(await a.packs()).toHaveLength(0);
    running = false;
    await a.until(async () => (await a.packs()).length > 0);
    expect(await a.packs()).toHaveLength(1);

    const settings = new MemorySettings();
    await settings.set('handoff.checkpoints', false);
    const b = await rig({ settings });
    await b.moved();
    await new Promise((r) => setTimeout(r, 150));
    expect(await b.packs()).toHaveLength(0);
  });

  it('serves a pack, or a run’s record as before, as Claude Code’s text', async () => {
    const { cc5, call, thread, handed } = await rig();
    const written = await call<HandoffPackView>('POST', `/threads/${thread}/handoff-packs`, {});
    // Not until the paired browser has loaded it for Claude Code.
    await expect(cc5.claudeHandoff.text({ packId: written.body.pack.id })).rejects.toMatchObject({
      code: 'handoff.not_readied',
    });
    await call('POST', `/handoff-packs/${written.body.pack.id}/load`, { target: 'claude_code' });
    const pack = await cc5.claudeHandoff.text({ packId: written.body.pack.id });
    expect(pack.text).toContain('Goal: Ship the release');
    expect(pack.note).toMatch(/was given to Claude Code as text/);
    expect(await cc5.claudeHandoff.text({ runId: 'run_prev' })).toEqual({
      text: 'RECORD run_prev',
      note: 'given as text',
    });
    expect(handed).toEqual(['run_prev']);
  });

  it('gives an engine that takes over the pack in the summary’s place, and the old summary without one', async () => {
    const { cc5, thread, setRow } = await rig();
    const summary = cc5.engineSummary(async () => ({ level: 'page', text: 'The usual summary' }));
    const withPack = await summary(thread, null);
    expect(withPack?.level).toBe('pack');
    expect(withPack?.text).toContain('Goal: Ship the release');
    expect(withPack?.pack?.id).toMatch(/^hop_/);
    setRow(null);
    const other = await rig();
    other.setRow(null);
    expect(
      await other.cc5.engineSummary(async () => ({ level: 'page', text: 'The usual summary' }))(
        other.thread,
        null,
      ),
    ).toEqual({
      level: 'page',
      text: 'The usual summary',
    });
  });

  it('marks the hand-over on the task state, as main.ts did before', async () => {
    const { cc5, thread, appended } = await rig();
    expect(hasStateBeyondTitle(richState(thread, true).state)).toBe(true);
    await cc5.markHandover(thread, 'acp/opencode');
    expect(appended).toEqual([
      expect.objectContaining({ kind: 'handoff.made', payload: { to: 'acp/opencode', critical: false } }),
    ]);
  });
});
