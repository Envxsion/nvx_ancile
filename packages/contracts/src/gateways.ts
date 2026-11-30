/**
 * ------------------------------------------------------------------
 *  Title    |  Gateways: your own model lists, and every route priced
 *  Ref      |  roadmap GW2, PV5 · docs/models.md (Your own model list,
 *           |  Every route priced) · DESIGN.md §7.2
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  The shapes for importing a model list (JSON, the
 *           |  OpenRouter style) for any OpenAI-compatible gateway, the
 *           |  word for where a price came from, and the route table:
 *           |  one canonical model, every way to pay for it, each with
 *           |  its price per million tokens and where that came from.
 *  How      |  parseModelList() is pure: it never throws on what a
 *           |  person pasted. A file that is not JSON, or not a list,
 *           |  is one `fatal` problem with its line and column; every
 *           |  entry is checked on its own and gets its own problems,
 *           |  so one bad entry never hides the good ones. rankRoutes()
 *           |  is the pure order routing tries a model's routes in.
 *  Note     |  A price from your list is never trusted for caps or
 *           |  spend checks (`trustedPrice`) until it is checked against
 *           |  the gateway's own listing or the catalogue. Prices are US
 *           |  dollars per million tokens throughout.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';

/* ---- where a price came from --------------------------------------------- */

/**
 * provider: the provider's own published list (models.yaml, checked by hand or by the model watch).
 * catalogue: OpenRouter's public catalogue, matched by exact id.
 * gateway: the gateway's own /models listing, read with your key.
 * your_list: a model list you imported; shown, never trusted for caps until checked.
 * none: no price anywhere.
 */
export const PriceOrigin = z.enum(['provider', 'catalogue', 'gateway', 'your_list', 'none']);
export type PriceOrigin = z.infer<typeof PriceOrigin>;

/** The words beside a price. Sentence case, short enough for a table cell. */
export const PRICE_ORIGIN_WORDS: Record<PriceOrigin, string> = {
  provider: "Provider's price",
  catalogue: 'From the catalogue',
  gateway: "Gateway's own price",
  your_list: 'From your list',
  none: 'No price',
};

/** A price can stand behind a cap or a spend check only when it was published by someone who bills it. */
export const isTrustedOrigin = (o: PriceOrigin | undefined): boolean =>
  o === undefined || o === 'provider' || o === 'catalogue' || o === 'gateway';

export const PerMtok = z.object({
  input_per_mtok: z.number().nonnegative(),
  output_per_mtok: z.number().nonnegative(),
});
export type PerMtok = z.infer<typeof PerMtok>;

/* ---- GW2: your own model list ---------------------------------------------- */

export const MODEL_LIST_MAX_CHARS = 2_000_000;
export const MODEL_LIST_MAX_ENTRIES = 2_000;

/** One entry of an OpenRouter-style list. Unknown fields are kept out of the way, not refused. */
const PriceValue = z.union([z.number(), z.string()]);
export const ModelListEntry = z
  .object({
    id: z
      .string()
      .min(1, 'The id is empty')
      .max(200, 'The id is longer than 200 characters')
      .regex(/^\S+$/, 'The id has a space in it'),
    name: z.string().max(200, 'The name is longer than 200 characters').optional(),
    description: z.string().optional(),
    context_length: z
      .number()
      .int('The context length is not a whole number')
      .positive('The context length is not above 0')
      .max(10_000_000)
      .nullable()
      .optional(),
    pricing: z
      .object({ prompt: PriceValue.optional(), completion: PriceValue.optional() })
      .passthrough()
      .nullable()
      .optional(),
    top_provider: z
      .object({ max_completion_tokens: z.number().int().positive().nullable().optional() })
      .passthrough()
      .nullable()
      .optional(),
    architecture: z
      .object({ input_modalities: z.array(z.string()).optional() })
      .passthrough()
      .optional(),
    supported_parameters: z.array(z.string()).optional(),
  })
  .passthrough();
