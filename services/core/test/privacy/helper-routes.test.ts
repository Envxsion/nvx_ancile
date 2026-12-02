/**
 * ------------------------------------------------------------------
 *  Title    |  Helper jobs, run from a private notebook, reach no hosted model
 *  Ref      |  PV6 · GR5 · docs/privacy.md · privacy/helper-scope.ts
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  Branch compare, merge, branch suggestions, model-written
 *           |  titles and thread summaries carry a thread's text to a
 *           |  helper model. From a private notebook every one of them is
 *           |  answered on this computer or not at all, and one that is
 *           |  skipped says why. helper-private.test.ts holds the rule at
 *           |  each function; this holds it through the real routes and
 *           |  hooks, over the real scope resolver, for the cases the
 *           |  audit named.
 *  How      |  The real routes and hooks over memory stores and a real
 *           |  gateway whose client records which model it was asked. The
 *           |  registry is the worst case: it offers a hosted model first
 *           |  whatever it is asked. Scope changes are made between jobs,
 *           |  never remembered, as when a person turns Private on.
 * ------------------------------------------------------------------
 */

import { resolve } from 'node:path';
import type { ModelConfig } from '@nvx/contracts';
import { Hono } from 'hono';
import { afterEach, describe, expect, it } from 'vitest';
import type { EventBus } from '../../src/events/bus';
import { Gateway } from '../../src/gateway/gateway';
import type { ModelRegistry } from '../../src/gateway/registry';
import type { ModelClient } from '../../src/gateway/types';
import { errorHandler } from '../../src/obs/errors';
import { setLogTap } from '../../src/obs/logger';
import { MemoryRunStore } from '../../src/runs/store';
import { MemoryScopeStore, scopeResolver } from '../../src/scopes';
import { MemoryBranchStore } from '../../src/threads/branches';
import { branchRoutes } from '../../src/threads/branchRoutes';
import { MemoryThreadRepo, type ThreadRecord } from '../../src/threads/repo';
import { branchSuggester } from '../../src/threads/suggest';
import { threadNamer } from '../../src/threads/title';

const PROMPTS = resolve(import.meta.dirname, '../../../../prompts');
const CODE = 'privacy.helper_needs_local';
const PRIVATE_WORDS = 'Plan the pump replacement budget';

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
    capabilities: [],
    price: { input_per_mtok: 1, output_per_mtok: 1 },
    enabled: true,
  }) as ModelConfig;
const hosted = model('openai/gpt-x', 'openai');
const here = model('ollama/qwen', 'ollama');

/** What each job's model says back, found from the task line the call carries. */
const REPLIES: [string, string][] = [
  ['threads.compare', '{"summary":"s","differences":[],"better_for":{"a":"x","b":"y"}}'],
  ['threads.merge', 'One combined answer'],
  ['threads.compact', 'A short summary.'],
  ['threads.branch-suggest', '{"shift":true,"confidence":0.9,"new_topic":"Pumps","reason":"new"}'],
  ['threads.title', '{"title":"Pump budget"}'],
];

const taps: Record<string, unknown>[] = [];
afterEach(() => {
  setLogTap(null);
  taps.length = 0;
});

