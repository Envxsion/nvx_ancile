/**
 * ------------------------------------------------------------------
 *  Title    |  FR1 test world
 *  Ref      |  FR1 · spec FR1
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A catalogue wired to hand-recorded answers, a clock the
 *           |  test moves, and the real routes on a Hono app, so a
 *           |  test asks the way the Cockpit asks.
 * ------------------------------------------------------------------
 */
import type { FreeCatalogueReport, FreeOfferView } from '@nvx/contracts';
import { Hono } from 'hono';
import type { AppEnv } from '../../src/app';
import { FreeCatalogue, type FreeDeps } from '../../src/free/catalogue';
import { freeRoutes } from '../../src/free/routes';
import { type FreeStore, MemoryFreeStore } from '../../src/free/store';
import { TIERS, type TierEntry } from '../../src/free/tiers';
import { OPENROUTER_PUBLIC_URL } from '../../src/models/watch/listers';
import { errorHandler } from '../../src/obs/errors';
import { MemorySettings } from '../../src/settings';
import { modelsDevApi, openRouterList, watchRow } from './fixtures';

export const MODELS_DEV_URL = 'https://models.dev/api.json';

class FakeClock {
  t = 0;
  now = () => this.t;
  advance(ms: number) {
    this.t += ms;
  }
}

export interface FreeWorld {
  catalogue: FreeCatalogue;
  store: FreeStore;
  settings: MemorySettings;
  clock: FakeClock;
  /** What each source answers; change it between checks. */
  answers: {
    openrouter: unknown;
    dev: unknown;
    /** An HTTP status to fail with, or null. */
    openrouterFails: number | null;
    devFails: number | null;
  };
  /** The provider's own list (the model watch's rows). */
  rows: ReturnType<typeof watchRow>[];
  local: { id: string; name: string; context_window: number | null }[];
  plans: { id: string; name: string; provider: string }[];
  private: Set<string>;
  /** The test profile or a live test run: nothing may reach the network. */
  blocked: boolean;
  tiers: TierEntry[];
  calls: string[];
  call: (
    method: string,
    path: string,
    body?: unknown,
  ) => Promise<{ status: number; body: ReturnType<typeof JSON.parse> }>;
  /** Check now and read the report. */
  check: () => Promise<FreeCatalogueReport>;
  offer: (id: string) => FreeOfferView | undefined;
  list: (notebook?: string) => Promise<FreeCatalogueReport>;
}

export async function freeWorld(opts: { tiers?: TierEntry[]; store?: FreeStore } = {}): Promise<FreeWorld> {
  const settings = new MemorySettings();
  const store = opts.store ?? new MemoryFreeStore();
  const clock = new FakeClock();
  clock.t = Date.parse('2026-11-22T00:30:00.000Z');
  const w: FreeWorld = {
    store,
    settings,
    clock,
    answers: { openrouter: openRouterList(), dev: modelsDevApi(), openrouterFails: null, devFails: null },
    rows: [watchRow('groq', 'llama-3.1-8b-instant', { input_per_mtok: 0.05, output_per_mtok: 0.08 })],
    local: [{ id: 'ollama/llama3.2', name: 'Llama 3.2 (this computer)', context_window: 131_072 }],
    plans: [{ id: 'claude.plan', name: 'Claude subscription', provider: 'anthropic' }],
    private: new Set(['nb_private']),
    blocked: false,
    tiers: opts.tiers ?? (structuredClone(TIERS) as TierEntry[]),
    calls: [],
    catalogue: undefined as unknown as FreeCatalogue,
    call: undefined as unknown as FreeWorld['call'],
    check: undefined as unknown as FreeWorld['check'],
    offer: undefined as unknown as FreeWorld['offer'],
    list: undefined as unknown as FreeWorld['list'],
  };
  let last: FreeCatalogueReport | null = null;
  const deps: FreeDeps = {
    store,
    settings,
    now: clock.now,
    tiers: () => w.tiers,
    get: async (url) => {
      w.calls.push(url);
      if (url === OPENROUTER_PUBLIC_URL) {
        if (w.answers.openrouterFails)
          throw Object.assign(new Error('down'), { status: w.answers.openrouterFails });
        return w.answers.openrouter;
      }
      if (url === MODELS_DEV_URL) {
        if (w.answers.devFails) throw Object.assign(new Error('down'), { status: w.answers.devFails });
        return w.answers.dev;
      }
      throw new Error(`the catalogue asked for an address it should not: ${url}`);
    },
    watchRows: async () => w.rows,
    localModels: async () => w.local,
    plans: async () => w.plans,
    ownScore: () => null,
    blocked: () => w.blocked,
  };
  w.catalogue = new FreeCatalogue(deps);
  const app = new Hono<AppEnv>();
  app.onError(errorHandler);
  app.route('/', freeRoutes({ catalogue: w.catalogue, keepsLocal: async (id) => w.private.has(id) }));
  w.call = async (method, path, body) => {
    const res = await app.request(path, {
      method,
      ...(body !== undefined && {
        body: JSON.stringify(body),
        headers: { 'content-type': 'application/json' },
      }),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };
  w.list = async (notebook) => {
    const r = await w.call('GET', `/free/offers${notebook ? `?notebook=${notebook}` : ''}`);
    last = r.body as FreeCatalogueReport;
    return last;
  };
  w.check = async () => {
    const r = await w.call('POST', '/free/check', {});
    if (r.status !== 200) throw new Error(`check answered ${r.status}: ${JSON.stringify(r.body)}`);
    last = r.body as FreeCatalogueReport;
    return last;
  };
  w.offer = (id) => last?.offers.find((o) => o.id === id);
  return w;
}