export type ModelListEntry = z.infer<typeof ModelListEntry>;

/**
 * ready: can be added. missing_price: can be added, its cost shows as unknown until checked.
 * error: something in it is wrong (its problems say what). duplicate: the same id came earlier in the
 * list; the first one counts. added_already: you have this model for this gateway already.
 */
export const ModelListEntryStatus = z.enum(['ready', 'missing_price', 'error', 'duplicate', 'added_already']);
export type ModelListEntryStatus = z.infer<typeof ModelListEntryStatus>;

export const ModelListEntryReport = z.object({
  /** Its place in the list, from 1, so a person can find it. */
  index: z.number().int().positive(),
  id: z.string().nullable(),
  name: z.string().nullable(),
  status: ModelListEntryStatus,
  /** Plain sentences, one per problem. Empty for a ready entry. */
  problems: z.array(z.string()),
  price: PerMtok.nullable(),
  context_window: z.number().int().positive().nullable(),
  max_output: z.number().int().positive().nullable(),
  capabilities: z.array(z.enum(['tools', 'vision', 'reasoning', 'json', 'audio'])),
});
export type ModelListEntryReport = z.infer<typeof ModelListEntryReport>;

export const ModelListFatal = z.object({
  code: z.enum(['model_list.bad_json', 'model_list.bad_shape', 'model_list.too_big', 'model_list.empty']),
  title: z.string(),
  hint: z.string(),
  /** Where the JSON broke, from 1; null when it is not about one place. */
  line: z.number().int().positive().nullable(),
  column: z.number().int().positive().nullable(),
});
export type ModelListFatal = z.infer<typeof ModelListFatal>;

export const ModelListReport = z.object({
  fatal: ModelListFatal.nullable(),
  entries: z.array(ModelListEntryReport),
  counts: z.object({
    ready: z.number().int().nonnegative(),
    missing_price: z.number().int().nonnegative(),
    error: z.number().int().nonnegative(),
    duplicate: z.number().int().nonnegative(),
    added_already: z.number().int().nonnegative(),
  }),
});
export type ModelListReport = z.infer<typeof ModelListReport>;

/** POST /models/import-list. Without `add` it only checks; with it, it adds those ids. */
export const ImportModelListRequest = z
  .object({
    /** The gateway's base URL, ending before /chat/completions (…/v1). */
    base_url: z.string().url(),
    /** Its key, stored encrypted like any endpoint's; never returned. */
    api_key: z.string().min(1).max(4000).optional(),
    /** Where the gateway sends prompts; absent means cloud. */
    sends_prompts: z.enum(['cloud', 'this_network']).optional(),
    /** The list exactly as pasted or read from the file. */
    text: z.string().max(MODEL_LIST_MAX_CHARS + 1),
    /** The ids to add (each ready or missing_price). Absent: check only. */
    add: z.array(z.string().min(1).max(200)).max(MODEL_LIST_MAX_ENTRIES).optional(),
  })
  .strict();
export type ImportModelListRequest = z.infer<typeof ImportModelListRequest>;

export const ImportModelListResult = z.object({
  report: ModelListReport,
  /** Registry ids of the models added by this call; empty for a check. */
  added: z.array(z.string()),
});
export type ImportModelListResult = z.infer<typeof ImportModelListResult>;

/** POST /models/prices/check: check prices from your lists against the gateway or the catalogue. */
export const CheckPricesRequest = z
  .object({ ids: z.array(z.string().min(1).max(200)).max(MODEL_LIST_MAX_ENTRIES).optional() })
  .strict();
export type CheckPricesRequest = z.infer<typeof CheckPricesRequest>;

export const PriceCheckOutcome = z.object({
  id: z.string(),
  /** confirmed: the same price; changed: the checked price replaced yours; not_found: nobody publishes one. */
  outcome: z.enum(['confirmed', 'changed', 'not_found']),
  price: PerMtok.nullable(),
  origin: PriceOrigin,
  /** Your list's price, when it changed. */
  was: PerMtok.nullable(),
});
export type PriceCheckOutcome = z.infer<typeof PriceCheckOutcome>;

