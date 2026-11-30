/**
 * ------------------------------------------------------------------
 *  Title    |  W3 test world
 *  Ref      |  W3 · spec W3
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The prompt library, personas and transformations built
 *           |  by the wiring main.ts calls (wiring/w3.ts), over a real
 *           |  model registry, the in-memory thread and scope stores,
 *           |  a fake Knowledge and a fake bus, with the real routes on
 *           |  a Hono app, so a test asks the way the Cockpit asks.
 * ------------------------------------------------------------------
 */
import type { ModelConfig } from '@nvx/contracts';
import { Hono } from 'hono';
import type { AppEnv } from '../../src/app';
import { ModelRegistry } from '../../src/gateway/registry';
import { errorHandler } from '../../src/obs/errors';
import { MemoryPromptStore, type PromptStore } from '../../src/prompts/store';
import { MemoryScopeStore } from '../../src/scopes/store';
import { MemorySecretStore, SecretBox } from '../../src/secrets';
import { MemorySettings } from '../../src/settings';
import { MemoryThreadRepo } from '../../src/threads/repo';
import { wirePrompts } from '../../src/wiring/w3';

export const WS = 'wsp_01TESTWORKSPACE000000000000';

const model = (id: string, provider: string, over: Partial<ModelConfig> = {}): ModelConfig => ({
  id,
  provider,
  provider_model: id.split('/').pop() as string,
  display_name: id,
  via: 'direct',
  family: provider,
  context_window: 32_000,
  max_output: 4_000,
  capabilities: ['tools'],
  price: { input_per_mtok: 0, output_per_mtok: 0 },
  enabled: true,
  ...over,
});

export interface KnCall {
  method: 'get' | 'post';
  path: string;
  body?: unknown;
}

export interface W3World {
  call: (method: string, path: string, body?: unknown) => Promise<{ status: number; body: any }>;
  store: PromptStore;
  threads: MemoryThreadRepo;
  scopes: MemoryScopeStore;
  registry: ModelRegistry;
  /** What was asked of Knowledge, in order. */
  kn: KnCall[];
  /** What Knowledge answers to a run (change between calls). */
  answers: { run: unknown; fail: Error | null; insights: unknown };
  /** A source finished, as the bus tells it. */
  sourceReady: (sourceId: string) => Promise<void>;
  /** Any other news on the bus. */
  news: (topic: string, payload: unknown) => Promise<void>;
  /** Wait for the new-source runs the bus started. */
  settled: () => Promise<void>;
  transformations: ReturnType<typeof wirePrompts>['transformations'];
  /** Models: fake/alpha and fake/beta (the offline test provider, counted as on this computer), ollama/local (this computer), openai/cloud (a cloud model with its key), openai/nokey (no key). */
  threadIn: (notebook: string | null, settings?: Record<string, unknown>) => Promise<string>;
}

export async function w3World(opts: { store?: PromptStore } = {}): Promise<W3World> {
  const settings = new MemorySettings();
  const secrets = new MemorySecretStore(new SecretBox(Buffer.alloc(32, 7).toString('base64')));
  await secrets.seed('OPENAI_API_KEY' as never, 'sk-test');
  const registry = new ModelRegistry({
    models: [
      model('fake/alpha', 'fake'),
      model('fake/beta', 'fake'),
      model('ollama/local', 'ollama'),
      model('openai/cloud', 'openai', { secret: 'OPENAI_API_KEY' }),
      model('openai/nokey', 'openai', { secret: 'GROQ_API_KEY' }),
    ],
    taskClasses: { 'chat.default': ['fake/alpha'] },
    secrets,
    settings,
    offline: false,
  });
  await registry.refresh();
  const threads = new MemoryThreadRepo();
  const scopes = new MemoryScopeStore();
  for (const nb of ['nb_a', 'nb_b', 'nb_private']) scopes.notebooks.add(nb);
  await scopes.setPrivate('nb_private', true);
  const store = opts.store ?? new MemoryPromptStore();
  const kn: KnCall[] = [];
  const answers: W3World['answers'] = {
    run: { status: 'saved', reason: null, insight_id: 'ins_1', model_id: 'fake/alpha', note: null },
    fail: null,
    insights: [],
  };
  let handler: ((m: { topic: string; payload: unknown }) => void | Promise<void>) | null = null;
  const pending: Promise<unknown>[] = [];
  const wired = wirePrompts({
    sql: undefined as never,
    owner: { workspaceId: WS },
    registry,
    threads,
    scopeStore: scopes,
    kn: {
      post: async <T>(path: string, body?: unknown) => {
        kn.push({ method: 'post', path, body });
        if (answers.fail) throw answers.fail;
        return answers.run as T;
      },
      get: async <T>(path: string) => {
        kn.push({ method: 'get', path });
        return answers.insights as T;
      },
    },
    events: {
      listen: ((_o: unknown, h: typeof handler) => {
        handler = h;
        return { stop() {} };
      }) as never,
    },
    safeMode: false,
    store,
  });
  // The bus handler does not await the runs; keep each so a test can wait for them.
  const realOnReady = wired.transformations.onSourceReady.bind(wired.transformations);
  wired.transformations.onSourceReady = (id: string) => {
    const p = realOnReady(id);
    pending.push(p);
    return p;
  };
  const app = new Hono<AppEnv>();
  app.onError(errorHandler);
  app.route('/', wired.routes);
  let n = 0;
  return {
    store,
    threads,
    scopes,
    registry,
    kn,
    answers,
    transformations: wired.transformations,
    call: async (method, path, body) => {
      const res = await app.request(path, {
        method,
        ...(body !== undefined && {
          body: JSON.stringify(body),
          headers: { 'content-type': 'application/json' },
        }),
      });
      const text = await res.text();
      return { status: res.status, body: text ? JSON.parse(text) : null };
    },
    sourceReady: async (sourceId) => {
      await handler?.({ topic: 'source.progress', payload: { source_id: sourceId, status: 'ready' } });
    },
    news: async (topic, payload) => {
      await handler?.({ topic, payload });
    },
    settled: async () => {
      await Promise.allSettled(pending);
    },
    threadIn: async (notebook, settings = {}) => {
      const id = `thr_${++n}`;
      await threads.createThread({ id, workspace_id: WS, notebook_id: notebook, settings } as never);
      scopes.threads.set(id, notebook);
      return id;
    },
  };
}
