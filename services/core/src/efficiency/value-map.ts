/**
 * ------------------------------------------------------------------
 *  Title    |  The value map: what each model costs you per task
 *  Ref      |  RF1a · contracts/efficiency.ts (ValueMap) · docs/
 *           |  api.md (Efficiency) · DESIGN.md §11.7
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  One dot per model and effort level from your own
 *           |  answers: typical time per task, typical cost per task
 *           |  as billed, and how often the answer was kept.
 *  How      |  Read the finished chat answers of the last 90 days
 *           |  (their usage was priced when each was written, cache
 *           |  reads and off-peak rates included, so a model whose
 *           |  price changed keeps its old answers' prices), sort
 *           |  them by task class and length, and group them. An
 *           |  answer was kept unless it was asked again or its
 *           |  question was edited. Under 10 tasks a dot is hollow.
 *  Note     |  Test notebooks, live tests and Flow lab trials are
 *           |  left out, as the signal layer leaves them out. Private
 *           |  notebooks are counted here, on this computer, and the
 *           |  map says when every dot comes from one.
 *           |  TODO(phase-6): Pro seam.
 * ------------------------------------------------------------------
 */

import {
  TASK_LENGTH_TOKENS,
  type TaskLength,
  VALUE_MIN_TASKS,
  type ValueDot,
  type ValueMap,
} from '@nvx/contracts';
import type { Sql } from 'postgres';

/** One finished answer, as the map reads it. Ids, numbers and flags only. */
export interface AnswerRow {
  model_id: string;
  effort: 'low' | 'medium' | 'high' | null;
  ms: number | null;
  cost_usd: number;
  input_tokens: number;
  output_tokens: number;
  cached_tokens: number;
  /** False when the provider reported no cache figures (not zero: unknown). */
  cache_reported: boolean | null;
  notebook_id: string | null;
  kept: boolean;
  /** A test notebook, a live test or a Flow lab trial. */
  excluded: boolean;
  private: boolean;
  /** RF1c: when it was answered (ISO). The weekly pass compares before and after a change. */
  at?: string | null;
}

export const VALUE_DAYS = 90;
export const TASK = 'chat.default';

export function lengthOf(r: Pick<AnswerRow, 'input_tokens' | 'output_tokens'>): TaskLength {
  const n = r.input_tokens + r.output_tokens;
  return n < TASK_LENGTH_TOKENS.short ? 'short' : n < TASK_LENGTH_TOKENS.medium ? 'medium' : 'long';
}

const median = (xs: number[]): number => {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? (s[m] as number) : ((s[m - 1] as number) + (s[m] as number)) / 2;
};

const LENGTHS: TaskLength[] = ['short', 'medium', 'long'];

