/**
 * ------------------------------------------------------------------
 *  Title    |  Meaning search: which embedding model, and what a change costs
 *  Ref      |  SR4 · docs/configuration.md (Changing the embedding model) · docs/api.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  One embedding model per install (Settings → Sources). A
 *           |  source's vectors are shared by every notebook linking it,
 *           |  so a notebook cannot choose; its privacy can only forbid
 *           |  (privacy/knowledge-guard.ts). This holds the choice, says
 *           |  what each option is and what a change would take, and
 *           |  keeps the knowledge service told.
 *  How      |  The choice is {model_id, local_model_id} in core.settings.
 *           |  KnowledgeEmbedConfig, resolved from the model registry, is
 *           |  sent with PUT /kn/v1/embeddings/config at start and after
 *           |  every change, again every half minute until Knowledge has
 *           |  it. Knowledge re-embeds in the background. Until a choice
 *           |  is made nothing is sent and Knowledge keeps its own
 *           |  default (KNOWLEDGE_EMBED_MODEL). Fastembed ("local") and
 *           |  Ollama are free; anything else, a provider or a GPU node,
 *           |  is Pro (embed_remote) and needs a cost estimate first.
 *  Note     |  The private companion ("local_model_id") is the model a
 *           |  kept-local notebook's sources use when the main one is not
 *           |  local. It follows the main model while that is local.
 * ------------------------------------------------------------------
 */

import {
  AncileError,
  type EmbedderSpec,
  type EmbeddingConfigRequest,
  type EmbeddingConfigView,
  type EmbeddingEstimate,
  type EmbeddingOption,
  type KnowledgeEmbedConfig,
  type ModelConfig,
} from '@nvx/contracts';
import type { Sql } from 'postgres';
import { ulid } from 'ulid';
import { isLocalModel } from '../engines/local';
import { embeddingFactsOf } from '../gateway/embedding-models';
import type { ModelRegistry } from '../gateway/registry';
import { priceOf } from '../gateway/usage';
import { logFor } from '../obs/logger';
import type { CoreOutbox } from '../outbox/writer';
import { featureRequired } from '../pro/routes';
import { SETTING, type SettingsStore } from '../settings';
import type { KnowledgeClient } from './client';

const log = logFor('embedding');

/** The model every install starts with: fastembed on this computer's processor. */
export const DEFAULT_EMBEDDING_MODEL = 'local/bge-small-en-v1.5';

/** Providers whose embeddings are free: on this computer (fastembed) or Ollama. Any other is Pro (embed_remote). */
export const FREE_EMBED_PROVIDERS: ReadonlySet<string> = new Set(['local', 'ollama', 'fake']);
export const isFreeEmbedder = (m: Pick<ModelConfig, 'provider'>): boolean =>
  FREE_EMBED_PROVIDERS.has(m.provider);

/** A model with more dimensions than this cannot be indexed (pgvector's halfvec limit). */
export const MAX_DIMENSIONS = 4000;

interface StoredChoice {
  model_id: string;
  local_model_id: string;
}

export interface EmbeddingDeps {
  settings: SettingsStore;
  registry: Pick<ModelRegistry, 'all' | 'getExact' | 'status'>;
  kn: Pick<KnowledgeClient, 'get' | 'put' | 'post'>;
  /** The licence unlocks a provider or node (feature embed_remote), read when used. */
  hasFeature: (feature: 'embed_remote') => boolean;
  /** A GPU node's price per hour, when a node serves this model and the Controller says. */
  nodeHourlyUsd?: (m: ModelConfig) => Promise<number | null>;
  now?: () => Date;
  retryMs?: number;
  /**
   * IB1b: when present, choosing a model and telling Knowledge happen in one transaction, and Knowledge
   * hears it from the outbox (it is applied once, and waits for Knowledge if Knowledge is away). Absent:
   * the choice is pushed over HTTP, as before. The HTTP push still runs at start, to settle a Knowledge
   * that started fresh or missed the outbox.
   */
  outbox?: {
    transaction<T>(fn: (tx: Sql) => Promise<T>): Promise<T>;
    saveSetting(tx: Sql, key: string, value: unknown): Promise<void>;
    enqueue: CoreOutbox['enqueue'];
  };
}

