/**
 * ------------------------------------------------------------------
 *  Title    |  Fabric identity: which source, family and class a model is
 *  Ref      |  roadmap FB1, PS1 · docs/models.md (Payment sources)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Model ids already carry how they are paid for
 *           |  (claude-code/opus is the plan, claude-code/opus@credit
 *           |  the included credit, anthropic/claude-opus-5-5 the key).
 *           |  This reads, without changing any stored id, the payment
 *           |  source a model answers on, its family, and its equal-
 *           |  quality class, so an order can swap one source for
 *           |  another without changing what answers.
 *  How      |  The source follows the model's billing (gateway/
 *           |  billing.ts), except that GPU nodes and offline models
 *           |  are their own sources. The family is the canonical one
 *           |  (tiers.ts: claude reads as anthropic). The class is the
 *           |  family plus the Claude line (Opus, Sonnet, Haiku) where
 *           |  there is one, else the route-independent canonical id
 *           |  (canonical.ts), else the id itself.
 *  Note     |  One id with many sources is MO1's change; keeping ids
 *           |  means nothing a thread, flow, scope or receipt stored
 *           |  can orphan.
 * ------------------------------------------------------------------
 */

import { type ModelBilling, type ModelConfig, type RunsOn, sourceOfBilling } from '@nvx/contracts';
import { isLocalEndpoint, isLocalModel, ollamaEndpoint } from '../engines/local';
import { canonicalOf } from '../gateway/canonical';
import { claudeLineOf } from '../gateway/credit-routing';
import { canonicalFamily } from '../gateway/tiers';

/** The source id for GPU nodes (rented or on your network), offline test models and your own machines. */
export const NODE_SOURCE = 'node';
export const LOCAL_SOURCE = 'local';
export const OFFLINE_SOURCE = 'offline';

const isNode = (m: Pick<ModelConfig, 'provider' | 'via'>) => m.via === 'controller' || m.provider === 'node';

/** The payment source a model answers on, given how it bills now. */
export function sourceIdOf(m: ModelConfig, billing: ModelBilling): string {
  if (m.provider === 'fake') return OFFLINE_SOURCE;
  if (isNode(m)) return NODE_SOURCE;
  return sourceOfBilling(billing);
}

/** The canonical family, lower case: anthropic, openai, google, zai… */
export function familyOf(m: Pick<ModelConfig, 'family' | 'provider'>): string {
  const f = canonicalFamily(m.family) ?? m.provider;
  const low = f.toLowerCase();
  // Z.ai's GLM models carry the line's name as their family in some lists.
  return low === 'glm' || low === 'zhipu' ? 'zai' : low;
}

/** Models of one class are the same quality on different bills: the order may swap them. */
export function classOf(m: ModelConfig): string {
  const fam = familyOf(m);
  const line = fam === 'anthropic' ? claudeLineOf(m) : null;
  if (line) return `${fam}:${line}`;
  const canon = canonicalOf(m);
  return `${fam}:${canon ?? m.id}`;
}

/** Where a source's prompts go. Private notebooks use only this computer and your network. */
export function runsOnOf(m: ModelConfig): RunsOn {
  if (m.runs_on === 'rented') return 'rented';
  if (isNode(m)) return 'your_network';
  if (m.provider === 'fake') return 'this_computer';
  if (!isLocalModel(m)) return 'cloud';
  const url = m.base_url ?? (m.provider === 'ollama' ? ollamaEndpoint() : null);
  if (!url) return 'this_computer';
  try {
    const host = new URL(url).hostname;
    return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]'
      ? 'this_computer'
      : isLocalEndpoint(url)
        ? 'your_network'
        : 'cloud';
  } catch {
    return 'your_network';
  }
}

/** Engines over ACP pay for one family each, as their maker sells it (PS1's list). */
export const ENGINE_FAMILY: Readonly<Record<string, string>> = {
  claude: 'anthropic',
  codex: 'openai',
  copilot: 'github',
  cursor: 'cursor',
  gemini: 'google',
  'gemini-cli': 'google',
  glm: 'zai',
  zai: 'zai',
  kimi: 'moonshot',
  minimax: 'minimax',
  qwen: 'qwen',
  deepseek: 'deepseek',
};

/** A provider as people read it, for a key's name. */
const PROVIDER_NAMES: Readonly<Record<string, string>> = {
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  google: 'Google',
  openrouter: 'OpenRouter',
  deepseek: 'DeepSeek',
  mistral: 'Mistral',
  groq: 'Groq',
  cerebras: 'Cerebras',
  cloudflare: 'Cloudflare',
  xai: 'xAI',
  moonshot: 'Moonshot',
  zai: 'Z.ai',
  hopscotch: 'Hopscotch',
  together: 'Together',
  fireworks: 'Fireworks',
  bedrock: 'Amazon Bedrock',
  vertex: 'Google Vertex',
  foundry: 'Azure AI Foundry',
};

export const providerName = (p: string): string =>
  PROVIDER_NAMES[p] ?? (p ? p.charAt(0).toUpperCase() + p.slice(1) : 'Unknown');
