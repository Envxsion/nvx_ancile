/**
 * ------------------------------------------------------------------
 *  Title    |  A private notebook's lab runs reach no model off this computer
 *  Ref      |  GR5 · PV6 · lab/private-calls.ts · AE1 (Appendix E, question 1)
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  The lab's engine asks Core for every model answer on the
 *           |  default chat route. For a run in a private notebook (or one
 *           |  that keeps its data here) only models on this computer may
 *           |  answer, whatever the route offers, and with none the run
 *           |  does not start and its calls are refused in words the engine
 *           |  shows.
 *  How      |  The real mirror, the real scope resolver over memory stores
 *           |  and the real internal endpoint. The registry is the worst
 *           |  case: it offers a hosted model first whatever it is asked
 *           |  (a route that forgot). Every test reads which models a call
 *           |  actually reached, and fails on a hosted one.
 * ------------------------------------------------------------------
 */

import { AncileError, type ModelConfig } from '@nvx/contracts';
import { Hono } from 'hono';
import { describe, expect, it, vi } from 'vitest';
import { internalRoutes } from '../../src/internal/openai';
import type { Engine, EngineEvent } from '../../src/lab/engine-client';
import { LabMirror } from '../../src/lab/event-mirror';
import { labHandler } from '../../src/lab/handler';
import { labPrivacy } from '../../src/lab/private-calls';
import { labRoutes } from '../../src/lab/routes';
import { errorHandler } from '../../src/obs/errors';
import { BuiltinPolicy } from '../../src/permissions/cedar';
import { createGate } from '../../src/permissions/gate';
import { MemoryPermissionStore } from '../../src/permissions/store';
import { keepsLocalOrUnsure } from '../../src/privacy/helper-scope';
import { MemoryRunEventLog } from '../../src/runs/events';
import { MemoryRunStore } from '../../src/runs/store';
import { MemoryScopeStore, scopeResolver } from '../../src/scopes';
import { MemoryThreadRepo } from '../../src/threads/repo';

const NEEDS_LOCAL = 'lab.needs_local_model';
const UNPLACED = 'lab.private_call_unplaced';
const place = { realDir: '/srv/ws/labs/thr', virtualDir: '/workspace/labs/thr' };

const model = (id: string, provider: string): ModelConfig =>
  ({
    id,
    provider,
    provider_model: id.split('/')[1],
    display_name: id,
    via: 'direct',
    family: 'x',
    context_window: 32_000,
    max_output: 4_096,
    capabilities: ['tools'],
    price: { input_per_mtok: 0, output_per_mtok: 0 },
    enabled: true,
  }) as ModelConfig;

const hosted = model('openai/gpt-x', 'openai');
const local = model('ollama/qwen', 'ollama');

/** Notebook of each thread: one private, one open, one thread with no notebook at all. */
const NOTEBOOK: Record<string, string | null> = {
  thr_priv: 'nbk_priv',
  thr_open: 'nbk_open',
  thr_bare: null,
};

