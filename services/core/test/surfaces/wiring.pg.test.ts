/**
 * ------------------------------------------------------------------
 *  Title    |  DI3a: the one wiring call main.ts makes
 *  Ref      |  roadmap DI1, GU1 · services/core/src/wiring/di3.ts
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  wireDi3() is what main.ts calls: it registers the tool
 *           |  behind the tools.yaml override, mounts the routes, binds
 *           |  the runs the approvals' reconcile pass must leave alone,
 *           |  and puts the clock back on a question that was waiting
 *           |  when Core stopped. All of it over a real Postgres.
 * ------------------------------------------------------------------
 */

import type { Surface } from '@nvx/contracts';
import { Hono } from 'hono';
import postgres, { type Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { errorHandler } from '../../src/obs/errors';
import { PgSurfaceStore } from '../../src/surfaces/store';
import { ToolRegistry } from '../../src/tools/registry';
import { newHeldRuns, unlessHeld, wireDi3 } from '../../src/wiring/di3';
import { uid } from '../support/stores';

const url = inject('pgUrl');
const owner = inject('pgOwner');

describe.skipIf(!url || !owner)('wireDi3 over a real Postgres', () => {
  let sql: Sql;
  beforeAll(() => {
    sql = postgres(url as string, { max: 4, onnotice: () => {} });
  });
  afterAll(async () => {
    await sql.end({ timeout: 5 });
  });

  const build = (
    overrides: Record<string, Record<string, { disabled?: boolean }>> | undefined = undefined,
  ) => {
    const tools = new ToolRegistry();
    const woken: string[] = [];
    const held = newHeldRuns();
    const routes = wireDi3(
      sql,
      tools,
      { effective: async () => ({ private: false }) } as never,
      owner as { workspaceId: string },
      { for: () => ({ tier: 'balanced' as const }) },
      { pendingApprovals: async () => [] },
      {
        resume: async (id: string) => {
          woken.push(id);
          return true;
        },
      },
      { state: async () => null },
      held,
      overrides ? { tools: { tools: overrides } } : null,
    );
    return { tools, routes, woken, held };
  };

  it('carries the approvals own limit to the service, so a question never waits longer than an approval', () => {
    expect(newHeldRuns(5_000).approvalTtlMs).toBe(5_000);
    expect(newHeldRuns().approvalTtlMs).toBeUndefined();
  });

  it('registers surface_emit as a routine tool and gives back the routes', () => {
    const { tools, routes } = build();
    const t = tools.get('surface_emit');
    expect([t?.action, t?.tier, t?.source.kind]).toEqual(['surface.emit', 'auto', 'builtin']);
    // The surfaces' routes, the plan and changes routes (DI3e), the schedule and memory routes (DI3f) and the view routes (DI3b).
    expect(routes).toHaveLength(4);
  });

  it('is turned off, or given another tier, by config/tools.yaml (tools.surface.emit)', () => {
    expect(build({ surface: { emit: { disabled: true } } }).tools.get('surface_emit')).toBeUndefined();
  });

  it('holds a run that waits on a question so the approvals pass leaves it alone, and lets go when it is answered', async () => {
    const { tools, routes, woken, held } = build();
    const run = uid('run');
    const thread = uid('thr');
    const store = new PgSurfaceStore(sql);
    const q = await store.create({
      workspaceId: (owner as { workspaceId: string }).workspaceId,
      threadId: thread,
      notebookId: null,
      runId: run,
      callId: 'c1',
      kind: 'choices',
      spec: {
        ask: 'Which one?',
        options: [
          { id: 'a', label: 'Plans' },
          { id: 'b', label: 'Notes' },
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
    expect(await held.has(run)).toBe(true);
    const reconcileWorker = unlessHeld(
      {
        resume: async (id: string) => {
          woken.push(`reconcile:${id}`);
          return true;
        },
      },
      held,
    );
    expect(await reconcileWorker.resume(run)).toBe(false);
    expect(woken).toEqual([]);

    const app = new Hono();
    for (const r of routes) app.route('/', r);
    app.onError(errorHandler as never);
    const res = await app.request(`/surfaces/${q.id}/answer`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ answer: { picked: 'b' } }),
    });
    expect(res.status).toBe(200);
    expect(((await res.json()) as Surface).status).toBe('answered');
    expect(woken).toEqual([run]);
    expect(await held.has(run)).toBe(false);
    expect(await reconcileWorker.resume(run)).toBe(true);
    expect(tools.get('surface_emit')).toBeTruthy();
  });

  it('settles a question that ran out while Core was down, and wakes its run', async () => {
    const run = uid('run');
    const store = new PgSurfaceStore(sql);
    const q = await store.create({
      workspaceId: (owner as { workspaceId: string }).workspaceId,
      threadId: uid('thr'),
      notebookId: null,
      runId: run,
      callId: 'c2',
      kind: 'choices',
      spec: {
        ask: 'Which one?',
        options: [
          { id: 'a', label: 'Plans' },
          { id: 'b', label: 'Notes' },
        ],
        default: 'a',
        wait: true,
      },
      source: 'model',
      private: false,
      tainted: false,
      wait: true,
      deadline: new Date(Date.now() - 1000),
    });
    const { woken } = build();
    const t0 = Date.now();
    while (
      Date.now() - t0 < 4000 &&
      (await store.get(q.id, (owner as { workspaceId: string }).workspaceId))?.status === 'waiting'
    )
      await new Promise((r) => setTimeout(r, 25));
    expect((await store.get(q.id, (owner as { workspaceId: string }).workspaceId))?.status).toBe('timed_out');
    expect(woken).toContain(run);
  });

  it('DI3b: the same wiring call mounts the view routes and gives surface_emit the views, over the real database', async () => {
    const { tools, routes } = build();
    const app = new Hono();
    for (const r of routes) app.route('/', r);
    app.onError(errorHandler as never);
    const list = (await (await app.request('/surface-views')).json()) as { views: { id: string }[] };
    expect(list.views.map((v) => v.id)).toEqual([
      'usage.spend',
      'usage.figures',
      'runs.recent',
      'runs.timeline',
      'cache.savings',
      'usage.rhythm',
    ]);
    // Every view answers on the real schema (the data may be empty, but the query must run).
    for (const id of list.views.map((v) => v.id)) {
      const res = await app.request(`/surface-views/${id}`);
      expect(res.status, id).toBe(200);
    }
    // The tool checks a chart against the same registry and the real data: nothing in this database spent
    // anything in the last day, so the chart is refused with what to write instead, and nothing is kept.
    const tool = tools.get('surface_emit');
    const out = (await tool?.execute(
      { kind: 'chart', spec: { view: 'usage.spend', params: { by: 'model', days: 1 } } },
      {
        idempotencyKey: 'k',
        signal: new AbortController().signal,
        scope: { threadId: uid('thr'), notebookId: null },
        runId: uid('run'),
        callId: 'c9',
      },
    )) as { ok: boolean; problems?: { code: string }[] };
    expect(out.ok).toBe(false);
    expect(out.problems?.[0]?.code).toMatch(/no_data|view_/);
  });
});
