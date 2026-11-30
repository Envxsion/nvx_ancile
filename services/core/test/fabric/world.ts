/**
 * A small world for the fabric tests: Claude through Claude Code (plan and the included-credit twins),
 * an Anthropic key, OpenRouter, an Ollama model on this computer, a GPU node, and an engine card.
 * Offline only: nothing reaches a provider, Claude Code or an engine.
 */
import type {
  ClaudeCodePlanLimits,
  CreditStatus,
  EngineCard,
  ModelBilling,
  ModelConfig,
  PaymentOrder,
} from '@nvx/contracts';
import { syncClaudeCodeModels } from '../../src/engines/mode-a';
import type { Budget } from '../../src/fabric/budget';
import { Fabric, type FabricDeps } from '../../src/fabric/fabric';
import type { PlanInputs } from '../../src/fabric/sources';
import { MemorySpend } from '../../src/fabric/spend';
import { ModelRegistry } from '../../src/gateway/registry';
import { MemorySecretStore, SecretBox } from '../../src/secrets';
import { MemorySettings } from '../../src/settings';
import { testOwnerAction } from '../support/ownerAction';

export const NOW = Date.parse('2026-11-07T03:00:00Z');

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

export const sonnetKey = mk('anthropic', 'claude-sonnet-5-5', {
  family: 'anthropic',
  display_name: 'Claude Sonnet 5.5',
});
export const haikuKey = mk('anthropic', 'claude-haiku-5-5', {
  family: 'anthropic',
  display_name: 'Claude Haiku 5.5',
  price: { input_per_mtok: 1, output_per_mtok: 5 },
});
export const gpt = mk('openai', 'gpt-5.5', {
  family: 'openai',
  display_name: 'GPT-5.5',
  price: { input_per_mtok: 2, output_per_mtok: 10 },
});
export const orSonnet = mk('openrouter', 'anthropic/claude-sonnet-5.5', {
  family: 'anthropic',
  display_name: 'Claude Sonnet 5.5 (OpenRouter)',
});
export const llama = mk('ollama', 'llama3.3:70b', {
  family: 'llama',
  display_name: 'Llama 3.3 70B',
  price: { input_per_mtok: 0, output_per_mtok: 0 },
});
export const nodeQwen: ModelConfig = {
  ...mk('node', 'qwen3-72b', { family: 'qwen', display_name: 'Qwen3 72B (node)' }),
  id: 'node/qwen3-72b',
  via: 'controller',
  runs_on: 'rented',
  price: { input_per_mtok: 0, output_per_mtok: 0 },
};

export const deepseekCard: EngineCard = {
  id: 'deepseek',
  name: 'DeepSeek Harness',
  maker: 'DeepSeek',
  transport: 'acp',
  version_pin: '0.2.2-rc.1',
  installed: true,
  installed_version: '0.2.2-rc.1',
  requires_node: null,
  install: { method: 'npm', command: 'npm install', package: '@deepseek-ai/dsh', integrity: null } as never,
  sign_in: 'signed_in',
  terms: { verdict: 'conditions', words: null, source_url: null, accepted: false },
  capabilities: {} as never,
  state: 'ready',
  reason: null,
  model_id: 'acp/deepseek',
};

export const planLimits = (windows: ClaudeCodePlanLimits['windows'], plan = 'max'): ClaudeCodePlanLimits => ({
  available: true,
  plan,
  windows,
  updated_at: new Date(NOW - 60_000).toISOString(),
  source: 'usage',
  can_refresh: true,
});

export const win = (
  id: 'five_hour' | 'seven_day',
  percent: number | null,
  resetsInH: number,
  status: 'allowed' | 'allowed_warning' | 'rejected' | null = null,
) => ({
  id,
  kind: id === 'five_hour' ? ('session' as const) : ('week' as const),
  label: null,
  percent,
  resets_at: new Date(NOW + resetsInH * 3_600_000).toISOString(),
  status,
  updated_at: new Date(NOW - 60_000).toISOString(),
});

export const creditStatus = (used: number, exhausted = false): CreditStatus => ({
  enabled: true,
  monthly_usd: 200,
  spent_usd: used * 200,
  left_usd: Math.max(0, 200 - used * 200),
  used,
  cycle_start: '2026-11-01T00:00:00.000Z',
  cycle_ends: '2026-12-01T00:00:00.000Z',
  days_left: 24,
  exhausted,
  counted_by_ancile: true,
  tz: 'UTC',
});

