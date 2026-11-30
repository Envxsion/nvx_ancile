/**
 * ------------------------------------------------------------------
 *  Title    |  Model lists, price checks and the route table (tests)
 *  Ref      |  roadmap GW2, PV5 · services/core/src/setup/model-lists.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Each edge case in the rows has a test that fails when the
 *           |  rule is gone: bad JSON, duplicate ids, missing prices; a
 *           |  list price never counted by a cap until checked; a name
 *           |  Hopscotch does not list; one model with three routes,
 *           |  priced, with the fee on top and a pin.
 *  How      |  Fake catalogue source only; no network, no keys.
 * ------------------------------------------------------------------
 */
import {
  type CheckPricesResult,
  type ImportModelListResult,
  ModelConfig,
  type ModelInfo,
  type RouteTable,
} from '@nvx/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import type { CatalogueSource } from '../../src/gateway/catalogue';
import { knownProfile } from '../../src/gateway/profiles';
import { capCostOf, priceOf, priceProvenanceOf } from '../../src/gateway/usage';
import { type Harness, harness } from '../support/harness';
import { testOwnerAction } from '../support/ownerAction';

const BASE = 'https://gateway.example.test/v1';
const HOPSCOTCH = 'https://api.hopscotchlabs.ai/v1';

const priced = (id: string, prompt: string, completion: string, extra: object = {}) => ({
  id,
  name: id,
  context_length: 128000,
  pricing: { prompt, completion },
  ...extra,
});

/** What each fake gateway lists now. A test changes these to change what the "live" answer is. */
const live: { openrouter: unknown[]; hopscotch: unknown[]; gateway: unknown[]; fail: Set<string> } = {
  openrouter: [],
  hopscotch: [],
  gateway: [],
  fail: new Set(),
};
const asked: string[] = [];
const source: CatalogueSource = {
  openRouter: async () => {
    asked.push('openrouter');
    if (live.fail.has('openrouter')) throw new Error('openrouter.ai answered 503');
    return { data: live.openrouter };
  },
  endpoint: async (url) => {
    asked.push(url);
    if (live.fail.has(url)) throw new Error('answered 503');
    return { data: url === HOPSCOTCH ? live.hopscotch : live.gateway };
  },
};

const config = (id: string, provider: string, providerModel: string, inp: number, out: number) =>
  ModelConfig.parse({
    id,
    provider,
    provider_model: providerModel,
    display_name: providerModel,
    family: provider,
    context_window: 128000,
    max_output: 8192,
    capabilities: ['tools'],
    price: { input_per_mtok: inp, output_per_mtok: out },
  });

let h: Harness;
afterEach(async () => h?.close());

const list = (...entries: unknown[]) => JSON.stringify({ data: entries });
const importList = (text: string, extra: object = {}) =>
  h.call<ImportModelListResult>('POST', '/models/import-list', { base_url: BASE, text, ...extra });

