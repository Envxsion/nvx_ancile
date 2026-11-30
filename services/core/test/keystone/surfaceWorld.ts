/**
 * ------------------------------------------------------------------
 *  Title    |  The bar's test world: a scripted model, the real Gateway, routes and surfaces
 *  Ref      |  surfaces.test.ts (the tests), split out to keep it under 800 lines
 *  ID       |  core/test
 * ------------------------------------------------------------------
 */

import { KeystoneAnswerEvent as Event, type KeystoneAnswerEvent, type ModelConfig } from '@nvx/contracts';
import { CircuitBreaker } from '@nvx/resilience';
import { Hono } from 'hono';
import type { AppEnv } from '../../src/app';
import { Gateway } from '../../src/gateway/gateway';
import { ModelRegistry } from '../../src/gateway/registry';
import type { ModelClient, ModelRequest, StreamChunk } from '../../src/gateway/types';
import { type KeystoneDeps, keystoneAnswers } from '../../src/keystone/answer';
import { keystoneRoutes } from '../../src/keystone/routes';
import { KeystoneSurfaces, type NormaliseCall } from '../../src/keystone/surfaceAnswer';
import type { KeystoneToolbox } from '../../src/keystone/toolbox';
import { declFor } from '../../src/keystone/viewPhrases';
import type { ViewHost, ViewOpenRequest } from '../../src/keystone/views';
import { errorHandler } from '../../src/obs/errors';
import { MemorySecretStore, SecretBox } from '../../src/secrets';
import { MemorySettings } from '../../src/settings';
import { SurfaceService } from '../../src/surfaces/ask';
import { MemorySurfaceStore } from '../../src/surfaces/store';
import { MemoryThreadRepo } from '../../src/threads/repo';
import { MemoryCallLedger } from '../../src/usage/ledger';
import { FAKE_DEFS } from './viewDefs';

export const WS = 'wsp_01TESTWORKSPACE000000000000';
/** The declarations the bar reads for the views DI3b registers (as the registry defines them today). */
export const DECLS = FAKE_DEFS.flatMap((d) => declFor(d) ?? []);

export const model = (over: Partial<ModelConfig> = {}): ModelConfig => ({
  id: 'box/small',
  provider: 'box',
  provider_model: 'scripted',
  display_name: 'small',
  via: 'direct',
  family: 'box',
  context_window: 32_000,
  max_output: 4_096,
  capabilities: ['tools'],
  price: { input_per_mtok: 0.2, output_per_mtok: 0.6 },
  enabled: true,
  base_url: 'https://api.example.com/v1',
  tier: 'fast',
  ...over,
});

/** A model that says its words and may then ask for a tool, recording every request it was sent. */
export class Scripted implements ModelClient {
  readonly calls: ModelRequest[] = [];
  constructor(private readonly script: (req: ModelRequest) => StreamChunk[]) {}
  async *stream(_m: ModelConfig, req: ModelRequest): AsyncIterable<StreamChunk> {
    this.calls.push(req);
    for (const c of this.script(req)) yield c;
    yield { type: 'finish', finishReason: 'stop', usage: { inputTokens: 100, outputTokens: 20 } };
  }
}

export const words = (t: string): StreamChunk => ({ type: 'text', delta: t });
export const emit = (args: unknown, callId = 'call_1'): StreamChunk => ({
  type: 'tool_call',
  callId,
  tool: 'surface_emit',
  args,
});

export const CHOICES = {
  kind: 'choices',
  spec: {
    ask: 'Which store should the runs use?',
    options: [
      { id: 'pg', label: 'Postgres', note: 'Queryable' },
      { id: 'files', label: 'Files', note: 'Nothing to set up' },
    ],
    default: 'pg',
  },
};