function world(
  opts: {
    offered?: ModelConfig[];
    /** The registry honours `local: true` as the real one does (and throws when nothing is local). */
    honourLocal?: boolean;
    /** The scope store is down: every lookup throws. */
    scopes?: 'down';
  } = {},
) {
  const offered = opts.offered ?? [hosted, local];
  const store = new MemoryScopeStore();
  for (const [thread, nb] of Object.entries(NOTEBOOK)) {
    store.threads.set(thread, nb);
    if (nb) store.notebooks.add(nb);
  }
  void store.setPrivate('nbk_priv', true);
  const scopes =
    opts.scopes === 'down'
      ? {
          effective: async (): Promise<never> => {
            throw new Error('the scope store is down');
          },
        }
      : scopeResolver(store);

  // The engine and the real mirror.
  let push: (e: EngineEvent) => void = () => undefined;
  const engine: Engine = {
    createSession: async () => ({ id: 'ses', directory: place.realDir }),
    prompt: async () => undefined,
    abort: async () => undefined,
    reply: async () => undefined,
    pendingPermissions: async () => [],
    diff: async () => [],
    revert: async () => undefined,
    statuses: async () => ({}),
    messages: async () => [],
    follow: async (on) => {
      push = on;
    },
  };
  const perms = new MemoryPermissionStore();
  const mirror = new LabMirror({
    engine,
    events: new MemoryRunEventLog(),
    gate: createGate({ policy: new BuiltinPolicy(), store: perms, workspaceRoot: '/workspace' }),
    permissions: perms,
    userId: 'usr_1',
  });
  mirror.start();
  const attach = (threadId: string, sessionId: string) =>
    mirror.attach({
      runId: `run_${sessionId}`,
      traceId: 't'.repeat(32),
      threadId,
      workspaceId: 'wsp_1',
      messageId: `msg_${sessionId}`,
      sessionId,
      place,
    });
  const child = async (id: string, parent: string) => {
    push({ type: 'session.created', properties: { sessionID: id, info: { id, parentID: parent } } });
    await new Promise((r) => setTimeout(r, 5));
  };

  // The registry, the gateway, and the endpoint.
  const routeAsks: unknown[] = [];
  const registry = {
    get: () => undefined,
    getExact: () => undefined,
    chain: (_tc: string, _explicit: string | null, o: { local?: boolean } = {}) => {
      routeAsks.push(o);
      if (!opts.honourLocal || !o.local) return offered;
      const only = offered.filter((m) => m.provider === 'ollama');
      if (!only.length)
        throw new AncileError({
          code: 'scope.private_notebook',
          title: 'This notebook is private, so only local models answer here',
          hint: 'Pull a model with Ollama.',
          status: 403,
          errorClass: 'permanent',
        });
      return only;
    },
  };
  const reached: { chain: string[]; opts: unknown }[] = [];
  const gateway = {
    as() {
      return this;
    },
    async *stream(chain: ModelConfig[], _req: unknown, _signal: unknown, o: unknown) {
      reached.push({ chain: chain.map((m) => m.id), opts: o });
      yield { type: 'model', modelId: chain[0]?.id };
      yield { type: 'chunk', modelId: chain[0]?.id, chunk: { type: 'text', delta: 'ok' } };
      yield {
        type: 'chunk',
        modelId: chain[0]?.id,
        chunk: { type: 'finish', finishReason: 'stop', usage: { inputTokens: 1, outputTokens: 1 } },
      };
    },
  };
  const privacy = labPrivacy({
    turns: mirror,
    notebookOf: async (t) => NOTEBOOK[t] ?? null,
    keepsLocal: (ref) => keepsLocalOrUnsure(scopes, ref),
    localRoute: () => registry.chain('chat.default', null, { local: true }),
  });
  const routes = new Hono().onError(errorHandler);
  routes.route(
    '/',
    internalRoutes({ registry: registry as never, gateway: gateway as never, labPrivacy: privacy }),
  );
  const post = (headers: Record<string, string> = {}, body: Record<string, unknown> = {}) =>
    routes.request('/openai/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify({
        model: 'ancile',
        messages: [{ role: 'user', content: 'private words' }],
        ...body,
      }),
    });
  const call = (session: string, parent?: string, body: Record<string, unknown> = {}) =>
    post(
      { 'x-opencode-session-id': session, ...(parent && { 'x-opencode-parent-session-id': parent }) },
      body,
    );
  const errorOf = async (res: Response) =>
    ((await res.json()) as { error: { code: string; message: string; title: string; hint: string } }).error;
  return { store, mirror, attach, child, post, call, reached, routeAsks, privacy, errorOf, registry, scopes };
}