export const CheckPricesResult = z.object({ results: z.array(PriceCheckOutcome) });
export type CheckPricesResult = z.infer<typeof CheckPricesResult>;

/** OpenRouter-style prices are dollars per token, often as strings; "-1" means "varies" (openrouter/auto). */
export function perTokenToMtok(v: unknown): number | 'missing' | 'bad' | 'varies' {
  if (v === undefined || v === null || v === '') return 'missing';
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v.trim()) : Number.NaN;
  if (!Number.isFinite(n)) return 'bad';
  if (n === -1) return 'varies';
  if (n < 0) return 'bad';
  return Math.round(n * 1_000_000 * 1e6) / 1e6;
}

/** Where a JSON.parse error happened, from the engine's message, as a line and column from 1. */
export function jsonErrorPlace(text: string, err: unknown): { line: number; column: number } | null {
  const msg = err instanceof Error ? err.message : String(err);
  const lc = /line (\d+) column (\d+)/i.exec(msg);
  if (lc) return { line: Number(lc[1]), column: Number(lc[2]) };
  const pos = /position (\d+)/i.exec(msg);
  const at = pos ? Math.min(Number(pos[1]), text.length) : firstBadChar(text);
  if (at === null) return null;
  const before = text.slice(0, at);
  const line = before.split('\n').length;
  const column = at - before.lastIndexOf('\n');
  return { line, column };
}

/**
 * Newer engines name the bad token but not where it is. The first character after which no continuation
 * can be valid JSON: the shortest prefix whose error is not just "ends too soon". Errors are sticky, so a
 * binary search finds it.
 */
function firstBadChar(text: string): number | null {
  const incomplete = (n: number): boolean => {
    try {
      JSON.parse(text.slice(0, n));
      return true;
    } catch (e) {
      const m = e instanceof Error ? e.message : '';
      const at = /position (\d+)/i.exec(m);
      // An error at the very end of the prefix only says more was expected.
      return /end of JSON|unterminated|unexpected end/i.test(m) || (at !== null && Number(at[1]) >= n);
    }
  };
  if (text.length === 0 || incomplete(text.length)) return null;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (incomplete(mid)) lo = mid + 1;
    else hi = mid;
  }
  return Math.max(0, lo - 1);
}

const fatal = (
  code: ModelListFatal['code'],
  title: string,
  hint: string,
  place: { line: number; column: number } | null = null,
): ModelListReport => ({
  fatal: { code, title, hint, line: place?.line ?? null, column: place?.column ?? null },
  entries: [],
  counts: { ready: 0, missing_price: 0, error: 0, duplicate: 0, added_already: 0 },
});

function capabilitiesOf(e: ModelListEntry): ModelListEntryReport['capabilities'] {
  const caps: ModelListEntryReport['capabilities'] = [];
  const params = e.supported_parameters ?? [];
  if (params.includes('tools')) caps.push('tools');
  if (params.includes('reasoning') || params.includes('include_reasoning')) caps.push('reasoning');
  if (params.includes('response_format') || params.includes('structured_outputs')) caps.push('json');
  const inputs = e.architecture?.input_modalities ?? [];
  if (inputs.includes('image')) caps.push('vision');
  if (inputs.includes('audio')) caps.push('audio');
  return caps;
}

/**
 * Check a pasted model list. `existing` holds the provider_model ids already added for this gateway.
 * Accepts `{ "data": [...] }` (OpenRouter's shape) or a bare array.
 */
