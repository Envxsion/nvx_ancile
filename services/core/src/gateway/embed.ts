/**
 * ------------------------------------------------------------------
 *  Title    |  Embeddings through the gateway
 *  Ref      |  DESIGN.md §1.2 · SR4 · docs/models.md (Meaning search)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Turn text into vectors with a model Ollama, a provider
 *           |  or a GPU node serves, for Knowledge's search and, later,
 *           |  memory and flows. The request is one model: another
 *           |  model's vectors cannot stand in for it in an index, so
 *           |  there is never a fallback chain.
 *  How      |  HttpEmbedBackend speaks each server's own way: Ollama's
 *           |  /api/embed (batch, kept loaded, never silently cut),
 *           |  an OpenAI-compatible /embeddings for providers and your
 *           |  own endpoints, and the Controller's data plane for a
 *           |  node. The fake provider answers deterministic vectors
 *           |  (the dev stack and tests). Gateway.embed (gateway.ts)
 *           |  adds the privacy check, the model's prefixes, the
 *           |  breaker, connection retries and the ledger row.
 *  Note     |  fastembed ("local" models) runs inside Knowledge and is
 *           |  never asked of the gateway.
 * ------------------------------------------------------------------
 */

import { createHash } from 'node:crypto';
import { AncileError, type ModelConfig } from '@nvx/contracts';
import { ClassifiedError, classifyStatus } from '@nvx/resilience';
import { tracedFetch } from '../context';
import { isOllamaDirect } from '../engines/local';
import { assertSendAllowed } from './e2e-guard';
import { baseUrlFor, DEFAULT_SECRET, profileFor } from './profiles';
import { type ProviderEndpoints, type ProviderSecrets, regionFor } from './providers';

export interface EmbedOutcome {
  vectors: number[][];
  /** What the server said it read; null when it did not say. */
  inputTokens: number | null;
}

export interface EmbedBackend {
  embed(m: ModelConfig, texts: string[], signal: AbortSignal): Promise<EmbedOutcome>;
}

const trim = (url: string) => url.replace(/\/+$/, '');

/** How long a server may take over one batch before it is treated as not answering. */
const BATCH_TIMEOUT_MS = 60_000;

/** Deterministic word-hash vectors: lexical overlap becomes cosine similarity. For the fake provider only. */
export function fakeVector(text: string, dim = 64): number[] {
  const v = new Array<number>(dim).fill(0);
  for (const w of text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) {
    const h = createHash('sha1').update(w).digest();
    const slot = h.readUInt32BE(0) % dim;
    v[slot] = (v[slot] ?? 0) + ((h[4] ?? 0) & 1 ? 1 : -1);
  }
  const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
  return v.map((x) => x / norm);
}

const modelMissing = (m: ModelConfig, detail: string) =>
  new ClassifiedError('permanent', `${m.display_name} is not available: ${detail.slice(0, 200)}`, {
    status: 404,
    code: 'embed.model_missing',
  });

async function failure(res: Response, m: ModelConfig, who: string): Promise<ClassifiedError> {
  const text = await res.text().catch(() => '');
  let detail = text;
  try {
    const j = JSON.parse(text) as { error?: string | { message?: string } };
    detail = typeof j.error === 'string' ? j.error : (j.error?.message ?? text);
  } catch {
    /* plain text */
  }
  if (res.status === 404 || /not found|try pulling/i.test(detail)) return modelMissing(m, detail);
  if (res.status === 400 && /context|too long|exceeds|too many tokens/i.test(detail))
    return new ClassifiedError('permanent', `${who}: ${detail.slice(0, 200)}`, {
      status: 400,
      code: 'embed.input_too_long',
    });
  const retryAfter = Number(res.headers.get('retry-after'));
  return new ClassifiedError(
    classifyStatus(res.status, detail),
    `${who} answered ${res.status}: ${detail.slice(0, 300)}`,
    {
      status: res.status,
      ...(Number.isFinite(retryAfter) && retryAfter > 0 && { retryAfterMs: retryAfter * 1000 }),
    },
  );
}

