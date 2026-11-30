/**
 * ------------------------------------------------------------------
 *  Title    |  A search layer for tests
 *  Ref      |  WB2 §9
 *  ID       |  core tests
 * ------------------------------------------------------------------
 *  Purpose  |  Build the layer with in-memory stores, a fake network
 *           |  and the keys and privacy a test plants.
 * ------------------------------------------------------------------
 */

import type { CredentialId, PutWebSearchSettings } from '@nvx/contracts';
import { Counters } from '../../src/free/allowances';
import { EngineHealth } from '../../src/search/health';
import { type LayerDeps, type Privacy, SearchLayer } from '../../src/search/layer';
import { Quotas } from '../../src/search/quota';
import { MemoryReliabilityStore, Reliability } from '../../src/search/reliability';
import { SearchSettingsStore } from '../../src/search/settings';
import { MemorySettings } from '../../src/settings';
import { fakeNet, type Handler } from './recorded';

export const VERSION = '0.2.0-test';

export interface TestLayerOpts {
  handler?: Handler;
  keys?: Partial<Record<CredentialId, string>>;
  privacy?:
    | Privacy
    | ((
        where: { notebookId: string | null; threadId: string | null },
        leaveOk?: boolean,
      ) => Promise<Privacy>);
  settings?: PutWebSearchSettings;
  searxngEnv?: string;
  now?: () => number;
  random?: () => number;
  extra?: Partial<LayerDeps>;
}

export async function testLayer(o: TestLayerOpts = {}) {
  const net = fakeNet(o.handler);
  const store = new MemorySettings();
  const settings = new SearchSettingsStore(store, o.searxngEnv);
  if (o.settings) await settings.put(o.settings);
  const now = o.now ?? Date.now;
  const published: { topic: string; payload: unknown }[] = [];
  const health = new EngineHealth({
    now,
    settings: store,
    publish: (topic, payload) => published.push({ topic, payload }),
  });
  const reliability = new Reliability(new MemoryReliabilityStore(), {
    now,
    random: o.random ?? (() => 0.99),
    publish: (payload) => published.push({ topic: 'search.reliability.changed', payload }),
  });
  const quotas = new Quotas(new Counters(store, now), store, now);
  const privacy = o.privacy;
  const layer = new SearchLayer({
    version: VERSION,
    settings,
    keyOf: async (id) => o.keys?.[id],
    privacy:
      typeof privacy === 'function' ? privacy : async () => privacy ?? { private: false, allowed: true },
    health,
    reliability,
    quotas,
    now,
    connect: net.connect,
    resolve: net.resolve,
    ...o.extra,
  });
  return { layer, net, settings, store, health, reliability, quotas, published };
}