export function parseModelList(text: string, existing: ReadonlySet<string> = new Set()): ModelListReport {
  if (text.length > MODEL_LIST_MAX_CHARS)
    return fatal(
      'model_list.too_big',
      'The list is too big to read',
      `Keep it under ${(MODEL_LIST_MAX_CHARS / 1_000_000).toFixed(0)} million characters, or split it into two lists.`,
    );
  if (!text.trim())
    return fatal(
      'model_list.empty',
      'The list is empty',
      'Paste the JSON, or choose the file that holds it.',
    );
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch (err) {
    const place = jsonErrorPlace(text, err);
    return fatal(
      'model_list.bad_json',
      place
        ? `The list is not valid JSON (line ${place.line}, column ${place.column})`
        : 'The list is not valid JSON',
      'Look for a missing comma, quote or bracket near that place, then try again.',
      place,
    );
  }
  const data = Array.isArray(body) ? body : (body as { data?: unknown } | null)?.data;
  if (!Array.isArray(data))
    return fatal(
      'model_list.bad_shape',
      'The list has no models in the expected place',
      'Use the OpenRouter shape: { "data": [ { "id": "…", "pricing": { "prompt": "…", "completion": "…" } } ] }, or a plain array of those.',
    );
  if (data.length === 0)
    return fatal('model_list.empty', 'The list has no models in it', 'Add at least one entry with an id.');
  if (data.length > MODEL_LIST_MAX_ENTRIES)
    return fatal(
      'model_list.too_big',
      `The list has ${data.length.toLocaleString('en-GB')} models`,
      `Import at most ${MODEL_LIST_MAX_ENTRIES.toLocaleString('en-GB')} at a time.`,
    );

  const seen = new Set<string>();
  const entries: ModelListEntryReport[] = data.map((raw, i) => {
    const index = i + 1;
    const base = {
      index,
      id: null,
      name: null,
      price: null,
      context_window: null,
      max_output: null,
      capabilities: [],
    } satisfies Omit<ModelListEntryReport, 'status' | 'problems'>;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw))
      return { ...base, status: 'error', problems: ['This entry is not an object with an id.'] };
    const rawId = (raw as { id?: unknown }).id;
    const id = typeof rawId === 'string' ? rawId.trim() : null;
    const parsed = ModelListEntry.safeParse(id === null ? raw : { ...raw, id });
    if (!parsed.success) {
      const problems = parsed.error.issues.map((iss) => {
        const where = iss.path.join('.');
        if (where === 'id' && (iss.code === 'invalid_type' || id === null)) return 'The entry has no id.';
        return where && !iss.message.toLowerCase().includes(where.split('.')[0] ?? '')
          ? `${where}: ${iss.message}`
          : iss.message;
      });
      return { ...base, id, name: null, status: 'error', problems: [...new Set(problems)] };
    }
    const e = parsed.data;
    const named = { ...base, id: e.id, name: e.name?.trim() || null };
    if (seen.has(e.id))
      return {
        ...named,
        status: 'duplicate',
        problems: [`"${e.id}" is listed earlier too; the first one is used.`],
      };
    seen.add(e.id);

    const problems: string[] = [];
    let price: PerMtok | null = null;
    let missing = false;
    if (!e.pricing) missing = true;
    else {
      const input = perTokenToMtok(e.pricing.prompt);
      const output = perTokenToMtok(e.pricing.completion);
      for (const [field, v] of [
        ['pricing.prompt', input],
        ['pricing.completion', output],
      ] as const) {
        if (v === 'bad') problems.push(`${field} is not a price (a number of dollars per token, 0 or more).`);
      }
      if (input === 'varies' || output === 'varies') missing = true;
      else if (input === 'missing' || output === 'missing') missing = true;
      else if (typeof input === 'number' && typeof output === 'number')
        price = { input_per_mtok: input, output_per_mtok: output };
    }
    const facts = {
      ...named,
      price,
      context_window: e.context_length ?? null,
      max_output: e.top_provider?.max_completion_tokens ?? null,
      capabilities: capabilitiesOf(e),
    };
    if (problems.length) return { ...facts, price: null, status: 'error', problems };
    if (existing.has(e.id))
      return {
        ...facts,
        status: 'added_already',
        problems: ['You have this model for this gateway already.'],
      };
    if (missing)
      return {
        ...facts,
        status: 'missing_price',
        problems: ['No price in your list. It can be added; its cost shows as unknown until it is checked.'],
      };
    return { ...facts, status: 'ready', problems: [] };
  });

  const counts = { ready: 0, missing_price: 0, error: 0, duplicate: 0, added_already: 0 };
  for (const e of entries) counts[e.status] += 1;
  return { fatal: null, entries, counts };
}