describe('GW2: import a model list', () => {
  it('reports bad JSON with its place and adds nothing', async () => {
    h = await harness({ catalogue: source });
    const res = await importList('{"data": [ {"id": "a"} ,, ]}', { add: ['a'] });
    expect(res.status).toBe(200);
    expect(res.body.added).toEqual([]);
    expect(res.body.report.fatal).toMatchObject({ code: 'model_list.bad_json' });
    expect(res.body.report.fatal?.line).toBeGreaterThan(0);
    expect(h.registry.custom()).toHaveLength(0);
  });

  it('marks a repeated id as a duplicate, keeps the first, and says a missing price is missing', async () => {
    h = await harness({ catalogue: source });
    const res = await importList(
      list(priced('acme/one', '0.000001', '0.000002'), { id: 'acme/one' }, { id: 'acme/two' }),
    );
    const status = res.body.report.entries.map((e) => [e.id, e.status]);
    expect(status).toEqual([
      ['acme/one', 'ready'],
      ['acme/one', 'duplicate'],
      ['acme/two', 'missing_price'],
    ]);
    expect(res.body.report.counts).toMatchObject({ ready: 1, duplicate: 1, missing_price: 1 });
  });

  it('adds ready and price-missing entries marked "from your list", with the price per million tokens', async () => {
    h = await harness({ catalogue: source });
    const res = await importList(list(priced('acme/one', '0.000003', '0.000015'), { id: 'acme/two' }), {
      add: ['acme/one', 'acme/two'],
    });
    expect(res.status).toBe(201);
    expect(res.body.added).toHaveLength(2);
    const one = h.registry.get(res.body.added[0] as string);
    expect(one).toMatchObject({
      price: { input_per_mtok: 3, output_per_mtok: 15 },
      price_origin: 'your_list',
      base_url: BASE,
      sends_prompts: 'cloud',
    });
    const two = h.registry.get(res.body.added[1] as string);
    expect(two?.price_origin).toBe('none');
    const info = (await h.call<{ items: ModelInfo[] }>('GET', '/models')).body.items;
    expect(info.find((m) => m.id === one?.id)?.price_origin).toBe('your_list');
    // The same list again: both are in your models now.
    const again = await importList(list(priced('acme/one', '0.000003', '0.000015'), { id: 'acme/two' }));
    expect(again.body.report.entries.map((e) => e.status)).toEqual(['added_already', 'added_already']);
  });

  it('refuses an entry that is wrong, and adds none of the others with it', async () => {
    h = await harness({ catalogue: source });
    const res = await importList(
      list(priced('acme/good', '0.000001', '0.000002'), priced('acme/bad', 'cheap', '0.000002')),
      { add: ['acme/good', 'acme/bad'] },
    );
    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({ error: { code: 'model_list.not_addable' } });
    expect(h.registry.custom()).toHaveLength(0);
    // An id that is not in the list at all is refused the same way.
    const missing = await importList(list(priced('acme/good', '0.000001', '0.000002')), { add: ['nope'] });
    expect(missing.status).toBe(400);
  });

  it('does not trust a price from your list for a cap until it is checked', async () => {
    h = await harness({ catalogue: source });
    const res = await importList(list(priced('acme/one', '0.000001', '0.000002')), { add: ['acme/one'] });
    const m = h.registry.get(res.body.added[0] as string) as ModelConfig;
    const usage = { inputTokens: 1_000_000, outputTokens: 1_000_000 };
    // Shown at the price in your list.
    expect(priceOf(m, usage)).toBeCloseTo(3);
    // Counted by a cap at the ceiling, never at an unchecked low price.
    expect(capCostOf(m, usage)).toBeGreaterThan(50);
    expect(priceProvenanceOf(m)).toMatchObject({ origin: 'your_list', trusted: false });

    live.gateway = [priced('acme/one', '0.000001', '0.000002')];
    const check = await h.call<CheckPricesResult>('POST', '/models/prices/check', {});
    expect(check.body.results).toEqual([
      expect.objectContaining({ id: m.id, outcome: 'confirmed', origin: 'gateway', was: null }),
    ]);
    const after = h.registry.get(m.id) as ModelConfig;
    expect(after.price_origin).toBe('gateway');
    expect(after.price_checked_at).toBeTruthy();
    expect(capCostOf(after, usage)).toBeCloseTo(3);
    expect(priceProvenanceOf(after)).toMatchObject({ origin: 'gateway', trusted: true });
  });

  it('replaces a list price the gateway contradicts and says what it was', async () => {
    h = await harness({ catalogue: source });
    const res = await importList(list(priced('acme/one', '0.000001', '0.000002')), { add: ['acme/one'] });
    live.gateway = [priced('acme/one', '0.000004', '0.000008')];
    const check = await h.call<CheckPricesResult>('POST', '/models/prices/check', {});
    expect(check.body.results[0]).toMatchObject({
      outcome: 'changed',
      origin: 'gateway',
      price: { input_per_mtok: 4, output_per_mtok: 8 },
      was: { input_per_mtok: 1, output_per_mtok: 2 },
    });
    expect(h.registry.get(res.body.added[0] as string)?.price).toMatchObject({ input_per_mtok: 4 });
  });

  it('keeps an unpublished price untrusted, and says so when no one could be asked', async () => {
    h = await harness({ catalogue: source });
    const res = await importList(list(priced('acme/one', '0.000001', '0.000002')), { add: ['acme/one'] });
    const id = res.body.added[0] as string;
    live.gateway = [];
    live.openrouter = [];
    const none = await h.call<CheckPricesResult>('POST', '/models/prices/check', {});
    expect(none.body.results[0]).toMatchObject({ outcome: 'not_found', origin: 'your_list' });
    expect(h.registry.get(id)?.price_origin).toBe('your_list');
    // Nobody answered: an error, not "nobody publishes a price".
    live.fail = new Set([BASE, 'openrouter']);
    const down = await h.call('POST', '/models/prices/check', {});
    expect(down.status).toBe(502);
    expect(h.registry.get(id)?.price_origin).toBe('your_list');
    live.fail = new Set();
  });

  it('checks a list price against the catalogue when the gateway states none', async () => {
    h = await harness({ catalogue: source });
    const res = await importList(list({ id: 'anthropic/claude-sonnet-4.5' }), {
      add: ['anthropic/claude-sonnet-4.5'],
    });
    live.gateway = [];
    live.openrouter = [priced('anthropic/claude-sonnet-4.5', '0.000003', '0.000015')];
    const check = await h.call<CheckPricesResult>('POST', '/models/prices/check', {});
    expect(check.body.results[0]).toMatchObject({ outcome: 'changed', origin: 'catalogue', was: null });
    expect(h.registry.get(res.body.added[0] as string)?.price_origin).toBe('catalogue');
  });
});