function world(offered: ModelConfig[]) {
  setLogTap((l) => taps.push(l));
  const store = new MemoryScopeStore();
  for (const nb of ['nbk_open', 'nbk_priv']) store.notebooks.add(nb);
  void store.setPrivate('nbk_priv', true);
  const scopes = scopeResolver(store);
  const repo = new MemoryThreadRepo();
  const branches = new MemoryBranchStore();
  const runs = new MemoryRunStore();
  const asked: string[] = [];
  const client: ModelClient = {
    async *stream(m, req) {
      asked.push(m.id);
      const reply = REPLIES.find(([task]) => req.system?.includes(task))?.[1] ?? 'ok';
      yield { type: 'text', delta: reply };
      yield { type: 'finish', finishReason: 'stop', usage: { inputTokens: 1, outputTokens: 1 } };
    },
  };
  const gateway = new Gateway({ client });
  const registry = { chain: () => offered, get: () => undefined } as unknown as ModelRegistry;
  const events: Record<string, unknown>[] = [];
  const bus = { publish: async (e: Record<string, unknown>) => void events.push(e) } as unknown as EventBus;
  const base = { gateway, registry, scopes, promptsDir: PROMPTS };

  const app = new Hono().onError(errorHandler);
  app.route('/', branchRoutes({ ...base, workspaceId: 'wsp_1', repo, runs, branches }));
  const suggest = branchSuggester({ ...base, repo, bus });
  const name = threadNamer({
    ...base,
    repo,
    jobs: { choice: () => ({ kind: 'tier', tier: 'fast' }) } as never,
  });

  let n = 0;
  const msg = (thread: string, parent: string | null, role: 'user' | 'assistant', text: string) => {
    const id = `m${n++}`;
    return repo
      .insertMessage({
        id,
        thread_id: thread,
        parent_id: parent,
        role,
        parts: [{ type: 'text', text }],
        status: 'complete',
        trace_id: 't'.repeat(32),
      })
      .then(() => id);
  };
  /** A thread in a notebook, with the messages a job needs. */
  async function thread(nb: string, kind: 'fork' | 'long' | 'drift' | 'new'): Promise<ThreadRecord> {
    const id = `thr_${n++}`;
    store.threads.set(id, nb);
    const t = await repo.createThread({ id, workspace_id: 'wsp_1', notebook_id: nb } as never);
    if (kind === 'fork') {
      const m1 = await msg(id, null, 'user', PRIVATE_WORDS);
      const m2 = await msg(id, m1, 'assistant', 'Here is a plan with three phases');
      await msg(id, m2, 'user', 'Take the cheap route');
      await msg(id, m2, 'user', 'Take the fast route');
    } else if (kind === 'long') {
      let p: string | null = null;
      for (let i = 1; i <= 7; i++)
        p = await msg(id, p, i % 2 ? 'user' : 'assistant', `thing ${i} `.repeat(20));
    } else if (kind === 'drift') {
      let p: string | null = null;
      for (const q of [
        'alpha bravo charlie delta echo',
        'foxtrot golf hotel india juliet',
        'kilo lima mike november oscar',
        'papa quebec romeo sierra tango uniform',
      ])
        p = await msg(id, p, 'user', q);
    } else await msg(id, null, 'user', PRIVATE_WORDS);
    return (await repo.getThread(id)) ?? t;
  }
  const kids = async (t: ThreadRecord) => (await repo.messages(t.id)).filter((m) => m.role === 'user');
  const compare = async (t: ThreadRecord) => {
    const [, , a, b] = await repo.messages(t.id);
    return app.request(`/threads/${t.id}/compare`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ a: a?.id, b: b?.id }),
    });
  };
  const merge = async (t: ThreadRecord) => {
    const [, , a, b] = await repo.messages(t.id);
    return app.request('/merge', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        thread_id: t.id,
        a: a?.id,
        b: b?.id,
        strategy: 'synthesize',
        task_state: 'none',
      }),
    });
  };
  const compact = (t: ThreadRecord) =>
    app.request(`/threads/${t.id}/compact`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
  return { store, repo, asked, events, thread, kids, compare, merge, compact, suggest, name, gateway };
}

const said = (job: string) => taps.filter((l) => l.code === CODE && l.job === job);

describe('from a private notebook with no model on this computer, every job is skipped and says why', () => {
  it('compare: the plain comparison stands in, and its summary says the notebook is private', async () => {
    const w = world([hosted]);
    const res = await w.compare(await w.thread('nbk_priv', 'fork'));
    expect(res.status).toBe(200);
    const out = (await res.json()) as { comparison: { summary: string }; comparison_model: string | null };
    expect(out.comparison.summary).toContain('This notebook is private');
    expect(out.comparison.summary).toContain('no model on this computer');
    expect(out.comparison_model).toBeNull();
    expect(w.asked).toEqual([]);
    expect(said('branch comparison')).toHaveLength(1);
  });

  it('merge: refused in the words a person can act on, and no thread is made', async () => {
    const w = world([hosted]);
    const t = await w.thread('nbk_priv', 'fork');
    const before = w.repo.threads.size;
    const res = await w.merge(t);
    expect(res.status).toBe(403);
    const e = ((await res.json()) as { error: { code: string; hint: string } }).error;
    expect(e.code).toBe(CODE);
    expect(e.hint).toContain('Add a model on this computer');
    expect(w.asked).toEqual([]);
    expect(w.repo.threads.size).toBe(before);
  });

  it('summary: the extractive one stands in, and the log says why', async () => {
    const w = world([hosted]);
    const res = await w.compact(await w.thread('nbk_priv', 'long'));
    expect(res.status).toBe(201);
    expect(((await res.json()) as { model_id: string | null }).model_id).toBeNull();
    expect(w.asked).toEqual([]);
    expect(said('summary')).toHaveLength(1);
  });

  it('suggestion: none is made, and the log says why', async () => {
    const w = world([hosted]);
    const t = await w.thread('nbk_priv', 'drift');
    await w.suggest(t, (await w.kids(t)).at(-1)?.id as string);
    expect(w.events).toEqual([]);
    expect(w.asked).toEqual([]);
    expect(said('branch suggestion')).toHaveLength(1);
  });

  it('title: the first words stay, and the log says why', async () => {
    const w = world([hosted]);
    const t = await w.thread('nbk_priv', 'new');
    await w.name(t, (await w.kids(t))[0]?.id as string);
    expect((await w.repo.getThread(t.id))?.title).toBe('New thread');
    expect(w.asked).toEqual([]);
    expect(said('title')).toHaveLength(1);
  });

  it('never writes the private text in the log', async () => {
    const w = world([hosted]);
    await w.compare(await w.thread('nbk_priv', 'fork'));
    const t = await w.thread('nbk_priv', 'new');
    await w.name(t, (await w.kids(t))[0]?.id as string);
    expect(taps.length).toBeGreaterThan(0);
    expect(JSON.stringify(taps)).not.toContain(PRIVATE_WORDS);
  });
});

