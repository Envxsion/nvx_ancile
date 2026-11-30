/**
 * Replace a file, compare versions, use one again (SR2): Core forwards to Knowledge with this
 * workspace's id, refuses a malformed version before asking, and says what the sources use on disk.
 */
import type { StorageUsage } from '@nvx/contracts';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it } from 'vitest';
import type { KnowledgeClient } from '../../src/knowledge/client';
import { MemoryNotebookRepo } from '../../src/notebooks/repo';
import { notebookRoutes } from '../../src/notebooks/routes';
import { errorHandler } from '../../src/obs/errors';
import { MemoryThreadRepo } from '../../src/threads/repo';

interface Call {
  method: string;
  path: string;
  body?: unknown;
}

function fakeKn() {
  const calls: Call[] = [];
  const answer = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    calls.push({ method, path, ...(body !== undefined && { body }) });
    return { ok: true } as T;
  };
  const kn: KnowledgeClient = {
    get: (p) => answer('GET', p),
    post: (p, b) => answer('POST', p, b),
    put: (p, b) => answer('PUT', p, b),
    patch: (p, b) => answer('PATCH', p, b),
    del: async (p) => void (await answer('DELETE', p)),
    stream: async (method, path, init) => {
      calls.push({ method, path, body: init.body });
      return new Response(
        JSON.stringify({ unchanged: false, message: null, source: { id: 'src_a', version: 2 } }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    },
  };
  return { kn, calls };
}

let app: Hono;
let calls: Call[];

const USAGE: StorageUsage = {
  current_versions: { count: 2, bytes: 100 },
  earlier_versions: { count: 3, bytes: 300 },
  held_by_citations: { count: 1, bytes: 100 },
  deleted_sources: { count: 0, bytes: 0 },
  database_bytes: null,
  measured_at: '2026-10-22T10:00:00Z',
};

beforeEach(() => {
  const f = fakeKn();
  calls = f.calls;
  app = new Hono();
  app.onError(errorHandler);
  app.route(
    '/',
    notebookRoutes({
      workspaceId: 'wsp_test',
      notebooks: new MemoryNotebookRepo(),
      threads: new MemoryThreadRepo(),
      kn: f.kn,
      storage: async () => USAGE,
    }) as unknown as Hono,
  );
});

const req = (method: string, path: string, init: RequestInit = {}) => app.request(path, { method, ...init });

describe('replace a file', () => {
  it('sends the file on to Knowledge with this workspace, and answers what it answered', async () => {
    const form = new FormData();
    form.set('file', new File(['new text'], 'manual-v2.docx'));
    const res = await req('POST', '/sources/src_a/replace', { body: form });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ unchanged: false, source: { id: 'src_a', version: 2 } });
    expect(calls[0]).toMatchObject({ method: 'POST', path: '/sources/src_a/replace' });
    const sent = calls[0]?.body as FormData;
    expect((sent.get('file') as File).name).toBe('manual-v2.docx');
    expect(sent.get('workspace_id')).toBe('wsp_test');
  });

  it('asks for a file first', async () => {
    const res = await req('POST', '/sources/src_a/replace', { body: new FormData() });
    expect(res.status).toBe(400);
    expect(calls).toEqual([]);
  });

  it('cancels, and makes an earlier version current again, through Knowledge', async () => {
    await req('POST', '/sources/src_a/replace/cancel');
    await req('POST', '/sources/src_a/versions/1/use');
    expect(calls.map((c) => `${c.method} ${c.path}`)).toEqual([
      'POST /sources/src_a/replace/cancel',
      'POST /sources/src_a/versions/1/use',
    ]);
    expect(calls[1]?.body).toEqual({ workspace_id: 'wsp_test' });
  });
});

describe('versions and the comparison', () => {
  it('lists versions and compares two', async () => {
    await req('GET', '/sources/src_a/versions');
    await req('GET', '/sources/src_a/diff?from=2&to=3');
    expect(calls.map((c) => c.path)).toEqual(['/sources/src_a/versions', '/sources/src_a/diff?from=2&to=3']);
  });

  it('refuses a comparison or a version that is not a whole number, before asking', async () => {
    for (const path of [
      '/sources/src_a/diff',
      '/sources/src_a/diff?from=2',
      '/sources/src_a/diff?from=x&to=3',
      '/sources/src_a/diff?from=0&to=3',
      '/sources/src_a/content?version=abc',
      '/sources/src_a/content?version=-1',
      '/sources/src_a/file?version=1.5',
    ])
      expect((await req('GET', path)).status, path).toBe(400);
    expect((await req('POST', '/sources/src_a/versions/x/use')).status).toBe(400);
    expect(calls).toEqual([]);
  });

  it('reads the text of one version, and the current one when none is named', async () => {
    await req('GET', '/sources/src_a/content?version=2');
    await req('GET', '/sources/src_a/content');
    expect(calls.map((c) => c.path)).toEqual(['/sources/src_a/content?version=2', '/sources/src_a/content']);
  });
});

describe('what the sources use', () => {
  it('answers the storage figures, with what citations hold', async () => {
    const res = await req('GET', '/knowledge/storage');
    expect(await res.json()).toEqual(USAGE);
  });
});
