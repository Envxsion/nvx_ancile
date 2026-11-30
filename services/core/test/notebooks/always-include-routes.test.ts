/**
 * ------------------------------------------------------------------
 *  Title    |  The notebook's source setting and Always include (S1, S2)
 *  Ref      |  ROADMAP.md S1, S2 · notebooks/routes.ts
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  The notebook chooses how sources reach the model
 *           |  (PATCH sources_mode), and a source is marked Always
 *           |  include on its own route. Only a source of this
 *           |  notebook can be marked; the marks come back in the
 *           |  notebook; taking a source out of the notebook unmarks
 *           |  it; a bad value is refused with a plain message.
 * ------------------------------------------------------------------
 */

import type { AlwaysIncludeState, Notebook, Source } from '@nvx/contracts';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it } from 'vitest';
import { alwaysInclude } from '../../src/knowledge/always-include';
import type { KnowledgeClient } from '../../src/knowledge/client';
import { MemoryNotebookRepo } from '../../src/notebooks/repo';
import { notebookRoutes } from '../../src/notebooks/routes';
import { errorHandler } from '../../src/obs/errors';
import { MemoryThreadRepo } from '../../src/threads/repo';

const WS = 'wsp_test';
let notebooks: MemoryNotebookRepo;
let app: Hono;
let nb: string;

const SOURCES = [
  { id: 'src_a', title: 'Style guide', status: 'ready', context_level: 'full', version: 1 },
  { id: 'src_b', title: 'Brief', status: 'ready', context_level: 'full', version: 1 },
] as Source[];

function mount() {
  const kn: KnowledgeClient = {
    get: async <T>(path: string) => {
      if (path.startsWith('/notebooks/') && path.includes('/sources')) return SOURCES as T;
      if (path.endsWith('/stats')) return { sources: 2, ready: 2, chunks: 4 } as T;
      if (path.includes('/content')) return { markdown: 'Text.', version: 1 } as T;
      return {} as T;
    },
    post: async <T>() => ({}) as T,
    put: async <T>() => ({}) as T,
    patch: async <T>() => ({}) as T,
    del: async () => undefined,
    stream: async () => new Response(null),
  };
  app = new Hono();
  app.onError(errorHandler);
  app.route(
    '/',
    notebookRoutes({
      workspaceId: WS,
      notebooks,
      threads: new MemoryThreadRepo(),
      kn,
      alwaysState: async (id) =>
        (
          await alwaysInclude(
            {
              marks: async (n) => (await notebooks.get(n))?.always_include ?? [],
              sources: async () => SOURCES,
              content: async () => ({ markdown: 'Text.', version: 1 }),
            },
            id,
          )
        ).state,
    }) as unknown as Hono,
  );
}

async function call<T>(method: string, path: string, body?: unknown) {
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
  notebooks = new MemoryNotebookRepo();
  nb = (await notebooks.create({ id: 'nbk_1', workspace_id: WS, title: 'Pumps' })).id;
  mount();
});

describe('how the notebook reads its sources', () => {
  it('follows the model until the notebook chooses, and the choice can be cleared', async () => {
    expect((await call<Notebook>('GET', `/notebooks/${nb}`)).body.sources_mode).toBeNull();
    for (const mode of ['look', 'both', 'up_front'] as const) {
      const r = await call<Notebook>('PATCH', `/notebooks/${nb}`, { sources_mode: mode });
      expect(r.status).toBe(200);
      expect(r.body.sources_mode).toBe(mode);
    }
    const cleared = await call<Notebook>('PATCH', `/notebooks/${nb}`, { sources_mode: null });
    expect(cleared.body.sources_mode).toBeNull();
    expect((await notebooks.get(nb))?.sources_mode).toBeNull();
  });

  it('refuses a value it does not know', async () => {
    const r = await call('PATCH', `/notebooks/${nb}`, { sources_mode: 'everything' });
    expect(r.status).toBe(400);
  });
});

describe('Always include', () => {
  it('marks a source of the notebook, shows it in the notebook and in the state, and unmarks it', async () => {
    const on = await call<AlwaysIncludeState>('PUT', `/notebooks/${nb}/sources/src_a/always-include`, {
      on: true,
    });
    expect(on.status).toBe(200);
    expect(on.body.items.map((i) => [i.source_id, i.state])).toEqual([['src_a', 'included']]);
    expect((await call<Notebook>('GET', `/notebooks/${nb}`)).body.always_include).toEqual(['src_a']);
    // Marking again changes nothing, not even the order.
    await call('PUT', `/notebooks/${nb}/sources/src_b/always-include`, { on: true });
    await call('PUT', `/notebooks/${nb}/sources/src_a/always-include`, { on: true });
    expect((await call<Notebook>('GET', `/notebooks/${nb}`)).body.always_include).toEqual(['src_a', 'src_b']);
    const off = await call<AlwaysIncludeState>('PUT', `/notebooks/${nb}/sources/src_a/always-include`, {
      on: false,
    });
    expect(off.body.items.map((i) => i.source_id)).toEqual(['src_b']);
    expect(
      (await call<AlwaysIncludeState>('GET', `/notebooks/${nb}/always-include`)).body.used_tokens,
    ).toBeGreaterThan(0);
  });

  it('will not mark a source that is not in the notebook, but always lets one be unmarked', async () => {
    const r = await call('PUT', `/notebooks/${nb}/sources/src_zzz/always-include`, { on: true });
    expect(r.status).toBe(404);
    expect((await call('PUT', `/notebooks/${nb}/sources/src_zzz/always-include`, { on: false })).status).toBe(
      200,
    );
  });

  it('asks for on or off', async () => {
    expect((await call('PUT', `/notebooks/${nb}/sources/src_a/always-include`, {})).status).toBe(400);
    expect((await call('PUT', `/notebooks/${nb}/sources/src_a/always-include`, { on: 'yes' })).status).toBe(
      400,
    );
  });

  it('forgets a source that is taken out of the notebook', async () => {
    await call('PUT', `/notebooks/${nb}/sources/src_a/always-include`, { on: true });
    expect((await call('DELETE', `/notebooks/${nb}/sources/src_a`)).status).toBe(204);
    expect((await call<Notebook>('GET', `/notebooks/${nb}`)).body.always_include).toEqual([]);
  });

  it('is not there for a notebook that does not exist', async () => {
    expect((await call('GET', '/notebooks/nbk_none/always-include')).status).toBe(404);
    expect((await call('PUT', '/notebooks/nbk_none/sources/src_a/always-include', { on: true })).status).toBe(
      404,
    );
  });
});
