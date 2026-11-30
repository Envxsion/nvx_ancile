/**
 * ------------------------------------------------------------------
 *  Title    |  FR1b test world: routing with the free catalogue
 *  Ref      |  FR1b · spec FR1b
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The real registry, the real fabric and the real free
 *           |  catalogue (fed by hand-recorded answers), joined the way
 *           |  wiring/fr1b.ts joins them, so a test asks routing the
 *           |  way a turn does: registry.route().
 *  Note     |  Offline: no key is real, no model is called.
 * ------------------------------------------------------------------
 */
import type { ModelConfig } from '@nvx/contracts';
import { isLocalModel } from '../../src/engines/local';
import { Fabric } from '../../src/fabric/fabric';
import { MemorySpend } from '../../src/fabric/spend';
import { ModelRegistry } from '../../src/gateway/registry';
import { MemorySecretStore, SecretBox } from '../../src/secrets';
import { freeRouting } from '../../src/wiring/fr1b';
import { testOwnerAction } from '../support/ownerAction';
import { type FreeWorld, freeWorld } from './world';

const zero = { input_per_mtok: 0, output_per_mtok: 0 };

export const mk = (
  provider: string,
  provider_model: string,
  extra: Partial<ModelConfig> = {},
): ModelConfig => ({
  id: `${provider}/${provider_model}`,
  provider,
  provider_model,
  display_name: provider_model,
  via: 'direct',
  family: provider,
  context_window: 200_000,
  max_output: 8_000,
  capabilities: ['tools'],
  price: { input_per_mtok: 3, output_per_mtok: 15 },
  enabled: true,
  ...extra,
});

/** The free variants a person added to the registry: priced zero, on OpenRouter. */
export const LLAMA = mk('openrouter', 'meta-llama/llama-3.3-70b-instruct:free', {
  family: 'llama',
  display_name: 'Llama 3.3 70B (free)',
  price: zero,
});
export const QWEN = mk('openrouter', 'qwen/qwen3-coder:free', {
  family: 'qwen',
  display_name: 'Qwen3 Coder (free)',
  price: zero,
});
export const HORIZON = mk('openrouter', 'openrouter/horizon-beta', {
  family: 'horizon',
  display_name: 'Horizon Beta',
  price: zero,
});
export const SHADY = mk('openrouter', 'shady/claude-sonnet-5-free:free', {
  family: 'shady',
  display_name: 'Claude Sonnet 5 (free, shady)',
  price: zero,
});
/** An id that says free that no check has ever listed. */
export const UNLISTED = mk('openrouter', 'nobody/never-listed:free', {
  family: 'nobody',
  display_name: 'Never listed (free)',
  price: zero,
});
export const SONNET = mk('anthropic', 'claude-sonnet-5-5', {
  family: 'anthropic',
  display_name: 'Claude Sonnet 5.5',
});
export const GPT = mk('openai', 'gpt-5.5', {
  family: 'openai',
  display_name: 'GPT-5.5',
  price: { input_per_mtok: 2, output_per_mtok: 10 },
});
/** On this computer. */
export const OLLAMA = mk('ollama', 'llama3.2', {
  id: 'ollama/llama3.2',
  family: 'llama',
  display_name: 'Llama 3.2 (this computer)',
  price: zero,
  context_window: 131_072,
});

export interface RoutingWorld {
  free: FreeWorld;
  registry: ModelRegistry;
  fabric: Fabric;
  source: ReturnType<typeof freeRouting>['source'];
  routing: ReturnType<typeof freeRouting>;
  /** The chain a turn gets, as ids. */
  chain: (taskClass?: string, opts?: Parameters<ModelRegistry['route']>[2]) => string[];
}

export async function routingWorld(
  o: {
    chain?: string[];
    models?: ModelConfig[];
    /** Run the daily check first (default true). */
    checked?: boolean;
  } = {},
): Promise<RoutingWorld> {
  const free = await freeWorld();
  if (o.checked !== false) await free.check();
  const secrets = new MemorySecretStore(new SecretBox(Buffer.alloc(32, 7).toString('base64')));
  await secrets.set('ANTHROPIC_API_KEY', 'sk-ant-api03-TESTTESTTESTTEST', testOwnerAction());
  await secrets.set('OPENAI_API_KEY', 'sk-proj-TESTTESTTESTTESTTEST', testOwnerAction());
  await secrets.set('OPENROUTER_API_KEY', 'sk-or-v1-TESTTESTTESTTESTTEST', testOwnerAction());
  const models = o.models ?? [LLAMA, QWEN, HORIZON, SHADY, SONNET, GPT, OLLAMA];
  const registry = new ModelRegistry({
    models,
    taskClasses: {
      'chat.default': o.chain ?? models.map((m) => m.id),
      utility: ['ollama/llama3.2'],
    },
    secrets,
    settings: free.settings,
    offline: false,
  });
  await free.settings.set('models.shown', Object.fromEntries(models.map((m) => [m.id, true])));
  await registry.refresh();
  const routing = freeRouting({
    catalogue: free.catalogue,
    settings: free.settings,
    isLocal: isLocalModel,
    now: free.clock.now,
  });
  const fabric = new Fabric({
    registry,
    settings: free.settings,
    spend: new MemorySpend(),
    free: routing.source,
    now: free.clock.now,
    tz: () => 'UTC',
  });
  registry.setSourcePolicy(fabric);
  await fabric.refresh(true);
  return {
    free,
    registry,
    fabric,
    source: routing.source,
    routing,
    chain: (taskClass = 'chat.default', opts = {}) =>
      registry.route(taskClass, null, opts).chain.map((m) => m.id),
  };
}
