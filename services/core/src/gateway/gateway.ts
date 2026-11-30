/**
 * ------------------------------------------------------------------
 *  Title    |  Gateway
 *  Ref      |  DESIGN.md §1.2, §7
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Every token Ancile spends goes through here: one place
 *           |  for fallback chains, circuit breakers, refusals, mid-
 *           |  stream recovery, tracing and cost.
 *  How      |  stream() walks the resolved chain. For each model it
 *           |  opens a stream (the first read runs under the model's
 *           |  circuit breaker) and holds back the opening characters
 *           |  so an outright refusal or an early failure can fall
 *           |  through invisibly. Once text is flowing it is committed.
 *           |  If the stream breaks after that, the next model
 *           |  continues from the partial answer and a `seam` event
 *           |  marks the join.
 * ------------------------------------------------------------------
 */

import { AncileError, CLAUDE_CODE_PROVIDER, type ErrorClass, type ModelConfig } from '@nvx/contracts';
import { CircuitBreaker, ClassifiedError, classify, FALLBACKABLE, isConnectionError } from '@nvx/resilience';
import type { PrefixCheck, PrefixGuard } from '../cache/prefix/guard';
import { currentContext } from '../context';
import { startSpan } from '../obs/spans';
import { noticeOnce, SECRET_NOTICE } from '../permissions/secretGuard';
import { localOnlyChain } from '../privacy/helper-scope';
import { assertKnowledgeCallAllowed, type KeepsLocal } from '../privacy/knowledge-guard';
import { type CacheLedger, fingerprintOf, lineOf } from '../usage/cache-ledger';
import { type CallLedger, COUNTED_ON_MESSAGE } from '../usage/ledger';
import { NODE_STILL_STARTING, type NodeWaking, nodeWakingFrom, waitOrSkip } from './compute';
import { type EmbedBackend, embedError } from './embed';
import { embeddingFactsOf, withPrefix } from './embedding-models';
import { cannotBeRefusal, isRefusalFinish, looksLikeRefusal } from './refusal';
import { guardRequest } from './requestGuard';
import type { GatewayEvent, ModelClient, ModelRequest, NativeWebPlanner, StreamChunk } from './types';
import { priceOf } from './usage';

export interface GatewayOptions {
  client: ModelClient;
  breaker?: CircuitBreaker;
  /** Characters held back to detect a refusal before committing. 0 disables. */
  refusalProbeChars?: number;
  /** How long to wait for a GPU node to wake before falling back (ms). */
  computeWaitMs?: number;
  /** The shortest pause between asking a waking node again (ms). */
  computePollMs?: number;
  /**
   * When set, a node that says how long it needs (eta_s) is waited for up to
   * that estimate plus this margin, even past computeWaitMs: a cold GPU node
   * loading a large model can take longer than the usual wait (ms).
   */
  computeEtaMarginMs?: number;
  /**
   * Where a finished call that is not a chat answer is counted (usage/ledger.ts), with the
   * purpose it was made for. Absent: nothing is recorded (tests that do not look).
   */
  ledger?: CallLedger;
  /**
   * CA7: where every finished call, chat answers included, gets its cache row: what the provider's
   * cache read and wrote, the cost cold, and why it missed (usage/cache-ledger.ts). Absent: none.
   */
  cacheLedger?: CacheLedger;
  /** CA6a: says what each chat request starts with before it is sent (cache/prefix/guard.ts); never blocks a send. Absent: no check. */
  prefixGuard?: PrefixGuard;
  /** Wait before asking the same model again after a short Retry-After (tests replace it). */
  sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
  /** SR4: how vectors are asked for (gateway/embed.ts). Absent: embed() says embeddings are not set up. */
  embedBackend?: EmbedBackend;
  /** SR4: is this notebook private, or does it keep its data on this computer? The embed privacy check asks. */
  keepsLocal?: KeepsLocal;
  /**
   * A provider refused this model for this account for good (provider.model_not_permitted: not
   * offered to the key, or the account's privacy settings leave it no provider). The registry marks
   * it unavailable, so no chain asks it again until a key or setting changes.
   */
  onModelRefused?: (model: ModelConfig, attempt: FailedAttempt) => void;
  /** FB1: the payment source a model bills to, recorded with each call in the ledger. */
  sourceOf?: (model: ModelConfig) => string | null;
  /** FB1: the provider said there is no more credit on this model's source (402, no credit): the fabric steps past it. */
  onSourceOut?: (model: ModelConfig, attempt: FailedAttempt) => void;
}

