/**
 * ------------------------------------------------------------------
 *  Title    |  K4a: Keystone answers in place (Core)
 *  Ref      |  K4a, item 1 · DESIGN §13.11
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  POST /keystone/answer streams a short answer from the
 *           |  cheapest capable tier with citations from the workspace's
 *           |  own search; a private notebook is answered by a model on
 *           |  this computer or not at all; a notebook or thread is read
 *           |  only when the person confirmed its chip; "Open as a
 *           |  thread" keeps the question and answer.
 *  How      |  The real route over the real registry, gateway and
 *           |  in-memory thread repo, with the offline fake provider.
 *           |  The provider records every request, so each test can say
 *           |  what did and did not reach a model.
 * ------------------------------------------------------------------
 */

import { KeystoneAnswerEvent as Event, type KeystoneAnswerEvent, type ModelConfig } from '@nvx/contracts';
import { CircuitBreaker } from '@nvx/resilience';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import type { AppEnv } from '../../src/app';
import { FakeProvider } from '../../src/gateway/fake';
import { Gateway } from '../../src/gateway/gateway';
import { ModelRegistry } from '../../src/gateway/registry';
import { accessFor } from '../../src/http/localAuth';
import { type KeystoneDeps, keystoneAnswers } from '../../src/keystone/answer';
import { keystoneRoutes } from '../../src/keystone/routes';
import { errorHandler } from '../../src/obs/errors';
import { MemorySecretStore, SecretBox } from '../../src/secrets';
import { MemorySettings } from '../../src/settings';
import { MemoryThreadRepo } from '../../src/threads/repo';
import { MemoryCallLedger } from '../../src/usage/ledger';

const WS = 'wsp_01TESTWORKSPACE000000000000';

const hosted = (id: string, say: string, over: Partial<ModelConfig> = {}): ModelConfig => ({
  id: `box/${id}`,
  provider: 'box',
  provider_model: `say:${say}`,
  display_name: id,
  via: 'direct',
  family: id,
  context_window: 32_000,
  max_output: 4_096,
  capabilities: [],
  price: { input_per_mtok: 0.2, output_per_mtok: 0.6 },
  enabled: true,
  base_url: 'https://api.example.com/v1',
  tier: 'fast',
  ...over,
});

/** A model on this computer: Ollama, with the tag pulled. */
const local = (say: string): ModelConfig => ({
  ...hosted('home', say),
  id: 'ollama/home',
  provider: 'ollama',
  provider_model: `say:${say}`,
  base_url: 'http://127.0.0.1:11434',
  price: { input_per_mtok: 0, output_per_mtok: 0 },
});

interface WorldOpts {
  models: ModelConfig[];
  /** Notebook ids that are private. */
  privateNotebooks?: string[];
  passages?: KeystoneDeps['search']['passages'];
  messages?: KeystoneDeps['search']['messages'];
}

async function world(o: WorldOpts) {
  const provider = new FakeProvider();
  const registry = new ModelRegistry({
    models: o.models,
    taskClasses: {},
    secrets: new MemorySecretStore(new SecretBox(Buffer.alloc(32, 7).toString('base64'))),
    settings: new MemorySettings(),
    offline: false,
    ollamaTags: async () => o.models.filter((m) => m.provider === 'ollama').map((m) => m.provider_model),
  });
  await registry.refresh();
  const gateway = new Gateway({
    client: provider,
    breaker: new CircuitBreaker(),
    ledger: new MemoryCallLedger(WS),
  });
  const threads = new MemoryThreadRepo();
  const seen = { notebookReads: [] as string[], threadReads: [] as string[], searches: [] as unknown[] };
  const priv = new Set(o.privateNotebooks ?? []);
  const deps: KeystoneDeps = {
    workspaceId: WS,
    registry,
    gateway,
    threads,
    isPrivate: async ({ notebookId }) => !!notebookId && priv.has(notebookId),
    search: {
      passages:
        o.passages ??
        (async (q, s) => {
          seen.searches.push({ kind: 'passages', q, ...s, signal: undefined });
          return [
            {
              source_id: 'src_1',
              chunk_id: 'chk_1',
              title: 'Drift report',
              text: 'Drift grew after the March change to the sampling rate.',
              char_start: 10,
              char_end: 70,
              version: 1,
              notebook_id: null,
            },
          ];
        }),
      messages:
        o.messages ??
        (async (q, s) => {
          seen.searches.push({ kind: 'messages', q, ...s, signal: undefined });
          return [];
        }),
    },
    readNotebook: async (id) => {
      seen.notebookReads.push(id);
      return `NOTEBOOK TEXT for ${id}: the sensor was recalibrated on 3 March.`;
    },
    readThread: async (id) => {
      seen.threadReads.push(id);
      return { title: 'Drift chat', notebookId: 'nb_open', text: `THREAD TEXT of ${id}.` };
    },
  };
  const answers = keystoneAnswers(deps);
  const app = new Hono<AppEnv>();
  app.onError(errorHandler);
  app.route('/', keystoneRoutes({ answers }));
  return { app, provider, registry, threads, seen };
}

