/**
 * ------------------------------------------------------------------
 *  Title    |  Free catalogue: reading OpenRouter and models.dev
 *  Ref      |  FR1
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Turn OpenRouter's public model list and models.dev's
 *           |  api.json into the models they price at zero, in one
 *           |  small shape, without trusting either to be well formed.
 *  How      |  parse* are pure and tested on small fixtures shaped
 *           |  like the documented answers; the fetches go through
 *           |  the model watch's resilience getter (tracedFetch with
 *           |  retry). A list that is not an object, or that holds
 *           |  more than the bounds below, is refused whole.
 *  Note     |  models.dev is untrusted. Only ids, names, prices,
 *           |  windows and status are read: never its `env` or `npm`,
 *           |  and its `api` address only to learn whether it is on
 *           |  this computer (a local runtime is left to the local
 *           |  source). The address is not kept or called, so the file
 *           |  can never point Ancile at an endpoint that is then
 *           |  called with a key. The check
 *           |  sends this computer's address and the app's name to
 *           |  both services; Settings says so and can turn it off.
 * ------------------------------------------------------------------
 */

import { AncileError } from '@nvx/contracts';
import { type JsonGetter, listError, listFailed } from '../models/watch/listers';

export const OPENROUTER_URL = 'https://openrouter.ai/api/v1/models';
export const MODELS_DEV_URL = 'https://models.dev/api.json';

/** What a hostile or broken list may not exceed. */
export const MAX_PROVIDERS = 600;
export const MAX_MODELS = 40_000;
export const MAX_FREE = 2_000;

const rec = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);
const posInt = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.floor(v) : null;
const num = (v: unknown): number | null => {
  if (v === undefined || v === null || v === '') return null;
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : null;
};

/** A calendar day, `2026-12-15`, from a date or a date-time; null when it is not one. */
const day = (v: unknown): string | null => {
  const s = str(v);
  if (!s) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s);
  if (!m) return null;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toISOString().slice(0, 10) === `${m[1]}-${m[2]}-${m[3]}` ? `${m[1]}-${m[2]}-${m[3]}` : null;
};

// ---- OpenRouter ----------------------------------------------------------

export interface OpenRouterFree {
  /** OpenRouter's id: `meta-llama/llama-3.3-70b-instruct:free`. */
  id: string;
  name: string;
  /** The window of the variant served (the top provider's), else the model's. */
  context: number | null;
  /** The day the model is known to end, from its `expiration_date`. */
  ends: string | null;
  description: string | null;
}

export interface OpenRouterRead {
  free: OpenRouterFree[];
  /** `:free` ids that carry a price somewhere: the price wins over the name. */
  priced: string[];
  /** Every id the list holds, to tell "priced" from "not listed". */
  ids: Set<string>;
  /** Ids of models with a price, free or not. */
  pricedIds: Set<string>;
}

/**
 * A model is free when every price it states is zero (and it states a prompt and a completion price). A
 * negative price means "varies" (a router): never free. A `:free` id with any positive price is not free.
 */
export function parseOpenRouterFree(body: unknown): OpenRouterRead {
  const data = rec(body).data;
  if (!Array.isArray(data)) throw listFailed('openrouter.ai', 'the list is not in the documented shape');
  if (data.length > MAX_MODELS) throw listFailed('openrouter.ai', 'the list is larger than NVX Ancile reads');
  const out: OpenRouterRead = { free: [], priced: [], ids: new Set(), pricedIds: new Set() };
  for (const raw of data) {
    const m = rec(raw);
    const id = str(m.id);
    if (!id) continue;
    out.ids.add(id);
    const pricing = rec(m.pricing);
    const values = Object.values(pricing).map(num);
    const prompt = num(pricing.prompt);
    const completion = num(pricing.completion);
    const stated = values.filter((v): v is number => v !== null);
    const varies = stated.some((v) => v < 0);
    const positive = stated.some((v) => v > 0);
    if (varies) continue;
    if (positive) {
      out.pricedIds.add(id);
      if (id.endsWith(':free')) out.priced.push(id);
      continue;
    }
    if (prompt === null || completion === null) continue;
    if (out.free.length >= MAX_FREE) continue;
    const top = rec(m.top_provider);
    out.free.push({
      id,
      name: str(m.name) ?? id,
      context: posInt(top.context_length) ?? posInt(m.context_length),
      ends: day(m.expiration_date),
      description: str(m.description),
    });
  }
  return out;
}