/** IL1: one finished model call, as numbers (how long, how much), for the signal layer. Never text. */
export interface FinishedCall {
  model: ModelConfig;
  purpose: string;
  notebookId: string | null;
  runId: string | null;
  ms: number;
  costUsd: number;
}

/**
 * A provider that says "try again in this long" with this much or less is
 * waited for, and asked again, before the chain moves on to another model.
 */
export const SHORT_RETRY_AFTER_MS = 10_000;

/** How many times one model is asked again after a short Retry-After, per call. */
const SAME_MODEL_RETRIES = 1;

/**
 * A connection that failed (nothing came back, nothing was refused) is asked again on the same model,
 * after these pauses, before any fallback: a network blip is not the model's fault.
 */
export const CONNECTION_BACKOFF_MS = [400, 1_200] as const;

const abortableSleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason ?? new Error('aborted'));
    const t = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(signal.reason ?? new Error('aborted'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });

export interface FailedAttempt {
  model: string;
  errorClass: ErrorClass;
  detail: string;
  /** A documented provider.* code the adapter recognised (no credit, wrong region...), with its words. */
  code?: string;
  title?: string;
  hint?: string;
  /** FR1b: the HTTP status and the wait the provider asked for, when the failure carried them. */
  status?: number;
  retryAfterMs?: number;
}

/**
 * FR1b: a part of Ancile that learns from what the chain walk sees, without being the gateway's own
 * concern: a free offer that stopped answering, a free offer that answered. Each call is guarded:
 * an observer's trouble never changes the call.
 */
export interface GatewayObserver {
  /** A model failed (a stop is not a failure); the walk is about to move on or end. */
  failed?(model: ModelConfig, attempt: FailedAttempt): void;
  /** A model finished a call. */
  finished?(call: FinishedCall): void;
}

export class ChainFailedError extends Error {
  readonly errorClass: ErrorClass;
  constructor(readonly attempts: FailedAttempt[]) {
    super(
      `Every model in the chain failed (${attempts.map((a) => `${a.model}: ${a.errorClass}`).join(', ')})`,
    );
    this.name = 'ChainFailedError';
    this.errorClass = attempts.at(-1)?.errorClass ?? 'bug';
  }
}

/** What an embed gives back. `estimated`: the server did not count the tokens, so they are about a quarter of the characters. */
export interface EmbedResult {
  vectors: number[][];
  dim: number;
  inputTokens: number;
  estimated: boolean;
  costUsd: number;
}

export const CONTINUE_INSTRUCTION =
  'Your previous answer was cut off. Continue it exactly where it stopped, without repeating anything or mentioning the interruption.';

export class Gateway {
  private readonly client: ModelClient;
  private readonly breaker: CircuitBreaker;
  private readonly probeChars: number;
  private readonly computeWaitMs: number;
  private readonly computePollMs: number;
  private readonly computeEtaMarginMs: number | null;
  private readonly sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  private readonly ledger: CallLedger | undefined;
  private readonly cacheLedger: CacheLedger | undefined;
  private readonly prefixGuard: PrefixGuard | undefined;
  /** CA7: calls in flight per cache line, so a call sent while another on its line runs is known. Shared by every `as` view. */
  private readonly inflight = new Map<string, number>();
  private readonly onModelRefused: GatewayOptions['onModelRefused'];
  private readonly sourceOf: GatewayOptions['sourceOf'];
  private readonly onSourceOut: GatewayOptions['onSourceOut'];
  private readonly embedBackend: EmbedBackend | undefined;
  private readonly keepsLocal: KeepsLocal | undefined;
  /** What a call is for when its caller does not say (see `as`). */
  private purpose = 'other';
  /** IL1: told of every finished call (set once by main.ts; read through `as` views by prototype). */
  private finished: ((c: FinishedCall) => void) | null = null;
  /** FR1b: who else watches the walk. Shared by every `as` view (the array is added to, never replaced). */
  private readonly observers: GatewayObserver[] = [];
  /** NW1: set once by main.ts; a chat turn's model may then search the web by itself (read through `as` views by prototype). */
  nativeWeb: NativeWebPlanner | null = null;

