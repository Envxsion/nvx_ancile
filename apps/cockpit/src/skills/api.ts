/**
 * ------------------------------------------------------------------
 *  Title    |  Learned skills: queries, writes and words
 *  Ref      |  M13a · DESIGN.md §6.5 · contracts/skills.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What Memory › Skills reads and writes: the skills of
 *           |  every notebook, one skill with its waiting patches, the
 *           |  review (publish, edit, reject, apply or reject a patch),
 *           |  and saying that an answer worked well.
 *  How      |  React Query on GET /skills. A write invalidates the
 *           |  list. The words for what came of "This worked well" are
 *           |  a plain function of Core's answer, so the menu, the
 *           |  gallery and the tests say the same.
 *  Note     |  Nothing here decides whether a skill is fit to publish
 *           |  or a patch fit to apply: Core checks, and you read.
 * ------------------------------------------------------------------
 */

import type {
  Skill,
  SkillDetail,
  SkillList,
  SkillPatch,
  SkillSightingResult,
  UpdateSkillRequest,
} from '@nvx/contracts';
import { useQuery } from '@tanstack/react-query';
import { ApiCallError, api } from '../lib/api';
import { queryClient } from '../lib/query';
import { notify } from '../state/notify';

export const SKILL_KEYS = {
  all: ['skills'] as const,
  list: ['skills', 'list'] as const,
  one: (id: string) => ['skills', 'one', id] as const,
};

export function useSkills() {
  return useQuery({
    queryKey: SKILL_KEYS.list,
    queryFn: () => api.get<SkillList>('/skills'),
    staleTime: 15_000,
    retry: false,
  });
}

export function useSkillDetail(id: string, enabled: boolean) {
  return useQuery({
    queryKey: SKILL_KEYS.one(id),
    queryFn: () => api.get<SkillDetail>(`/skills/${id}`),
    enabled,
    staleTime: 0,
    retry: false,
  });
}

/** What waits for you: skills to review and changes to apply. The Memory tab's count. */
export function usePendingSkills(): number {
  const skills = useSkills().data?.skills ?? [];
  return skills.reduce((n, s) => n + (s.state === 'proposed' ? 1 : 0) + s.pending_patches, 0);
}

const refresh = () => queryClient.invalidateQueries({ queryKey: SKILL_KEYS.all });

export async function publishSkill(id: string): Promise<Skill> {
  const s = await api.post<Skill>(`/skills/${id}/publish`);
  await refresh();
  return s;
}

export async function rejectSkill(id: string): Promise<Skill> {
  const s = await api.post<Skill>(`/skills/${id}/reject`);
  await refresh();
  return s;
}

export async function editSkill(id: string, req: UpdateSkillRequest): Promise<Skill> {
  const s = await api.patch<Skill>(`/skills/${id}`, req);
  await refresh();
  return s;
}

/** `seenRev` is the revision whose diff you were looking at: Core refuses if the skill moved on. */
export async function applySkillPatch(id: string, patch: string, seenRev: number): Promise<Skill> {
  const s = await api.post<Skill>(`/skills/${id}/patches/${patch}/apply`, { seen_rev: seenRev });
  await refresh();
  return s;
}

export async function rejectSkillPatch(id: string, patch: string): Promise<Skill> {
  const s = await api.post<Skill>(`/skills/${id}/patches/${patch}/reject`);
  await refresh();
  return s;
}

/* ---- Words ---------------------------------------------------------------- */

/** What "This worked well" came to, in the words of a toast. */
export function workedWellWords(r: SkillSightingResult): { title: string; body?: string } {
  switch (r.outcome) {
    case 'proposed':
      return {
        title: 'A skill is waiting for your review',
        body: 'This kind of work has now gone well twice. Open Memory › Skills to read it and publish it.',
      };
    case 'linked':
      return { title: 'Noted', body: 'It joined a skill this notebook already has.' };
    case 'already':
      return { title: 'Already noted' };
    case 'declined':
      return {
        title: 'Noted, nothing to learn from it',
        body:
          r.reason === 'no_steps'
            ? 'This run used no tool that worked, so there are no steps to keep.'
            : r.reason === 'no_notebook'
              ? 'A thread outside a notebook has nowhere to keep a skill.'
              : r.reason === 'rejected_before'
                ? 'You turned this kind of skill down before.'
                : 'The notebook holds as many skills as it can, and you edited every one. Remove one to make room.',
      };
    default:
      return {
        title: 'Noted',
        body: 'A skill is proposed when the same kind of work goes well twice.',
      };
  }
}

/** The answer's menu: say this run went well. Says what came of it, in a toast. */
export async function markWorkedWell(runId: string): Promise<void> {
  try {
    const r = await api.post<SkillSightingResult>(`/runs/${runId}/rating`, { rating: 'good' });
    await refresh();
    const w = workedWellWords(r);
    notify({
      level: r.outcome === 'proposed' ? 'success' : 'info',
      title: w.title,
      ...(w.body && { body: w.body }),
    });
  } catch (e) {
    notify({
      level: 'warn',
      title: e instanceof ApiCallError ? e.body.error.title : 'That could not be noted',
      ...(e instanceof ApiCallError && { body: e.body.error.hint }),
    });
  }
}

/** The words of a refused write, for the line under a card. */
export const refusal = (e: unknown): string =>
  e instanceof ApiCallError ? `${e.body.error.title}. ${e.body.error.hint}` : 'That did not work. Try again.';

/** The skill as one line each for the editor's boxes, and back. */
export const lines = (xs: readonly string[]) => xs.join('\n');
export const fromLines = (s: string) =>
  s
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*(?:\d+\.|-)\s*/, '').trim())
    .filter(Boolean);
export const fromList = (s: string) =>
  s
    .split(/[,\n]/)
    .map((t) => t.trim())
    .filter(Boolean);

export type { Skill, SkillDetail, SkillPatch };
