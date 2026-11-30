/**
 * ------------------------------------------------------------------
 *  Title    |  Task state: where a run's record lives
 *  Ref      |  ROADMAP.md HO2 · spec RL1 (HO2a, HO2b)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Find, from a run id, the thread and notebook its state
 *           |  belongs to, how private it is, the title that stands in
 *           |  for the goal, and the run before it on its branch.
 *           |  Also what the service needs to find a branch's state:
 *           |  a thread's facts and the runs on the path to a message.
 *  How      |  Reads of core.runs, core.threads, core.notebooks and
 *           |  core.messages. The run before it is the nearest run on
 *           |  the ancestor path of the run's message that has a task
 *           |  state, so a branch starts from the state of the turns it
 *           |  grew from and never from a sibling branch. A run with no
 *           |  message (a diagnostic) falls back to the latest earlier
 *           |  run of the thread. A run with no thread has no task
 *           |  state.
 *  Note     |  The path walk is a recursive read over parent_id, capped
 *           |  at 20,000 steps. A thread-level private flag is not read:
 *           |  only the notebook's is.
 * ------------------------------------------------------------------
 */

import type { Sql } from 'postgres';
import type { ContextOf } from './recorder';

export function pgContextOf(sql: Sql): ContextOf {
  return async (runId) => {
    const [r] = await sql`
      select r.thread_id, r.message_id, t.title, t.notebook_id, coalesce(n.private, false) as private,
        case when r.message_id is not null then
          (with recursive anc as (
              select m.id, m.parent_id, coalesce(m.run_id, m.provenance #>> '{merge,state_run}') as run_id, 0 as d from core.messages m where m.id = r.message_id
              union all
              select p.id, p.parent_id, coalesce(p.run_id, p.provenance #>> '{merge,state_run}'), a.d + 1 from core.messages p
                join anc a on p.id = a.parent_id where a.d < 20000
            )
            select s.run_id from anc join core.task_states s on s.run_id = anc.run_id
            where anc.run_id <> r.id order by anc.d limit 1)
        else
          (select s.run_id from core.task_states s
            join core.runs prev on prev.id = s.run_id
            where s.thread_id = r.thread_id and s.run_id <> r.id and prev.created_at < r.created_at
            order by prev.created_at desc limit 1)
        end as base_run_id
      from core.runs r
      join core.threads t on t.id = r.thread_id
      left join core.notebooks n on n.id = t.notebook_id
      where r.id = ${runId}`;
    if (!r) return null;
    return {
      runId,
      threadId: String(r.thread_id),
      notebookId: (r.notebook_id as string | null) ?? null,
      private: Boolean(r.private),
      baseRunId: (r.base_run_id as string | null) ?? null,
      title: (r.title as string | null) ?? null,
    };
  };
}

/** A thread as the task-state service needs it. */
export interface ThreadFacts {
  notebook_id: string | null;
  private: boolean;
  title: string;
  active_head_id: string | null;
}

/** What the service asks of the message tree and the thread row. */
export interface PathSource {
  thread(threadId: string): Promise<ThreadFacts | null>;
  /** The run ids of the messages from `headId` back to the root, nearest first, each once. */
  runsOnPath(threadId: string, headId: string | null): Promise<string[]>;
  /**
   * GH1g B11: the kinds of outside text this run or its thread read (permissions/taint.ts), or null for none.
   * A fault is thrown, never read as "none". Absent: not asked (tests, and places with no taint ledger).
   */
  taintSources?(threadId: string, runId: string | null): Promise<string[] | null>;
}

export function pgPathSource(sql: Sql): PathSource {
  return {
    async taintSources(threadId, runId) {
      const rows = await sql<{ sources: string[] }[]>`
        select sources from core.run_taint
        where (kind = 'thread' and ref_id = ${threadId}) or (kind = 'run' and ref_id = ${runId ?? ''})`;
      const all = [...new Set(rows.flatMap((r) => r.sources))];
      return all.length ? all : null;
    },
    async thread(threadId) {
      const [r] = await sql`
        select t.title, t.notebook_id, t.active_head_id, coalesce(n.private, false) as private
        from core.threads t left join core.notebooks n on n.id = t.notebook_id
        where t.id = ${threadId}`;
      return r
        ? {
            notebook_id: (r.notebook_id as string | null) ?? null,
            private: Boolean(r.private),
            title: String(r.title ?? ''),
            active_head_id: (r.active_head_id as string | null) ?? null,
          }
        : null;
    },
    async runsOnPath(threadId, headId) {
      if (!headId) return [];
      const rows = await sql`
        with recursive anc as (
          select m.id, m.parent_id, coalesce(m.run_id, m.provenance #>> '{merge,state_run}') as run_id, 0 as d from core.messages m
            where m.id = ${headId} and m.thread_id = ${threadId}
          union all
          select p.id, p.parent_id, coalesce(p.run_id, p.provenance #>> '{merge,state_run}'), a.d + 1 from core.messages p
            join anc a on p.id = a.parent_id where a.d < 20000
        )
        select run_id from anc where run_id is not null order by d`;
      const seen = new Set<string>();
      for (const r of rows) seen.add(String(r.run_id));
      return [...seen];
    },
  };
}