describe('a lab run in a private notebook: every model call', () => {
  it('is answered by the model on this computer, and a hosted model is never reached', async () => {
    const w = world();
    await w.attach('thr_priv', 'ses_p');
    const res = await w.call('ses_p');
    expect(res.status).toBe(200);
    expect(w.reached).toEqual([{ chain: [local.id], opts: { private: true } }]);
    // The route is asked for models on this computer first, as chat asks.
    expect(w.routeAsks).toEqual([{ local: true }]);
  });

  it('is refused when only hosted models are offered, in an OpenAI-shaped error the engine can show', async () => {
    const w = world({ offered: [hosted] });
    await w.attach('thr_priv', 'ses_p');
    const res = await w.call('ses_p');
    expect(res.status).toBe(403);
    const e = await w.errorOf(res);
    expect(e).toMatchObject({
      code: NEEDS_LOCAL,
      message: 'This notebook is private, so the lab needs a model on this computer',
    });
    expect(e.hint).toContain('Add a model on this computer');
    expect(w.reached).toEqual([]);
  });

  it('is refused the same way when the route itself finds nothing on this computer', async () => {
    const w = world({ offered: [hosted], honourLocal: true });
    await w.attach('thr_priv', 'ses_p');
    const res = await w.call('ses_p');
    expect(res.status).toBe(403);
    expect((await w.errorOf(res)).code).toBe(NEEDS_LOCAL);
    expect(w.reached).toEqual([]);
  });

  it('is answered on this computer when the route honours the ask', async () => {
    const w = world({ honourLocal: true });
    await w.attach('thr_priv', 'ses_p');
    expect((await w.call('ses_p')).status).toBe(200);
    expect(w.reached.map((r) => r.chain)).toEqual([[local.id]]);
  });

  it('is refused before any streaming starts when the call asked for a stream', async () => {
    const w = world({ offered: [hosted] });
    await w.attach('thr_priv', 'ses_p');
    const res = await w.call('ses_p', undefined, { stream: true });
    expect(res.status).toBe(403);
    expect(res.headers.get('content-type')).toContain('application/json');
    expect((await w.errorOf(res)).code).toBe(NEEDS_LOCAL);
    expect(w.reached).toEqual([]);
  });

  it('streams from the model on this computer when it asked for a stream', async () => {
    const w = world();
    await w.attach('thr_priv', 'ses_p');
    const res = await w.call('ses_p', undefined, { stream: true });
    expect(res.status).toBe(200);
    await res.text();
    expect(w.reached).toEqual([{ chain: [local.id], opts: { private: true } }]);
  });

  it('holds for a subagent, however deep, which is the run its parent is', async () => {
    const w = world();
    await w.attach('thr_priv', 'ses_p');
    await w.child('ses_c', 'ses_p');
    await w.child('ses_g', 'ses_c');
    for (const [session, parent] of [
      ['ses_c', undefined],
      ['ses_g', undefined],
      ['ses_unseen', 'ses_g'],
    ] as const)
      expect((await w.call(session, parent)).status).toBe(200);
    expect(w.reached.map((r) => r.chain)).toEqual([[local.id], [local.id], [local.id]]);
  });

  it('holds for the engine’s last small calls, after its run stopped following the session', async () => {
    const w = world();
    await w.attach('thr_priv', 'ses_p');
    await w.mirror.detach('ses_p');
    expect((await w.call('ses_p')).status).toBe(200);
    expect(w.reached.map((r) => r.chain)).toEqual([[local.id]]);
  });

  it('is private at once when the notebook turns private mid-run: the scope is read at each call', async () => {
    const w = world();
    await w.attach('thr_open', 'ses_o');
    await w.call('ses_o');
    await w.store.setPrivate('nbk_open', true);
    await w.call('ses_o');
    expect(w.reached.map((r) => r.chain)).toEqual([[hosted.id, local.id], [local.id]]);
    // And open again when the person turns Private off.
    await w.store.setPrivate('nbk_open', false);
    await w.call('ses_o');
    expect(w.reached.at(-1)?.chain).toEqual([hosted.id, local.id]);
  });

  it('is private for a thread with no notebook whose own scope keeps its data here', async () => {
    const w = world({ offered: [hosted] });
    await w.attach('thr_bare', 'ses_b');
    expect((await w.call('ses_b')).status).toBe(200);
    await w.store.mergePatch('thread', 'thr_bare', { data_leaves_machine: false });
    const res = await w.call('ses_b');
    expect(res.status).toBe(403);
    expect((await w.errorOf(res)).code).toBe(NEEDS_LOCAL);
    expect(w.reached).toHaveLength(1);
  });

  it('counts a scope it cannot read as private, and refuses rather than reach a hosted model', async () => {
    const w = world({ scopes: 'down', offered: [hosted] });
    await w.attach('thr_open', 'ses_o');
    const res = await w.call('ses_o');
    expect(res.status).toBe(403);
    expect((await w.errorOf(res)).code).toBe(NEEDS_LOCAL);
    expect(w.reached).toEqual([]);
  });
});