describe('from a private notebook with a model on this computer, only that model is asked', () => {
  it('for every job, though a hosted model is offered first', async () => {
    const w = world([hosted, here]);
    expect((await w.compare(await w.thread('nbk_priv', 'fork'))).status).toBe(200);
    expect((await w.merge(await w.thread('nbk_priv', 'fork'))).status).toBe(201);
    expect((await w.compact(await w.thread('nbk_priv', 'long'))).status).toBe(201);
    const d = await w.thread('nbk_priv', 'drift');
    await w.suggest(d, (await w.kids(d)).at(-1)?.id as string);
    const n = await w.thread('nbk_priv', 'new');
    await w.name(n, (await w.kids(n))[0]?.id as string);
    // Five jobs, five calls, every one of them here.
    expect(w.asked).toEqual([here.id, here.id, here.id, here.id, here.id]);
    expect(w.events).toHaveLength(1);
    expect((await w.repo.getThread(n.id))?.title).toBe('Pump budget');
  });

  it('for the hooks that run by themselves after a message, together, as the app runs them', async () => {
    const w = world([hosted, here]);
    const t = await w.thread('nbk_priv', 'drift');
    const after = async (th: ThreadRecord, id: string) => {
      await Promise.all([w.suggest(th, id), w.name(th, id)]);
    };
    await after(t, (await w.kids(t)).at(-1)?.id as string);
    expect(w.asked.length).toBeGreaterThan(0);
    expect(new Set(w.asked)).toEqual(new Set([here.id]));
  });
});

describe('a notebook that is not private is not changed by any of this', () => {
  it('asks the first model offered, for every job', async () => {
    const w = world([hosted, here]);
    await w.compare(await w.thread('nbk_open', 'fork'));
    await w.compact(await w.thread('nbk_open', 'long'));
    const n = await w.thread('nbk_open', 'new');
    await w.name(n, (await w.kids(n))[0]?.id as string);
    expect(new Set(w.asked)).toEqual(new Set([hosted.id]));
    expect((await w.repo.getThread(n.id))?.title).toBe('Pump budget');
  });
});

describe('a notebook that turns private is private from the next job, never from a remembered answer', () => {
  it('a title made before the notebook turned private is the last one a hosted model writes', async () => {
    const w = world([hosted, here]);
    const first = await w.thread('nbk_open', 'new');
    await w.name(first, (await w.kids(first))[0]?.id as string);
    expect(w.asked).toEqual([hosted.id]);
    expect((await w.repo.getThread(first.id))?.title).toBe('Pump budget');

    await w.store.setPrivate('nbk_open', true);
    const second = await w.thread('nbk_open', 'new');
    await w.name(second, (await w.kids(second))[0]?.id as string);
    expect(w.asked).toEqual([hosted.id, here.id]);
  });

  it('a title job that was queued before the move is read against the thread as it is now', async () => {
    const w = world([hosted, here]);
    // The hook was handed a thread in an open notebook; by the time it asks, the thread is in a private one.
    const t = await w.thread('nbk_open', 'new');
    const stale = { ...t };
    w.store.threads.set(t.id, 'nbk_priv');
    await w.name(stale, (await w.kids(t))[0]?.id as string);
    expect(w.asked).toEqual([here.id]);
  });

  it('and, with no model on this computer, the same queued job is skipped', async () => {
    const w = world([hosted]);
    const t = await w.thread('nbk_open', 'new');
    const stale = { ...t };
    w.store.threads.set(t.id, 'nbk_priv');
    await w.name(stale, (await w.kids(t))[0]?.id as string);
    expect(w.asked).toEqual([]);
    expect((await w.repo.getThread(t.id))?.title).toBe('New thread');
  });

  it('every job is open again when the person turns Private off', async () => {
    const w = world([hosted, here]);
    await w.store.setPrivate('nbk_priv', false);
    await w.compare(await w.thread('nbk_priv', 'fork'));
    expect(w.asked).toEqual([hosted.id]);
  });
});
