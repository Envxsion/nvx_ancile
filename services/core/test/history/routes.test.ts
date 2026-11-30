/**
 * HI1 routes: list, diff, restore, keep, repair, delete a version (with its confirm), the limit and the
 * tidy-up (with its confirm). Fakes only. The route inventory test proves each change is the paired browser's.
 */
import { Hono } from 'hono';
import { beforeEach, describe, expect, it } from 'vitest';
import { historyRoutes } from '../../src/history/routes';
import { HistoryMarks, HistoryService } from '../../src/history/service';
import { HistoryStorage } from '../../src/history/storage';
import type { HistoryAdapter } from '../../src/history/types';
import { errorHandler } from '../../src/obs/errors';
import { MemorySettings } from '../../src/settings';

let app: Hono;
const removed: string[] = [];

const adapter: HistoryAdapter = {
  kind: 'flow',
  async list() {
    return {
      items: [
        {
          version_id: '2',
          at: '2026-11-02T00:00:00.000Z',
          author: { kind: 'you' },
          summary: 'b',
          size_bytes: 5,
          current: true,
          deletable: true,
        },
        {
          version_id: '1',
          at: '2026-11-01T00:00:00.000Z',
          author: { kind: 'unknown' },
          summary: 'a',
          size_bytes: 5,
          deletable: true,
        },
      ],
    };
  },
  async diff() {
    return { form: 'structural', rows: [{ label: 'Step', from: 'x', to: null }], note: null, missing: false };
  },
  async restore() {
    return { outcome: 'restored', version_id: '3', message: 'Restored as a new version.' };
  },
  async remove(_o, v) {
    removed.push(v);
    return { freed_bytes: 5 };
  },
  async size() {
    return { bytes: 10, count: 2 };
  },
};

// biome-ignore lint/suspicious/noExplicitAny: a test reads whatever shape a route answers
async function call<T = any>(method: string, path: string, body?: unknown) {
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

beforeEach(() => {
  removed.length = 0;
  const settings = new MemorySettings();
  const marks = new HistoryMarks(settings);
  const service = new HistoryService({ adapters: [adapter], marks });
  const storage = new HistoryStorage({
    settings,
    service,
    marks,
    trash: { units: async () => [], removeUnit: async () => ({ purged: 0, kept: 0 }) },
    versions: {
      earlierUsage: async () => ({ state: 'ok', bytes: 0, count: 0 }),
      tidyVersions: async () => ({
        state: 'ok',
        answer: null,
        protect: [],
        earlier_bytes: 0,
        earlier_count: 0,
      }),
    } as never,
    diskFreeBytes: async () => 50e9,
  });
  app = new Hono();
  app.route('/', historyRoutes({ history: service, storage }));
  app.onError(errorHandler as never);
});

describe('history routes', () => {
  it('lists, diffs, restores and keeps', async () => {
    const l = await call('GET', '/history/flow/f1');
    expect(l.status).toBe(200);
    expect(l.body.items.map((i: { version_id: string }) => i.version_id)).toEqual(['2', '1']);
    expect((await call('GET', '/history/flow/f1/1/diff')).body.form).toBe('structural');
    expect((await call('POST', '/history/flow/f1/1/restore', {})).body).toMatchObject({
      outcome: 'restored',
      undo: { version_id: '2' },
    });
    expect((await call('POST', '/history/flow/f1/1/keep', { keep: true })).body).toEqual({ kept: true });
    expect((await call('GET', '/history/flow/f1')).body.items[1].marks).toContain('kept');
  });

  it('refuses an unknown kind and a body with extra fields', async () => {
    expect((await call('GET', '/history/nope/x')).status).toBe(400);
    expect((await call('POST', '/history/flow/f1/1/restore', { force: true })).status).toBeGreaterThanOrEqual(
      400,
    );
  });

  it('deleting a version needs the confirm, and is refused for the version in use', async () => {
    expect((await call('POST', '/history/flow/f1/1/delete', {})).status).toBe(400);
    expect(removed).toEqual([]);
    const cur = await call('POST', '/history/flow/f1/2/delete', { confirm: true });
    expect(cur.status).toBe(409);
    expect(cur.body.error.code).toBe('history.delete_refused');
    expect((await call('POST', '/history/flow/f1/1/delete', { confirm: true })).body).toEqual({
      deleted: true,
      freed_bytes: 5,
    });
    expect(removed).toEqual(['1']);
  });

  it('the storage report, the limit and the tidy-up with its confirm', async () => {
    const rep = (await call('GET', '/history/storage')).body;
    expect(rep.used_bytes).toBe(10);
    expect(rep.state).toBe('under');
    expect(
      (await call('PUT', '/history/limits', { limits: { keep_gb: 20, per_kind: {} } })).body.limits.keep_gb,
    ).toBe(20);
    expect((await call('PUT', '/history/limits', { limits: { keep_gb: 0, per_kind: {} } })).status).toBe(400);
    expect((await call('GET', '/history/tidy')).body.summary).toBe(
      'Nothing to remove. History is within its limit.',
    );
    expect((await call('POST', '/history/tidy/run', {})).status).toBe(400);
    expect((await call('POST', '/history/tidy/run', { confirm: true })).body).toMatchObject({ removed: 0 });
  });
});