/** Group answers into dots for one length (the busiest when none is asked for). */
export function valueMap(
  rows: readonly AnswerRow[],
  opts: { length?: TaskLength | null; nameOf?: (id: string) => string | null; days?: number } = {},
): ValueMap {
  const counted = rows.filter((r) => !r.excluded);
  const byLength = new Map<TaskLength, AnswerRow[]>(LENGTHS.map((l) => [l, []]));
  for (const r of counted) byLength.get(lengthOf(r))?.push(r);
  const lengths = LENGTHS.map((l) => ({ length: l, tasks: byLength.get(l)?.length ?? 0 })).filter(
    (l) => l.tasks > 0,
  );
  const busiest = [...lengths].sort((a, b) => b.tasks - a.tasks)[0]?.length ?? 'short';
  const length = opts.length && byLength.get(opts.length)?.length ? opts.length : busiest;
  const groups = new Map<string, AnswerRow[]>();
  for (const r of byLength.get(length) ?? []) {
    const k = `${r.model_id}\u0000${r.effort ?? ''}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const dots: ValueDot[] = [...groups.values()].map((g) => {
    const first = g[0] as AnswerRow;
    const timed = g.map((r) => r.ms).filter((ms): ms is number => typeof ms === 'number');
    const reported = g.filter((r) => r.cache_reported !== false);
    // Input counts cached reads with most providers; where it does not, the two add up.
    const read = reported.reduce(
      (n, r) => n + (r.input_tokens >= r.cached_tokens ? r.input_tokens : r.input_tokens + r.cached_tokens),
      0,
    );
    const cached = reported.reduce((n, r) => n + r.cached_tokens, 0);
    return {
      model_id: first.model_id,
      name: opts.nameOf?.(first.model_id) ?? first.model_id,
      effort: first.effort,
      tasks: g.length,
      ms: Math.round(median(timed)),
      cost_usd: median(g.map((r) => r.cost_usd)),
      kept: g.filter((r) => r.kept).length,
      cache_share: reported.length && read > 0 ? Math.round((cached / read) * 1000) / 1000 : null,
      hollow: g.length < VALUE_MIN_TASKS,
      private_only: g.every((r) => r.private),
    };
  });
  dots.sort((a, b) => b.tasks - a.tasks || (a.name < b.name ? -1 : 1));
  return {
    task: TASK,
    length,
    lengths,
    dots,
    days: opts.days ?? VALUE_DAYS,
    min_tasks: VALUE_MIN_TASKS,
    excluded: rows.length - counted.length,
    private_only: counted.length > 0 && counted.every((r) => r.private),
  };
}

/** Hover words: "Opus 5.5, low: 80 s, $0.55, kept 9 of 10". */
export function dotWords(
  d: Pick<ValueDot, 'name' | 'effort' | 'ms' | 'cost_usd' | 'kept' | 'tasks'>,
): string {
  const s = d.ms / 1000;
  const time = s < 10 ? `${s.toFixed(1)} s` : s < 120 ? `${Math.round(s)} s` : `${Math.round(s / 60)} min`;
  const cost =
    d.cost_usd === 0 ? 'free' : d.cost_usd < 0.01 ? `$${d.cost_usd.toFixed(4)}` : `$${d.cost_usd.toFixed(2)}`;
  return `${d.name}${d.effort ? `, ${d.effort}` : ''}: ${time}, ${cost}, kept ${d.kept} of ${d.tasks}`;
}

/* ---- the rows, from Postgres ---------------------------------------------------------------- */

export interface ValueSourceDeps {
  sql: Sql;
  workspaceId: string;
  /** Which of these notebooks keep their data on this computer. */
  privateOf: (notebookIds: string[]) => Promise<Set<string>>;
}

interface RawRow {
  model_id: string;
  usage: Record<string, unknown> | null;
  effort: string | null;
  notebook_id: string | null;
  notebook_title: string | null;
  run_kind: string | null;
  at: Date | string | null;
  redone: boolean;
  edited: boolean;
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0);

/** The answers of the last `days` days, newest first, at most 5,000. */
export async function answerRows(d: ValueSourceDeps, days = VALUE_DAYS): Promise<AnswerRow[]> {
  const raw = await d.sql<RawRow[]>`
    select m.created_at as at, m.model_id, m.usage, m.provenance->'effort'->>'level' as effort,
      t.notebook_id, n.title as notebook_title, r.kind as run_kind,
      exists (
        select 1 from core.messages s
        where s.parent_id = m.parent_id and s.role = 'assistant' and s.id <> m.id and s.created_at > m.created_at
      ) as redone,
      exists (select 1 from core.messages e where e.edit_of_id = m.parent_id) as edited
    from core.messages m
    join core.threads t on t.id = m.thread_id
    left join core.notebooks n on n.id = t.notebook_id
    left join core.runs r on r.id = m.run_id
    where t.workspace_id = ${d.workspaceId}
      and m.role = 'assistant' and m.status = 'complete' and m.deleted_at is null
      and m.model_id is not null and m.usage is not null
      and m.created_at > now() - make_interval(days => ${days})
    order by m.created_at desc
    limit 5000`;
  const notebooks = [...new Set(raw.map((r) => r.notebook_id).filter((x): x is string => !!x))];
  const priv = notebooks.length
    ? await d.privateOf(notebooks).catch(() => new Set(notebooks))
    : new Set<string>();
  return raw.map((r) => {
    const u = r.usage ?? {};
    const effort = r.effort === 'low' || r.effort === 'medium' || r.effort === 'high' ? r.effort : null;
    return {
      model_id: r.model_id,
      effort,
      ms: typeof u.ms === 'number' ? u.ms : null,
      cost_usd: num(u.cost_usd),
      input_tokens: num(u.input_tokens),
      output_tokens: num(u.output_tokens),
      cached_tokens: num(u.cached_tokens),
      cache_reported: typeof u.cache_reported === 'boolean' ? u.cache_reported : null,
      notebook_id: r.notebook_id,
      kept: !r.redone && !r.edited,
      // The live tests' own notebook, and anything a Flow lab trial wrote.
      excluded:
        /^Live tests\b/.test(r.notebook_title ?? '') || (r.run_kind !== null && r.run_kind !== 'chat_turn'),
      private: r.notebook_id ? priv.has(r.notebook_id) : false,
      at: r.at ? new Date(r.at).toISOString() : null,
    };
  });
}