const ESTIMATE_TTL_MS = 10 * 60_000;

const unknownModel = (id: string) =>
  new AncileError({
    code: 'embed.model_unknown',
    title: 'That is not an embedding model NVX Ancile knows',
    hint: 'Choose one from the list in Settings → Sources.',
    status: 404,
    errorClass: 'permanent',
    context: { model_id: id },
  });

export class EmbeddingService {
  private pending = false;
  private timer: NodeJS.Timeout | null = null;
  private readonly estimates = new Map<string, { model_id: string; expires: number }>();

  constructor(private readonly deps: EmbeddingDeps) {}

  private now() {
    return (this.deps.now?.() ?? new Date()).getTime();
  }

  private embedders(): ModelConfig[] {
    return this.deps.registry.all().filter((m) => m.capabilities.includes('embeddings'));
  }

  private get(id: string): ModelConfig | undefined {
    const m = this.deps.registry.getExact(id);
    return m?.capabilities.includes('embeddings') ? m : undefined;
  }

  private async stored(): Promise<StoredChoice | null> {
    const raw = await this.deps.settings.get<Partial<StoredChoice>>(SETTING.embeddingConfig);
    return raw?.model_id
      ? { model_id: raw.model_id, local_model_id: raw.local_model_id ?? DEFAULT_EMBEDDING_MODEL }
      : null;
  }

  /** The spec Knowledge builds an embedder from. */
  spec(m: ModelConfig): EmbedderSpec {
    const f = embeddingFactsOf(m);
    return {
      model_id: m.id,
      via: m.provider === 'local' ? 'fastembed' : 'gateway',
      provider_model: m.provider_model,
      display_name: m.display_name,
      dim: f.dim ?? null,
      local: isLocalModel(m),
      multilingual: f.multilingual,
      max_tokens: f.max_tokens ?? null,
    };
  }

  /**
   * The choice as the model list sees it: the model in use and the model private notebooks use. With
   * nothing chosen yet, the model Knowledge started with (its own default) is asked for.
   */
  async current(): Promise<{ model: ModelConfig; local: ModelConfig; chosen: boolean }> {
    const choice = await this.stored();
    const fallback = this.get(DEFAULT_EMBEDDING_MODEL) ?? this.embedders()[0];
    let model = choice ? this.get(choice.model_id) : undefined;
    if (!choice) {
      const st = await this.deps.kn
        .get<{ configured_model_key?: string | null; active_model_key?: string | null }>('/embeddings')
        .catch(() => null);
      const key = st?.configured_model_key ?? st?.active_model_key ?? null;
      model = key
        ? this.embedders().find((m) => m.provider === 'local' && `local/${m.provider_model}` === key)
        : undefined;
    }
    model ??= fallback;
    if (!model) throw unknownModel(choice?.model_id ?? DEFAULT_EMBEDDING_MODEL);
    const companion = isLocalModel(model)
      ? model
      : (choice && this.get(choice.local_model_id)) || fallback || model;
    return { model, local: companion, chosen: !!choice };
  }

  private async options(): Promise<EmbeddingOption[]> {
    const unlocked = this.deps.hasFeature('embed_remote');
    const out: EmbeddingOption[] = [];
    for (const m of this.embedders()) {
      const status = this.deps.registry.status(m);
      // Fastembed models can always be chosen (Knowledge fetches the weights); the rest must be ready.
      if (m.provider !== 'local' && status !== 'ready') continue;
      const f = embeddingFactsOf(m);
      const local = isLocalModel(m);
      let installed = status === 'ready';
      if (m.provider === 'local')
        installed = await this.deps.kn
          .get<{ installed: boolean }>(`/embeddings/local?model=${encodeURIComponent(m.provider_model)}`)
          .then((r) => r.installed)
          .catch(() => false);
      out.push({
        model_id: m.id,
        name: m.display_name,
        provider: m.provider,
        local,
        installed,
        multilingual: f.multilingual,
        dim: f.dim ?? null,
        locked: !isFreeEmbedder(m) && !unlocked,
        note: m.provider === 'local' && !installed ? 'Downloads on first use' : null,
      });
    }
    return out.sort((a, b) => Number(b.local) - Number(a.local) || a.name.localeCompare(b.name));
  }

