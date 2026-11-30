/**
 * ------------------------------------------------------------------
 *  Title    |  Views: runs.recent and runs.timeline
 *  Ref      |  roadmap DI1, GU3 · spec DI3 §3.3
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  "What happened while I was away?": the run ledger's
 *           |  recent runs as a table (when, what, how it ended, how
 *           |  long, what it cost, why), and one run's steps in order
 *           |  as a timeline.
 *  How      |  runs.recent reads core.run_ledger (one row a run, no
 *           |  content: ids, counts, money and times) joined to the
 *           |  thread's title, newest first, and `failed` keeps the ones
 *           |  that did not finish. runs.timeline reads core.run_steps
 *           |  for one run (`latest` is the newest run in this thread,
 *           |  else in the workspace); a step is its kind, how it ended
 *           |  and when, and a tool step names the tool and nothing it
 *           |  was given or returned.
 *  Note     |  A thread's title can come from outside content, so the
 *           |  column carries the taint flag and is drawn as text only.
 * ------------------------------------------------------------------
 */

import type { ViewData } from '@nvx/contracts';
import type { ViewRunContext } from './registry';
import { dayWindow } from './usage';

const STOPPED: Record<string, string> = {
  person: 'You stopped it',
  stop_all: 'Everything was stopped',
  budget: 'It reached its budget',
  watchdog: 'It stopped making progress',
  permission: 'Permission was refused',
};

const KIND_WORDS: Record<string, string> = {
  chat_turn: 'Chat answer',
  agent: 'Agent run',
  research: 'Research',
  factcheck: 'Fact check',
  automation: 'Automation',
  diagnostic: 'Check',
  flow_try: 'Flow try',
  claude_code: 'Claude Code',
  engine: 'Engine',
};

const iso = (d: unknown): string | null => (d instanceof Date ? d.toISOString() : d ? String(d) : null);

export async function recentView(p: Record<string, unknown>, ctx: ViewRunContext): Promise<ViewData> {
  const days = Number(p.days);
  const failed = p.failed === true;
  const kind = typeof p.kind === 'string' ? p.kind : null;
  const w = dayWindow(ctx.tz, ctx.now(), days);
  const rows = await ctx.sql<
    {
      run_id: string;
      kind: string;
      status: string;
      queued_at: Date;
      active_ms: string | null;
      started_at: Date | null;
      ended_at: Date | null;
      cost_usd: string | null;
      error_code: string | null;
      stopped_by: string | null;
      title: string | null;
    }[]
  >`
    select l.run_id, l.kind, l.status, l.queued_at, l.active_ms, l.started_at, l.ended_at,
           l.cost_usd, l.error_code, l.stopped_by, t.title
      from core.run_ledger l
      left join core.threads t on t.id = l.thread_id
     where l.workspace_id = ${ctx.workspaceId}
       and l.queued_at >= ${w.from} and l.queued_at < ${w.to}
       and (${failed}::boolean = false or l.status in ('failed', 'cancelled') or l.error_code is not null)
       and (${kind}::text is null or l.kind = ${kind})
     order by l.queued_at desc, l.run_id desc
     limit 10000`;
  const out = rows.map((r) => {
    const took =
      r.active_ms !== null
        ? Number(r.active_ms)
        : r.started_at && r.ended_at
          ? r.ended_at.getTime() - r.started_at.getTime()
          : null;
    return {
      started: iso(r.queued_at),
      flow: r.title ?? KIND_WORDS[r.kind] ?? r.kind.replace(/_/g, ' '),
      step: KIND_WORDS[r.kind] ?? r.kind.replace(/_/g, ' '),
      status: r.status.replace(/_/g, ' '),
      took,
      cost: r.cost_usd === null ? null : Number(r.cost_usd),
      reason: r.stopped_by ? (STOPPED[r.stopped_by] ?? r.stopped_by) : (r.error_code ?? ''),
    };
  });
  return {
    shape: 'rows',
    columns: [
      { id: 'started', label: 'Started', format: 'date' },
      { id: 'flow', label: 'What', format: 'text', taint: true },
      { id: 'step', label: 'Kind', format: 'text' },
      { id: 'status', label: 'Status', format: 'text' },
      { id: 'took', label: 'Took', format: 'duration', align: 'end' },
      { id: 'cost', label: 'Cost', format: 'currency', align: 'end' },
      { id: 'reason', label: 'Why', format: 'text' },
    ],
    rows: out,
    total: out.length,
  };
}

