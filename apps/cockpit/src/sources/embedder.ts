/**
 * ------------------------------------------------------------------
 *  Title    |  Meaning search: data and words
 *  Ref      |  ROADMAP SR4 · docs/knowledge.md
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Everything the Cockpit knows about the model that
 *           |  searches by meaning: which one is in use, which are on
 *           |  offer, how far a switch has got, and the one line that
 *           |  says so. Settings → Knowledge and memory, the palette and the
 *           |  mixed-language hint all read it from here.
 *  How      |  React Query over /knowledge/embeddings (the job) and
 *           |  /knowledge/embeddings/config (the choice). The global
 *           |  events embed.progress and embed.reindex.started write
 *           |  into the cached job (onEmbedEvent), so Settings is
 *           |  live without polling; a slow poll only catches a
 *           |  dropped stream. The words are plain functions of the
 *           |  job, so every state is a table test.
 *  Note     |  Search keeps the old model until the new one is
 *           |  complete, so a switch in progress reads as pending:
 *           |  violet only while it runs, and paused or degraded is
 *           |  never an error toast. Core's cancel returns the job to
 *           |  idle and forgets the target; the "Stopped at 42%" line
 *           |  is therefore remembered here, for this session only.
 * ------------------------------------------------------------------
 */

import { EmbeddingConfigView, type EmbeddingOption, EmbeddingStatus, type GlobalEvent } from '@nvx/contracts';
import { type QueryClient, useQuery } from '@tanstack/react-query';
import { create } from 'zustand';
import { ApiCallError, api } from '../lib/api';
import { queryClient } from '../lib/query';
import { reportFailure } from '../ops/common';

// Never written to IndexedDB (lib/query.ts NOT_PERSISTED): a job that was running a week ago must not
// come back as running.
export const EMBED_STATUS_KEY = ['embeddings', 'status'] as const;
export const EMBED_CONFIG_KEY = ['embeddings', 'config'] as const;

export const EMBED_STATUS_PATH = '/knowledge/embeddings';
export const EMBED_CONFIG_PATH = '/knowledge/embeddings/config';

type EmbedEvent = Extract<GlobalEvent, { type: 'embed.progress' | 'embed.reindex.started' }>;

/* ---- Reading ------------------------------------------------------------ */

/**
 * The job, read through the contract so a Core that predates a field gets its default. The stream
 * keeps it live; the slow poll only catches a dropped connection while a job runs or waits.
 */
export function useEmbedStatus(opts: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: EMBED_STATUS_KEY,
    queryFn: () => api.get<EmbeddingStatus>(EMBED_STATUS_PATH, EmbeddingStatus),
    enabled: opts.enabled ?? true,
    staleTime: 15_000,
    refetchInterval: (q) => {
      const s = q.state.data?.reembed.status;
      return s === 'running' || s === 'paused' ? 30_000 : false;
    },
  });
}

/** The choice: the model in use, the ones on offer, and whether Pro unlocks a provider or node. */
export function useEmbedConfig(opts: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: EMBED_CONFIG_KEY,
    queryFn: () => api.get<EmbeddingConfigView>(EMBED_CONFIG_PATH, EmbeddingConfigView),
    enabled: opts.enabled ?? true,
    staleTime: 30_000,
  });
}

/**
 * A failed read as the row shows it. Core says "The knowledge service is not answering" when
 * Knowledge is down; here, where the row is the only thing that needs it, it reads as the state it
 * is. Core being down is the connection banner's to say, so every other failure keeps its words.
 */
export function readFailure(error: unknown): unknown {
  if (error instanceof ApiCallError && error.body.error.code === 'knowledge.unavailable')
    return new ApiCallError(error.status, {
      error: { ...error.body.error, title: 'The knowledge service is not running.' },
    });
  return error;
}

/* ---- Names -------------------------------------------------------------- */

/** The key a gateway model is stored under (SR4 D2): `gw/<model id>`, with `:` as `-`. */
export const keyOfModelId = (modelId: string): string => `gw/${modelId.replaceAll(':', '-')}`;

const norm = (s: string) => s.toLowerCase().replaceAll(':', '-').replaceAll('_', '-');
const tail = (s: string) => norm(s).split('/').pop() ?? '';

/** A stored key read as a person would: its last part ("gw/ollama/bge-m3" is "bge-m3"). */
export function prettyKey(key: string): string {
  return key.split('/').pop() || key;
}

/** The option a stored model key belongs to, or undefined (it was removed, or Core does not list it). */
export function optionForKey(
  key: string | null | undefined,
  options: readonly EmbeddingOption[],
): EmbeddingOption | undefined {
  if (!key) return undefined;
  const exact = options.find((o) => o.model_id === key || keyOfModelId(o.model_id) === key);
  if (exact) return exact;
  const t = tail(key);
  return options.find((o) => tail(o.model_id) === t);
}

/** The name to show for a stored model key: the option's name, else the key's last part. */
export function modelLabel(key: string | null | undefined, options: readonly EmbeddingOption[]): string {
  if (!key) return '';
  return optionForKey(key, options)?.name ?? prettyKey(key);
}