describe('PV5: Hopscotch and every route priced', () => {
  it('lists Hopscotch next to OpenRouter in the providers a key can be saved for', async () => {
    h = await harness({ catalogue: source });
    const res = await h.call<{ items: { id: string; gateway?: { fee_pct: number } }[] }>('GET', '/providers');
    const ids = res.body.items;
    const hop = ids.find((p) => p.id === 'hopscotch');
    expect(hop?.gateway?.fee_pct).toBe(0);
    // SB14: the base URL is the one Hopscotch's quickstart gives (api. subdomain).
    expect(knownProfile('hopscotch')?.baseUrl).toBe('https://api.hopscotchlabs.ai/v1');
    expect(ids.find((p) => p.id === 'openrouter')?.gateway?.fee_pct).toBeGreaterThan(0);
  });

  it('checks a Hopscotch name against its own list when a key exists, and refuses one it does not list', async () => {
    h = await harness({ catalogue: source });
    live.hopscotch = [priced('groq/gpt-oss-120b', '0.00000015', '0.0000006')];
    // No key: it cannot be asked, so the browse says to add one and a name is added unchecked.
    const noKey = await h.call('POST', '/models/catalogue', { source: 'hopscotch' });
    expect(noKey.status).toBe(400);
    expect(noKey.body).toMatchObject({ error: { code: 'model.gateway_key_missing' } });
    const unchecked = await h.call<ModelInfo>('POST', '/models', {
      source: 'hopscotch',
      provider_model: 'groq/anything',
    });
    expect(unchecked.status).toBe(201);
    expect(unchecked.body.status).toBe('needs_key');
    await h.call('DELETE', `/models/${unchecked.body.id}`);

    await h.secrets.set('HOPSCOTCH_API_KEY', 'test-key-not-real', testOwnerAction());
    await h.registry.refresh();
    const browse = await h.call<{ items: { provider_model: string; price: unknown }[] }>(
      'POST',
      '/models/catalogue',
      { source: 'hopscotch' },
    );
    expect(browse.body.items.map((i) => i.provider_model)).toEqual(['groq/gpt-oss-120b']);
    expect(asked).toContain(HOPSCOTCH);

    const wrong = await h.call('POST', '/models', {
      source: 'hopscotch',
      provider_model: 'groq/gpt-oss-121b',
    });
    expect(wrong.status).toBe(422);
    expect(wrong.body).toMatchObject({ error: { code: 'model.not_listed' } });

    const ok = await h.call<ModelInfo>('POST', '/models', {
      source: 'hopscotch',
      provider_model: 'groq/gpt-oss-120b',
    });
    expect(ok.status).toBe(201);
    expect(ok.body).toMatchObject({ provider: 'hopscotch', status: 'ready', price_origin: 'gateway' });
    expect(ok.body.price).toMatchObject({ input_per_mtok: 0.15, output_per_mtok: 0.6 });
  });

  async function threeRoutes() {
    h = await harness({
      catalogue: source,
      models: [config('openai/gpt-oss-120b', 'openai', 'gpt-oss-120b', 0.2, 0.8)],
    });
    live.openrouter = [priced('openai/gpt-oss-120b', '0.00000015', '0.0000006')];
    live.hopscotch = [priced('groq/gpt-oss-120b', '0.00000015', '0.0000006')];
    for (const name of ['HOPSCOTCH_API_KEY', 'OPENROUTER_API_KEY', 'OPENAI_API_KEY'])
      await h.secrets.set(name, 'test-key-not-real', testOwnerAction());
    await h.registry.refresh();
    await h.call('POST', '/models', { source: 'openrouter', provider_model: 'openai/gpt-oss-120b' });
    await h.call('POST', '/models', { source: 'hopscotch', provider_model: 'groq/gpt-oss-120b' });
  }

  it('shows one model with its three routes, each priced with the fee on top and where the price came from', async () => {
    await threeRoutes();
    const t = (await h.call<RouteTable>('GET', '/models/routes')).body;
    const gpt = t.models.find((m) => m.canonical === 'openai/gpt-oss-120b');
    expect(gpt?.routes.map((r) => r.via).sort()).toEqual(['hopscotch', 'openai', 'openrouter']);
    const by = Object.fromEntries((gpt?.routes ?? []).map((r) => [r.via, r]));
    // Hopscotch: no markup and a 0% fee today. OpenRouter: the 5.5% credit fee on top. Direct: its own price.
    expect(by.hopscotch).toMatchObject({
      fee_pct: 0,
      price: { input_per_mtok: 0.15, output_per_mtok: 0.6 },
      origin: 'gateway',
      check: 'live',
      slug: 'groq/gpt-oss-120b',
    });
    // SB14: the 5.5% is charged on buying credits, so it is not added to the route price.
    expect(by.openrouter?.effective?.input_per_mtok).toBeCloseTo(0.15, 4);
    expect(by.openrouter?.fee_pct).toBe(0);
    expect(by.openai).toMatchObject({ origin: 'provider', gateway: false, fee_pct: 0 });
    // Cheapest effective price first, and that is the one routing takes.
    expect(gpt?.routes[0]?.via).toBe('hopscotch');
    expect(gpt?.chosen).toBe(by.hopscotch?.model_id);
    expect(t.gateways.map((g) => [g.id, g.has_key])).toEqual(
      expect.arrayContaining([
        ['hopscotch', true],
        ['openrouter', true],
      ]),
    );
    const orGw = t.gateways.find((g) => g.id === 'openrouter');
    expect(orGw).toMatchObject({ fee_pct: 5.5, fee_basis: 'credits', fee_checked: '2026-11-02' });
    expect(orGw?.fee_help).toContain('$0.80');
  });

  it('re-reads a gateway that changed its price, rather than remembering the old one', async () => {
    await threeRoutes();
    live.hopscotch = [priced('groq/gpt-oss-120b', '0.0000005', '0.000002')];
    const t = (await h.call<RouteTable>('GET', '/models/routes?fresh=1')).body;
    const gpt = t.models.find((m) => m.canonical === 'openai/gpt-oss-120b');
    expect(gpt?.routes.find((r) => r.via === 'hopscotch')?.price).toEqual({
      input_per_mtok: 0.5,
      output_per_mtok: 2,
    });
    // It is dearer than OpenRouter now, so OpenRouter is chosen.
    expect(gpt?.routes[0]?.via).toBe('openrouter');
  });

  it('marks a name the gateway no longer lists, never picks it, and leaves routes unchecked when it cannot be asked', async () => {
    await threeRoutes();
    live.hopscotch = [priced('groq/something-else', '0.000001', '0.000001')];
    let gpt = (await h.call<RouteTable>('GET', '/models/routes?fresh=1')).body.models.find(
      (m) => m.canonical === 'openai/gpt-oss-120b',
    );
    expect(gpt?.routes.find((r) => r.via === 'hopscotch')?.check).toBe('missing');
    expect(gpt?.chosen).not.toBe(gpt?.routes.find((r) => r.via === 'hopscotch')?.model_id);
    // The gateway goes down: the last answer is kept rather than guessing.
    live.fail = new Set([HOPSCOTCH]);
    gpt = (await h.call<RouteTable>('GET', '/models/routes?fresh=1')).body.models.find(
      (m) => m.canonical === 'openai/gpt-oss-120b',
    );
    expect(gpt?.routes.find((r) => r.via === 'hopscotch')?.check).toBe('missing');
    live.fail = new Set();
  });

  it('leaves a route unchecked, not missing, when its gateway has never answered', async () => {
    h = await harness({
      catalogue: source,
      models: [config('openai/gpt-oss-120b', 'openai', 'gpt-oss-120b', 0.2, 0.8)],
    });
    live.fail = new Set([HOPSCOTCH]);
    await h.secrets.set('HOPSCOTCH_API_KEY', 'test-key-not-real', testOwnerAction());
    await h.registry.saveCustom([
      ModelConfig.parse({
        ...config('hopscotch/groq__gpt-oss-120b', 'hopscotch', 'groq/gpt-oss-120b', 0.15, 0.6),
        price_origin: 'gateway',
      }),
    ]);
    const t = (await h.call<RouteTable>('GET', '/models/routes')).body;
    const gpt = t.models.find((m) => m.canonical === 'openai/gpt-oss-120b');
    expect(gpt?.routes.find((r) => r.via === 'hopscotch')).toMatchObject({
      check: 'unchecked',
      checked_at: null,
    });
    live.fail = new Set();
  });

  it('pins a route, puts it first, and unpins; a route of another model is refused', async () => {
    await threeRoutes();
    const base = (await h.call<RouteTable>('GET', '/models/routes')).body.models.find(
      (m) => m.canonical === 'openai/gpt-oss-120b',
    );
    const direct = base?.routes.find((r) => r.via === 'openai');
    const pin = await h.call('POST', '/models/routes/pin', {
      canonical: 'openai/gpt-oss-120b',
      model_id: direct?.model_id,
    });
    expect(pin.status).toBe(200);
    const pinned = (await h.call<RouteTable>('GET', '/models/routes')).body.models.find(
      (m) => m.canonical === 'openai/gpt-oss-120b',
    );
    expect(pinned?.pinned).toBe(direct?.model_id);
    expect(pinned?.routes[0]?.model_id).toBe(direct?.model_id);
    const bad = await h.call('POST', '/models/routes/pin', {
      canonical: 'meta-llama/llama-4-maverick',
      model_id: direct?.model_id,
    });
    expect(bad.status).toBe(422);
    expect(bad.body).toMatchObject({ error: { code: 'model.route_unknown' } });
    await h.call('POST', '/models/routes/pin', { canonical: 'openai/gpt-oss-120b', model_id: null });
    const free = (await h.call<RouteTable>('GET', '/models/routes')).body.models.find(
      (m) => m.canonical === 'openai/gpt-oss-120b',
    );
    expect(free?.pinned).toBeNull();
  });

  it('keeps a slug that differs between gateways apart until a row maps it', async () => {
    h = await harness({ catalogue: source });
    live.hopscotch = [priced('acme/some-model', '0.000001', '0.000001')];
    await h.secrets.set('HOPSCOTCH_API_KEY', 'test-key-not-real', testOwnerAction());
    await h.registry.refresh();
    await h.call('POST', '/models', { source: 'hopscotch', provider_model: 'acme/some-model' });
    await h.call('POST', '/models', { source: 'openrouter', provider_model: 'acme/some-model' });
    const t = (await h.call<RouteTable>('GET', '/models/routes')).body;
    // A server-first name is never guessed to be maker-first: two models, one route each.
    expect(t.models.filter((m) => m.canonical.includes('some-model'))).toHaveLength(2);
  });
});