/** Entries that an import may add. */
export const addable = (s: ModelListEntryStatus): boolean => s === 'ready' || s === 'missing_price';

/* ---- PV5: every route to a model, priced ------------------------------------ */

/**
 * live: the gateway's /v1/models lists this name now. missing: it was asked and does not.
 * unchecked: no key, or not asked yet. Never a hand-kept list.
 */
export const RouteCheck = z.enum(['live', 'missing', 'unchecked']);
export type RouteCheck = z.infer<typeof RouteCheck>;

export const ModelRoute = z.object({
  /** The registry id that answers on this route. */
  model_id: z.string(),
  /** The provider or gateway it goes through ("anthropic", "openrouter", "hopscotch"). */
  via: z.string(),
  via_name: z.string(),
  /** A gateway resells other makers' models; a direct route is the maker's own API. */
  gateway: z.boolean(),
  /** The name this route calls the model by. */
  slug: z.string(),
  price: PerMtok.nullable(),
  origin: PriceOrigin,
  /** A fee added to each call, in percent: 0 on a gateway, whose fee is charged when credit is bought (see `gateways`). Null when not known. */
  fee_pct: z.number().min(0).max(100).nullable(),
  /** What a million tokens really cost on this route: the price with the fee on top. */
  effective: PerMtok.nullable(),
  check: RouteCheck,
  checked_at: z.string().nullable(),
  /** The signal layer marks this route as failing now; routing skips it. */
  failing: z.boolean(),
  /** No track record yet: routing sends it a small share to learn it (IL1). */
  new_route: z.boolean(),
  ready: z.boolean(),
});
export type ModelRoute = z.infer<typeof ModelRoute>;

export const RoutedModel = z.object({
  /** The one identity behind every route (MI1): "anthropic/claude-sonnet-4-5". */
  canonical: z.string(),
  name: z.string(),
  /** Cheapest effective price first; routes with no price last. */
  routes: z.array(ModelRoute),
  /** The route routing would take now. */
  chosen: z.string().nullable(),
  /** The route you pinned, when you did. */
  pinned: z.string().nullable(),
});
export type RoutedModel = z.infer<typeof RoutedModel>;

export const RouteTable = z.object({
  models: z.array(RoutedModel),
  /** Gateways and their fees as read for this table. */
  gateways: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      fee_pct: z.number().min(0).max(100).nullable(),
      fee_note: z.string(),
      /** False: the fee is from memory or a third party, not the gateway's own page. */
      fee_confirmed: z.boolean(),
      /** 'credits': charged when credit is bought, never per call. */
      fee_basis: z.enum(['credits', 'none']).default('none'),
      /** The rest of the fee terms, for a help mark. */
      fee_help: z.string().default(''),
      /** The day the figure was checked on the gateway's own page (ISO date). */
      fee_checked: z.string().nullable().default(null),
      has_key: z.boolean(),
      checked_at: z.string().nullable(),
    }),
  ),
  at: z.string(),
});
export type RouteTable = z.infer<typeof RouteTable>;

/** POST /models/routes/pin: pin a route for a canonical model, or null to let routing choose. */
export const PinRouteRequest = z
  .object({ canonical: z.string().min(1).max(200), model_id: z.string().min(1).max(200).nullable() })
  .strict();
export type PinRouteRequest = z.infer<typeof PinRouteRequest>;

/** The price with a gateway's fee on top. */
export function effectivePrice(price: PerMtok | null, feePct: number | null): PerMtok | null {
  if (!price) return null;
  const k = 1 + (feePct ?? 0) / 100;
  const r = (n: number) => Math.round(n * k * 1e6) / 1e6;
  return { input_per_mtok: r(price.input_per_mtok), output_per_mtok: r(price.output_per_mtok) };
}