  /** FR1b: watch failed attempts and finished calls. Added once at start; there is no removal. */
  observe(o: GatewayObserver): void {
    this.observers.push(o);
  }

  private tell(f: (o: GatewayObserver) => void): void {
    for (const o of this.observers)
      try {
        f(o);
      } catch {
        /* an observer must never fail a call */
      }
  }

  /** IL1: the signal layer counts each finished call's latency and cost. It must only queue: it runs on the turn. */
  onFinished(fn: ((c: FinishedCall) => void) | null): void {
    this.finished = fn;
  }

  constructor(opts: GatewayOptions) {
    this.ledger = opts.ledger;
    this.cacheLedger = opts.cacheLedger;
    this.prefixGuard = opts.prefixGuard;
    this.onModelRefused = opts.onModelRefused;
    this.sourceOf = opts.sourceOf;
    this.onSourceOut = opts.onSourceOut;
    this.embedBackend = opts.embedBackend;
    this.keepsLocal = opts.keepsLocal;
    this.client = opts.client;
    this.breaker = opts.breaker ?? new CircuitBreaker();
    this.probeChars = opts.refusalProbeChars ?? 160;
    this.computeWaitMs = opts.computeWaitMs ?? 5 * 60_000;
    this.computePollMs = opts.computePollMs ?? 2_000;
    this.computeEtaMarginMs = opts.computeEtaMarginMs ?? null;
    this.sleep = opts.sleep ?? abortableSleep;
  }

  /**
   * This gateway, with every call it makes counted under `purpose` unless the call says otherwise.
   * Hand a part of Ancile (memory, the permission reviewer, Knowledge's calls) its own view, and
   * nothing it asks can go uncounted or be counted as something else.
   */
  as(purpose: string): Gateway {
    const view = Object.create(this) as Gateway;
    view.purpose = purpose;
    return view;
  }

  /**
   * Vectors for these texts from one model (SR4). Never a fallback chain: another model's vectors do not
   * belong in this model's index. Before anything is sent, the notebooks the data belongs to are checked
   * (privacy/knowledge-guard.ts): a model that is not local never sees a kept-local notebook's passages,
   * and a call that names no notebook is refused for such a model. Counted in the ledger like any call.
   */
  async embed(
    model: ModelConfig,
    texts: string[],
    opts: {
      /** The notebooks this data belongs to (a source's links). Empty means none, which a remote model refuses. */
      notebookIds: readonly string[];
      inputType?: 'query' | 'document';
      purpose?: string;
      signal?: AbortSignal;
    },
  ): Promise<EmbedResult> {
    await assertKnowledgeCallAllowed(this.keepsLocal, model, opts.notebookIds);
    if (!model.capabilities.includes('embeddings'))
      throw new AncileError({
        code: 'model.not_embedding',
        title: `${model.display_name} cannot embed text`,
        hint: 'Choose an embedding model in Settings → Sources.',
        status: 422,
        errorClass: 'permanent',
      });
    const backend = this.embedBackend;
    if (!backend)
      throw new AncileError({
        code: 'embed.unavailable',
        title: 'The embedding model is unavailable',
        hint: 'Retry, or change the embedder in Settings. Text search still works meanwhile.',
        status: 503,
        retryable: true,
        errorClass: 'transient',
      });
    const facts = embeddingFactsOf(model);
    const inputs = withPrefix(facts, texts, opts.inputType ?? 'document');
    const signal = opts.signal ?? new AbortController().signal;
    const purpose = opts.purpose ?? this.purpose;
    let out: Awaited<ReturnType<EmbedBackend['embed']>> | undefined;
    for (let attempt = 0; out === undefined; attempt++) {
      try {
        out = await this.breaker.run(model.id, () => backend.embed(model, inputs, signal));
      } catch (err) {
        const wait = CONNECTION_BACKOFF_MS[attempt];
        // Nothing came back: a blip is not the model's fault, so ask again before giving up.
        if (wait !== undefined && isConnectionError(err) && !signal.aborted) {
          await this.sleep(wait, signal);
          continue;
        }
        if (signal.aborted) throw err;
        throw embedError(err, model);
      }
    }
    const { vectors } = out;
    const dim = vectors[0]?.length ?? 0;
    if (vectors.length !== texts.length || dim === 0 || vectors.some((v) => v.length !== dim))
      throw embedError(
        new ClassifiedError('transient', `${model.display_name} answered with the wrong number of vectors`),
        model,
      );
    const estimated = out.inputTokens === null;
    const inputTokens = out.inputTokens ?? Math.ceil(inputs.reduce((n, t) => n + t.length, 0) / 4);
    const costUsd = priceOf(model, { inputTokens, outputTokens: 0 });
    // A finished embed is counted whatever its purpose: it has no message of its own to carry it.
    if (this.ledger)
      void this.ledger
        .record({
          purpose,
          engine: 'gateway',
          modelId: model.id,
          provider: model.provider,
          inputTokens,
          outputTokens: 0,
          cachedTokens: 0,
          costUsd,
          at: new Date(),
          traceId: currentContext()?.traceId ?? null,
          runId: currentContext()?.runId ?? null,
          sourceId: this.sourceFor(model),
        })
        .catch(() => undefined);
    return { vectors, dim, inputTokens, estimated, costUsd };
  }