const STEP_WORDS: Record<string, string> = {
  model: 'Model answered',
  model_call: 'Model answered',
  tool_call: 'Used a tool',
  approval_wait: 'Waited for your approval',
  question_wait: 'Waited for your answer',
  context: 'Read the context',
  retrieve: 'Looked in the sources',
};

const STEP_STATUS: Record<string, 'ok' | 'failed' | 'waiting' | 'skipped' | 'running'> = {
  succeeded: 'ok',
  failed: 'failed',
  uncertain: 'failed',
  waiting: 'waiting',
  skipped: 'skipped',
  in_progress: 'running',
};

/** Runs a person may call finished: they ended, or were cut short. A run still going is not one. */
const FINISHED = ['succeeded', 'failed', 'cancelled', 'interrupted'];

/** What the model reads about a run it can ask for: its id, what kind of run, how it ended. */
const runWords = (r: { run_id: string; kind: string; status: string }) =>
  `${r.run_id} (${KIND_WORDS[r.kind] ?? r.kind.replace(/_/g, ' ')}, ${r.status.replace(/_/g, ' ')})`;

/** Which run a timeline is for, and when there is none, a sentence that says which runs exist. */
export interface FoundRun {
  runId: string | null;
  empty?: string;
}

type FindCtx = Pick<ViewRunContext, 'sql' | 'workspaceId' | 'threadId' | 'notebookId'> & {
  /** The run that is asking: never the answer to "the last run". */
  runId?: string | null;
};

/**
 * "The last run" is the newest finished run the person can see: this thread's first, else this notebook's,
 * else any in the workspace, and never the run that is asking. A run id is looked up in this workspace.
 */
export async function findRun(asked: string, ctx: FindCtx): Promise<FoundRun> {
  const asking = ctx.runId ?? '';
  if (asked !== 'latest') {
    const [r] = await ctx.sql<{ run_id: string }[]>`
      select run_id from core.run_ledger where run_id = ${asked} and workspace_id = ${ctx.workspaceId} limit 1`;
    if (r) return { runId: r.run_id };
  } else {
    const [r] = await ctx.sql<{ run_id: string }[]>`
      select run_id from core.run_ledger
       where workspace_id = ${ctx.workspaceId}
         and status in ${ctx.sql(FINISHED)}
         and run_id <> ${asking}
       order by (thread_id = ${ctx.threadId}::text) desc nulls last,
                (notebook_id = ${ctx.notebookId}::text) desc nulls last,
                queued_at desc, run_id desc
       limit 1`;
    if (r) return { runId: r.run_id };
  }
  const others = await ctx.sql<{ run_id: string; kind: string; status: string }[]>`
    select run_id, kind, status from core.run_ledger
     where workspace_id = ${ctx.workspaceId} and run_id <> ${asking}
     order by queued_at desc, run_id desc limit 5`;
  const lead =
    asked === 'latest'
      ? 'There is no finished run to show yet.'
      : `No run ${JSON.stringify(asked.slice(0, 60))} is recorded here.`;
  return {
    runId: null,
    empty: others.length
      ? `${lead} Runs that exist, newest first: ${others.map(runWords).join('; ')}. Send one as params.run, or say so in words.`
      : `${lead} No run has been recorded at all, so say so in words.`,
  };
}

export async function timelineView(p: Record<string, unknown>, ctx: ViewRunContext): Promise<ViewData> {
  const found = await findRun(String(p.run ?? 'latest'), ctx);
  const runId = found.runId ?? '';
  const steps = runId
    ? await ctx.sql<
        {
          seq: number;
          kind: string;
          status: string;
          started_at: Date;
          ended_at: Date | null;
          tool: string | null;
        }[]
      >`
        select s.seq, s.kind, s.status, s.started_at, s.ended_at, s.input->>'tool' as tool
          from core.run_steps s
          join core.run_ledger l on l.run_id = s.run_id
         where s.run_id = ${runId} and l.workspace_id = ${ctx.workspaceId}
         order by s.seq limit 400`
    : [];
  const empty =
    found.empty ?? (steps.length ? undefined : `Run ${runId} has no recorded steps. Say so in words.`);
  return {
    shape: 'events',
    ...(empty && { empty }),
    events: steps.map((s) => ({
      id: `${runId}:${s.seq}`,
      at: s.started_at.toISOString(),
      end: iso(s.ended_at),
      label:
        s.kind === 'tool_call' && s.tool
          ? `Used ${String(s.tool).slice(0, 60)}`
          : (STEP_WORDS[s.kind] ?? s.kind.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase())),
      kind: s.kind,
      status: STEP_STATUS[s.status] ?? 'ok',
    })),
  };
}
