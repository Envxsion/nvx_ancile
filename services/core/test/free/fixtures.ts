/**
 * ------------------------------------------------------------------
 *  Title    |  FR1 fixtures: recorded by hand, never fetched
 *  Ref      |  FR1 · spec FR1
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Answers shaped like the public documents describe
 *           |  (OpenRouter's model list, models.dev's api.json), small
 *           |  enough to read, with the cases the rules care about: a
 *           |  free model, a model with an end date, a `:free` id that
 *           |  is not free, a stealth model, a name that imitates
 *           |  another maker, an offer that only works in OpenCode's
 *           |  app, a model only the registry calls free.
 *  Note     |  Tests never touch the network. Nothing here was fetched.
 * ------------------------------------------------------------------
 */

const zero = {
  prompt: '0',
  completion: '0',
  request: '0',
  image: '0',
  web_search: '0',
  internal_reasoning: '0',
};

const orModel = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  canonical_slug: id,
  name: id,
  created: 1_760_000_000,
  description: 'A model.',
  context_length: 65_536,
  architecture: { input_modalities: ['text'], output_modalities: ['text'], tokenizer: 'Other' },
  pricing: zero,
  top_provider: { context_length: 65_536, max_completion_tokens: null, is_moderated: false },
  per_request_limits: null,
  supported_parameters: ['tools', 'temperature'],
  expiration_date: null,
  ...over,
});

/** OpenRouter's public list, as its docs show it. */
export const openRouterList = () => ({
  data: [
    orModel('meta-llama/llama-3.3-70b-instruct:free', {
      name: 'Meta: Llama 3.3 70B Instruct (free)',
      context_length: 131_072,
      top_provider: { context_length: 65_536, max_completion_tokens: 8_192, is_moderated: false },
    }),
    orModel('qwen/qwen3-coder:free', { name: 'Qwen: Qwen3 Coder (free)', expiration_date: '2026-12-15' }),
    // A paid model: never an offer.
    orModel('anthropic/claude-sonnet-5', {
      name: 'Anthropic: Claude Sonnet 5',
      pricing: { prompt: '0.000003', completion: '0.000015' },
    }),
    // The id says free, one price says otherwise: the price wins.
    orModel('acme/odd-model:free', { pricing: { ...zero, completion: '0.000001' } }),
    // A router: its price is "varies" (negative), never free.
    orModel('openrouter/auto', { name: 'Auto Router', pricing: { prompt: '-1', completion: '-1' } }),
    // A cloaked model: no named owner.
    orModel('openrouter/horizon-beta', {
      name: 'Horizon Beta',
      description: 'This is a cloaked model provided to the community to gather feedback.',
    }),
    // A name that looks like another maker's model, from someone else.
    orModel('shady/claude-sonnet-5-free:free', { name: 'Claude Sonnet 5 (free)' }),
  ],
});

const devModel = (id: string, name: string, over: Record<string, unknown> = {}) => ({
  id,
  name,
  family: 'x',
  attachment: false,
  reasoning: false,
  tool_call: true,
  temperature: true,
  release_date: '2026-01-01',
  last_updated: '2026-06-01',
  modalities: { input: ['text'], output: ['text'] },
  open_weights: true,
  cost: { input: 0, output: 0 },
  limit: { context: 65_536, output: 8_192 },
  ...over,
});

const devProvider = (id: string, name: string, models: Record<string, unknown>) => ({
  id,
  name,
  env: [`${id.toUpperCase()}_API_KEY`],
  npm: '@ai-sdk/openai-compatible',
  api: `https://api.${id}.example/v1`,
  doc: `https://docs.${id}.example`,
  models,
});