  /** The source a call paid from, for the ledger; a failing lookup never fails the call. */
  private sourceFor(model: ModelConfig): string | null {
    try {
      return this.sourceOf?.(model) ?? null;
    } catch {
      return null;
    }
  }

  /** One finished call goes into the ledger (a chat answer is counted on its message, not here). */
  private note(model: ModelConfig, chunk: Extract<StreamChunk, { type: 'finish' }>, purpose: string) {
    if (!this.ledger || COUNTED_ON_MESSAGE.has(purpose)) return;
    const ctx = currentContext();
    void this.ledger
      .record({
        purpose,
        engine: model.provider === CLAUDE_CODE_PROVIDER ? 'claude_code' : 'gateway',
        modelId: model.id,
        provider: chunk.served?.provider ?? null,
        inputTokens: chunk.usage.inputTokens,
        outputTokens: chunk.usage.outputTokens,
        cachedTokens: chunk.usage.cachedTokens ?? 0,
        costUsd: chunk.costUsd ?? priceOf(model, chunk.usage),
        at: new Date(),
        traceId: ctx?.traceId ?? null,
        runId: ctx?.runId ?? null,
        sourceId: this.sourceFor(model),
      })
      .catch(() => undefined);
  }

  /** CA7: the call's cache row, worked out from what it sent and what the provider said. */
  private noteCache(
    model: ModelConfig,
    req: ModelRequest,
    chunk: Extract<StreamChunk, { type: 'finish' }>,
    a: {
      purpose: string;
      chainIndex: number;
      startedAt: number;
      overlapped: boolean;
      line: string;
      prefix?: PrefixCheck | null | undefined;
    },
  ) {
    // Claude Code keeps its own session and prompt, so Ancile's prefix says nothing about its cache.
    if (!this.cacheLedger || model.provider === CLAUDE_CODE_PROVIDER) return;
    const ctx = currentContext();
    try {
      void this.cacheLedger
        .record({
          line: a.line,
          startedAt: a.startedAt,
          finishedAt: Date.now(),
          threadId: req.cache?.threadId ?? req.meta?.threadId ?? null,
          notebookId: req.meta?.notebookId ?? null,
          epochId: req.cache?.epochId ?? null,
          purpose: a.purpose,
          runId: ctx?.runId ?? null,
          traceId: ctx?.traceId ?? null,
          model,
          servedProvider: chunk.served?.provider ?? null,
          chainIndex: a.chainIndex,
          usage: chunk.usage,
          ...(chunk.costUsd !== undefined && { billedUsd: chunk.costUsd }),
          ...(chunk.cacheReset && { cacheReset: true }),
          overlapped: a.overlapped,
          fingerprint: a.prefix?.fingerprint ?? fingerprintOf(model, req),
          ...(a.prefix?.prefixBreak && { prefixBreak: a.prefix.prefixBreak }),
          ...(req.saved && { saved: req.saved }),
        })
        .catch(() => undefined);
    } catch {
      /* the ledger must never fail a call */
    }
  }

