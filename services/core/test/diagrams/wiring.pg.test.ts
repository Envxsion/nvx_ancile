/**
 * ------------------------------------------------------------------
 *  Title    |  DI1: the one call main.ts makes
 *  Ref      |  src/wiring/di1.ts · migrations/0090_diagrams.sql
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  answerRoutes() is how diagram_emit and the diagram
 *           |  routes reach the running app. Against a real database:
 *           |  the tool is in the registry afterwards, config/tools.yaml
 *           |  can change its tier, a thread that keeps its data on this
 *           |  computer stores a private diagram, and the routes it
 *           |  returns serve what the tool stored. The artifact routes
 *           |  that moved into the same call are still there.
 *  How      |  Runs only with CORE_TEST_DATABASE_URL (test/support/
 *           |  pg-setup.ts migrates a throwaway database).
 * ------------------------------------------------------------------
 */

import type { Diagram, EffectiveScope } from '@nvx/contracts';
import { Hono } from 'hono';
import postgres, { type Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { errorHandler } from '../../src/obs/errors';
import { MemoryThreadRepo } from '../../src/threads/repo';
import { ToolRegistry } from '../../src/tools/registry';
import { answerRoutes } from '../../src/wiring/di1';

const url = inject('pgUrl');
const owner = inject('pgOwner');

const SPEC = {
  title: 'Where a message goes',
  nodes: [
    { id: 'web', label: 'Cockpit', kind: 'service' },
    { id: 'core', label: 'Core', kind: 'service' },
  ],
  links: [{ from: 'web', to: 'core', kind: 'calls' }],
};

const cloud = { private: false, scope: { data_leaves_machine: true } } as unknown as EffectiveScope;
const local = { private: false, scope: { data_leaves_machine: false } } as unknown as EffectiveScope;

describe.skipIf(!url || !owner)('answerRoutes on Postgres', () => {
  let sql: Sql;
  beforeAll(() => {
    sql = postgres(url as string, { max: 4, onnotice: () => {} });
  });
  afterAll(async () => {
    await sql.end({ timeout: 5 });
  });

  const build = (scope: EffectiveScope, overrides?: Parameters<typeof answerRoutes>[0]['overrides']) => {
    const tools = new ToolRegistry();
    const routes = answerRoutes({
      sql,
      threads: new MemoryThreadRepo(),
      tools,
      scopes: { effective: async () => scope },
      owner: { workspaceId: (owner as { workspaceId: string }).workspaceId },
      overrides,
    });
    const app = new Hono();
    app.onError(errorHandler);
    for (const r of routes) app.route('/', r as unknown as Hono);
    return { tools, app };
  };
  const emit = async (tools: ToolRegistry, threadId: string) =>
    (await tools.get('diagram_emit')?.execute(SPEC, {
      idempotencyKey: 'k',
      signal: new AbortController().signal,
      scope: { threadId, notebookId: null },
      runId: 'run_1',
    })) as { ok: boolean; diagram_id: string };

  it('registers diagram_emit as a routine tool, and serves what it stores', async () => {
    const { tools, app } = build(cloud);
    const tool = tools.get('diagram_emit');
    expect(tool?.action).toBe('diagram.emit');
    expect(tool?.tier).toBe('auto');
    const made = await emit(tools, 'thr_wiring_1');
    expect(made.ok).toBe(true);
    const res = await app.request(`/diagrams/${made.diagram_id}`);
    expect(res.status).toBe(200);
    const got = (await res.json()) as Diagram;
    expect(got.spec.title).toBe(SPEC.title);
    expect(got.private).toBe(false);
    expect(got.thread_id).toBe('thr_wiring_1');
  });

  it('marks the diagram private when the thread keeps its data on this computer', async () => {
    const { tools, app } = build(local);
    const made = await emit(tools, 'thr_wiring_2');
    const got = (await (await app.request(`/diagrams/${made.diagram_id}`)).json()) as Diagram;
    expect(got.private).toBe(true);
  });

  it('lets config/tools.yaml raise the tier, as for every other tool', () => {
    const { tools } = build(cloud, { diagram: { emit: { tier: 'gated' } } });
    expect(tools.get('diagram_emit')?.tier).toBe('gated');
    const off = build(cloud, { diagram: { emit: { disabled: true } } });
    expect(off.tools.get('diagram_emit')).toBeUndefined();
  });

  it('still mounts the artifact routes it moved in with, and keeps nudges through the real route', async () => {
    const { tools, app } = build(cloud);
    expect((await app.request('/threads/thr_nope/artifacts')).status).toBe(404);
    const made = await emit(tools, 'thr_wiring_3');
    const put = await app.request(`/diagrams/${made.diagram_id}/nudges`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ nudges: { web: { dx: 3, dy: 4 }, ghost: { dx: 1, dy: 1 } } }),
    });
    expect(put.status).toBe(200);
    const got = (await (await app.request(`/diagrams/${made.diagram_id}`)).json()) as Diagram;
    expect(got.nudges).toEqual({ web: { dx: 3, dy: 4 } });
  });
});