const timeout = (signal: AbortSignal) => AbortSignal.any([signal, AbortSignal.timeout(BATCH_TIMEOUT_MS)]);

export class HttpEmbedBackend implements EmbedBackend {
  constructor(
    private readonly secrets: ProviderSecrets,
    private readonly ep: ProviderEndpoints,
  ) {}

  private get doFetch(): typeof fetch {
    return this.ep.fetch ?? (tracedFetch as typeof fetch);
  }

  async embed(m: ModelConfig, texts: string[], signal: AbortSignal): Promise<EmbedOutcome> {
    // The test profile's send guard: before a key is read or a socket is opened.
    assertSendAllowed(m);
    if (m.provider === 'fake') return { vectors: texts.map((t) => fakeVector(t)), inputTokens: null };
    if (m.provider === 'local')
      throw new ClassifiedError('permanent', `${m.display_name} runs inside the knowledge service`, {
        status: 422,
        code: 'embed.runs_in_knowledge',
      });
    if (m.via === 'controller') return this.controller(m, texts, signal);
    if (isOllamaDirect(m)) return this.ollama(m, texts, signal);
    return this.compatible(m, texts, signal);
  }

  private async ollama(m: ModelConfig, texts: string[], signal: AbortSignal): Promise<EmbedOutcome> {
    const base = trim(m.base_url ?? this.ep.ollamaUrl ?? 'http://localhost:11434').replace(/\/v1$/, '');
    let res: Response;
    try {
      res = await this.doFetch(`${base}/api/embed`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        // truncate:false makes a passage longer than the model's window an error, not a silent cut;
        // keep_alive keeps the model loaded between batches so a query is not a cold start.
        body: JSON.stringify({ model: m.provider_model, input: texts, truncate: false, keep_alive: '30m' }),
        signal: timeout(signal),
      });
    } catch (err) {
      if (signal.aborted) throw err;
      throw new ClassifiedError('transient', `Ollama did not answer at ${base}: ${(err as Error).message}`, {
        cause: err,
      });
    }
    if (!res.ok) throw await failure(res, m, 'Ollama');
    const j = (await res.json()) as { embeddings?: number[][]; prompt_eval_count?: number };
    if (!Array.isArray(j.embeddings))
      throw new ClassifiedError(
        'permanent',
        'Ollama answered with no embeddings. Update Ollama, then try again.',
      );
    return {
      vectors: j.embeddings,
      inputTokens: typeof j.prompt_eval_count === 'number' ? j.prompt_eval_count : null,
    };
  }

  private async controller(m: ModelConfig, texts: string[], signal: AbortSignal): Promise<EmbedOutcome> {
    if (!this.ep.controllerUrl)
      throw new ClassifiedError(
        'permanent',
        `${m.display_name} runs on remote compute, but no Controller is configured.`,
      );
    return this.openai(
      m,
      `${trim(this.ep.controllerUrl)}/v1`,
      this.ep.controllerToken ? { authorization: `Bearer ${this.ep.controllerToken}` } : {},
      texts,
      signal,
    );
  }

  private async compatible(m: ModelConfig, texts: string[], signal: AbortSignal): Promise<EmbedOutcome> {
    const profile = profileFor(m.provider);
    const secretName = m.secret ?? DEFAULT_SECRET[m.provider];
    const key = secretName ? await this.secrets.get(secretName) : undefined;
    const base =
      m.base_url ??
      (m.provider === 'openai'
        ? 'https://api.openai.com/v1'
        : m.provider === 'openrouter'
          ? 'https://openrouter.ai/api/v1'
          : baseUrlFor(profile, await regionFor(profile, this.secrets)));
    if (!base || m.provider === 'anthropic' || m.provider === 'google' || m.provider === 'claude_code')
      throw new ClassifiedError('permanent', `${m.provider} embeddings are not supported yet`, {
        status: 422,
        code: 'embed.provider_unsupported',
      });
    if (!key && !m.base_url)
      throw new ClassifiedError('permanent', `No API key for ${m.provider}. Add it in Settings → Models.`, {
        status: 401,
      });
    return this.openai(
      m,
      trim(base),
      { ...(key && { authorization: `Bearer ${key}` }), ...profile.headers({ key }) },
      texts,
      signal,
    );
  }

  private async openai(
    m: ModelConfig,
    base: string,
    headers: Record<string, string>,
    texts: string[],
    signal: AbortSignal,
  ): Promise<EmbedOutcome> {
    let res: Response;
    try {
      res = await this.doFetch(`${base}/embeddings`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify({ model: m.provider_model, input: texts, encoding_format: 'float' }),
        signal: timeout(signal),
      });
    } catch (err) {
      if (signal.aborted) throw err;
      throw new ClassifiedError('transient', `${m.provider} did not answer: ${(err as Error).message}`, {
        cause: err,
      });
    }
    if (!res.ok) throw await failure(res, m, m.provider);
    const j = (await res.json()) as {
      data?: { index?: number; embedding?: number[] }[];
      usage?: { prompt_tokens?: number; total_tokens?: number };
    };
    if (!Array.isArray(j.data))
      throw new ClassifiedError('permanent', `${m.provider} answered with no embeddings.`, { status: 502 });
    const sorted = [...j.data].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
    return {
      vectors: sorted.map((d) => d.embedding ?? []),
      inputTokens: j.usage?.prompt_tokens ?? j.usage?.total_tokens ?? null,
    };
  }
}