const post = (app: Hono<AppEnv>, path: string, body: unknown) =>
  app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

async function events(res: Response): Promise<KeystoneAnswerEvent[]> {
  const text = await res.text();
  return text
    .split('\n')
    .filter(Boolean)
    .map((l) => Event.parse(JSON.parse(l)));
}

const textOf = (evs: KeystoneAnswerEvent[]) => evs.map((e) => (e.type === 'delta' ? e.text : '')).join('');

describe('POST /keystone/answer', () => {
  it('streams an answer from the cheapest capable tier, with the citations it was given', async () => {
    const w = await world({
      models: [
        hosted('big', 'The big model answered.', {
          tier: 'best',
          price: { input_per_mtok: 15, output_per_mtok: 75 },
        }),
        hosted('small', 'Drift grew after March [1].'),
      ],
    });
    const res = await post(w.app, '/keystone/answer', {
      question: 'Why did the drift grow?',
      notebook_id: 'nb_open',
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('ndjson');
    const evs = await events(res);
    const start = evs[0];
    expect(start?.type).toBe('start');
    if (start?.type !== 'start') throw new Error('no start');
    expect(start.model).toMatchObject({ id: 'box/small', tier: 'fast', local: false });
    expect(start.private).toBe(false);
    expect(start.read).toEqual({ notebook: false, thread: false });
    expect(start.citations).toMatchObject([
      { n: 1, kind: 'passage', title: 'Drift report', source_id: 'src_1', notebook_id: 'nb_open' },
    ]);
    expect(textOf(evs)).toBe('Drift grew after March [1].');
    const done = evs.at(-1);
    expect(done).toMatchObject({ type: 'done', model_id: 'box/small', cited: [1] });
    // The question and the cited passage reached the model; nothing was read that was not asked for.
    expect(w.provider.calls).toHaveLength(1);
    const sent = JSON.stringify(w.provider.calls[0]?.req);
    expect(sent).toContain('Why did the drift grow?');
    expect(sent).toContain('sampling rate');
    expect(w.seen.notebookReads).toEqual([]);
    expect(w.seen.threadReads).toEqual([]);
  });

  it('does not search passages across the whole workspace for a hosted model', async () => {
    const w = await world({ models: [hosted('small', 'Fine.')] });
    await (await post(w.app, '/keystone/answer', { question: 'What about drift?' })).text();
    expect(w.seen.searches).toMatchObject([{ kind: 'messages', notebookId: null, localOnly: false }]);
  });

  it('says plainly that a private notebook needs a model on this computer, and sends nothing', async () => {
    const w = await world({ models: [hosted('small', 'Never said.')], privateNotebooks: ['nb_secret'] });
    const res = await post(w.app, '/keystone/answer', {
      question: 'What did the lab report say?',
      notebook_id: 'nb_secret',
      read: { notebook: true, thread: false },
    });
    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: { code: string; title: string; hint: string } };
    expect(body.error.code).toBe('keystone.needs_local_model');
    expect(body.error.title).toMatch(/private/i);
    expect(body.error.hint).toMatch(/model on this computer|Ollama/i);
    expect(w.provider.calls).toHaveLength(0);
    expect(w.seen.notebookReads).toEqual([]);
    expect(w.seen.searches).toEqual([]);
  });

  it('answers a private notebook with the model on this computer, and searches it there', async () => {
    const w = await world({
      models: [hosted('small', 'Cloud says no.'), local('The report says drift is fine.')],
      privateNotebooks: ['nb_secret'],
    });
    const res = await post(w.app, '/keystone/answer', {
      question: 'What did the lab report say?',
      notebook_id: 'nb_secret',
    });
    expect(res.status).toBe(200);
    const evs = await events(res);
    const start = evs[0];
    if (start?.type !== 'start') throw new Error('no start');
    expect(start.private).toBe(true);
    expect(start.model).toMatchObject({ id: 'ollama/home', local: true });
    expect(textOf(evs)).toBe('The report says drift is fine.');
    expect(w.provider.calls.map((c) => c.model)).toEqual(['ollama/home']);
    expect(w.seen.searches).toMatchObject([
      { kind: 'passages', notebookId: 'nb_secret', localOnly: true },
      { kind: 'messages', localOnly: true },
    ]);
  });

  it("never lets a private notebook's hits reach a hosted model", async () => {
    const w = await world({
      models: [hosted('small', 'Fine.')],
      privateNotebooks: ['nb_secret'],
      messages: async () => [
        {
          thread_id: 'thr_a',
          message_id: 'msg_a',
          title: 'Open thread',
          text: 'An open note about drift.',
          notebook_id: 'nb_open',
        },
        {
          thread_id: 'thr_b',
          message_id: 'msg_b',
          title: 'Secret thread',
          text: 'The secret diagnosis is in here.',
          notebook_id: 'nb_secret',
        },
      ],
      passages: async () => [],
    });
    const res = await post(w.app, '/keystone/answer', {
      question: 'What about drift?',
      notebook_id: 'nb_open',
    });
    const evs = await events(res);
    const start = evs[0];
    if (start?.type !== 'start') throw new Error('no start');
    expect(start.citations.map((c) => c.thread_id)).toEqual(['thr_a']);
    const sent = JSON.stringify(w.provider.calls[0]?.req);
    expect(sent).toContain('An open note about drift.');
    expect(sent).not.toContain('secret diagnosis');
  });

  it('reads a notebook or a thread only when its chip was confirmed', async () => {
    const w = await world({ models: [hosted('small', 'Recalibrated on 3 March.')] });
    await (
      await post(w.app, '/keystone/answer', {
        question: 'When was the sensor recalibrated?',
        notebook_id: 'nb_open',
        thread_id: 'thr_1',
      })
    ).text();
    expect(w.seen.notebookReads).toEqual([]);
    expect(w.seen.threadReads).toEqual([]);
    expect(JSON.stringify(w.provider.calls[0]?.req)).not.toContain('NOTEBOOK TEXT');

    const res = await post(w.app, '/keystone/answer', {
      question: 'When was the sensor recalibrated?',
      notebook_id: 'nb_open',
      thread_id: 'thr_1',
      read: { notebook: true, thread: true },
    });
    const evs = await events(res);
    const start = evs[0];
    if (start?.type !== 'start') throw new Error('no start');
    expect(start.read).toEqual({ notebook: true, thread: true });
    expect(w.seen.notebookReads).toEqual(['nb_open']);
    expect(w.seen.threadReads).toEqual(['thr_1']);
    const sent = JSON.stringify(w.provider.calls[1]?.req);
    expect(sent).toContain('NOTEBOOK TEXT for nb_open');
    expect(sent).toContain('THREAD TEXT of thr_1');
  });

  it('refuses a chip with nothing behind it', async () => {
    const w = await world({ models: [hosted('small', 'x')] });
    const res = await post(w.app, '/keystone/answer', {
      question: 'What is in it?',
      read: { notebook: true, thread: false },
    });
    expect(res.status).toBe(422);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
      'keystone.read_target_missing',
    );
    expect(w.provider.calls).toHaveLength(0);
  });

  it('ends with an error event when no model could answer, not a hang', async () => {
    const w = await world({
      models: [{ ...hosted('broken', 'x'), provider_model: 'fail:500' }],
    });
    const res = await post(w.app, '/keystone/answer', { question: 'Will this work?' });
    const evs = await events(res);
    const last = evs.at(-1);
    expect(last?.type).toBe('error');
    if (last?.type !== 'error') throw new Error('no error');
    expect(last.error.code).toBe('keystone.no_answer');
    expect(last.error.title.length).toBeGreaterThan(5);
    expect(last.error.hint.length).toBeGreaterThan(5);
  });

  it('is refused for a question that is empty', async () => {
    const w = await world({ models: [hosted('small', 'x')] });
    const res = await post(w.app, '/keystone/answer', { question: ' ' });
    expect(res.status).toBe(400);
  });
});

