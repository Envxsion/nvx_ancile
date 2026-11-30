/**
 * ------------------------------------------------------------------
 *  Title    |  Free catalogue: the safety rules
 *  Ref      |  FR1 · spec FR1 · omniroute-archify A5
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Pure rules that keep an offer out of use: a name that
 *           |  imitates another maker's model, a cloaked model with
 *           |  no named owner, an offer that only works inside another
 *           |  company's app, a private notebook reaching any cloud.
 *  How      |  Functions of plain values, so the catalogue and the
 *           |  tests ask the same question. Nothing here reads the
 *           |  network or the store.
 *  Note     |  A false quarantine costs one line in a list; a missed
 *           |  imitation can cost money or send a prompt to the wrong
 *           |  company, so the rules lean to quarantine.
 * ------------------------------------------------------------------
 */

import { FREE_MARK_WORDS, type FreeHere, type FreeOffer } from '@nvx/contracts';
import { APP_ONLY, type AppOnly } from './tiers';

/** Lowercase letters and digits only: "GLM-4.7-Flash" and "glm-4-7-flash" share a key. */
export const looseKey = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** The last path segment of a model id, loosely keyed. */
export const modelKey = (id: string): string =>
  looseKey(
    id
      .split('/')
      .pop()
      ?.replace(/:free$/, '') ?? id,
  );

export function appOnlyFor(registryProvider: string): AppOnly | undefined {
  return APP_ONLY.find((a) => a.match.test(registryProvider));
}

/**
 * A subscription whose per-token cost reads zero because the plan includes it (an Alibaba Token Plan, a Z.ai
 * Coding Plan, a Kimi Code Plan): a paid plan, not a free offer. Told by the provider's id or its name.
 */
const PLAN_ID = /(^|-)(token|coding|code)-plan(-|$)/i;
const PLAN_NAME = /\b(token plan|coding plan|code plan|for coding)\b/i;

export const isPaidPlanProvider = (registryId: string, providerName: string): boolean =>
  PLAN_ID.test(registryId) || PLAN_NAME.test(providerName);

interface ClosedFamily {
  maker: string;
  /** What the person reads: "Anthropic". */
  name: string;
  /** Matched against the model's id and its display name. */
  re: RegExp;
  /** Provider ids and id prefixes that really are this maker. */
  own: readonly string[];
}

/** Makers whose weights are not open: a copy of the name on another host is not their model. */
const CLOSED: readonly ClosedFamily[] = [
  { maker: 'anthropic', name: 'Anthropic', re: /(^|[^a-z0-9])claude([^a-z]|$)/i, own: ['anthropic'] },
  {
    maker: 'openai',
    name: 'OpenAI',
    // gpt-oss is OpenAI's open-weights family: hosts may serve it under that name.
    re: /(^|[^a-z0-9])(gpt-?[0-9]|chatgpt|o[134](-mini|-pro|-preview)?([^a-z0-9]|$))/i,
    own: ['openai'],
  },
  { maker: 'google', name: 'Google', re: /(^|[^a-z0-9])gemini([^a-z]|$)/i, own: ['google'] },
  { maker: 'xai', name: 'xAI', re: /(^|[^a-z0-9])grok([^a-z]|$)/i, own: ['xai', 'x-ai'] },
];

/** Hosts that legitimately serve a maker's closed models under the maker's name. */
const RESELLERS = new Set([
  'azure',
  'azure-openai',
  'azure-cognitive-services',
  'amazon-bedrock',
  'google-vertex',
  'google-vertex-anthropic',
  'github-models',
  'github-copilot',
  'vercel',
  'cloudflare-ai-gateway',
  'helicone',
  'requesty',
  'litellm',
]);

export interface Imitation {
  maker: string;
  maker_name: string;
}

/**
 * Does this model's name claim to be another maker's closed model? A namespaced id (`anthropic/claude-...`)
 * is honest when the namespace is the maker; an unnamespaced id is honest when the provider is the maker
 * or a known reseller.
 */
export function imitates(a: { provider: string; model: string; name: string }): Imitation | null {
  const namespace = a.model.includes('/') ? (a.model.split('/')[0] ?? '').toLowerCase() : null;
  const text = `${a.model} ${a.name}`;
  for (const f of CLOSED) {
    if (!f.re.test(text)) continue;
    if (namespace !== null) {
      if (f.own.includes(namespace)) continue;
    } else if (f.own.includes(a.provider.toLowerCase()) || RESELLERS.has(a.provider.toLowerCase())) continue;
    return { maker: f.maker, maker_name: f.name };
  }
  return null;
}

/** OpenRouter's own routers are not cloaked models. */
const OPENROUTER_ROUTERS = new Set(['openrouter/auto', 'openrouter/free', 'openrouter/bodybuilder']);

/**
 * A model with no named owner: one OpenRouter itself lists under its own name (a cloaked model the
 * community tests for a maker), or whose description says so.
 */
export function isStealth(a: { provider: string; model: string; description: string | null }): boolean {
  if (/\b(cloaked|stealth)\b/i.test(a.description ?? '')) return true;
  const id = a.model.toLowerCase();
  return a.provider === 'openrouter' && id.startsWith('openrouter/') && !OPENROUTER_ROUTERS.has(id);
}

/**
 * Whether an offer may be used from a place. Anything not usable is out everywhere. A private notebook
 * keeps to models on this computer: no stealth model, no cloud offer, free or not.
 */
export function usableFor(
  o: Pick<FreeOffer, 'kind' | 'status' | 'status_reason' | 'stealth' | 'marked'>,
  ctx: { private: boolean },
): FreeHere {
  if (o.status !== 'usable') return { ok: false, reason: o.status_reason };
  // FR1b: it stopped answering during a request; it waits for the next check (or its quota's end).
  if (o.marked) return { ok: false, reason: FREE_MARK_WORDS[o.marked.why] };
  if (ctx.private) {
    if (o.stealth)
      return { ok: false, reason: 'A model with no named owner is never used for a private notebook.' };
    if (o.kind !== 'local')
      return { ok: false, reason: 'A private notebook keeps to models on this computer.' };
  }
  return { ok: true, reason: null };
}