  async view(): Promise<EmbeddingConfigView> {
    const { model, local } = await this.current();
    return {
      model_id: model.id,
      name: model.display_name,
      local_model_id: local.id,
      local_name: local.display_name,
      options: await this.options(),
      remote_unlocked: this.deps.hasFeature('embed_remote'),
    };
  }

  /** What switching to this model would take. Free for a model on this computer or your network. */
  async estimate(modelId: string): Promise<EmbeddingEstimate> {
    const m = this.get(modelId);
    if (!m) throw unknownModel(modelId);
    const counts = await this.deps.kn.get<{ passages: number; tokens: number }>('/embeddings/counts');
    const f = embeddingFactsOf(m);
    const dim = f.dim ?? 1024;
    const local = isLocalModel(m);
    const free = local && isFreeEmbedder(m);
    const priced = !local && m.via !== 'controller';
    const cost = priced ? priceOf(m, { inputTokens: counts.tokens, outputTokens: 0 }) : null;
    const perDay = priced
      ? priceOf(m, { inputTokens: Math.round(counts.tokens * 0.01), outputTokens: 0 })
      : 0;
    const node =
      m.via === 'controller'
        ? { hourly_usd: (await this.deps.nodeHourlyUsd?.(m).catch(() => null)) ?? 0, minutes: null }
        : null;
    const id = `est_${ulid()}`;
    const expires = this.now() + ESTIMATE_TTL_MS;
    this.estimates.set(id, { model_id: m.id, expires });
    for (const [k, v] of this.estimates) if (v.expires < this.now()) this.estimates.delete(k);
    return {
      estimate_id: id,
      model_id: m.id,
      passages: counts.passages,
      tokens: counts.tokens,
      // 4 bytes a dimension, and the index about as much again, until the old vectors go.
      extra_disk_mb: Math.round(((counts.passages * dim * 4 * 2) / 1_048_576) * 10) / 10,
      free,
      cost_usd: cost !== null ? Math.round(cost * 10_000) / 10_000 : null,
      node,
      new_sources_note: free
        ? 'New sources are embedded with both models while it runs. That costs nothing but time.'
        : node
          ? 'New sources are embedded with both models while it runs, so the node stays on a little longer.'
          : `New sources are embedded with both models while it runs, which adds about ${perDay < 0.01 ? 'a cent' : `$${perDay.toFixed(2)}`} for every 1% more text.`,
      expires_at: new Date(expires).toISOString(),
    };
  }

