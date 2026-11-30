/**
 * RP2b through the real parts it is plugged into: the tool registry and the real file tools (a blocked reach
 * becomes the one-tap fix), the real undo store (a write in a linked folder or scratch is one click to undo), and
 * the routes (every route that changes something is the paired browser's alone, and says what it did).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Hono } from 'hono';
import { afterEach, describe, expect, it } from 'vitest';
import { accessFor } from '../../src/http/localAuth';
import { errorHandler } from '../../src/obs/errors';
import { explainBlocked } from '../../src/reach/explain';
import { mergeLinked } from '../../src/reach/finder';
import { reachRoutes } from '../../src/reach/routes';
import { fsTools, Workspace } from '../../src/tools/builtin/fs';
import { ToolRegistry, type ToolScope } from '../../src/tools/registry';
import { UndoService } from '../../src/undo/service';
import { codeOf, file, type World, world } from './fixture';

let w: World;
afterEach(() => w?.cleanup());

const ctx = (scope: ToolScope) => ({
  idempotencyKey: 'k',
  signal: new AbortController().signal,
  scope,
  runId: 'run_t',
});

function registry(scope: () => Promise<ToolScope>) {
  const ws = new Workspace(join(w.root, 'workspace'));
  mkdirSync(ws.dir, { recursive: true });
  const reg = new ToolRegistry();
  reg.addFailure(explainBlocked(w.svc));
  for (const t of fsTools(ws)) reg.register(t);
  const call = async (tool: string, args: Record<string, unknown>) =>
    reg.get(tool)?.execute(args, ctx(await scope())) as Promise<unknown>;
  return { call };
}

const baseScope = (): ToolScope => ({
  workspaceId: 'w',
  notebookId: 'nb_app',
  threadId: 'thr_t',
  project: { dir: w.app, roots: [w.app] },
});

describe('item 4: a blocked reach, through the real tool registry and file tool', () => {
  it('a read of a folder the person has says what to do, with a card; one tap and the same call works', async () => {
    w = world();
    file(join(w.payments, 'src', 'x.ts'), 'export const x = 1;');
    const { call } = registry(async () => ({
      ...baseScope(),
      project: mergeLinked({ dir: w.app, roots: [w.app] }, await w.svc.linkedFor('nb_app')),
    }));
    const target = join(w.payments, 'src', 'x.ts');
    const err = await call('fs_read', { path: target }).catch(
      (e: unknown) => e as { code: string; title: string; context: { offer_id: string } },
    );
    expect(err).toMatchObject({
      code: 'reach.not_linked',
      title: "I can't reach payments-api yet. Link it?",
    });
    const id = (err as { context: { offer_id: string } }).context.offer_id;
    expect((await w.store.offers('nb_app'))[0]).toMatchObject({
      id,
      how: 'card',
      state: 'offered',
      mode: 'read',
    });
    await w.svc.answer(id, 'yes');
    expect(await call('fs_read', { path: target })).toMatchObject({ content: 'export const x = 1;' });
  });

  it('a path that is not one of the person’s folders keeps its own error, and a relative path outside is judged from the project folder', async () => {
    w = world();
    const { call } = registry(async () => baseScope());
    expect(await codeOf(call('fs_read', { path: join(w.stranger, 'x.ts') }))).toBe('fs.path_escape');
    // A ".." that leaves for a folder the person has is that folder, judged from the project folder.
    expect(await codeOf(call('fs_read', { path: '../payments-api/src/x.ts' }))).toBe('reach.not_linked');
    expect(await codeOf(call('fs_read', { path: '../stranger/x.ts' }))).toBe('fs.path_escape');
    expect(await codeOf(call('fs_read', { path: join(w.payments, 'src', 'x.ts') }))).toBe('reach.not_linked');
  });

  it('a thread that has read outside text is told it will not be offered a link, and nothing is stored', async () => {
    w = world();
    w.state.tainted = true;
    const { call } = registry(async () => baseScope());
    const e = (await call('fs_read', { path: join(w.payments, 'x.ts') }).catch((x: unknown) => x)) as {
      code: string;
      title: string;
    };
    expect(e.code).toBe('reach.not_linked');
    expect(e.title).toMatch(/will not offer/);
    expect(await w.store.offers('nb_app')).toEqual([]);
  });
});

describe('item 7: a write in a linked folder or scratch is one undo', () => {
  const rigged = async () => {
    const undo = new UndoService({ root: join(w.root, 'undo') });
    const ok = await undo.enabled();
    return { undo, ok };
  };

  it('linked write folder: baseline before, checkpoint after, and one undo puts the file back', async () => {
    w = world();
    const { undo, ok } = await rigged();
    if (!ok) return; // git is not installed: Undo is off, as it says
    const ws = join(w.root, 'workspace');
    mkdirSync(ws, { recursive: true });
    const svc = world({
      workspaceDir: ws,
      snapshot: (a) => undo.begin({ runId: a.runId, folder: a.folder, engine: 'reach' }),
      step: async (a) => void (await undo.step({ ...a, engine: 'reach' })),
    });
    try {
      await svc.svc.link({
        notebookId: 'nb_app',
        path: svc.billing,
        mode: 'write',
        origin: 'manual',
        source: 'person',
      });
      const path = join(svc.billing, 'a.txt');
      file(path, 'before');
      const a = { runId: 'run_u', notebookId: 'nb_app', path };
      expect(await svc.svc.beforeWrite(a)).toBe(true);
      writeFileSync(path, 'after');
      expect(await svc.svc.afterWrite({ ...a, call: 'c1', tool: 'fs_write' })).toBe(true);
      await undo.undoRun('run_u');
      expect(readFileSync(path, 'utf8')).toBe('before');
    } finally {
      svc.cleanup();
    }
  });

  it('scratch is covered the same way, and a read only link is not (it is never written)', async () => {
    w = world();
    const { undo, ok } = await rigged();
    if (!ok) return;
    const ws = join(w.root, 'workspace');
    const scratch = join(ws, 'scratch', 'thr_t');
    const svc = world({
      workspaceDir: ws,
      snapshot: (a) => undo.begin({ runId: a.runId, folder: a.folder, engine: 'reach' }),
      step: async (a) => void (await undo.step({ ...a, engine: 'reach' })),
    });
    try {
      await svc.svc.link({
        notebookId: 'nb_app',
        path: svc.payments,
        mode: 'read',
        origin: 'manual',
        source: 'person',
      });
      const note = join(scratch, 'notes.md');
      file(note, 'one');
      const a = { runId: 'run_s', notebookId: 'nb_app', path: note };
      expect(await svc.svc.beforeWrite(a)).toBe(true);
      writeFileSync(note, 'two');
      await svc.svc.afterWrite({ ...a, call: 'c1', tool: 'fs_write' });
      await undo.undoRun('run_s');
      expect(readFileSync(note, 'utf8')).toBe('one');
      expect(
        await svc.svc.beforeWrite({ runId: 'run_s', notebookId: 'nb_app', path: join(svc.payments, 'x') }),
      ).toBe(false);
    } finally {
      svc.cleanup();
    }
  });
});

describe('the routes', () => {
  const app = () => {
    const a = new Hono();
    a.onError(errorHandler);
    a.route(
      '/',
      reachRoutes({
        reach: w.svc,
        downloads: { dir: () => w.downloads },
        notebooks: { get: async (id) => (id.startsWith('nb_') ? { id } : undefined) },
        workspaceDir: join(w.root, 'workspace'),
        projectDir: async () => w.app,
      }) as never,
    );
    return a;
  };
  const post = (path: string, body: unknown) =>
    app().request(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });

  it('every route that changes something is the paired browser’s alone', () => {
    for (const [m, p] of [
      ['POST', '/notebooks/nb_app/folders/link'],
      ['DELETE', '/notebooks/nb_app/folders/lnk_1'],
      ['POST', '/notebooks/nb_app/folders/scan'],
      ['POST', '/reach/suggest'],
      ['POST', '/reach/offers/ofr_1/answer'],
      ['POST', '/reach/blocked'],
      ['POST', '/reach/downloads/find'],
      ['POST', '/reach/downloads/bring-in'],
    ] as const)
      expect(accessFor(m, p), `${m} ${p}`).toBe('session');
  });

  it('link, list and unlink a folder', async () => {
    w = world();
    const r = await post('/notebooks/nb_app/folders/link', { path: w.payments, mode: 'read' });
    expect(r.status).toBe(200);
    const link = (await r.json()) as { id: string; label: string };
    expect(link.label).toBe('payments-api');
    const list = (await (await app().request('/notebooks/nb_app/folders?thread_id=thr_r')).json()) as {
      main: { label: string } | null;
      linked: unknown[];
      scratch: string | null;
    };
    expect(list.main?.label).toBe('app');
    expect(list.linked.length).toBe(1);
    expect(list.scratch).toMatch(/scratch[\\/]thr_r$/);
    expect((await app().request(`/notebooks/nb_app/folders/${link.id}`, { method: 'DELETE' })).status).toBe(
      204,
    );
    expect((await app().request(`/notebooks/nb_app/folders/${link.id}`, { method: 'DELETE' })).status).toBe(
      404,
    );
  });

  it('a refused folder answers with the error: a title, a hint and a code', async () => {
    w = world();
    const r = await post('/notebooks/nb_app/folders/link', { path: w.home, mode: 'read' });
    expect(r.status).toBe(422);
    expect(await r.json()).toMatchObject({
      error: { code: 'reach.never_linked', title: expect.any(String), hint: expect.any(String) },
    });
  });

  it('suggest, answer and bring a download in', async () => {
    w = world();
    w.state.tier = 'manual';
    const s = (await (
      await post('/reach/suggest', {
        notebook_id: 'nb_app',
        thread_id: 'thr_r',
        text: 'use payments-api and the file I just downloaded',
      })
    ).json()) as {
      offers: { id: string }[];
      download: boolean;
    };
    expect(s.download).toBe(true);
    expect(s.offers.length).toBe(1);
    const a = await post(`/reach/offers/${s.offers[0]?.id}/answer`, { answer: 'yes' });
    expect(((await a.json()) as { link: { mode: string } }).link.mode).toBe('read');
    file(join(w.downloads, 'report.pdf'), 'bytes');
    expect(
      await (await post('/reach/downloads/find', { notebook_id: 'nb_app', agreed: false })).json(),
    ).toEqual({ looked: false, candidates: [] });
    const found = (await (
      await post('/reach/downloads/find', { notebook_id: 'nb_app', agreed: true })
    ).json()) as { candidates: { name: string }[] };
    expect(found.candidates.map((c) => c.name)).toEqual(['report.pdf']);
    const b = await post('/reach/downloads/bring-in', { notebook_id: 'nb_app', name: 'report.pdf' });
    expect(await b.json()).toEqual({ relative_path: 'from-downloads/report.pdf', folder: 'project' });
    expect(readFileSync(join(w.app, 'from-downloads', 'report.pdf'), 'utf8')).toBe('bytes');
  });

  it('a notebook that is not there is a 404', async () => {
    w = world();
    expect((await app().request('/notebooks/zzz/folders')).status).toBe(404);
  });
});
