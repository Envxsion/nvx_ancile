/**
 * ------------------------------------------------------------------
 *  Title    |  Handoff packs: the calls and the words
 *  Ref      |  ROADMAP.md CC5 · docs/api.md (Handoff packs)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  List a thread's handoff packs, write one, load one into
 *           |  a new thread or ready it for Claude Code, delete one,
 *           |  and say in plain words who wrote it, when, and whether
 *           |  the repository moved on since.
 *  How      |  TanStack Query for the list; plain calls for the rest
 *           |  that resolve to an outcome and never throw. A refusal
 *           |  is shown in Core's own words; a repository that moved
 *           |  on carries its commits so the panel can list them
 *           |  before asking again. The words are pure functions so
 *           |  the tests read what the panel shows.
 *  Note     |  Times are 12-hour (`whenLabel`). A pack is data for the
 *           |  next model and grants nothing.
 * ------------------------------------------------------------------
 */

import type {
  HandoffPack,
  HandoffPackList,
  HandoffPackView,
  LoadPackRequest,
  LoadPackResult,
  PackStale,
  WritePackRequest,
} from '@nvx/contracts';
import { useQuery } from '@tanstack/react-query';
import { ApiCallError, api } from '../lib/api';
import { queryClient } from '../lib/query';
import { whenLabel } from '../lib/recovery';

export const handoffKeys = {
  thread: (threadId: string) => ['handoff-packs', threadId] as const,
};

export function useHandoffPacks(threadId: string) {
  return useQuery({
    queryKey: handoffKeys.thread(threadId),
    queryFn: () => api.get<HandoffPackList>(`/threads/${encodeURIComponent(threadId)}/handoff-packs`),
    retry: false,
    staleTime: 5_000,
  });
}

export type Outcome<T> =
  | { ok: true; value: T }
  | { ok: false; title: string; hint: string; code: string | null; context: Record<string, unknown> };

async function call<T>(run: () => Promise<T>): Promise<Outcome<T>> {
  try {
    return { ok: true, value: await run() };
  } catch (error) {
    if (error instanceof ApiCallError) {
      const e = error.body.error;
      return {
        ok: false,
        title: e.title,
        hint: e.hint,
        code: e.code,
        context: (e.context ?? {}) as Record<string, unknown>,
      };
    }
    return {
      ok: false,
      title: "That didn't reach Core",
      hint: 'Nothing changed. Check that NVX Ancile is running, then try again.',
      code: null,
      context: {},
    };
  }
}

const refresh = (threadId: string) =>
  queryClient.invalidateQueries({ queryKey: handoffKeys.thread(threadId) });

export async function writeHandoff(threadId: string, req: Partial<WritePackRequest> = {}) {
  const r = await call(() =>
    api.post<HandoffPackView>(`/threads/${encodeURIComponent(threadId)}/handoff-packs`, {
      how: 'auto',
      ...req,
    }),
  );
  if (r.ok) void refresh(threadId);
  return r;
}

export async function removeHandoff(threadId: string, id: string) {
  const r = await call(() => api.del<void>(`/handoff-packs/${encodeURIComponent(id)}`));
  if (r.ok) void refresh(threadId);
  return r;
}

export const loadHandoff = (id: string, req: LoadPackRequest) =>
  call(() => api.post<LoadPackResult>(`/handoff-packs/${encodeURIComponent(id)}/load`, req));

/** What a refused load says about the commits since (`handoff.repo_moved`). */
export function commitsOf(context: Record<string, unknown>): { sha: string; subject: string }[] {
  const c = context.commits;
  return Array.isArray(c)
    ? c.flatMap((x) =>
        x && typeof (x as { sha?: unknown }).sha === 'string'
          ? [{ sha: (x as { sha: string }).sha, subject: String((x as { subject?: unknown }).subject ?? '') }]
          : [],
      )
    : [];
}

/* ---- words (pure) ------------------------------------------------------------------------------------------- */

const WHO: Record<HandoffPack['written_by'], string> = {
  person: 'written by you',
  state: "from the thread's task state",
  model: 'written by a model',
};

/** "2:10 pm, from the task state". */
export function writtenWords(p: Pick<HandoffPack, 'written_at' | 'written_by' | 'trigger'>): string {
  const how =
    p.trigger === 'checkpoint' ? ', at a checkpoint' : p.trigger === 'engine_change' ? ', for an engine' : '';
  return `${whenLabel(p.written_at)}, ${WHO[p.written_by]}${how}`;
}

/** The line for a repository that moved on; null while it is where it was (nothing to say). */
export function staleWords(s: PackStale): string | null {
  if (s.state === 'moved_on')
    return s.diverged
      ? 'The repository has changed since this was written: its history no longer holds that commit.'
      : `The repository has moved on: ${s.total} ${s.total === 1 ? 'commit' : 'commits'} since this was written.`;
  if (s.state === 'unknown')
    return 'The repository could not be read, so it is not known whether the work moved on.';
  return null;
}

/** The seam in a thread started from a pack, or in an answer an engine gave from one. */
export const seamWords = (writtenAt: string): string =>
  `Continued from a handoff written at ${whenLabel(writtenAt)}`;

/** The pack's own words as labelled lines, for reading it. Only what it says. */
export function packLines(p: HandoffPack): { label: string; items: string[] }[] {
  const b = p.body;
  const out: { label: string; items: string[] }[] = [{ label: 'Goal', items: [b.goal] }];
  const add = (label: string, items: string[]) => items.length && out.push({ label, items });
  add(
    'Decisions',
    b.decisions.map((d) => (d.why ? `${d.what} (because ${d.why})` : d.what)),
  );
  add('Open questions', b.open_questions);
  add('Done so far', b.done);
  add('Still to do', b.left_to_do);
  add('Do not repeat', b.avoid);
  add('Next step', b.next_step ? [b.next_step] : []);
  add('Where it stands', b.recap ? [b.recap] : []);
  add(
    'Sources',
    b.sources.map((s) => s.title || s.id),
  );
  return out;
}
