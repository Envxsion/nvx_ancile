/**
 * The project folder routes (WS3): read, check, set and clear, with the code of each refusal on
 * the wire. Who may call PUT and DELETE is test/http/local-auth.test.ts.
 */
import { Hono } from 'hono';
import { beforeEach, describe, expect, it } from 'vitest';
import type { AppEnv } from '../../src/app';
import { MemoryEventBus } from '../../src/events/bus';
import {
  type DiskKind,
  type FolderDisk,
  MemoryFolderStore,
  ProjectFolders,
} from '../../src/notebooks/folder';
import { folderRoutes } from '../../src/notebooks/folder-routes';
import { errorHandler } from '../../src/obs/errors';
import { MemoryScopeStore } from '../../src/scopes';
import { MemoryStateStore } from '../../src/state/routes';

const kinds = new Map<string, DiskKind>();
const disk: FolderDisk = {
  kind: async (p) => kinds.get(p) ?? 'missing',
  realpath: async (p) => p,
  gitRoot: async () => null,
};

let app: Hono<AppEnv>;
let scopes: MemoryScopeStore;

const call = (method: string, path: string, body?: unknown) =>
  app.request(path, {
    method,
    ...(body !== undefined && {
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    }),
  });
const errorOf = async (res: Response) =>
  ((await res.json()) as { error: { code: string; title: string; hint: string } }).error;

beforeEach(() => {
  kinds.clear();
  kinds.set('/home/me/code/app', 'dir');
  kinds.set('/home/me/code/readme.md', 'file');
  scopes = new MemoryScopeStore();
  const books = new Map([['nbk_a', { id: 'nbk_a', title: 'Garden notes' }]]);
  const folders = new ProjectFolders({
    store: new MemoryFolderStore(),
    scopes,
    notebooks: { get: async (id) => books.get(id) },
    state: new MemoryStateStore(),
    bus: new MemoryEventBus(),
    disk,
    platform: 'linux',
    probe: async () => 'sensitive',
    home: () => '/home/me',
    dataDir: () => '/home/me/.ancile',
  });
  app = new Hono<AppEnv>();
  app.onError(errorHandler);
  app.route('/', folderRoutes({ folders, notebooks: { get: async (id) => books.get(id) } }));
});

describe('/notebooks/:id/folder', () => {
  it('has no folder at first, and says so', async () => {
    const res = await call('GET', '/notebooks/nbk_a/folder');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ folder: null, recent: [] });
  });

  it('sets a folder, reads it back with the recent list, and removes it', async () => {
    const put = await call('PUT', '/notebooks/nbk_a/folder', { path: '/home/me/code/app' });
    expect(put.status).toBe(200);
    expect(await put.json()).toMatchObject({ path: '/home/me/code/app', state: 'ready', reach: 'whole' });
    const got = (await (await call('GET', '/notebooks/nbk_a/folder')).json()) as {
      folder: { path: string };
      recent: unknown[];
    };
    expect(got.folder.path).toBe('/home/me/code/app');
    expect((await call('DELETE', '/notebooks/nbk_a/folder')).status).toBe(204);
    expect(
      ((await (await call('GET', '/notebooks/nbk_a/folder')).json()) as { folder: unknown }).folder,
    ).toBeNull();
    const again = (await (await call('GET', '/notebooks/nbk_a/folder')).json()) as {
      recent: { path: string }[];
    };
    expect(again.recent.map((r) => r.path)).toEqual(['/home/me/code/app']);
  });

  it('checks a typed path without saving it', async () => {
    const ok = await call('POST', '/notebooks/nbk_a/folder/check', { path: '/home/me/code/app' });
    expect(await ok.json()).toMatchObject({ path: '/home/me/code/app', reach: 'whole', allow_needed: false });
    expect(
      ((await (await call('GET', '/notebooks/nbk_a/folder')).json()) as { folder: unknown }).folder,
    ).toBeNull();
    const bad = await call('POST', '/notebooks/nbk_a/folder/check', { path: '/home/me/nope' });
    expect(bad.status).toBe(422);
  });

  it.each([
    ['/home/me/nope', 422, 'project_folder.not_found'],
    ['/home/me/code/readme.md', 422, 'project_folder.not_a_folder'],
    ['/home/me', 422, 'project_folder.too_broad'],
  ])('answers %s with %i and %s, with a title and a hint', async (path, status, code) => {
    kinds.set('/home/me', 'dir');
    const res = await call('PUT', '/notebooks/nbk_a/folder', { path });
    expect(res.status).toBe(status);
    const e = await errorOf(res);
    expect(e.code).toBe(code);
    expect(e.title.length).toBeGreaterThan(0);
    expect(e.hint.length).toBeGreaterThan(0);
  });

  it('answers 409 with project_folder.outside_scope until the person allows the folder', async () => {
    await scopes.mergePatch('notebook', 'nbk_a', { folders: ['/home/me/elsewhere'] });
    const refused = await call('PUT', '/notebooks/nbk_a/folder', { path: '/home/me/code/app' });
    expect(refused.status).toBe(409);
    expect((await errorOf(refused)).code).toBe('project_folder.outside_scope');
    const allowed = await call('PUT', '/notebooks/nbk_a/folder', {
      path: '/home/me/code/app',
      allow_in_scope: true,
    });
    expect(allowed.status).toBe(200);
  });

  it('answers 404 for a notebook that is not there, and 400 for a body that does not fit', async () => {
    expect((await call('GET', '/notebooks/nbk_zzz/folder')).status).toBe(404);
    expect((await call('PUT', '/notebooks/nbk_zzz/folder', { path: '/x' })).status).toBe(404);
    expect((await call('PUT', '/notebooks/nbk_a/folder', {})).status).toBe(400);
    expect(
      (await call('PUT', '/notebooks/nbk_a/folder', { path: '/home/me/code/app', extra: 1 })).status,
    ).toBe(400);
  });
});