/**
 * The option the mixed-language hint points at. Core names it as a model id; when that is not on
 * the list, the first multilingual model that is not behind Pro stands in.
 */
export function suggestedOption(
  model: string | null | undefined,
  options: readonly EmbeddingOption[],
): EmbeddingOption | undefined {
  const named = model ? optionForKey(model, options) : undefined;
  if (named && !named.locked) return named;
  const open = options.filter((o) => o.multilingual && !o.locked);
  return open.find((o) => o.local) ?? open[0];
}

/* ---- The words ---------------------------------------------------------- */

const n = (v: number) => v.toLocaleString('en-GB');
const passages = (v: number) => `${n(v)} ${v === 1 ? 'passage' : 'passages'}`;
const sentence = (s: string) => (/[.!?]$/.test(s.trim()) ? s.trim() : `${s.trim()}.`);

/** A job that was cancelled in this session: what it was doing, so the line can say so. */
export interface Stopped {
  /** The stored key of the model that was being switched to. */
  targetKey: string | null;
  /** The option it was, when Core still lists it: choosing it again carries on. */
  modelId: string | null;
  percent: number;
}

export const useEmbedStopped = create<{ stopped: Stopped | null; set: (s: Stopped | null) => void }>(
  (set) => ({ stopped: null, set: (stopped) => set({ stopped }) }),
);

export interface StatusLine {
  text: string;
  /** Violet: the job is running. Nothing else is. */
  live: boolean;
  /** Shown as a bar with a text value; only while it runs. */
  percent: number | null;
}

/**
 * The one line under the model choice, or null when there is nothing to say. Search keeps reading
 * the old model while a new one is made, and every line that is about a switch says so.
 */
export function statusLine(
  status: EmbeddingStatus,
  label: (key: string | null) => string,
  stopped: Stopped | null,
): StatusLine | null {
  const r = status.reembed;
  const active = status.active_model_key ? label(status.active_model_key) : null;
  const still = active ? ` Search still uses ${active}.` : '';
  const target = r.target_model_key ? label(r.target_model_key) : 'the new model';
  switch (r.status) {
    case 'running':
      return {
        text:
          r.total > 0
            ? `Re-embedding ${n(r.done)} of ${passages(r.total)} (${r.percent}%).${still}`
            : `Getting ready to re-embed.${still}`,
        live: true,
        percent: r.total > 0 ? r.percent : null,
      };
    case 'paused': {
      const text =
        r.reason === 'ollama_down'
          ? `Waiting for Ollama.${still}`
          : r.reason === 'budget'
            ? 'Paused: the monthly limit is reached.'
            : r.reason === 'pro_needed'
              ? `Paused: Pro is needed to use ${target}.${still}`
              : `Waiting for ${target}.${still}`;
      return { text, live: false, percent: null };
    }
    case 'failed':
      return {
        text: r.error
          ? `${sentence(r.error.title)} ${r.error.hint}`
          : `Could not switch to ${target}. Choose it again to try once more.`,
        live: false,
        percent: null,
      };
    default:
      break;
  }
  // Idle. A cancel in this session leaves no target behind; say where it stopped.
  if (stopped && !r.target_model_key) {
    const again = stopped.targetKey ? label(stopped.targetKey) : 'it';
    return {
      text: `Stopped at ${stopped.percent}%.${still} Choose ${again} again to carry on.`,
      live: false,
      percent: null,
    };
  }
  if (status.waiting > 0)
    return { text: `${passages(status.waiting)} waiting for vectors.`, live: false, percent: null };
  // No model has made a vector yet: there is nothing in the store to embed.
  if (!status.active_model_key) return { text: 'Nothing to embed yet.', live: false, percent: null };
  return null;
}

/** The second line, while the chunk-context job has something to say. */
export function contextLine(ctx: EmbeddingStatus['context']): string | null {
  if (!ctx?.enabled) return null;
  switch (ctx.state) {
    case 'working':
      return `Passage context: ${n(ctx.done)} of ${n(ctx.total)}`;
    case 'waiting':
      return `Passage context: ${n(ctx.done)} of ${n(ctx.total)}, waiting for a quiet moment`;
    case 'limit':
      return `Passage context: ${n(ctx.today)} of ${n(ctx.per_day)} today, carries on tomorrow`;
    default:
      return null;
  }
}

/** The same job under Details, where it may also say why it is quiet. */
export function contextDetail(ctx: EmbeddingStatus['context']): string {
  if (!ctx?.enabled || ctx.state === 'off')
    return 'Passage context is off. You can turn it on in Settings → Extensions and automations.';
  if (ctx.state === 'no_model')
    return 'Passage context needs a small model on this computer, and none is available yet.';
  if (ctx.state === 'done') return `Passage context: written for all ${passages(ctx.total)}.`;
  return contextLine(ctx) ?? '';
}

/** Which of Cancel and Resume apply: the buttons, and the palette's two commands. */
export function embedControls(
  status: EmbeddingStatus | undefined,
  stopped: Stopped | null,
): { cancel: boolean; resume: boolean } {
  const s = status?.reembed.status;
  return {
    cancel: s === 'running' || s === 'paused',
    resume: s === 'paused' || (s === 'idle' && !!stopped && !status?.reembed.target_model_key),
  };
}

