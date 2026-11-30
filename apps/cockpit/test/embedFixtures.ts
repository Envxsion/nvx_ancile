/**
 * SR4 test fixtures: a meaning-search job and its choices as Core answers them, and a way to serve
 * them by path. Shared by the row, the palette, the hint and the stream tests.
 */
import type { EmbeddingConfigView, EmbeddingOption, EmbeddingStatus } from '@nvx/contracts';

export const BGE_SMALL: EmbeddingOption = {
  model_id: 'local/bge-small-en-v1.5',
  name: 'BGE small',
  provider: 'local',
  local: true,
  installed: true,
  multilingual: false,
  dim: 384,
  locked: false,
  note: null,
};
export const BGE_M3: EmbeddingOption = {
  model_id: 'ollama/bge-m3',
  name: 'BGE-M3',
  provider: 'ollama',
  local: true,
  installed: true,
  multilingual: true,
  dim: 1024,
  locked: false,
  note: null,
};
export const NOMIC: EmbeddingOption = {
  model_id: 'ollama/nomic-embed-text',
  name: 'Nomic embed text',
  provider: 'ollama',
  local: true,
  installed: false,
  multilingual: false,
  dim: 768,
  locked: false,
  note: null,
};
export const OPENAI: EmbeddingOption = {
  model_id: 'openai/text-embedding-3-small',
  name: 'Text embedding 3 small',
  provider: 'openai',
  local: false,
  installed: true,
  multilingual: true,
  dim: 1536,
  locked: false,
  note: null,
};

/** The key the default model's vectors are stored under. */
export const SMALL_KEY = 'local/BAAI/bge-small-en-v1.5';
/** The key a gateway model is stored under: `gw/<model id>`. */
export const M3_KEY = 'gw/ollama/bge-m3';

export function configOf(over: Partial<EmbeddingConfigView> = {}): EmbeddingConfigView {
  return {
    model_id: BGE_SMALL.model_id,
    name: 'BGE small',
    local_model_id: BGE_SMALL.model_id,
    local_name: 'BGE small',
    options: [BGE_SMALL, BGE_M3, NOMIC],
    remote_unlocked: false,
    ...over,
  };
}

type Job = EmbeddingStatus['reembed'];

export function statusOf(
  over: Partial<Omit<EmbeddingStatus, 'reembed'>> & { reembed?: Partial<Job> } = {},
): EmbeddingStatus {
  const { reembed, ...rest } = over;
  return {
    active_model_key: SMALL_KEY,
    configured_model_key: SMALL_KEY,
    local_model_key: SMALL_KEY,
    waiting: 0,
    context: null,
    ...rest,
    reembed: {
      status: 'idle',
      target_model_key: null,
      total: 0,
      done: 0,
      percent: 0,
      error: null,
      reason: null,
      retry_at: null,
      started_at: null,
      finished_at: null,
      updated_at: null,
      ...reembed,
    },
  };
}

/** A job that is 42% of the way to BGE-M3. */
export const runningStatus = (over: Partial<Job> = {}) =>
  statusOf({
    configured_model_key: M3_KEY,
    reembed: { status: 'running', target_model_key: M3_KEY, total: 9800, done: 4120, percent: 42, ...over },
  });

/** Serve GET requests by path (the query string is ignored); a path with no route fails loudly. */
export function serve(
  get: { mockImplementation: (fn: (path: string) => Promise<unknown>) => unknown },
  routes: Record<string, () => unknown>,
): void {
  get.mockImplementation(async (path: string) => {
    const route = routes[path.split('?')[0] ?? path];
    if (!route) throw new Error(`no route for ${path}`);
    return route();
  });
}
