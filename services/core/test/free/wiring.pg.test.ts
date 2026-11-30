/**
 * FR1: the wiring main.ts calls (wiring/fr1.ts), against a real Postgres. The model watch and the free catalogue
 * are built the way the app builds them; one tick of the watch's scheduler makes the check; what is on this
 * computer and which plans are ready come from the registry and the fabric as they stand; and the provider's own
 * list (the watch's rows) decides over the registry.
 */
import type { FabricSource, ModelConfig } from '@nvx/contracts';
import postgres, { type Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { ModelRegistry } from '../../src/gateway/registry';
import { OPENROUTER_PUBLIC_URL } from '../../src/models/watch/listers';
import type { StoredModel } from '../../src/models/watch/store';
import { MemorySecretStore, SecretBox } from '../../src/secrets';
import { MemorySettings } from '../../src/settings';
import { watchWithFreeCatalogue } from '../../src/wiring/fr1';
import { modelsDevApi, openRouterList } from './fixtures';

const base = inject('pgUrl');

const model = (id: string, provider: string, over: Partial<ModelConfig> = {}): ModelConfig => ({
  id,
  provider,
  provider_model: id.split('/').pop() as string,
  display_name: id,
  via: 'direct',
  family: provider,
  context_window: 32_000,
  max_output: 4_000,
  capabilities: ['tools'],
  price: { input_per_mtok: 1, output_per_mtok: 2 },
  enabled: true,
  ...over,
});

const planSource = (over: Partial<FabricSource>): FabricSource =>
  ({
    id: 'claude.plan',
    kind: 'plan',
    name: 'Claude subscription',
    families: ['anthropic'],
    billing_class: 'subscription',
    overage: 'hard_stop',
    runs_on: 'cloud',
    concurrency: null,
    use: 'interactive',
    health: 'ready',
    reason: null,
    quotas: [],
    models: [],
    ready_models: 0,
    payer: 'Claude',
    terms: null,
    ...over,
  }) as FabricSource;

describe.skipIf(!base)('the watch and the free catalogue, wired as the app wires them (postgres)', () => {
  let sql: Sql;
  beforeAll(() => {
    sql = postgres(base as string, { max: 2, onnotice: () => {} });
  });
  afterAll(async () => {
    await sql.end({ timeout: 5 });
  });

  it('one tick of the watch makes the check, from the local models and plans the app has', async () => {
    await sql`delete from core.free_offers`;
    await sql`delete from core.model_watch`;
    const settings = new MemorySettings();
    const secrets = new MemorySecretStore(new SecretBox(Buffer.alloc(32, 7).toString('base64')));
    const registry = new ModelRegistry({
      models: [
        model('local/llama3', 'local', { price: { input_per_mtok: 0, output_per_mtok: 0 } }),
        model('offline/test', 'fake', { price: { input_per_mtok: 0, output_per_mtok: 0 } }),
        model('openai/gpt', 'openai', { secret: 'OPENAI_API_KEY' }),
      ],
      taskClasses: { 'chat.default': ['local/llama3'] },
      secrets,
      settings,
      offline: false,
    });
    await registry.refresh();
    // The provider's own list prices a model the registry calls free.
    const row = {
      id: 'groq/llama-3.1-8b-instant',
      provider: 'groq',
      provider_model: 'llama-3.1-8b-instant',
      display_name: 'Llama 3.1 8B',
      line_id: null,
      version: null,
      preview: false,
      context_window: 131_072,
      max_output: null,
      capabilities: [],
      other_abilities: [],
      price: { input_per_mtok: 0.05, output_per_mtok: 0.08 },
      price_source: 'provider',
      price_checked_at: '2026-11-22',
      lifecycle: 'active',
      retires_at: null,
      first_seen: '2026-11-01T00:00:00.000Z',
      last_seen: '2026-11-22T00:00:00.000Z',
      in_catalogue: false,
      caps_known: false,
      created_at: null,
      missed: 0,
      line_name: null,
      line_tier: null,
    } satisfies StoredModel;
    await sql`
      insert into core.model_watch (id, provider, data, first_seen, last_seen, missed)
      values (${row.id}, ${row.provider}, ${sql.json(row as never)}, ${row.first_seen}, ${row.last_seen}, 0)`;
    const asked: string[] = [];
    const { modelWatch, freeCatalogue } = watchWithFreeCatalogue({
      registry,
      sql,
      settings,
      secrets,
      gateway: {} as never,
      events: { publish: () => undefined },
      config: { models: { prices_as_of: '2026-10-16' } },
      signals: () => null,
      fabric: () => ({
        snapshot: async () => ({
          sources: [
            planSource({}),
            planSource({ id: 'key.openai', kind: 'key', name: 'OpenAI key' }),
            planSource({ id: 'kimi.plan', name: 'Kimi plan', health: 'signed_out' }),
          ],
        }),
      }),
      now: () => Date.parse('2026-11-22T00:30:00.000Z'),
      get: async (url) => {
        asked.push(url);
        return url === OPENROUTER_PUBLIC_URL ? openRouterList() : modelsDevApi();
      },
    });

    await modelWatch.tick();

    const report = await freeCatalogue.report();
    const ids = report.offers.map((o) => o.id);
    expect(report.check.ok).toBe(true);
    expect(asked.filter((u) => u.includes('models.dev') || u === OPENROUTER_PUBLIC_URL)).toHaveLength(2);
    // This computer's own model, and the plan that is ready; not the offline test model, a key, or a plan signed out.
    expect(ids).toContain('local/local/llama3');
    expect(ids).not.toContain('local/offline/test');
    expect(ids).toContain('plan/claude.plan');
    expect(ids).not.toContain('plan/key.openai');
    expect(ids).not.toContain('plan/kimi.plan');
    // The watch's own row (the provider's list, with its price) decided over models.dev.
    expect(ids).not.toContain('groq/llama-3.1-8b-instant');
    expect(report.check.skipped).toContainEqual({
      id: 'groq/llama-3.1-8b-instant',
      why: 'provider_prices_it',
    });
    // And it was kept in Postgres, where a restart finds it.
    const kept = await sql<{ n: number }[]>`select count(*)::int as n from core.free_offers`;
    expect(kept[0]?.n).toBe(report.offers.length);
    await sql`delete from core.free_offers`;
    await sql`delete from core.model_watch`;
  });
});