export interface WorldOptions {
  chain?: string[];
  limits?: ClaudeCodePlanLimits | null;
  credit?: CreditStatus | null;
  orders?: PaymentOrder[];
  now?: () => number;
  engines?: boolean;
  allowance?: boolean;
  /** PV2a: engine cards of your own (they replace DeepSeek's), and the plans the fabric reads. */
  engineList?: { card: EngineCard; billing: ModelBilling }[];
  plans?: PlanInputs;
  publishPlan?: FabricDeps['publishPlan'];
  /** BG1: spend caps, and the free allowance's figures (used and the margin it moves on at). */
  budget?: Budget;
  allowanceFigure?: { used: number; ceiling?: number; source?: string };
}

export async function world(o: WorldOptions = {}) {
  const secrets = new MemorySecretStore(new SecretBox(Buffer.alloc(32, 7).toString('base64')));
  await secrets.set('ANTHROPIC_API_KEY', 'sk-ant-api03-TESTTESTTESTTEST', testOwnerAction());
  await secrets.set('OPENAI_API_KEY', 'sk-proj-TESTTESTTESTTESTTEST', testOwnerAction());
  await secrets.set('OPENROUTER_API_KEY', 'sk-or-v1-TESTTESTTESTTESTTEST', testOwnerAction());
  const settings = new MemorySettings();
  if (o.orders) await settings.set('fabric.orders', o.orders);
  const registry = new ModelRegistry({
    models: [sonnetKey, haikuKey, gpt, orSonnet, llama],
    taskClasses: {
      'chat.default': o.chain ?? ['claude-code/sonnet', 'anthropic/claude-sonnet-5-5', 'openai/gpt-5.5'],
      utility: ['claude-code/haiku', 'ollama/llama3.3:70b'],
    },
    secrets,
    settings,
    offline: false,
  });
  // Every keyed model is listed (not only the starter three), so the fabric sees them.
  await settings.set(
    'models.shown',
    Object.fromEntries([sonnetKey, haikuKey, gpt, orSonnet].map((m) => [m.id, true])),
  );
  await registry.refresh();
  registry.setNodeModels([nodeQwen]);
  syncClaudeCodeModels(registry, {
    installed: true,
    version_ok: true,
    verification: { state: 'verified', error: null },
    signed_in: true,
    auth_method: 'claude.ai',
    plan: 'Max',
  } as never);
  const credit = o.credit === undefined ? creditStatus(0.1) : o.credit;
  registry.setCredit({ enabled: !!credit?.enabled, exhausted: !!credit?.exhausted, first: false });
  const spend = new MemorySpend();
  const now = o.now ?? (() => NOW);
  const fabric = new Fabric({
    registry,
    settings,
    spend,
    claudeLimits: async () =>
      o.limits === undefined ? planLimits([win('five_hour', 20, 3), win('seven_day', 40, 72)]) : o.limits,
    credit: async () => credit,
    engines: async () =>
      o.engineList ??
      (o.engines ? [{ card: deepseekCard, billing: { kind: 'key', payer: 'deepseek' } }] : []),
    ...(o.plans && { plans: o.plans }),
    ...(o.publishPlan && { publishPlan: o.publishPlan }),
    ...(o.budget && { budget: o.budget }),
    allowances: async () =>
      o.allowance
        ? [
            {
              id: 'cloudflare_neurons',
              source: o.allowanceFigure?.source ?? 'key.cloudflare',
              label: 'Cloudflare Workers AI',
              unit: 'neurons',
              used: o.allowanceFigure?.used ?? 9_000,
              limit: 10_000,
              resets_at: '2026-11-08T00:00:00.000Z',
              ...(o.allowanceFigure?.ceiling !== undefined && { ceiling: o.allowanceFigure.ceiling }),
            },
          ]
        : [],
    now,
    tz: () => 'UTC',
  });
  registry.setSourcePolicy(fabric);
  await fabric.refresh(true);
  return { registry, fabric, settings, spend, secrets };
}

export const ids = (ms: readonly ModelConfig[]) => ms.map((m) => m.id);

/** The Claude order most tests use: plan, then included credit, then the key, then OpenRouter. */
export const claudeOrder = (
  over: Partial<PaymentOrder> & { limits?: Record<string, PaymentOrder['entries'][number]['limit']> } = {},
): PaymentOrder => ({
  family: 'anthropic',
  entries: ['claude.plan', 'claude.credit', 'key.anthropic', 'openrouter'].map((source) => ({
    source,
    limit: over.limits?.[source] ?? { kind: 'none' },
    on: true,
  })),
  when_all_out: over.when_all_out ?? 'cheaper',
});