describe('a lab run in an open notebook', () => {
  it('is answered as it always was: the whole route, no private mark', async () => {
    const w = world();
    await w.attach('thr_open', 'ses_o');
    const res = await w.call('ses_o');
    expect(res.status).toBe(200);
    expect(w.reached).toEqual([{ chain: [hosted.id, local.id], opts: {} }]);
    expect(w.routeAsks).toEqual([{}]);
  });
});

describe('a call that cannot be tied to a run', () => {
  it('is refused while a run in a private notebook is working, since it could be that run’s', async () => {
    const w = world();
    await w.attach('thr_priv', 'ses_p');
    const res = await w.call('ses_who');
    expect(res.status).toBe(403);
    const e = await w.errorOf(res);
    expect(e.code).toBe(UNPLACED);
    expect(e.hint).toContain('refused');
    expect(w.reached).toEqual([]);
  });

  it('is treated as it always was when every run working is in an open notebook', async () => {
    const w = world();
    await w.attach('thr_open', 'ses_o');
    expect((await w.call('ses_who')).status).toBe(200);
    expect(w.reached).toEqual([{ chain: [hosted.id, local.id], opts: {} }]);
  });

  it('is refused for a subagent whose run is long gone while a private run is working', async () => {
    const w = world();
    await w.attach('thr_open', 'ses_o');
    await w.child('ses_c', 'ses_o');
    await w.mirror.detach('ses_o');
    await w.attach('thr_priv', 'ses_p');
    // Core still accepts ses_c (a subagent of a run it followed) and, a quarter of an hour on, cannot place it.
    const later = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 16 * 60_000);
    try {
      expect(w.mirror.knowsSession('ses_c')).toBe(true);
      expect(w.mirror.turnFor('ses_c')).toBeNull();
      const res = await w.call('ses_c');
      expect(res.status).toBe(403);
      expect((await w.errorOf(res)).code).toBe(UNPLACED);
    } finally {
      later.mockRestore();
    }
  });

  it('does not touch a caller that names no lab session (Knowledge and the rest)', async () => {
    const w = world();
    await w.attach('thr_priv', 'ses_p');
    const res = await w.post();
    expect(res.status).toBe(200);
    expect(w.reached).toEqual([{ chain: [hosted.id, local.id], opts: {} }]);
  });
});

