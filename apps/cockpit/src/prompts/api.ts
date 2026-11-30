/**
 * ------------------------------------------------------------------
 *  Title    |  Prompts, personas and transformations: queries and words
 *  Ref      |  W3 · spec W3 · contracts/prompts.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What the composer's "/" menu, the persona picker and the
 *           |  library read and write: saved prompts, personas, the
 *           |  choice of a persona for a thread, and a transformation
 *           |  run on a source.
 *  How      |  React Query on GET /prompts and GET /personas. A write
 *           |  puts Core's answer in the cache by invalidating the
 *           |  lists. Choosing a persona refreshes the thread and its
 *           |  scope, since it set a model and a tool preset there.
 *           |  The words are plain functions of the contract's values,
 *           |  so the dialogs, the gallery and the tests say the same.
 *  Note     |  Nothing here decides whether a persona's model may be
 *           |  used: Core says so (state, notices).
 * ------------------------------------------------------------------
 */

import {
  type CreatePersonaRequest,
  type CreatePromptRequest,
  type PersonaChosen,
  type PersonaList,
  type PersonaPrevious,
  type PersonaState,
  type PersonaView,
  type PromptList,
  type SavedPrompt,
  SKIP_WORDS,
  type TransformationRun,
  type UpdatePersonaRequest,
  type UpdatePromptRequest,
} from '@nvx/contracts';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { keys } from '../lib/data';
import { queryClient } from '../lib/query';
import { SCOPE_KEYS } from '../scopes/api';

export const PROMPT_KEYS = {
  all: ['prompts'] as const,
  list: (notebook: string | null, all: boolean) => ['prompts', 'list', notebook, all] as const,
  personas: (notebook: string | null, all: boolean) => ['prompts', 'personas', notebook, all] as const,
};

const place = (notebook: string | null, all: boolean) =>
  all ? 'all=1' : notebook ? `notebook=${encodeURIComponent(notebook)}` : '';

/** What a notebook sees (the workspace's own and its own), or with `all` everything saved. */
export function usePrompts(notebook: string | null, opts: { all?: boolean; enabled?: boolean } = {}) {
  const all = opts.all ?? false;
  return useQuery({
    queryKey: PROMPT_KEYS.list(notebook, all),
    queryFn: async () => (await api.get<PromptList>(`/prompts?${place(notebook, all)}`)).prompts,
    enabled: opts.enabled ?? true,
    staleTime: 30_000,
    retry: false,
  });
}

export function usePersonas(
  notebook: string | null,
  opts: { all?: boolean; enabled?: boolean; thread?: string } = {},
) {
  const all = opts.all ?? false;
  // For a thread, Core also says which models that thread may not use (a private notebook keeps to this computer).
  const thread = opts.thread ? `&thread=${encodeURIComponent(opts.thread)}` : '';
  return useQuery({
    queryKey: [...PROMPT_KEYS.personas(notebook, all), opts.thread ?? null] as const,
    queryFn: async () => (await api.get<PersonaList>(`/personas?${place(notebook, all)}${thread}`)).personas,
    enabled: opts.enabled ?? true,
    // A model can disappear overnight: a persona's state is read fresh when the picker opens.
    staleTime: 0,
    retry: false,
  });
}

const refresh = () => queryClient.invalidateQueries({ queryKey: PROMPT_KEYS.all });

export const createPrompt = async (req: Partial<CreatePromptRequest> & { name: string; body: string }) => {
  const p = await api.post<SavedPrompt>('/prompts', req);
  await refresh();
  return p;
};
export const updatePrompt = async (id: string, req: UpdatePromptRequest) => {
  const p = await api.patch<SavedPrompt>(`/prompts/${id}`, req);
  await refresh();
  return p;
};
export const deletePrompt = async (id: string) => {
  const r = await api.del<{ removed: SavedPrompt }>(`/prompts/${id}`);
  await refresh();
  return r.removed;
};

export const createPersona = async (
  req: Partial<CreatePersonaRequest> & { name: string; prompt: string },
) => {
  const p = await api.post<PersonaView>('/personas', req);
  await refresh();
  return p;
};
export const updatePersona = async (id: string, req: UpdatePersonaRequest) => {
  const p = await api.patch<PersonaView>(`/personas/${id}`, req);
  await refresh();
  return p;
};
export const deletePersona = async (id: string) => {
  await api.del(`/personas/${id}`);
  await refresh();
};

/** The thread, its list and its scope moved: a persona sets words, maybe a model and a tool preset. */
function threadMoved(threadId: string) {
  void queryClient.invalidateQueries({ queryKey: keys.thread(threadId) });
  void queryClient.invalidateQueries({ queryKey: keys.threads });
  void queryClient.invalidateQueries({ queryKey: SCOPE_KEYS.all });
  void queryClient.invalidateQueries({ queryKey: ['instructions'] });
}

/** Set a thread to a persona (null takes it off). Answers what was applied and what was not, and the way back. */
export async function choosePersona(threadId: string, personaId: string | null): Promise<PersonaChosen> {
  const r = await api.post<PersonaChosen>(`/threads/${threadId}/persona`, { persona_id: personaId });
  threadMoved(threadId);
  return r;
}

/** Put a thread back as a choice found it: only what that choice changed. */
export async function undoPersona(threadId: string, previous: PersonaPrevious): Promise<void> {
  await api.post<PersonaChosen>(`/threads/${threadId}/persona/undo`, previous);
  threadMoved(threadId);
}

export const runTransformation = (id: string, sourceId: string) =>
  api.post<TransformationRun>(`/transformations/${id}/run`, { source_id: sourceId });

/* ---- Words ---------------------------------------------------------------- */

/** The quiet line under a persona in the picker: what is wrong with it, or null. */
export function personaProblem(s: PersonaState): string | null {
  if (s.model === 'gone') return 'Its model is no longer available';
  if (s.model === 'not_ready') return 'Its model cannot answer right now';
  if (s.model === 'not_allowed') return 'Its model is not allowed in this notebook';
  if (s.tool_preset === 'missing') return 'Its tool preset is gone';
  return null;
}

/** What a finished run says in a sentence a person reads. */
export function runWords(r: TransformationRun, name: string): { title: string; body: string } {
  if (r.status === 'saved')
    return {
      title: `${name} saved a summary`,
      body: r.note ?? 'It is on the source now, and search can find it.',
    };
  const w = SKIP_WORDS[r.reason ?? 'empty'];
  return { title: w.title, body: [w.hint, r.note].filter(Boolean).join(' ') };
}