/** One number to compare routes by: a typical turn reads three tokens for every one it writes. */
export const blendedPerMtok = (p: PerMtok): number => (3 * p.input_per_mtok + p.output_per_mtok) / 4;

/**
 * The order routing tries a model's routes in: the pinned route first when it can answer; then
 * ready routes that are not failing, cheapest effective price first, with routes whose price is
 * unknown or not trusted after every priced one; failing routes last (tried only when nothing
 * else answers). A route whose name the gateway no longer lists is never tried.
 */
export function rankRoutes(routes: readonly ModelRoute[], pinned: string | null = null): ModelRoute[] {
  const usable = routes.filter((r) => r.ready && r.check !== 'missing');
  const cost = (r: ModelRoute) =>
    r.effective && isTrustedOrigin(r.origin) ? blendedPerMtok(r.effective) : Number.POSITIVE_INFINITY;
  const sorted = [...usable].sort((a, b) => {
    if (a.failing !== b.failing) return a.failing ? 1 : -1;
    const d = cost(a) - cost(b);
    if (d !== 0 && Number.isFinite(d)) return d;
    if (!Number.isFinite(cost(a)) && Number.isFinite(cost(b))) return 1;
    if (Number.isFinite(cost(a)) && !Number.isFinite(cost(b))) return -1;
    // Same price: a direct route before a gateway, then by name, so the order never flickers.
    if (a.gateway !== b.gateway) return a.gateway ? 1 : -1;
    return a.model_id.localeCompare(b.model_id);
  });
  const pin = pinned ? sorted.find((r) => r.model_id === pinned && !r.failing) : undefined;
  return pin ? [pin, ...sorted.filter((r) => r !== pin)] : sorted;
}

/** Share of turns a route with no track record is given while it is learnt (IL1's exploring share). */
export const NEW_ROUTE_SHARE = 0.05;

/**
 * Which route takes this turn. Usually the first ranked; a new route that is ranked first anyway
 * just takes it, and one that is not gets `NEW_ROUTE_SHARE` of turns (by `roll`, 0 to 1) so it
 * earns a track record without carrying the work.
 */
export function pickRoute(
  routes: readonly ModelRoute[],
  pinned: string | null,
  roll: number,
): { route: ModelRoute | null; exploring: boolean } {
  const ranked = rankRoutes(routes, pinned);
  const first = ranked[0] ?? null;
  if (!first || pinned) return { route: first, exploring: false };
  const fresh = ranked.find((r) => r.new_route && !r.failing && r !== first);
  if (fresh && !first.new_route && roll < NEW_ROUTE_SHARE) return { route: fresh, exploring: true };
  return { route: first, exploring: false };
}

/**
 * Failover after a route goes down mid-run: the next in rank that is not the one that failed (nor
 * any tried before). `said` is true once a note has been shown this run, so the note is said once.
 */
export function nextRoute(
  routes: readonly ModelRoute[],
  pinned: string | null,
  tried: readonly string[],
  said: boolean,
): { route: ModelRoute | null; note: string | null } {
  const down = new Set(tried);
  const route = rankRoutes(routes, pinned).find((r) => !down.has(r.model_id)) ?? null;
  if (!route) return { route: null, note: null };
  const from = routes.find((r) => r.model_id === tried[tried.length - 1]);
  const note = said
    ? null
    : `${from?.via_name ?? 'That route'} stopped answering, so this goes on through ${route.via_name}${
        route.effective
          ? ` (${money(route.effective.input_per_mtok)} in, ${money(route.effective.output_per_mtok)} out per million tokens)`
          : ''
      }.`;
  return { route, note };
}

const money = (n: number) => `$${n < 1 ? n.toFixed(3).replace(/0+$/, '').replace(/\.$/, '') : n.toFixed(2)}`;
