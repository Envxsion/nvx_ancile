/**
 * ------------------------------------------------------------------
 *  Title    |  Resume, hand over, hand to an engine, ask the agent
 *  Ref      |  ROADMAP.md HO2 · docs/api.md (Task state) · spec RL1 (3.8, HO2c)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The Task tab's actions, as calls to Core: check a run
 *           |  before it resumes, resume it, continue the thread on
 *           |  another model (with critical handover), show what would
 *           |  go to an engine, and open a thread about a run.
 *  How      |  Each call resolves to a result the panel shows in
 *           |  words; none throws. A refusal from Core is shown in
 *           |  Core's own words. The task state query is made stale
 *           |  after every call that changes the record, though the
 *           |  bus topic task.state.changed does the same.
 *  Note     |  Nothing here decides anything about a tool. Resume goes
 *           |  back through Core's gate on every step; a yes given
 *           |  earlier does not carry over.
 * ------------------------------------------------------------------
 */

import type {
  AskAgentResult,
  HandoverResult,
  HandToResult,
  HarnessId,
  ResumeCheck,
  ResumeResult,
  RunLedgerRow,
} from '@nvx/contracts';
import { useQuery } from '@tanstack/react-query';
import { notify } from '../state/notify';
import { ApiCallError, api } from './api';
import { queryClient } from './query';
import { taskKeys } from './taskstate';

export type Outcome<T> = { ok: true; value: T } | { ok: false; title: string; hint: string };

async function call<T>(run: () => Promise<T>, threadId?: string): Promise<Outcome<T>> {
  try {
    const value = await run();
    if (threadId) void queryClient.invalidateQueries({ queryKey: taskKeys.thread(threadId) });
    return { ok: true, value };
  } catch (error) {
    if (error instanceof ApiCallError)
      return { ok: false, title: error.body.error.title, hint: error.body.error.hint };
    return {
      ok: false,
      title: "That didn't reach Core",
      hint: 'Nothing changed. Check that NVX Ancile is running, then try again.',
    };
  }
}

/** The status of a run, for the one question the Task tab asks: is it waiting for you (interrupted)? */
export function useRunStatus(runId: string | null | undefined) {
  return useQuery({
    queryKey: ['run-row', runId ?? 'none'] as const,
    enabled: !!runId?.startsWith('run_'),
    queryFn: () => api.get<RunLedgerRow>(`/runs/${runId}`),
    select: (r) => r?.status ?? null,
    retry: false,
    staleTime: 10_000,
  });
}

export const checkResume = (runId: string, threadId?: string) =>
  call(() => api.post<ResumeCheck>(`/runs/${runId}/resume-check`), threadId);

export async function resumeRun(runId: string, threadId: string, acknowledged: boolean) {
  const r = await call(() => api.post<ResumeResult>(`/runs/${runId}/resume`, { acknowledged }), threadId);
  if (r.ok) {
    void queryClient.invalidateQueries({ queryKey: ['run-row', runId] });
    if (r.value.resumed)
      notify({ level: 'success', title: 'Run resumed', body: 'It carries on from where it stopped.' });
  }
  return r;
}

export const handOver = (
  threadId: string,
  req: { model_id: string; run_id: string; rev: number; critical?: boolean },
) => call(() => api.post<HandoverResult>(`/threads/${threadId}/handover`, req), threadId);

export const confirmHandover = (threadId: string) =>
  call(() => api.post<{ waiting: unknown }>(`/threads/${threadId}/handover/confirm`), threadId);

/** What would go to a harness and how, without recording anything. */
export const previewHandTo = (runId: string, harness: HarnessId) =>
  call(() => api.post<HandToResult>(`/runs/${runId}/hand-to`, { harness, preview: true }));

export async function askAgent(runId: string) {
  const r = await call(() => api.post<AskAgentResult>(`/runs/${runId}/ask`));
  if (r.ok) {
    void queryClient.invalidateQueries({ queryKey: ['threads'] });
    void import('../router').then(({ router }) =>
      router.navigate({ to: '/t/$threadId', params: { threadId: r.value.thread_id } }),
    );
  } else {
    notify({ level: 'error', title: r.title, body: r.hint });
  }
  return r;
}

/* ---- words (pure, so the tests read the same words the panel shows) ----------------------------------------- */

const plural = (n: number, one: string, many: string) =>
  `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`;

/** The head of a resume check: what it found, in a line. */
export function checkHeadline(c: Pick<ResumeCheck, 'lines' | 'clear'>): string {
  if (c.clear) return 'Nothing differs from when the run stopped.';
  const blocks = c.lines.filter((l) => l.severity === 'blocks').length;
  const asks = c.lines.length - blocks;
  if (blocks)
    return `${plural(blocks, 'thing stops', 'things stop')} this run resuming${asks ? `, and ${plural(asks, 'more is', 'more are')} for you to read` : ''}.`;
  return `${plural(asks, 'thing differs', 'things differ')} since the run stopped. Read ${asks === 1 ? 'it' : 'them'} before it carries on.`;
}
