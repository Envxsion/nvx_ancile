/**
 * ------------------------------------------------------------------
 *  Title    |  Your own model lists, and every route priced
 *  Ref      |  roadmap GW2, PV5 · DESIGN.md §7.2 · docs/models.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Import an OpenRouter-style model list for any
 *           |  OpenAI-compatible gateway; check the prices it brought
 *           |  against the gateway or the catalogue; show every route to
 *           |  one model with its price per million tokens and where
 *           |  that price came from; let you pin a route.
 *  How      |  POST /models/import-list {base_url, text, add?} checks
 *           |  (and, with `add`, adds) · POST /models/prices/check ·
 *           |  GET /models/routes · POST /models/routes/pin. The rules
 *           |  are pure and live in contracts (parseModelList,
 *           |  rankRoutes); this file reads the registry, the gateways'
 *           |  own /models and the catalogue, and keeps the pins.
 *  Note     |  All of it is under /models, so the writes are the paired
 *           |  browser's alone (SESSION_WRITES). A price from your list
 *           |  is stored with price_origin `your_list` and is never used
 *           |  for a cap until a check confirms it (gateway/usage.ts
 *           |  capCostOf). A gateway's live listing is cached ten
 *           |  minutes; a gateway that cannot be asked leaves its routes
 *           |  `unchecked`, never `missing`.
 * ------------------------------------------------------------------
 */

import {
  AncileError,
  addable,
  CheckPricesRequest,
  effectivePrice,
  ImportModelListRequest,
  type ImportModelListResult,
  isTrustedOrigin,
  ModelConfig,
  type ModelListEntryReport,
  type ModelRoute,
  type PerMtok,
  PinRouteRequest,
  type PriceCheckOutcome,
  type PriceOrigin,
  parseModelList,
  type ModelRoute as Route,
  type RoutedModel,
  type RouteTable,
  rankRoutes,
} from '@nvx/contracts';
import type { Hono } from 'hono';
import type { AppEnv } from '../app';
import { isLocalModel } from '../engines/local';
import { canonicalOf } from '../gateway/canonical';
import { type CatalogueSource, familyOf, toCatalogueFromOpenRouter } from '../gateway/catalogue';
import { knownProfile, type ProviderProfile } from '../gateway/profiles';
import type { ModelRegistry } from '../gateway/registry';
import { body } from '../http/body';
import { ownerOf } from '../http/owner';
import type { SecretStore } from '../secrets';
import { SETTING, type SettingsStore } from '../settings';

export interface ModelListDeps {
  registry: ModelRegistry;
  secrets: SecretStore;
  settings: SettingsStore;
  catalogue: CatalogueSource;
  endpointProvider: (baseUrl: string) => string;
  endpointSecret: (provider: string) => string;
  now?: () => Date;
}

/** What one gateway lists now: the names, and the price it states for each when it states one. */
export interface Listing {
  names: Set<string>;
  prices: Map<string, PerMtok>;
  at: string;
}

const LISTING_MS = 10 * 60_000;

const sameMoney = (a: PerMtok, b: PerMtok) =>
  Math.abs(a.input_per_mtok - b.input_per_mtok) < 1e-6 &&
  Math.abs(a.output_per_mtok - b.output_per_mtok) < 1e-6;

const listingFailed = (host: string, err: unknown) =>
  new AncileError({
    code: 'model.catalogue_failed',
    title: `Could not list the models ${host} offers`,
    hint: 'Check your connection and the key, then try again. Nothing was changed.',
    detail: err instanceof Error ? err.message : String(err),
    status: 502,
    errorClass: 'transient',
  });

export const notListed = (gateway: string, name: string) =>
  new AncileError({
    code: 'model.not_listed',
    title: `${gateway} does not list ${name}`,
    hint: `Check the name against ${gateway}'s own list (Add a model, then browse it). A name differs between gateways.`,
    status: 422,
    errorClass: 'permanent',
  });

export const needsGatewayKey = (gateway: string) =>
  new AncileError({
    code: 'model.gateway_key_missing',
    title: `Add your ${gateway} key first`,
    hint: `Its model list is read with your key, so the names are always the ones it serves now. Save the key in Settings, API keys.`,
    status: 400,
    errorClass: 'permanent',
  });