export interface WorldOpts {
  models?: ModelConfig[];
  script?: (req: ModelRequest) => StreamChunk[];
  privateNotebooks?: string[];
  /** The gate: allow by default; a function sees the request. */
  gate?: SurfaceService['deps']['gate'] | null;
  views?: { ids: string[]; open?: ViewHost['open'] };
  passages?: boolean;
  /** The reader of the names models use; the real one arrives with release/0.2.0 (105e0ee1). */
  normalise?: NormaliseCall;
  /** The tools the model decides with; unbound, the bar answers as it did before them. */
  toolbox?: KeystoneToolbox;
  /** What the workspace search finds (the bar's `workspace_search`, and the first quick search). */
  messages?: KeystoneDeps['search']['messages'];
}

export async function world(o: WorldOpts = {}) {
  const client = new Scripted(o.script ?? (() => [words('Plain words.')]));
  const models = o.models ?? [model()];
  const registry = new ModelRegistry({
    models,
    taskClasses: {},
    secrets: new MemorySecretStore(new SecretBox(Buffer.alloc(32, 7).toString('base64'))),
    settings: new MemorySettings(),
    offline: false,
    ollamaTags: async () => models.filter((m) => m.provider === 'ollama').map((m) => m.provider_model),
  });
  await registry.refresh();
  const gateway = new Gateway({
    client,
    breaker: new CircuitBreaker(),
    ledger: new MemoryCallLedger(WS),
  });
  const threads = new MemoryThreadRepo();
  const store = new MemorySurfaceStore();
  const service = new SurfaceService({
    store,
    workspaceId: WS,
    keepsLocal: async () => false,
    tier: async () => 'balanced',
    tainted: async () => false,
    openApproval: async () => false,
    resume: async () => true,
  });
  const gated: unknown[] = [];
  service.bindGate(
    o.gate === null
      ? (undefined as never)
      : (o.gate ?? {
          check: async (req) => {
            gated.push(req);
            return { outcome: 'allow' } as never;
          },
        }),
  );
  const surfaces = new KeystoneSurfaces(o.normalise);
  surfaces.bindService(service);
  const opened: ViewOpenRequest[] = [];
  if (o.views)
    surfaces.bindViews({
      list: () => DECLS.filter((d) => o.views?.ids.includes(d.id)),
      open:
        o.views.open ??
        (async (req) => {
          opened.push(req);
          const surface = await store.create({
            workspaceId: WS,
            threadId: null,
            notebookId: req.scope.notebookId,
            runId: null,
            callId: null,
            kind: 'chart',
            spec: { view: req.view, params: req.params },
            source: 'ancile',
            private: req.private,
            tainted: false,
            wait: false,
            deadline: null,
          });
          return { surface };
        }),
    });
  const priv = new Set(o.privateNotebooks ?? []);
  const answers = keystoneAnswers({
    workspaceId: WS,
    surfaces,
    ...(o.toolbox && { toolbox: o.toolbox }),
    registry,
    gateway,
    threads,
    isPrivate: async ({ notebookId }) => !!notebookId && priv.has(notebookId),
    search: {
      passages: async () =>
        o.passages
          ? [
              {
                source_id: 'src_1',
                chunk_id: 'chk_1',
                title: 'A saved page',
                text: 'Some saved text.',
                char_start: 0,
                char_end: 16,
                version: 1,
                notebook_id: null,
              },
            ]
          : [],
      messages: o.messages ?? (async () => []),
    },
    readNotebook: async () => 'NOTEBOOK',
    readThread: async () => ({ title: 'T', notebookId: null, text: 'THREAD' }),
  });
  const app = new Hono<AppEnv>();
  app.onError(errorHandler);
  app.route('/', keystoneRoutes({ answers, views: surfaces.views }));
  return { app, client, store, service, surfaces, threads, gated, opened };
}

export const post = (app: Hono<AppEnv>, path: string, body: unknown) =>
  app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

export async function events(res: Response): Promise<KeystoneAnswerEvent[]> {
  return (await res.text())
    .split('\n')
    .filter(Boolean)
    .map((l) => Event.parse(JSON.parse(l)));
}

export const ask = async (w: Awaited<ReturnType<typeof world>>, question: string, extra: object = {}) =>
  events(await post(w.app, '/keystone/answer', { question, ...extra }));