  /**
   * Open a model's stream and make the first read (the connection, which
   * the breaker judges). A node that is waking is not a failure: say so,
   * wait, and ask again until it answers, the wait runs out, or the person
   * chooses the cloud (see compute.ts).
   */
  private async *open(
    model: ModelConfig,
    req: ModelRequest,
    signal: AbortSignal,
    hasNext: boolean,
    // Flows (Phase 5b): a node may wait less (or more) for a sleeping GPU node.
    computeWaitMs: number = this.computeWaitMs,
  ): AsyncGenerator<GatewayEvent, { it: AsyncIterator<StreamChunk>; step: IteratorResult<StreamChunk> }> {
    const runId = currentContext()?.runId ?? null;
    // SC3a: no stored secret, key shape or private-key block goes to a provider; the person hears once per run.
    const guarded = guardRequest(req);
    if (guarded.hit) {
      req = guarded.req;
      if (noticeOnce(runId))
        yield {
          type: 'chunk',
          modelId: model.id,
          chunk: { type: 'warning', code: 'secret.removed', message: SECRET_NOTICE },
        };
    }
    const started = Date.now();
    let limit = computeWaitMs;
    let asked = 0;
    for (;;) {
      const it = this.client.stream(model, req, signal)[Symbol.asyncIterator]();
      let waking: NodeWaking | null = null;
      const step = await this.breaker.run(model.id, async () => {
        try {
          return await it.next();
        } catch (err) {
          waking = model.via === 'controller' ? nodeWakingFrom(err) : null;
          if (waking) return null;
          throw err;
        }
      });
      if (step) return { it, step };
      await it.return?.().catch(() => undefined);
      const w = waking as NodeWaking | null;
      if (!w) throw new ClassifiedError('transient', `${model.display_name} gave no answer`);
      // The node's own estimate, plus a margin, can stretch the wait (never a wait of 0).
      if (computeWaitMs > 0 && asked === 0 && w.etaS !== null && this.computeEtaMarginMs !== null)
        limit = Math.max(computeWaitMs, w.etaS * 1000 + this.computeEtaMarginMs);
      if (computeWaitMs <= 0 || Date.now() - started > limit)
        throw new ClassifiedError(
          'capacity',
          `${model.display_name}'s ${NODE_STILL_STARTING} after ${Math.max(1, Math.round(limit / 60_000))} min`,
        );
      yield {
        type: 'compute_waiting',
        modelId: model.id,
        nodeId: w.nodeId,
        etaS: w.etaS,
        canUseCloud: hasNext,
        detail: w.message,
      };
      // Back off while it wakes: ask often at first, then less, never more than 15 s apart.
      const pause = Math.min(
        15_000,
        Math.max(this.computePollMs * 1.5 ** asked, Math.min(w.retryAfterS, 15) * 1000),
      );
      asked += 1;
      if ((await waitOrSkip(pause, signal, runId)) === 'skip')
        throw new ClassifiedError('capacity', 'You chose a cloud model instead of waiting for the node');
      if (signal.aborted) throw signal.reason ?? new Error('aborted');
    }
  }

