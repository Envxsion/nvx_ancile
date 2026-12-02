/**
 * ------------------------------------------------------------------
 *  Title    |  K4a: Keystone's wiring, behind the real front door
 *  Ref      |  K4a, item 1 · wiring/k4.ts
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  The function main.ts calls, mounted in createApp behind
 *           |  the guard: a paired browser may ask for an answer, a
 *           |  script with the install key may not; the search, the
 *           |  notebook and the thread are read as the wiring says;
 *           |  and a scope that cannot be checked counts as private.
 *  How      |  Real registry, gateway, in-memory thread repo and call
 *           |  ledger, with the offline fake provider and a fake
 *           |  Knowledge. Nothing touches a network.
 * ------------------------------------------------------------------
 */

import { KeystoneAnswerEvent as Event, type KeystoneAnswerEvent, type ModelConfig } from '@nvx/contracts';
import { CircuitBreaker } from '@nvx/resilience';
import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';
import { MemoryEventBus } from '../../src/events/bus';
import { FakeProvider } from '../../src/gateway/fake';
import { Gateway } from '../../src/gateway/gateway';
import { ModelRegistry } from '../../src/gateway/registry';
import { FREE } from '../../src/license/verify';
import { MemoryRunEventLog } from '../../src/runs/events';
import { MemoryRunStore } from '../../src/runs/store';
import { MemorySecretStore, SecretBox } from '../../src/secrets';
import { MemorySettings } from '../../src/settings';
import { MemoryThreadRepo } from '../../src/threads/repo';
import { MemoryCallLedger } from '../../src/usage/ledger';
import { keystoneRoutesFor } from '../../src/wiring/k4';
import { BROWSER, headersFor, SCRIPT, testHosts, testLocalAuth } from '../support/local';

const WS = 'wsp_01TESTWORKSPACE000000000000';

const hosted = (say: string): ModelConfig => ({
  id: 'box/small',
  provider: 'box',
  provider_model: `say:${say}`,
  display_name: 'small',
  via: 'direct',
  family: 'box',
  context_window: 32_000,
  max_output: 4_096,
  capabilities: [],
  price: { input_per_mtok: 0.2, output_per_mtok: 0.6 },
  enabled: true,
  base_url: 'https://api.example.com/v1',
  tier: 'fast',
});

