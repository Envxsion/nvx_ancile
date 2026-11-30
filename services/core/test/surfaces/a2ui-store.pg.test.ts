/**
 * ------------------------------------------------------------------
 *  Title    |  XP7a: a surface from outside on a real Postgres
 *  Ref      |  roadmap XP7 · services/core/src/db/migrations/0107_surface_origin.sql
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  The origin column keeps where a surface from outside
 *           |  came from, a surface made by a model or by Ancile has
 *           |  none, the same tool call made again finds its surfaces,
 *           |  and a file opened over the real store and the real
 *           |  thread repository lands in the thread.
 * ------------------------------------------------------------------
 */

import { A2UI_BASIC_CATALOG_ID, type A2uiMessage } from '@nvx/contracts';
import postgres, { type Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { OutsideSurfaces } from '../../src/surfaces/a2ui/inbound';
import { SurfaceService } from '../../src/surfaces/ask';
import { PgSurfaceStore } from '../../src/surfaces/store';
import { PgThreadRepo } from '../../src/threads/repo';
import { ToolRegistry } from '../../src/tools/registry';
import { uid } from '../support/stores';

const url = inject('pgUrl');
const owner = inject('pgOwner');

const MSG = {
  version: '1.0',
  createSurface: {
    surfaceId: 's',
    catalogId: A2UI_BASIC_CATALOG_ID,
    components: [{ id: 'root', component: 'Text', text: 'Hello from outside' }],
    dataModel: {},
  },
} as A2uiMessage;

describe.skipIf(!url || !owner)('surfaces from outside on Postgres', () => {
  let sql: Sql;
  const ws = () => (owner as { workspaceId: string }).workspaceId;
  beforeAll(() => {
    sql = postgres(url as string, { max: 4, onnotice: () => {} });
  });
  afterAll(async () => {
    await sql.end({ timeout: 5 });
  });

  const mk = (store: PgSurfaceStore, over: Record<string, unknown> = {}) =>
    store.create({
      workspaceId: ws(),
      threadId: uid('thr'),
      notebookId: null,
      runId: null,
      callId: null,
      kind: 'a2ui',
      spec: { messages: [MSG] },
      source: 'outside',
      origin: { from: 'mcp', server: 'bookings', tool: 'form' },
      private: false,
      tainted: true,
      wait: false,
      deadline: null,
      ...over,
    });

  it('keeps the origin, and a surface that is not from outside has none', async () => {
    const store = new PgSurfaceStore(sql);
    const a = await mk(store);
    expect(a).toMatchObject({
      source: 'outside',
      tainted: true,
      origin: { from: 'mcp', server: 'bookings', tool: 'form' },
    });
    expect((await store.get(a.id, ws()))?.origin).toEqual({ from: 'mcp', server: 'bookings', tool: 'form' });
    const own = await mk(store, { source: 'model', origin: null, kind: 'choices', spec: {} });
    expect((await store.get(own.id, ws()))?.origin).toBeNull();
  });

  it('a file opened over the real store and the real thread repository is in the thread, with its origin', async () => {
    const threads = new PgThreadRepo(sql);
    const thread = await threads.createThread({ id: uid('thr'), workspace_id: ws(), title: 'A2UI' });
    const store = new PgSurfaceStore(sql);
    const service = new SurfaceService({
      store,
      workspaceId: ws(),
      keepsLocal: async () => false,
      tier: async () => 'balanced',
      tainted: async () => false,
      openApproval: async () => false,
      resume: async () => true,
    });
    const outside = new OutsideSurfaces({ service, threads, tools: new ToolRegistry() });
    const r = await outside.openFile(thread.id, 'cards.a2ui.json', JSON.stringify([MSG]));
    const s = r.surfaces[0];
    expect(s).toMatchObject({
      kind: 'a2ui',
      source: 'outside',
      tainted: true,
      origin: { from: 'file', name: 'cards.a2ui.json' },
    });
    const after = await threads.getThread(thread.id);
    expect(after?.active_head_id).toBeTruthy();
    const msg = await threads.getMessage(after?.active_head_id as string);
    expect(JSON.stringify(msg?.parts)).toContain(s?.id);
    expect(msg?.parent_id).toBeNull();
  });

  it('the same tool call made again finds the surfaces it made', async () => {
    const store = new PgSurfaceStore(sql);
    const run = uid('run');
    const a = await mk(store, { runId: run, callId: 'call_9:0' });
    const b = await mk(store, { runId: run, callId: 'call_9:0' });
    expect(b.id).toBe(a.id);
  });
});