/** The errors an embed can end in, in NVX Ancile's words. */
export function embedError(err: unknown, m: Pick<ModelConfig, 'display_name' | 'provider'>): AncileError {
  if (err instanceof AncileError) return err;
  const e = err as Partial<ClassifiedError> & { name?: string; message?: string };
  if (e.code === 'embed.model_missing')
    return new AncileError({
      code: 'embed.model_missing',
      title: `${m.display_name} is not available`,
      hint:
        m.provider === 'ollama'
          ? 'Ollama has not pulled it. Pull it in Settings → Models, then choose it again.'
          : 'Check the model name, then choose it again.',
      status: 409,
      errorClass: 'permanent',
      cause: err,
    });
  if (e.code === 'embed.input_too_long')
    return new AncileError({
      code: 'embed.input_too_long',
      title: `A passage is longer than ${m.display_name} reads`,
      hint: 'Choose a model with a longer window, or lower KNOWLEDGE_CHUNK_TOKENS.',
      status: 422,
      errorClass: 'permanent',
      cause: err,
    });
  if (e.code === 'embed.provider_unsupported' || e.code === 'embed.runs_in_knowledge')
    return new AncileError({
      code: e.code,
      title: `${m.display_name} cannot embed through the gateway`,
      hint:
        e.code === 'embed.runs_in_knowledge'
          ? 'This model runs inside the knowledge service, on this computer.'
          : 'Use an OpenAI-compatible provider, Ollama, or a GPU node.',
      status: 422,
      errorClass: 'permanent',
      cause: err,
    });
  if (e.status === 401 || e.status === 403)
    return new AncileError({
      code: 'embed.unavailable',
      title: `${m.display_name} refused the request`,
      hint: 'Check its key in Settings → Models, then try again.',
      status: 503,
      errorClass: 'permanent',
      cause: err,
    });
  return new AncileError({
    code: 'embed.unavailable',
    title: 'The embedding model is unavailable',
    hint: 'Retry, or change the embedder in Settings. Text search still works meanwhile.',
    status: 503,
    retryable: true,
    errorClass: 'transient',
    cause: err,
  });
}