async function world(o: { keepsLocal?: (id: string) => Promise<boolean>; threadLeaves?: boolean } = {}) {
  const provider = new FakeProvider();
  const registry = new ModelRegistry({
    models: [hosted('Recalibrated on 3 March [1].')],
    taskClasses: {},
    secrets: new MemorySecretStore(new SecretBox(Buffer.alloc(32, 7).toString('base64'))),
    settings: new MemorySettings(),
    offline: false,
  });
  await registry.refresh();
  const ledger = new MemoryCallLedger(WS);
  const gateway = new Gateway({ client: provider, breaker: new CircuitBreaker(), ledger });
  const threads = new MemoryThreadRepo();
  const t = await threads.createThread({
    id: 'thr_open',
    workspace_id: WS,
    title: 'Drift chat',
    notebook_id: 'nb_open',
  });
  await threads.insertMessages([
    {
      id: 'msg_q',
      thread_id: t.id,
      parent_id: null,
      role: 'user',
      parts: [{ type: 'text', text: 'When was the sensor recalibrated?' }],
      status: 'complete',
      trace_id: 'a'.repeat(32),
    },
    {
      id: 'msg_a',
      thread_id: t.id,
      parent_id: 'msg_q',
      role: 'assistant',
      parts: [{ type: 'text', text: 'The sensor was recalibrated on 3 March, said the chat.' }],
      status: 'complete',
      trace_id: 'a'.repeat(32),
    },
  ]);
  await threads.patchThread(t.id, { root_message_id: 'msg_q', active_head_id: 'msg_a' });
  const asked: unknown[] = [];
  const auth = testLocalAuth();
  const route = keystoneRoutesFor(
    {
      owner: { workspaceId: WS },
      registry,
      gateway,
      threads,
      notebooks: {
        notes: async (id: string) => [
          { id: 'n1', notebook_id: id, title: 'Log', content_md: 'NOTE BODY: sensor swapped.' } as never,
        ],
      },
      kn: {
        post: (async (_path: string, body: unknown) => {
          asked.push(body);
          return {
            hits: [
              {
                kind: 'chunk',
                chunk_id: 'chk_1',
                source_id: 'src_1',
                source_title: 'Calibration log',
                text: 'The sensor was recalibrated on 3 March.',
                heading_path: [],
                page: 1,
                char_start: 5,
                char_end: 45,
                score: 1,
                rerank_score: null,
                ranks: { vector: null, text: 1 },
              },
            ],
            mode: 'text',
            embedder: null,
            ms: 1,
          };
        }) as never,
      },
      scopeStore: {
        getPatch: (async () => ({
          patch: o.threadLeaves === false ? { data_leaves_machine: false } : {},
        })) as never,
      },
    },
    o.keepsLocal ?? (async () => false),
  );
  const app = createApp({
    version: 'test',
    localAuth: auth,
    hosts: testHosts(),
    serviceToken: 's'.repeat(32),
    events: new MemoryEventBus(),
    runEvents: new MemoryRunEventLog(),
    ready: async () => ({ ok: true, checks: {} }),
    health: () => [],
    license: () => FREE,
    internal: { registry, gateway },
    runs: new MemoryRunStore(),
    routes: [route],
  });
  const post = (who: typeof BROWSER, body: unknown, path = '/keystone/answer') =>
    app.request(`/api/v1${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headersFor(auth, who) },
      body: JSON.stringify(body),
    });
  return { post, provider, ledger, asked, threads };
}

const events = async (res: Response): Promise<KeystoneAnswerEvent[]> =>
  (await res.text())
    .split('\n')
    .filter(Boolean)
    .map((l) => Event.parse(JSON.parse(l)));

describe('Keystone behind the front door', () => {
  it('answers the paired browser, and refuses a script with the install key', async () => {
    const w = await world();
    const script = await w.post(SCRIPT, { question: 'When was the sensor recalibrated?' });
    expect(script.status).toBe(403);
    expect(((await script.json()) as { error: { code: string } }).error.code).toBe(
      'auth.browser_session_required',
    );
    expect(w.provider.calls).toHaveLength(0);
    const ok = await w.post(BROWSER, {
      question: 'When was the sensor recalibrated?',
      notebook_id: 'nb_open',
    });
    expect(ok.status).toBe(200);
    const evs = await events(ok);
    expect(evs.at(-1)).toMatchObject({ type: 'done', model_id: 'box/small', cited: [1] });
  });

  it('cites Knowledge words-only passages of the notebook in view, and records the call as Keystone', async () => {
    const w = await world();
    const res = await w.post(BROWSER, {
      question: 'When was the sensor recalibrated?',
      notebook_id: 'nb_open',
    });
    const start = (await events(res))[0];
    if (start?.type !== 'start') throw new Error('no start');
    expect(start.citations).toMatchObject([
      {
        kind: 'passage',
        title: 'Calibration log',
        source_id: 'src_1',
        char_start: 5,
        notebook_id: 'nb_open',
      },
      // The thread repo's own message search found the chat that says it too.
      { kind: 'message', title: 'Drift chat', thread_id: 'thr_open', notebook_id: 'nb_open' },
    ]);
    // Words only, in the notebook in view: nothing is embedded, nothing wider is searched.
    expect(w.asked).toMatchObject([
      { query: 'When was the sensor recalibrated?', mode: 'text', rerank: false, notebook_id: 'nb_open' },
    ]);
    expect(w.ledger.calls.map((c) => c.purpose)).toEqual(['keystone']);
  });

  it('reads the open thread and the notebook only when their chips were confirmed', async () => {
    const w = await world();
    const body = {
      question: 'When was the sensor recalibrated?',
      notebook_id: 'nb_open',
      thread_id: 'thr_open',
    };
    await (await w.post(BROWSER, body)).text();
    expect(JSON.stringify(w.provider.calls[0]?.req)).not.toMatch(/NOTE BODY|said the chat/);
    await (await w.post(BROWSER, { ...body, read: { notebook: true, thread: true } })).text();
    const sent = JSON.stringify(w.provider.calls[1]?.req);
    expect(sent).toContain('NOTE BODY: sensor swapped.');
    expect(sent).toContain('The sensor was recalibrated on 3 March, said the chat.');
  });

  it('counts a scope it cannot check as private, so a hosted model is refused', async () => {
    const w = await world({
      keepsLocal: async () => {
        throw new Error('the scope store is down');
      },
    });
    const res = await w.post(BROWSER, {
      question: 'When was the sensor recalibrated?',
      notebook_id: 'nb_open',
    });
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('keystone.needs_local_model');
    expect(w.provider.calls).toHaveLength(0);
    expect(w.asked).toEqual([]);
  });

  it('keeps a thread that keeps its data here off a hosted model, whatever its notebook says', async () => {
    const w = await world({ threadLeaves: false });
    const res = await w.post(BROWSER, {
      question: 'When was the sensor recalibrated?',
      thread_id: 'thr_open',
    });
    expect(res.status).toBe(409);
    expect(w.provider.calls).toHaveLength(0);
  });

  it('opens a finished answer as a thread, for the paired browser only', async () => {
    const w = await world();
    const body = {
      question: 'When was the sensor recalibrated?',
      answer: 'On 3 March [1].',
      notebook_id: 'nb_open',
      model_id: 'box/small',
    };
    expect((await w.post(SCRIPT, body, '/keystone/answer/thread')).status).toBe(403);
    const res = await w.post(BROWSER, body, '/keystone/answer/thread');
    expect(res.status).toBe(201);
    const { thread_id } = (await res.json()) as { thread_id: string };
    expect((await w.threads.messages(thread_id)).map((m) => m.role)).toEqual(['user', 'assistant']);
  });
});