  async *stream(
    requested: ModelConfig[],
    req: ModelRequest,
    signal: AbortSignal,
    opts: {
      computeWaitMs?: number;
      purpose?: string;
      /**
       * The call carries a private scope's text, or a scope nobody could read: only models on this computer
       * may answer. A hosted model in the chain is left out, and with none left the call is refused
       * (`privacy.helper_needs_local`) before anything is sent. The floor under every helper call.
       */
      private?: boolean;
      /**
       * HO1: before each model is asked, the caller may fit the request to it: the same request, a
       * rebuilt one (a window that differs needs a different summary size), or `skip` when this model
       * cannot hold the thread. A skip is a fallback with a plain reason, never a failed call.
       */
      fit?: (model: ModelConfig, req: ModelRequest) => Promise<ModelRequest | { skip: string }>;
    } = {},
  ): AsyncGenerator<GatewayEvent> {
    const purpose = opts.purpose ?? this.purpose;
    const chain = opts.private ? localOnlyChain(requested) : requested;
    const attempts: FailedAttempt[] = [];
    let shown = ''; // text the user has already seen, across models
    let shownBy: string | null = null;
    // How often each model was asked again after a short Retry-After (GW1).
    const asked = new Map<string, number>();
    const reconnects = new Map<string, number>();

    for (let i = 0; i < chain.length; i++) {
      // A stop ends the walk: no further attempt, no span, no fallback event for a model never asked.
      if (signal.aborted) throw signal.reason ?? new Error('aborted');
      const model = chain[i] as ModelConfig;
      const next = chain[i + 1];
      let fitted = req;
      if (opts.fit && shown === '') {
        const f = await opts.fit(model, req);
        if ('skip' in f) {
          attempts.push({ model: model.id, errorClass: 'context_overflow', detail: f.skip });
          if (!next) throw new ChainFailedError(attempts);
          yield { type: 'fallback', from: model.id, to: next.id, reason: 'context_overflow', detail: f.skip };
          continue;
        }
        fitted = f;
      }
      // NW1: a chat turn's model may search the web by itself; decided once per run, never for a model without it.
      if (purpose === 'chat' && this.nativeWeb && !fitted.serverTools) {
        const web = await this.nativeWeb.plan({
          model,
          req: fitted,
          runId: currentContext()?.runId ?? null,
          traceId: currentContext()?.traceId ?? '',
        });
        if (web) fitted = { ...fitted, serverTools: web };
      }
      const continuing = shown !== '';
      const effective: ModelRequest = continuing
        ? {
            ...fitted,
            messages: [
              ...fitted.messages,
              { role: 'assistant', content: shown },
              { role: 'user', content: CONTINUE_INSTRUCTION },
            ],
          }
        : fitted;

      let iterator: AsyncIterator<StreamChunk> | undefined;
      const held: StreamChunk[] = [];
      let heldText = '';
      const state = { committed: false };

      const commit = (): GatewayEvent[] => {
        const out: GatewayEvent[] = [];
        if (shownBy !== null && shownBy !== model.id) {
          out.push({
            type: 'seam',
            from: shownBy,
            to: model.id,
            reason: attempts.at(-1)?.detail ?? 'stream interrupted',
          });
        }
        out.push({ type: 'model', modelId: model.id });
        for (const c of held) {
          if (c.type === 'text') shown += c.delta;
          out.push({ type: 'chunk', modelId: model.id, chunk: c });
        }
        held.length = 0;
        shownBy = model.id;
        state.committed = true;
        return out;
      };

      // Admin → Traces: one span per model attempt (obs/spans.ts).
      const span = startSpan(`model ${model.id}`, 'client', { model: model.id, attempt: i + 1 });
      // CA7: this attempt's line, when it started, and whether another call on the line was running.
      const line = lineOf(effective, purpose);
      const cacheAttempt = {
        purpose,
        chainIndex: i,
        startedAt: Date.now(),
        overlapped: (this.inflight.get(line) ?? 0) > 0,
        line,
        // CA6a: is the start of this request the bytes the line's last request sent? Never blocks.
        prefix: this.prefixGuard?.check(model, effective, line, purpose),
      };
      this.inflight.set(line, (this.inflight.get(line) ?? 0) + 1);
      try {
        // The first read is the connection: it is what the breaker judges.
        const opened = yield* this.open(model, effective, signal, Boolean(next), opts.computeWaitMs);
        iterator = opened.it;
        const it = iterator;
        let step = opened.step;

        while (!step.done) {
          const chunk = step.value;
          if (chunk.type === 'finish') {
            this.note(model, chunk, purpose);
            this.noteCache(model, effective, chunk, cacheAttempt);
            if (this.finished || this.observers.length)
              try {
                const call: FinishedCall = {
                  model,
                  purpose,
                  notebookId: effective.meta?.notebookId ?? null,
                  runId: currentContext()?.runId ?? null,
                  ms: Date.now() - cacheAttempt.startedAt,
                  costUsd: chunk.costUsd ?? priceOf(model, chunk.usage),
                };
                this.finished?.(call);
                this.tell((o) => o.finished?.(call));
              } catch {
                /* a counter never breaks an answer */
              }
          }
          if (!state.committed) {
            if (chunk.type === 'finish' && isRefusalFinish(chunk.finishReason)) {
              throw new ClassifiedError('refusal', `${model.display_name} declined (${chunk.finishReason})`);
            }
            held.push(chunk);
            if (chunk.type === 'text') heldText += chunk.delta;
            // Release as soon as the opening rules a refusal out (most answers,
            // after their first word), so nothing waits on the probe needlessly.
            const decided =
              heldText.length >= this.probeChars ||
              chunk.type === 'tool_call' ||
              chunk.type === 'tool_start' ||
              chunk.type === 'finish' ||
              (!continuing && cannotBeRefusal(heldText));
            if (decided) {
              if (!continuing && looksLikeRefusal(heldText)) {
                throw new ClassifiedError('refusal', `${model.display_name} declined the request`);
              }
              yield* commit();
            }
          } else {
            if (chunk.type === 'text') shown += chunk.delta;
            yield { type: 'chunk', modelId: model.id, chunk };
          }
          step = await it.next();
        }

        if (!state.committed) {
          if (!continuing && looksLikeRefusal(heldText))
            throw new ClassifiedError('refusal', `${model.display_name} declined the request`);
          yield* commit();
        }
        span.end('ok', { chars: shown.length });
        return;
      } catch (err) {
        // A stop is not the model's failure: the span says so, and the walk ends here.
        span.end('error', {
          error: err instanceof Error ? err.message : String(err),
          ...(signal.aborted ? { aborted: true } : {}),
        });
        await iterator?.return?.().catch(() => undefined);
        if (signal.aborted) throw err;
        const cls = classify(err);
        const detail = err instanceof Error ? err.message : String(err);
        // A rate limit with a short Retry-After: wait, then ask the same model again, before any fallback.
        const wait = err instanceof ClassifiedError ? err.retryAfterMs : undefined;
        if (
          !state.committed &&
          cls === 'transient' &&
          wait !== undefined &&
          wait <= SHORT_RETRY_AFTER_MS &&
          (asked.get(model.id) ?? 0) < SAME_MODEL_RETRIES
        ) {
          asked.set(model.id, (asked.get(model.id) ?? 0) + 1);
          // A little extra, so the retry does not land on the very edge of the window.
          await this.sleep(wait + 250, signal);
          i -= 1;
          continue;
        }
        // A dropped connection: ask the same model again after a short, growing pause, before any fallback.
        const redo = reconnects.get(model.id) ?? 0;
        if (
          !state.committed &&
          cls === 'transient' &&
          model.provider !== 'ollama' &&
          isConnectionError(err) &&
          redo < CONNECTION_BACKOFF_MS.length
        ) {
          reconnects.set(model.id, redo + 1);
          await this.sleep(CONNECTION_BACKOFF_MS[redo] as number, signal);
          i -= 1;
          continue;
        }
        const named = (err instanceof ClassifiedError || err instanceof AncileError) && err.code ? err : null;
        const attempt: FailedAttempt = {
          model: model.id,
          errorClass: cls,
          detail,
          ...(named?.code && { code: named.code }),
          ...(named?.title && { title: named.title }),
          ...(named?.hint && { hint: named.hint }),
          ...(err instanceof ClassifiedError && err.status !== undefined && { status: err.status }),
          ...(err instanceof ClassifiedError && wait !== undefined && { retryAfterMs: wait }),
        };
        attempts.push(attempt);
        // FR1b: a free offer that is gone or out of quota is marked here, before the walk moves on.
        this.tell((o) => o.failed?.(model, attempt));
        if (attempt.code === 'provider.no_credit') {
          try {
            this.onSourceOut?.(model, attempt);
          } catch {
            /* noting a source out must never fail the call */
          }
        }
        if (attempt.code === 'provider.model_not_permitted') {
          try {
            this.onModelRefused?.(model, attempt);
          } catch {
            /* noting a refusal must never fail the call */
          }
        }
        if (!next || !FALLBACKABLE.has(cls)) throw new ChainFailedError(attempts);
        yield { type: 'fallback', from: model.id, to: next.id, reason: cls, detail };
      } finally {
        const n = (this.inflight.get(line) ?? 1) - 1;
        if (n > 0) this.inflight.set(line, n);
        else this.inflight.delete(line);
      }
    }
  }
}
