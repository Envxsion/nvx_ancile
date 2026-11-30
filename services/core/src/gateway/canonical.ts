/**
 * ------------------------------------------------------------------
 *  Title    |  One model, many routes
 *  Ref      |  roadmap PV5, MI1 · docs/models.md (Every route priced)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Say which registry models are the same model reached
 *           |  three ways ("Sonnet direct", "via OpenRouter", "via
 *           |  Hopscotch"), so they can be priced side by side.
 *  How      |  canonicalOf() gives a model its canonical id, "maker/model"
 *           |  in lower case, from rules and a small table, never from
 *           |  a guess: a gateway that names models maker-first
 *           |  (OpenRouter) is read as it is; a first-party provider's
 *           |  own API gets its maker's prefix; a gateway that names the
 *           |  serving provider first (Hopscotch) is mapped only through
 *           |  ALIASES. Anything else stays its own model.
 *  Note     |  The only rewrite is that a dot between digits reads as a
 *           |  dash ("sonnet-4.5" and "sonnet-4-5"), applied to both
 *           |  sides. A ":free" suffix is the same model at another
 *           |  price, so it is dropped. TODO(phase-5): let the person
 *           |  map a name by hand when two routes differ in slug.
 * ------------------------------------------------------------------
 */

import type { ModelConfig } from '@nvx/contracts';
import { knownProfile } from './profiles';

/** A first-party provider's id to the maker prefix OpenRouter and other gateways use for it. */
const MAKER_PREFIX: Record<string, string> = {
  moonshot: 'moonshotai',
  xai: 'x-ai',
  zai: 'z-ai',
  mistral: 'mistralai',
};

/**
 * `<gateway id>:<slug the gateway uses>` to the canonical id, for gateways whose names cannot be read
 * as maker/model. Each row is a name the gateway's docs show; add a row only from a listing you read.
 */
export const ALIASES: Readonly<Record<string, string>> = {
  'hopscotch:groq/gpt-oss-120b': 'openai/gpt-oss-120b',
};

/** Lower case, a dot between digits as a dash, a ":free" suffix dropped. */
export const normaliseSlug = (s: string): string =>
  s
    .trim()
    .toLowerCase()
    .replace(/:free$/, '')
    .replace(/(\d)\.(?=\d)/g, '$1-');

/** The canonical id of a model, or null when it has none (a local model, a fake). */
export function canonicalOf(
  m: Pick<ModelConfig, 'provider' | 'provider_model' | 'sends_prompts'>,
): string | null {
  if (m.provider === 'fake' || m.provider === 'ollama' || m.provider.startsWith('node')) return null;
  const alias = ALIASES[`${m.provider}:${m.provider_model.toLowerCase()}`];
  if (alias) return alias;
  const profile = knownProfile(m.provider);
  const slug = normaliseSlug(m.provider_model);
  if (profile?.gateway) {
    if (profile.gateway.names === 'maker') return slug.includes('/') ? slug : `${profile.id}:${slug}`;
    // Serving provider first and no alias: not the same model as any other until a row says so.
    return `${profile.id}:${slug}`;
  }
  if (profile) return `${MAKER_PREFIX[profile.id] ?? profile.id}/${slug.replace(/^[^/]+\//, '')}`;
  // An endpoint you added: an OpenRouter-style list names maker/model, so read it that way.
  return slug.includes('/') ? slug : `${m.provider}:${slug}`;
}