/* ---- The stream --------------------------------------------------------- */

/**
 * The cached job as a progress event leaves it. A running job has no error and no waiting time;
 * the details of a pause or a failure (retry_at, the error) come from the next read.
 */
export function applyEmbedEvent(prev: EmbeddingStatus, e: EmbedEvent): EmbeddingStatus {
  if (e.type === 'embed.reindex.started')
    return {
      ...prev,
      reembed: {
        ...prev.reembed,
        status: 'running',
        target_model_key: e.target_model_key,
        total: e.total,
        done: 0,
        percent: 0,
        error: null,
        reason: null,
        retry_at: null,
      },
    };
  return {
    ...prev,
    reembed: {
      ...prev.reembed,
      status: e.status,
      target_model_key: e.target_model_key,
      total: e.total,
      done: e.done,
      percent: e.percent,
      reason: e.reason ?? null,
      error: e.status === 'failed' ? prev.reembed.error : null,
      retry_at: e.status === 'paused' ? prev.reembed.retry_at : null,
    },
  };
}

/**
 * embed.progress and embed.reindex.started. A running job only moves the cached figures (the event
 * is throttled by Knowledge). Anything else, and a new job, is read again: the error, the retry
 * time, the passages still waiting and the model search now uses all come from the read.
 */
export function onEmbedEvent(e: EmbedEvent, qc: QueryClient): void {
  const running = e.type === 'embed.reindex.started' || e.status === 'running';
  if (running) useEmbedStopped.getState().set(null);
  qc.setQueryData<EmbeddingStatus>(EMBED_STATUS_KEY, (prev) => (prev ? applyEmbedEvent(prev, e) : prev));
  if (running && e.type === 'embed.progress') return;
  void qc.invalidateQueries({ queryKey: EMBED_STATUS_KEY });
  if (e.type === 'embed.progress' && e.status === 'idle') {
    // A finished switch changes what search reads; the languages hint and the options follow it.
    void qc.invalidateQueries({ queryKey: EMBED_CONFIG_KEY });
    void qc.invalidateQueries({ queryKey: ['notebook-languages'] });
  }
}

/* ---- Doing -------------------------------------------------------------- */

/** Stop the job. Vectors already made are kept for 14 days, so choosing the model again carries on. */
export async function cancelReembed(): Promise<void> {
  const before = queryClient.getQueryData<EmbeddingStatus>(EMBED_STATUS_KEY)?.reembed;
  const options = queryClient.getQueryData<EmbeddingConfigView>(EMBED_CONFIG_KEY)?.options ?? [];
  try {
    const next = await api.post<EmbeddingStatus>('/knowledge/embeddings/cancel', undefined, EmbeddingStatus);
    queryClient.setQueryData(EMBED_STATUS_KEY, next);
    if (before && (before.status === 'running' || before.status === 'paused'))
      useEmbedStopped.getState().set({
        targetKey: before.target_model_key,
        modelId: optionForKey(before.target_model_key, options)?.model_id ?? null,
        percent: before.percent,
      });
  } catch (error) {
    reportFailure(error, 'Cancelling the re-embed');
  }
}

/**
 * Carry on: a paused job looks again at once; a cancelled one is chosen again, which is how Core
 * picks up the vectors it kept.
 */
export async function resumeReembed(): Promise<void> {
  const status = queryClient.getQueryData<EmbeddingStatus>(EMBED_STATUS_KEY);
  const stopped = useEmbedStopped.getState().stopped;
  try {
    if (status?.reembed.status === 'idle' && stopped?.modelId) {
      const view = await api.put<EmbeddingConfigView>(
        EMBED_CONFIG_PATH,
        { model_id: stopped.modelId },
        EmbeddingConfigView,
      );
      queryClient.setQueryData(EMBED_CONFIG_KEY, view);
      void queryClient.invalidateQueries({ queryKey: EMBED_STATUS_KEY });
    } else {
      const next = await api.post<EmbeddingStatus>(
        '/knowledge/embeddings/resume',
        undefined,
        EmbeddingStatus,
      );
      queryClient.setQueryData(EMBED_STATUS_KEY, next);
    }
    useEmbedStopped.getState().set(null);
  } catch (error) {
    reportFailure(error, 'Resuming the re-embed');
  }
}

/* ---- Asking Settings to show the row ------------------------------------ */

/**
 * Something outside Settings (the palette, the mixed-language hint) asks for the Meaning search row
 * to be scrolled to and its choice focused. `model` names the option to point at; the row marks it
 * "Suggested" and changes nothing. The row clears the request once it has acted on it.
 */
export const useEmbedderFocus = create<{
  request: { model: string | null; at: number } | null;
  ask: (model?: string | null) => void;
  clear: () => void;
}>((set) => ({
  request: null,
  ask: (model = null) => set({ request: { model, at: Date.now() } }),
  clear: () => set({ request: null }),
}));
