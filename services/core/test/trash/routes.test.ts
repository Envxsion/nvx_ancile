/**
 * The Recently deleted and Storage routes (trash/routes.ts): the list, restore, Delete now and
 * Delete all with their confirms, and the limits (a dry run saves nothing).
 */
import { GIB } from '@nvx/contracts';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it } from 'vitest';
import { errorHandler } from '../../src/obs/errors';
import { trashRoutes } from '../../src/trash/routes';
import { StoragePolicy } from '../../src/trash/storage';
import { type Built, build, WS } from './fakes';

let t: Built;
let app: Hono;
let storage: StoragePolicy;

async function call<T = unknown>(method: string, path: string, body?: unknown) {
  const res = await app.request(path, {
    method,
    ...(body !== undefined && {
      body: JSON.stringify(body),
      headers: { 'content-type': 'application/json' },
    }),
  });
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : null) as T };
}

beforeEach(async () => {
  t = build();
  await t.settings.set('trash.since', '2026-01-01T00:00:00.000Z');
  storage = new StoragePolicy({
    workspaceId: WS,
    settings: t.settings,
    kn: t.kn.client,
    trash: t.svc,
    probe: {
      threadsBytes: async () => 0,
      logsBytes: async () => 0,
      backupsBytes: async () => 0,
      citedChunks: async () => [],
      trashedThreads: async () => new Map(),
      trashedNotes: async () => new Map(),
    },
    retentionDays: 30,
  });
  app = new Hono();
  app.onError(errorHandler);
  app.route('/', trashRoutes({ trash: t.svc, storage }) as unknown as Hono);
  await t.threads.createThread({ id: 'thr_1', workspace_id: WS, title: 'First' });
  await t.threads.createThread({ id: 'thr_2', workspace_id: WS, title: 'Second' });
  await t.threads.setFields(WS, 'thr_1', { deleted_at: '2026-10-05T00:00:00.000Z' });
  await t.threads.setFields(WS, 'thr_2', { deleted_at: '2026-10-06T00:00:00.000Z' });
});

describe('GET /trash', () => {
  it('lists what was deleted, and narrows to one kind', async () => {
    const all = await call<{ items: { id: string; kind: string }[]; retention_days: number }>(
      'GET',
      '/trash',
    );
    expect(all.status).toBe(200);
    expect(all.body.items.map((i) => i.id)).toEqual(['thr_2', 'thr_1']);
    expect(all.body.retention_days).toBe(30);
    expect((await call<{ items: unknown[] }>('GET', '/trash?kind=note')).body.items).toEqual([]);
    expect((await call('GET', '/trash?kind=pizza')).status).toBe(400);
  });
});

describe('restoring and removing', () => {
  it('restores a thread', async () => {
    const r = await call<{ restored: { id: string } }>('POST', '/trash/thread/thr_1/restore');
    expect(r.status).toBe(200);
    expect(r.body.restored.id).toBe('thr_1');
    expect((await call<{ items: unknown[] }>('GET', '/trash')).body.items).toHaveLength(1);
  });

  it('answers 404 trash.not_found for something already restored, and 400 for an unknown kind', async () => {
    await call('POST', '/trash/thread/thr_1/restore');
    const again = await call<{ error: { code: string } }>('POST', '/trash/thread/thr_1/restore');
    expect(again.status).toBe(404);
    expect(again.body.error.code).toBe('trash.not_found');
    expect((await call('POST', '/trash/pizza/x/restore')).status).toBe(400);
  });

  it('needs the confirm to remove for good, then does', async () => {
    const no = await call<{ error: { code: string } }>('POST', '/trash/thread/thr_1/delete', {
      confirm: false,
    });
    expect(no.status).toBe(400);
    expect(no.body.error.code).toBe('trash.confirm_needed');
    expect((await call('POST', '/trash/thread/thr_1/delete', {})).status).toBe(400);
    expect(await t.threads.statesOf(WS, ['thr_1'])).toHaveLength(1);
    const yes = await call('POST', '/trash/thread/thr_1/delete', { confirm: true });
    expect(yes.body).toEqual({ purged: 1, kept: 0 });
    expect(await t.threads.statesOf(WS, ['thr_1'])).toHaveLength(0);
  });

  it('empties the kinds asked for, and only with the confirm', async () => {
    expect((await call('POST', '/trash/empty', { confirm: false })).status).toBe(400);
    expect(await t.threads.statesOf(WS, ['thr_1', 'thr_2'])).toHaveLength(2);
    const r = await call('POST', '/trash/empty', { confirm: true, kinds: ['thread'] });
    expect(r.body).toEqual({ purged: 2, kept: 0 });
    expect((await call('POST', '/trash/empty', { confirm: true, kinds: ['pizza'] })).status).toBe(400);
  });
});

describe('storage', () => {
  it('reports the limits and what uses space', async () => {
    const r = await call<{ limits: unknown; sections: unknown[] }>('GET', '/storage');
    expect(r.status).toBe(200);
    expect(r.body.limits).toEqual({ recently_deleted_gb: 2, earlier_versions_gb: 2 });
    expect(r.body.sections).toHaveLength(6);
  });

  it('saves nothing on a dry run, and says what would go', async () => {
    t.kn.client.get = async <T>() =>
      ({
        current_versions: { count: 4, bytes: GIB },
        earlier_versions: { count: 9, bytes: 3 * GIB },
        deleted_sources: { count: 0, bytes: 0 },
        database_bytes: null,
        held_by_citations: null,
        measured_at: '2026-10-25T00:00:00.000Z',
      }) as T;
    const base = t.kn.client.post;
    t.kn.client.post = async <T>(path: string, b?: unknown) =>
      path === '/maintenance/versions/purge'
        ? ({
            dry_run: true,
            removed: { count: 5, bytes: GIB, versions: [] },
            held_by_protect_count: 0,
            held_by_protect_bytes: 0,
            held_by_keep_last_count: 0,
            held_by_keep_last_bytes: 0,
            earlier_bytes_before: 3 * GIB,
            earlier_bytes_after: 2 * GIB,
            max_bytes: GIB,
            over_budget_bytes: 0,
          } as T)
        : base<T>(path, b);
    const limits = { recently_deleted_gb: 5, earlier_versions_gb: 1 };
    const dry = await call<{ saved: boolean; preview: { earlier_versions: { versions: number } } }>(
      'PUT',
      '/storage/limits',
      { limits, dry_run: true },
    );
    expect(dry.body.saved).toBe(false);
    expect(dry.body.preview.earlier_versions.versions).toBe(5);
    expect((await call<{ limits: unknown }>('GET', '/storage')).body.limits).toEqual({
      recently_deleted_gb: 2,
      earlier_versions_gb: 2,
    });
    const saved = await call<{ saved: boolean }>('PUT', '/storage/limits', { limits });
    expect(saved.body.saved).toBe(true);
    expect((await call<{ limits: unknown }>('GET', '/storage')).body.limits).toEqual(limits);
  });

  it('accepts No limit and refuses a limit outside 0.5 to 100 GB', async () => {
    expect(
      (
        await call('PUT', '/storage/limits', {
          limits: { recently_deleted_gb: null, earlier_versions_gb: null },
        })
      ).status,
    ).toBe(200);
    for (const bad of [0.1, 101, -1, 'two'])
      expect(
        (
          await call('PUT', '/storage/limits', {
            limits: { recently_deleted_gb: bad, earlier_versions_gb: 2 },
          })
        ).status,
        String(bad),
      ).toBe(400);
    expect((await call('PUT', '/storage/limits', { limits: { recently_deleted_gb: 2 } })).status).toBe(400);
  });
});