/** models.dev's api.json, as its research note describes it. */
export const modelsDevApi = () => ({
  openrouter: devProvider('openrouter', 'OpenRouter', {
    'meta-llama/llama-3.3-70b-instruct:free': devModel(
      'meta-llama/llama-3.3-70b-instruct:free',
      'Llama 3.3 70B Instruct (free)',
      { limit: { context: 131_072, output: 8_192 } },
    ),
    // Listed here, not in OpenRouter's own list any more: OpenRouter's answer wins.
    'old/retired-model:free': devModel('old/retired-model:free', 'Retired (free)'),
    // OpenRouter's own list prices it: the provider's answer wins.
    'acme/odd-model:free': devModel('acme/odd-model:free', 'Odd (free)'),
  }),
  zai: devProvider('zai', 'Z.ai', {
    'glm-4.7-flash': devModel('glm-4.7-flash', 'GLM-4.7-Flash'),
    'glm-5.3': devModel('glm-5.3', 'GLM-5.3', { cost: { input: 1.2, output: 4 } }),
  }),
  opencode: devProvider('opencode', 'OpenCode Zen', {
    'big-pickle': devModel('big-pickle', 'Big Pickle'),
  }),
  aihubmix: devProvider('aihubmix', 'AiHubMix', {
    'coding-glm-5.1-free': devModel('coding-glm-5.1-free', 'Coding GLM 5.1 (free)'),
  }),
  groq: devProvider('groq', 'Groq', {
    // The registry says free; Groq's own list (the watch) prices it.
    'llama-3.1-8b-instant': devModel('llama-3.1-8b-instant', 'Llama 3.1 8B Instant'),
  }),
  acme: devProvider('acme', 'Acme AI', {
    'claude-sonnet-5': devModel('claude-sonnet-5', 'Claude Sonnet 5'),
  }),
});

/**
 * Provider entries of the kind the live file holds beside real free offers (read on 22 Nov): a paid plan whose
 * per-token cost is zero because it is included, GitLab Duo (api null), and local runtimes on a loopback
 * address. Ids, names and the shape of `api` are as the live file has them; the plan providers' own addresses
 * are placeholders (they are never read), and so are the model names.
 */
export const modelsDevResellers = () => ({
  'alibaba-token-plan': devProvider('alibaba-token-plan', 'Alibaba Token Plan', {
    'qwen3-max': devModel('qwen3-max', 'Qwen3 Max'),
  }),
  'zai-coding-plan': devProvider('zai-coding-plan', 'Z.AI Coding Plan', {
    'glm-5.3': devModel('glm-5.3', 'GLM-5.3'),
  }),
  'kimi-code-plan-global': devProvider('kimi-code-plan-global', 'Kimi Code Plan (Global)', {
    'kimi-k3': devModel('kimi-k3', 'Kimi K3'),
  }),
  'xiaomi-token-plan-sgp': devProvider('xiaomi-token-plan-sgp', 'Xiaomi Token Plan (Singapore)', {
    mimo: devModel('mimo', 'MiMo'),
  }),
  // A plan whose id does not say so, and whose name does.
  'some-coder': devProvider('some-coder', 'Some Coder For Coding', {
    'coder-1': devModel('coder-1', 'Coder 1'),
  }),
  gitlab: {
    id: 'gitlab',
    name: 'GitLab Duo',
    env: ['GITLAB_TOKEN'],
    npm: 'gitlab-ai-provider',
    models: { 'duo-chat-sonnet': devModel('duo-chat-sonnet', 'Duo Chat Sonnet') },
  },
  lmstudio: {
    ...devProvider('lmstudio', 'LM Studio', { 'qwen3-8b': devModel('qwen3-8b', 'Qwen3 8B') }),
    api: 'http://127.0.0.1:1234/v1',
  },
  'atomic-chat': {
    ...devProvider('atomic-chat', 'Atomic Chat', { 'llama-3': devModel('llama-3', 'Llama 3') }),
    api: 'http://127.0.0.1:1337/v1',
  },
  // An address that only starts like a loopback one is not one.
  'localhost-cloud': {
    ...devProvider('localhost-cloud', 'Localhost Cloud', { 'free-1': devModel('free-1', 'Free 1') }),
    api: 'https://localhost.example.com/v1',
  },
});

/** A row of the model watch (the provider's own list). Only what the catalogue reads. */
export const watchRow = (
  provider: string,
  providerModel: string,
  price: { input_per_mtok: number; output_per_mtok: number } | null,
  over: Record<string, unknown> = {},
) => ({
  id: `${provider}/${providerModel}`,
  provider,
  provider_model: providerModel,
  display_name: providerModel,
  price,
  price_source: price ? ('provider' as const) : null,
  lifecycle: 'active' as const,
  ...over,
});