// ---- models.dev ----------------------------------------------------------

export interface DevFree {
  /** models.dev's provider id: `zai`, `groq`. */
  registry: string;
  provider_name: string;
  /** The model's id under that provider. */
  model: string;
  name: string;
  context: number | null;
  /** models.dev marks it `deprecated`: a hint of an end, never a date. */
  deprecated: boolean;
  /** The provider's listed address is on this computer (LM Studio): only that fact is kept, never the address. */
  loopback: boolean;
}

/** An address on this computer: localhost, 127.x.x.x, ::1, 0.0.0.0. A name that merely starts like one is not. */
export function isLoopbackAddress(address: string | null): boolean {
  if (!address) return false;
  try {
    const host = new URL(address).hostname.toLowerCase();
    return (
      host === 'localhost' ||
      host === '::1' ||
      host === '[::1]' ||
      host === '0.0.0.0' ||
      /^127(\.\d{1,3}){3}$/.test(host)
    );
  } catch {
    return false;
  }
}

/**
 * models.dev has no free flag: a free model is one whose input and output cost are both zero. Cost
 * absent is not free. The file grows keys, so unknown ones are ignored.
 */
export function parseModelsDev(body: unknown): DevFree[] {
  if (!body || typeof body !== 'object' || Array.isArray(body))
    throw listFailed('models.dev', 'the file is not in the documented shape');
  const providers = Object.entries(body as Record<string, unknown>);
  if (providers.length > MAX_PROVIDERS)
    throw listFailed('models.dev', 'the file is larger than NVX Ancile reads');
  const out: DevFree[] = [];
  let seen = 0;
  for (const [key, rawProvider] of providers) {
    const p = rec(rawProvider);
    const registry = str(p.id) ?? key;
    const providerName = str(p.name) ?? registry;
    const loopback = isLoopbackAddress(str(p.api));
    for (const [mkey, rawModel] of Object.entries(rec(p.models))) {
      if (++seen > MAX_MODELS) throw listFailed('models.dev', 'the file is larger than NVX Ancile reads');
      const m = rec(rawModel);
      const cost = rec(m.cost);
      if (num(cost.input) !== 0 || num(cost.output) !== 0) continue;
      if (out.length >= MAX_FREE) continue;
      const model = str(m.id) ?? mkey;
      out.push({
        registry,
        provider_name: providerName,
        model,
        name: str(m.name) ?? model,
        context: posInt(rec(m.limit).context),
        deprecated: m.status === 'deprecated',
        loopback,
      });
    }
  }
  return out;
}

// ---- Fetching ------------------------------------------------------------

/** OpenRouter's public list, no key sent. Throws a documented AncileError. */
export async function readOpenRouter(get: JsonGetter, signal?: AbortSignal): Promise<OpenRouterRead> {
  let body: unknown;
  try {
    body = await get(OPENROUTER_URL, {}, signal);
  } catch (err) {
    throw listError(err, 'openrouter.ai');
  }
  return parseOpenRouterFree(body);
}

/** models.dev's api.json, no key sent. Throws a documented AncileError. */
export async function readModelsDev(get: JsonGetter, signal?: AbortSignal): Promise<DevFree[]> {
  let body: unknown;
  try {
    body = await get(MODELS_DEV_URL, {}, signal);
  } catch (err) {
    throw listError(err, 'models.dev');
  }
  return parseModelsDev(body);
}

export const isAncileError = (e: unknown): e is AncileError => e instanceof AncileError;