describe('starting a lab run', () => {
  it('needs a model on this computer when the notebook is private, and says what to do', async () => {
    const w = world({ offered: [hosted], honourLocal: true });
    const err = await w.privacy.assertCanStart('thr_priv').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AncileError);
    expect(err).toMatchObject({ code: NEEDS_LOCAL, status: 403 });
    expect((err as AncileError).title).toContain('private');
    expect((err as AncileError).hint).toContain('Add a model on this computer');
  });

  it('is refused too when the route offers only hosted models, whether or not it checked', async () => {
    const w = world({ offered: [hosted] });
    await expect(w.privacy.assertCanStart('thr_priv')).rejects.toMatchObject({ code: NEEDS_LOCAL });
  });

  it('starts when a model on this computer is on the route', async () => {
    const w = world({ honourLocal: true });
    await expect(w.privacy.assertCanStart('thr_priv')).resolves.toBeUndefined();
  });

  it('asks nothing of an open notebook, even with no model on this computer', async () => {
    const w = world({ offered: [hosted], honourLocal: true });
    await expect(w.privacy.assertCanStart('thr_open')).resolves.toBeUndefined();
    expect(w.routeAsks).toEqual([]);
  });

  it('counts a scope it cannot read as private', async () => {
    const w = world({ scopes: 'down', offered: [hosted] });
    await expect(w.privacy.assertCanStart('thr_open')).rejects.toMatchObject({ code: NEEDS_LOCAL });
  });

  it('does not start a run: no message, no run, an error the person reads (the route)', async () => {
    const w = world({ offered: [hosted] });
    const repo = new MemoryThreadRepo();
    const runs = new MemoryRunStore();
    await repo.createThread({ id: 'thr_priv', workspace_id: 'wsp_1', notebook_id: 'nbk_priv' } as never);
    await repo.insertMessage({
      id: 'msg_u',
      thread_id: 'thr_priv',
      parent_id: null,
      role: 'user',
      parts: [{ type: 'text', text: 'fix the bug' }],
      status: 'complete',
      model_id: null,
      trace_id: 't'.repeat(32),
    });
    let kicked = 0;
    const app = new Hono().onError(errorHandler);
    app.route(
      '/',
      labRoutes({
        engine: {} as Engine,
        repo,
        runs,
        worker: { kick: () => void kicked++ },
        workspaceId: 'wsp_1',
        workspaceDir: '/srv/ws',
        workspaceRoot: '/workspace',
        undo: { routes: () => new Hono() } as never,
        privacy: w.privacy,
      }),
    );
    const res = await app.request('/messages/msg_u/lab', { method: 'POST' });
    expect(res.status).toBe(403);
    const e = (await res.json()) as { error: { code: string; title: string; hint: string } };
    expect(e.error.code).toBe(NEEDS_LOCAL);
    expect(e.error.hint).toContain('Add a model on this computer');
    expect(await repo.messages('thr_priv')).toHaveLength(1);
    expect(await runs.activeForThread('thr_priv')).toEqual([]);
    expect(kicked).toBe(0);
  });

  it('is checked again when a queued run starts, and the message says why (the handler)', async () => {
    const w = world({ offered: [hosted] });
    const repo = new MemoryThreadRepo();
    await repo.createThread({ id: 'thr_priv', workspace_id: 'wsp_1', notebook_id: 'nbk_priv' } as never);
    await repo.insertMessage({
      id: 'msg_a',
      thread_id: 'thr_priv',
      parent_id: null,
      role: 'assistant',
      parts: [],
      status: 'pending',
      model_id: null,
      trace_id: 't'.repeat(32),
    });
    const sent: string[] = [];
    const engine = { prompt: async (_s: string, _d: string, text: string) => void sent.push(text) } as Engine;
    const attached: unknown[] = [];
    const handler = labHandler({
      engine,
      mirror: { attach: async (t: unknown) => void attached.push(t) } as never,
      repo,
      workspaceDir: '/srv/ws',
      workspaceRoot: '/workspace',
      undo: {} as never,
      privacy: w.privacy,
    });
    const events: unknown[] = [];
    const out = await handler.execute({
      run: {
        id: 'run_1',
        traceId: 't'.repeat(32),
        attempt: 0,
        checkpoint: {
          v: 1,
          threadId: 'thr_priv',
          workspaceId: 'wsp_1',
          messageId: 'msg_a',
          prompt: 'fix the bug',
          sessionId: null,
          promptMessageId: null,
        },
      },
      events: { append: async (_id: string, e: unknown) => void events.push(e) },
      signal: new AbortController().signal,
      checkpoint: async () => undefined,
    } as never);
    expect(out).toMatchObject({ kind: 'failed', error: { code: NEEDS_LOCAL } });
    expect(sent).toEqual([]);
    expect(attached).toEqual([]);
    expect(events).toContainEqual(expect.objectContaining({ type: 'error', code: NEEDS_LOCAL }));
    const msg = (await repo.messages('thr_priv'))[0];
    expect(msg?.status).toBe('error');
    expect(JSON.stringify(msg?.provenance)).toContain(NEEDS_LOCAL);
  });
});
