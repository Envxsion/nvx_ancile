/**
 * ------------------------------------------------------------------
 *  Title    |  DI3c: Keystone's views behind the real front door
 *  Ref      |  K4, K1, RT1 · wiring/k4.ts · wiring/di3c.ts
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  The function main.ts calls, mounted in createApp behind
 *           |  the guard: the list of views answers the paired browser;
 *           |  a view is drawn from the real route with the provider
 *           |  never called; a script with the install key cannot ask.
 *           |  Unbound, the bar is exactly what it was.
 *  How      |  Real registry, gateway and in-memory stores with the
 *           |  offline fake provider; a view host over the views as the
 *           |  registry defines them (viewDefs.ts).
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
import { KeystoneSurfaces } from '../../src/keystone/surfaceAnswer';
import { FREE } from '../../src/license/verify';
import { MemoryRunEventLog } from '../../src/runs/events';
import { MemoryRunStore } from '../../src/runs/store';
import { MemorySecretStore, SecretBox } from '../../src/secrets';
import { MemorySettings } from '../../src/settings';
import { SurfaceService } from '../../src/surfaces/ask';
import { MemorySurfaceStore } from '../../src/surfaces/store';
import { MemoryThreadRepo } from '../../src/threads/repo';
import { MemoryCallLedger } from '../../src/usage/ledger';
import { viewHostFrom } from '../../src/wiring/di3c';
import { keystoneRoutesFor } from '../../src/wiring/k4';
import { BROWSER, headersFor, SCRIPT, testHosts, testLocalAuth } from '../support/local';
import { FAKE_DEFS } from './viewDefs';

const WS = 'wsp_01TESTWORKSPACE000000000000';

const small: ModelConfig = {
  id: 'box/small',
  provider: 'box',
  provider_model: 'say:Words.',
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
};

async function world(o: { bound: boolean }) {
  const provider = new FakeProvider();
  const registry = new ModelRegistry({
    models: [small],
    taskClasses: {},
    secrets: new MemorySecretStore(new SecretBox(Buffer.alloc(32, 7).toString('base64'))),
    settings: new MemorySettings(),
    offline: false,
  });
  await registry.refresh();
  const gateway = new Gateway({
    client: provider,
    breaker: new CircuitBreaker(),
    ledger: new MemoryCallLedger(WS),
  });
  const service = new SurfaceService({
    store: new MemorySurfaceStore(),
    workspaceId: WS,
    keepsLocal: async () => false,
    tier: async () => 'balanced',
    tainted: async () => false,
    openApproval: async () => false,
    resume: async () => true,
  });
  const surfaces = new KeystoneSurfaces();
  surfaces.bindService(service);
  if (o.bound)
    surfaces.bindViews(
      viewHostFrom(
        { lookup: { list: () => FAKE_DEFS, get: (id) => FAKE_DEFS.find((d) => d.id === id) } },
        service,
        {
          check: (call) => ({ ok: true, call, notes: [] }) as never,
        },
      ),
    );
  const auth = testLocalAuth();
  const route = keystoneRoutesFor(
    {
      owner: { workspaceId: WS },
      registry,
      gateway,
      threads: new MemoryThreadRepo(),
      notebooks: { notes: async () => [] },
      kn: { post: (async () => ({ hits: [], mode: 'text', embedder: null, ms: 1 })) as never },
      scopeStore: { getPatch: (async () => ({ patch: {} })) as never },
    },
    async () => false,
    surfaces,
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
  const call = (who: typeof BROWSER, path: string, body?: unknown) =>
    app.request(`/api/v1${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'content-type': 'application/json', ...headersFor(auth, who) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  return { call, provider };
}

const events = async (res: Response): Promise<KeystoneAnswerEvent[]> =>
  (await res.text())
    .split('\n')
    .filter(Boolean)
    .map((l) => Event.parse(JSON.parse(l)));

describe('Keystone views behind the front door', () => {
  it('lists the registered views to the paired browser, with the words that name them', async () => {
    const w = await world({ bound: true });
    const res = await w.call(BROWSER, '/keystone/views');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { views: { id: string; from?: string; phrases: string[] }[] };
    expect(body.views.map((v) => v.id)).toEqual(FAKE_DEFS.map((d) => d.id));
    expect(body.views[0]).toMatchObject({ id: 'usage.spend', from: 'your usage records' });
    expect(body.views[0]?.phrases).toContain('spend by model');
  });

  it('draws a view from the real route for the paired browser, and a script with the key is refused', async () => {
    const w = await world({ bound: true });
    const script = await w.call(SCRIPT, '/keystone/answer', { question: 'spend by model this week' });
    expect(script.status).toBe(403);
    const ok = await w.call(BROWSER, '/keystone/answer', { question: 'spend by model this week' });
    const evs = await events(ok);
    expect(evs[0]).toMatchObject({
      type: 'surface_open',
      rung: 1,
      view: 'usage.spend',
      surface: { kind: 'chart', source: 'ancile', spec: { view: 'usage.spend' } },
    });
    expect(w.provider.calls).toHaveLength(0);
  });

  it('unbound, the list is empty and the same words go to a model', async () => {
    const w = await world({ bound: false });
    expect(((await (await w.call(BROWSER, '/keystone/views')).json()) as { views: unknown[] }).views).toEqual(
      [],
    );
    const evs = await events(
      await w.call(BROWSER, '/keystone/answer', { question: 'spend by model this week' }),
    );
    expect(evs[0]?.type).toBe('start');
    expect(w.provider.calls).toHaveLength(1);
  });
});