const listNotAddable = (ids: string[]) =>
  new AncileError({
    code: 'model_list.not_addable',
    title: ids.length === 1 ? `${ids[0]} cannot be added` : `${ids.length} entries cannot be added`,
    hint: 'Only entries marked ready, or with a price missing, can be added. Fix them in the list and check it again. Nothing was added.',
    detail: ids.join(', '),
    status: 400,
    errorClass: 'permanent',
  });

const routeUnknown = () =>
  new AncileError({
    code: 'model.route_unknown',
    title: 'That route is not one of this model’s',
    hint: 'Pick one of the routes listed for the model, or choose none to let NVX Ancile pick the cheapest.',
    status: 422,
    errorClass: 'permanent',
  });

/** The gateway's listing as a map. A body that is not a list reads as empty. */
export function readListing(raw: unknown, at: string): Listing {
  const items = toCatalogueFromOpenRouter(raw, new Set());
  const names = new Set(items.map((i) => i.provider_model));
  const prices = new Map<string, PerMtok>();
  for (const i of items) if (i.price) prices.set(i.provider_model, i.price);
  return { names, prices, at };
}

export function registerModelListRoutes(r: Hono<AppEnv>, deps: ModelListDeps): void {
  const { registry, secrets, settings, catalogue } = deps;
  const now = () => (deps.now ?? (() => new Date()))().toISOString();
  const cache = new Map<string, { at: number; listing: Listing }>();

  /** A gateway's own listing with your key, cached; null when it cannot be asked (no key, or it did not answer). */
  async function listingOf(profile: ProviderProfile, fresh = false): Promise<Listing | null> {
    const hit = cache.get(profile.id);
    if (!fresh && hit && Date.now() - hit.at < LISTING_MS) return hit.listing;
    try {
      let raw: unknown;
      if (profile.id === 'openrouter') raw = await catalogue.openRouter();
      else {
        const key = profile.secret ? await secrets.get(profile.secret) : undefined;
        if (!key || !profile.baseUrl) return null;
        raw = await catalogue.endpoint(profile.baseUrl, key);
      }
      const listing = readListing(raw, now());
      cache.set(profile.id, { at: Date.now(), listing });
      return listing;
    } catch {
      return hit?.listing ?? null;
    }
  }

  const untrusted = (m: ModelConfig) => !isTrustedOrigin(m.price_origin);

  /* ---- GW2: check and add a pasted list ---------------------------------------- */

  r.post('/models/import-list', async (c) => {
    const req = await body(c, ImportModelListRequest);
    const provider = deps.endpointProvider(req.base_url);
    const existing = new Set(
      registry
        .all()
        .filter((m) => m.provider === provider)
        .map((m) => m.provider_model),
    );
    const report = parseModelList(req.text, existing);
    if (!req.add?.length || report.fatal) {
      const out: ImportModelListResult = { report, added: [] };
      return c.json(out);
    }
    const byId = new Map<string, ModelListEntryReport>();
    for (const e of report.entries) if (e.id && !byId.has(e.id)) byId.set(e.id, e);
    const bad = req.add.filter((id) => {
      const e = byId.get(id);
      return !e || !addable(e.status);
    });
    if (bad.length) throw listNotAddable(bad);

    let secret: string | undefined;
    if (req.api_key) {
      secret = deps.endpointSecret(provider);
      await secrets.set(secret, req.api_key.trim(), ownerOf(c, 'A key can only be saved by you.'));
    } else if ((await secrets.names()).includes(deps.endpointSecret(provider))) {
      secret = deps.endpointSecret(provider);
    }
    const idPart = (s: string) => s.replace(/\//g, '__').replace(/[^A-Za-z0-9._:-]/g, '-');
    const added: ModelConfig[] = [];
    for (const id of [...new Set(req.add)]) {
      const e = byId.get(id) as ModelListEntryReport;
      added.push(
        ModelConfig.parse({
          id: `${provider}/${idPart(id)}`,
          provider,
          provider_model: id,
          display_name: e.name ?? id,
          via: 'direct',
          family: familyOf(id),
          context_window: e.context_window ?? 32_000,
          max_output: e.max_output ?? 4_096,
          capabilities: e.capabilities.length ? e.capabilities : ['tools'],
          // A missing price is stored as nothing and said so; it is never a free model.
          price: e.price ?? { input_per_mtok: 0, output_per_mtok: 0 },
          price_origin: e.price ? 'your_list' : 'none',
          enabled: true,
          base_url: req.base_url,
          sends_prompts: req.sends_prompts ?? 'cloud',
          ...(secret && { secret }),
        }),
      );
    }
    const taken = new Set(registry.all().map((m) => m.id));
    const fresh = added.filter((m) => !taken.has(m.id));
    await registry.saveCustom([...registry.custom(), ...fresh]);
    const out: ImportModelListResult = {
      report: parseModelList(req.text, new Set([...existing, ...fresh.map((m) => m.provider_model)])),
      added: fresh.map((m) => m.id),
    };
    return c.json(out, 201);
  });

  /* ---- GW2: check the prices from your lists ------------------------------------ */

  r.post('/models/prices/check', async (c) => {
    const req = await body(c, CheckPricesRequest);
    const wanted = req.ids ? new Set(req.ids) : null;
    const mine = registry.custom().filter((m) => (wanted ? wanted.has(m.id) : untrusted(m)));
    const results: PriceCheckOutcome[] = [];
    const checked = new Map<string, ModelConfig>();
    let asked = 0;
    let failed: unknown = null;
    let orCatalogue: Listing | null | undefined;
    const gatewayLists = new Map<string, Listing | null>();
    for (const m of mine) {
      let found: { price: PerMtok; origin: PriceOrigin } | null = null;
      if (m.base_url) {
        let l = gatewayLists.get(m.base_url);
        if (l === undefined) {
          asked++;
          try {
            const key = m.secret ? await secrets.get(m.secret) : undefined;
            l = readListing(await catalogue.endpoint(m.base_url, key), now());
          } catch (err) {
            failed = err;
            l = null;
          }
          gatewayLists.set(m.base_url, l);
        }
        const p = l?.prices.get(m.provider_model);
        if (p) found = { price: p, origin: 'gateway' };
      }
      if (!found) {
        if (orCatalogue === undefined) {
          asked++;
          try {
            orCatalogue = readListing(await catalogue.openRouter(), now());
          } catch (err) {
            failed = err;
            orCatalogue = null;
          }
        }
        const want = canonicalOf(m);
        if (orCatalogue && want) {
          for (const [slug, p] of orCatalogue.prices)
            if (canonicalOf({ provider: 'openrouter', provider_model: slug }) === want) {
              found = { price: p, origin: 'catalogue' };
              break;
            }
        }
      }
      const was = m.price_origin === 'none' ? null : { ...m.price };
      if (!found) {
        results.push({
          id: m.id,
          outcome: 'not_found',
          price: null,
          origin: m.price_origin ?? 'none',
          was: null,
        });
        continue;
      }
      const same = was ? sameMoney(was, found.price) : false;
      checked.set(m.id, {
        ...m,
        price: same
          ? m.price
          : { input_per_mtok: found.price.input_per_mtok, output_per_mtok: found.price.output_per_mtok },
        price_origin: found.origin,
        price_checked_at: now(),
      });
      results.push({
        id: m.id,
        outcome: same ? 'confirmed' : 'changed',
        price: found.price,
        origin: found.origin,
        was:
          same || !was ? null : { input_per_mtok: was.input_per_mtok, output_per_mtok: was.output_per_mtok },
      });
    }
    // Nothing answered at all: say so, rather than report that nobody publishes a price.
    if (mine.length && asked > 0 && failed && results.every((x) => x.outcome === 'not_found'))
      throw listingFailed('the gateway or the catalogue', failed);
    if (checked.size) await registry.saveCustom(registry.custom().map((m) => checked.get(m.id) ?? m));
    return c.json({ results });
  });

  /* ---- PV5: every route to a model, priced -------------------------------------- */

  r.get('/models/routes', async (c) => {
    const fresh = c.req.query('fresh') === '1';
    const names = new Set(await secrets.names());
    const pins = (await settings.get<Record<string, string>>(SETTING.routePins)) ?? {};
    const profiles = new Map<string, ProviderProfile>();
    const listings = new Map<string, Listing | null>();
    const groups = new Map<string, { name: string; routes: Route[] }>();

    for (const m of registry.all()) {
      if (m.provider === 'fake' || isLocalModel(m) || m.via === 'controller') continue;
      const canonical = canonicalOf(m);
      if (!canonical) continue;
      const profile = knownProfile(m.provider);
      if (profile) profiles.set(profile.id, profile);
      const gw = profile?.gateway;
      let listing: Listing | null = null;
      if (gw && profile) {
        if (!listings.has(profile.id)) listings.set(profile.id, await listingOf(profile, fresh));
        listing = listings.get(profile.id) ?? null;
      }
      // The gateway's live price wins over what was stored: its table is re-read, never remembered.
      const live = listing?.prices.get(m.provider_model);
      const stored: PerMtok | null =
        m.price.input_per_mtok === 0 &&
        m.price.output_per_mtok === 0 &&
        m.price_origin !== 'your_list' &&
        !m.provider_model.endsWith(':free')
          ? null
          : { input_per_mtok: m.price.input_per_mtok, output_per_mtok: m.price.output_per_mtok };
      const price = live ?? stored;
      const origin: PriceOrigin = !price
        ? 'none'
        : live
          ? 'gateway'
          : (m.price_origin ?? (gw ? 'gateway' : 'provider'));
      // SB14: a gateway's fee is charged when credit is bought, so it never raises a route's price.
      const fee = gw ? 0 : m.base_url && !profile ? null : 0;
      const host = m.base_url ? new URL(m.base_url).host : m.provider;
      const route: ModelRoute = {
        model_id: m.id,
        via: m.provider,
        via_name: profile?.name ?? host,
        gateway: Boolean(gw) || Boolean(m.base_url && !profile),
        slug: m.provider_model,
        price,
        origin,
        fee_pct: fee,
        effective: effectivePrice(price, fee),
        check: !gw
          ? 'unchecked'
          : listing
            ? listing.names.has(m.provider_model)
              ? 'live'
              : 'missing'
            : 'unchecked',
        checked_at: gw && listing ? listing.at : null,
        failing: registry.unavailableReason(m.id) !== null,
        // TODO(phase-5): IL1's track record decides "new"; until it is wired no route is explored.
        new_route: false,
        ready: registry.status(m) === 'ready',
      };
      const g = groups.get(canonical) ?? { name: m.display_name, routes: [] };
      g.routes.push(route);
      groups.set(canonical, g);
    }

    const models: RoutedModel[] = [...groups.entries()].map(([canonical, g]) => {
      const pin = pins[canonical] ?? null;
      const pinned = pin && g.routes.some((x) => x.model_id === pin) ? pin : null;
      const ranked = rankRoutes(g.routes, pinned);
      const rest = g.routes.filter((x) => !ranked.includes(x));
      return {
        canonical,
        name: g.name,
        routes: [...ranked, ...rest],
        chosen: ranked[0]?.model_id ?? null,
        pinned,
      };
    });
    // Models with more than one way to pay first: that is where the comparison is.
    models.sort((a, b) => b.routes.length - a.routes.length || a.canonical.localeCompare(b.canonical));

    const gateways = [...profiles.values()]
      .filter((p) => p.gateway)
      .map((p) => ({
        id: p.id,
        name: p.name,
        fee_pct: p.gateway?.feePct ?? null,
        fee_note: p.gateway?.feeNote ?? '',
        fee_confirmed: p.gateway?.feeConfirmed ?? false,
        fee_basis: p.gateway?.feeBasis ?? 'none',
        fee_help: p.gateway?.feeHelp ?? '',
        fee_checked: p.gateway?.feeChecked ?? null,
        has_key: p.secret ? names.has(p.secret) : false,
        checked_at: listings.get(p.id)?.at ?? null,
      }));
    const out: RouteTable = { models, gateways, at: now() };
    return c.json(out);
  });

  r.post('/models/routes/pin', async (c) => {
    const req = await body(c, PinRouteRequest);
    const pins = { ...((await settings.get<Record<string, string>>(SETTING.routePins)) ?? {}) };
    if (req.model_id === null) delete pins[req.canonical];
    else {
      const m = registry.getExact(req.model_id);
      if (!m || canonicalOf(m) !== req.canonical) throw routeUnknown();
      pins[req.canonical] = req.model_id;
    }
    await settings.set(SETTING.routePins, pins);
    return c.json({ canonical: req.canonical, pinned: req.model_id });
  });
}