describe('who may ask', () => {
  it("is the paired browser's alone: a script with the install key is refused", () => {
    expect(accessFor('POST', '/keystone/answer')).toBe('session');
    expect(accessFor('POST', '/api/v1/keystone/answer/thread')).toBe('session');
  });
});

describe('POST /keystone/answer/thread', () => {
  it('keeps the question and the answer as a thread to follow up', async () => {
    const w = await world({ models: [hosted('small', 'x')] });
    const res = await post(w.app, '/keystone/answer/thread', {
      question: 'Why did the drift grow?',
      answer: 'It grew after the March change [1].',
      notebook_id: 'nb_open',
      model_id: 'box/small',
      citations: [
        {
          n: 1,
          kind: 'passage',
          title: 'Drift report',
          snippet: 'Drift grew after the March change.',
          notebook_id: null,
          source_id: 'src_1',
        },
      ],
    });
    expect(res.status).toBe(201);
    const { thread_id } = (await res.json()) as { thread_id: string };
    const t = await w.threads.getThread(thread_id);
    expect(t).toMatchObject({ notebook_id: 'nb_open', workspace_id: WS });
    expect(t?.title).toMatch(/drift/i);
    const msgs = await w.threads.messages(thread_id);
    expect(msgs.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(msgs[1]?.parent_id).toBe(msgs[0]?.id);
    expect(msgs[1]?.model_id).toBe('box/small');
    expect(msgs[1]?.status).toBe('complete');
    expect(t?.active_head_id).toBe(msgs[1]?.id);
    expect(t?.root_message_id).toBe(msgs[0]?.id);
    expect(JSON.stringify(msgs[1]?.provenance)).toContain('src_1');
  });
});
