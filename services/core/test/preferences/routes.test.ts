/**
 * ------------------------------------------------------------------
 *  Title    |  Settings route tests
 *  Ref      |  ST1 §9 (spec ST1) · docs/api.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The routes answer as docs/api.md says, in the order
 *           |  that keeps /settings/changes from being read as a
 *           |  scope, and a request without the paired browser's
 *           |  cookie cannot change a privacy or safety row.
 *  How      |  The routes on a small Hono app with Core's error
 *           |  handler; the header x-test-cookie stands in for the
 *           |  session cookie the guard would have verified.
 * ------------------------------------------------------------------
 */
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import type { AppEnv } from '../../src/app';
import { errorHandler } from '../../src/obs/errors';
import { MemorySettingsHistory } from '../../src/preferences/history';
import { settingsRoutes } from '../../src/preferences/routes';
import { SettingsService } from '../../src/preferences/service';
import { MemorySettings } from '../../src/settings';
import { MemoryStateStore } from '../../src/state/routes';

function app() {
  const events: unknown[] = [];
  let n = 0;
  const service = new SettingsService({
    settings: new MemorySettings(),
    state: new MemoryStateStore(),
    history: new MemorySettingsHistory(),
    publish: (e) => {
      events.push(e);
    },
    newId: () => `chg_${++n}`,
  });
  const a = new Hono<AppEnv>();
  a.onError(errorHandler);
  const api = new Hono<AppEnv>();
  api.use('*', async (c, next) => {
    c.set('presented', {
      bearer: true,
      cookie: c.req.header('x-test-cookie') === '1',
      sessionId: null,
      legacy: false,
    });
    await next();
  });
  api.route('/', settingsRoutes(service));
  a.route('/api/v1', api);
  const call = (method: string, path: string, body?: unknown, cookie = true) =>
    a.request(`/api/v1${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...(cookie ? { 'x-test-cookie': '1' } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  return { call, events };
}

const win = (path: string, to: unknown, extra: Record<string, unknown> = {}) => ({
  values: {},
  changes: [{ client_id: `c_${path}_${Math.random()}`, path, to, ...extra }],
});

describe('GET /settings/registry', () => {
  it('answers with the groups and every row', async () => {
    const r = await app().call('GET', '/settings/registry');
    expect(r.status).toBe(200);
    const body = (await r.json()) as { version: number; groups: { id: string }[]; entries: { id: string }[] };
    expect(body.version).toBe(1);
    expect(body.groups.map((g) => g.id)).toContain('look');
    expect(body.entries.map((e) => e.id)).toContain('look.effects');
    expect(body.entries.length).toBeGreaterThan(140);
  });
});

describe('documents', () => {
  it('reads and writes a window’s changes, and a scope with a colon in it', async () => {
    const { call, events } = app();
    const got = await call('GET', '/settings/everywhere');
    expect(((await got.json()) as { rev: number }).rev).toBe(0);
    const put = await call('PUT', '/settings/everywhere', win('reading.size', 17));
    expect(put.status).toBe(200);
    const body = (await put.json()) as {
      doc: { rev: number; values: Record<string, unknown> };
      changes: { id: string }[];
    };
    expect(body.doc.rev).toBe(1);
    expect(body.doc.values['reading.size']).toBe(17);
    expect(events).toHaveLength(1);
    const nb = await call('GET', '/settings/notebook:nbk_1');
    expect(((await nb.json()) as { scope: string }).scope).toBe('notebook:nbk_1');
    const nb2 = await call('GET', '/settings/notebook%3Anbk_1');
    expect(nb2.status).toBe(200);
  });

  it('keeps one device’s document apart from another’s with ?device=', async () => {
    const { call } = app();
    await call('PUT', '/settings/device?device=a', win('appearance.zoom', 1.2));
    const a = (await (await call('GET', '/settings/device?device=a')).json()) as {
      values: Record<string, unknown>;
    };
    const b = (await (await call('GET', '/settings/device?device=b')).json()) as {
      values: Record<string, unknown>;
    };
    expect(a.values['appearance.zoom']).toBe(1.2);
    expect(b.values['appearance.zoom']).toBe(1);
  });

  it('takes an agent’s set, and gives a plain 400 for a body it cannot read or a scope it does not know', async () => {
    const { call } = app();
    const ok = await call(
      'PUT',
      '/settings/everywhere',
      { set: { 'notifications.dnd': true }, author: { kind: 'agent', name: 'Inbox tidy' } },
      false,
    );
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { changes: { author: { kind: string } }[] }).changes[0]?.author.kind).toBe(
      'agent',
    );
    const bad = await call('PUT', '/settings/everywhere', { nothing: 1 });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: { code: string } }).error.code).toBe('request.invalid');
    const scope = await call('GET', '/settings/anywhere');
    expect(scope.status).toBe(400);
    expect(((await scope.json()) as { error: { code: string } }).error.code).toBe('settings.bad_scope');
  });

  it('refuses a safety row without the paired browser’s cookie, with a hint', async () => {
    const { call, events } = app();
    const r = await call('PUT', '/settings/device', win('advanced.css', 'a{}'), false);
    expect(r.status).toBe(403);
    const body = (await r.json()) as { error: { code: string; title: string; hint: string } };
    expect(body.error.code).toBe('settings.not_yours');
    expect(body.error.hint).toMatch(/Change it in Settings/);
    expect(events).toEqual([]);
    const yes = await call('PUT', '/settings/device', win('advanced.css', 'a{}'), true);
    expect(yes.status).toBe(200);
  });
});

describe('changes, undo and restore', () => {
  it('lists the changes, pages them and undoes one', async () => {
    const { call, events } = app();
    await call('PUT', '/settings/everywhere', win('reading.size', 17));
    await call('PUT', '/settings/everywhere', win('reading.codeSize', 15));
    const list = await call('GET', '/settings/changes?limit=1');
    const page = (await list.json()) as { changes: { id: string; path: string }[]; next: string | null };
    expect(page.changes.map((c) => c.path)).toEqual(['reading.codeSize']);
    expect(page.next).toBe('chg_2');
    const older = (await (await call('GET', `/settings/changes?before=${page.next}`)).json()) as {
      changes: { path: string }[];
    };
    expect(older.changes.map((c) => c.path)).toEqual(['reading.size']);
    const undo = await call('POST', '/settings/changes/chg_1/undo');
    expect(undo.status).toBe(200);
    const body = (await undo.json()) as {
      change: { undoes: string };
      doc: { values: Record<string, unknown> };
    };
    expect(body.change.undoes).toBe('chg_1');
    expect(body.doc.values['reading.size']).toBe(15.5);
    expect(events.at(-1)).toMatchObject({ what: 'undone' });
    const twice = await call('POST', '/settings/changes/chg_1/undo');
    expect(twice.status).toBe(409);
    const gone = await call('POST', '/settings/changes/chg_404/undo');
    expect(gone.status).toBe(404);
    expect(((await gone.json()) as { error: { code: string } }).error.code).toBe('settings.change_not_found');
    const bad = await call('GET', '/settings/changes?limit=lots');
    expect(bad.status).toBe(400);
  });

  it('filters the changes by author', async () => {
    const { call } = app();
    await call('PUT', '/settings/everywhere', win('reading.size', 17));
    await call(
      'PUT',
      '/settings/everywhere',
      { set: { 'reading.codeSize': 15 }, author: { kind: 'agent', name: 'x' } },
      false,
    );
    const r = (await (await call('GET', '/settings/changes?author=agent')).json()) as {
      changes: { path: string }[];
    };
    expect(r.changes.map((c) => c.path)).toEqual(['reading.codeSize']);
  });

  it('undoes a device value by telling the window what to put back', async () => {
    const { call } = app();
    const put = (await (await call('PUT', '/settings/device', win('appearance.zoom', 1.3))).json()) as {
      changes: { id: string }[];
    };
    const r = await call('POST', `/settings/changes/${put.changes[0]?.id}/undo`);
    const body = (await r.json()) as { doc: unknown; apply: { path: string; value: number } };
    expect(body.doc).toBeNull();
    expect(body.apply).toEqual({ path: 'appearance.zoom', value: 1 });
  });

  it('restores a time, and says plainly when there is nothing that old', async () => {
    const { call } = app();
    const before = new Date(Date.now() - 3_600_000).toISOString();
    await call('PUT', '/settings/everywhere', win('reading.size', 17));
    const none = await call('POST', '/settings/restore', { at: before });
    expect(none.status).toBe(404);
    expect(((await none.json()) as { error: { code: string } }).error.code).toBe('settings.nothing_that_old');
    const now = new Date(Date.now() + 1000).toISOString();
    const ok = await call('POST', '/settings/restore', { at: now });
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { changes: unknown[] }).changes).toEqual([]);
    const bad = await call('POST', '/settings/restore', {});
    expect(bad.status).toBe(400);
  });
});