  /** Choose the model. A provider or a node needs Pro and a fresh estimate; the re-embed runs in the background. */
  async set(req: EmbeddingConfigRequest): Promise<EmbeddingConfigView> {
    const m = this.get(req.model_id);
    if (!m) throw unknownModel(req.model_id);
    if (!isFreeEmbedder(m) && !this.deps.hasFeature('embed_remote')) throw featureRequired('embed_remote');
    if (m.provider !== 'local' && this.deps.registry.status(m) !== 'ready')
      throw new AncileError({
        code: 'embed.model_missing',
        title: `${m.display_name} is not available`,
        hint:
          m.provider === 'ollama'
            ? 'Ollama has not pulled it. Pull it in Settings → Models, then choose it again.'
            : 'Check its key and that it is switched on in Settings → Models, then choose it again.',
        status: 409,
        errorClass: 'permanent',
      });
    const f = embeddingFactsOf(m);
    if ((f.dim ?? 0) > MAX_DIMENSIONS)
      throw new AncileError({
        code: 'embed.dimension_unsupported',
        title: `${m.display_name} makes vectors too large to index`,
        hint: `Choose a model with ${MAX_DIMENSIONS.toLocaleString('en-GB')} dimensions or fewer.`,
        status: 422,
        errorClass: 'permanent',
      });
    const before = await this.stored();
    const alreadyChosen = before?.model_id === m.id;
    if (!isFreeEmbedder(m) && !alreadyChosen) {
      const e = req.estimate_id ? this.estimates.get(req.estimate_id) : undefined;
      if (!e || e.model_id !== m.id || e.expires < this.now())
        throw new AncileError({
          code: 'embed.estimate_needed',
          title: 'See what this will cost first',
          hint: 'Ask for the estimate for this model, then confirm the switch within ten minutes.',
          status: 409,
          errorClass: 'permanent',
        });
    }
    const prev = before ? this.get(before.local_model_id) : undefined;
    const companion = isLocalModel(m) ? m : (prev ?? this.get(DEFAULT_EMBEDDING_MODEL) ?? m);
    const choice = { model_id: m.id, local_model_id: companion.id };
    let taken: boolean;
    const bus = this.deps.outbox;
    if (bus) {
      const config: KnowledgeEmbedConfig = { primary: this.spec(m), local: this.spec(companion) };
      await bus.transaction(async (tx) => {
        await bus.saveSetting(tx, SETTING.embeddingConfig, choice);
        await bus.enqueue(tx, 'embed.config.changed', config);
      });
      taken = true;
    } else {
      await this.deps.settings.set(SETTING.embeddingConfig, choice);
      taken = await this.push();
    }
    if (req.estimate_id) this.estimates.delete(req.estimate_id);
    // Choosing the model that was already chosen is how a stopped job carries on (Knowledge keeps the
    // vectors it made): a push of the same config alone does not undo a cancel.
    if (alreadyChosen && taken) await this.deps.kn.post('/embeddings/resume').catch(() => undefined);
    return this.view();
  }

  /** The whole config, as Knowledge is sent it; null while nothing was chosen. */
  async knowledgeConfig(): Promise<KnowledgeEmbedConfig | null> {
    if (!(await this.stored())) return null;
    const { model, local } = await this.current();
    return { primary: this.spec(model), local: this.spec(local) };
  }

  /** Send the config now. True once Knowledge has it (or there is nothing to send). */
  async push(): Promise<boolean> {
    const config = await this.knowledgeConfig().catch(() => null);
    if (!config) {
      this.pending = false;
      return true;
    }
    try {
      await this.deps.kn.put('/embeddings/config', config);
      this.pending = false;
      return true;
    } catch (err) {
      if (!this.pending) log.warn({ err }, 'the knowledge service did not take the embedding model yet');
      this.pending = true;
      return false;
    }
  }

  get owed(): boolean {
    return this.pending;
  }

  /** Cancel a running re-embed (it keeps the vectors it made, so choosing the model again carries on). */
  cancel() {
    return this.deps.kn.post('/embeddings/cancel');
  }

  /** RL1b: is a re-embed going? (Knowledge's own word for it; idle, paused and failed are not.) */
  async reembedding(): Promise<boolean> {
    const s = await this.deps.kn.get<{ reembed?: { status?: string } }>('/embeddings');
    const state = s.reembed?.status ?? 'idle';
    return !['idle', 'paused', 'failed', 'done', 'error'].includes(state);
  }

  resume() {
    return this.deps.kn.post('/embeddings/resume');
  }

  /**
   * Tell Knowledge at start, and again every half minute until it has the config.
   * TODO(phase-5): IB1b: a change already goes by the outbox (set); the start-up push and this retry timer
   * go when Knowledge asks for the config on connecting (a stream hello with `gap`, or a query).
   */
  start(): void {
    void this.push();
    this.timer = setInterval(() => {
      if (this.pending) void this.push();
    }, this.deps.retryMs ?? 30_000);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }
}
