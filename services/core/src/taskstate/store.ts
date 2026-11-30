/**
 * ------------------------------------------------------------------
 *  Title    |  Task state: the log, its cache and who may read it
 *  Ref      |  ROADMAP.md HO2 · spec RL1 (HO2a) · migration 0064
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Append events to a run's state log, keep the folded
 *           |  state next to it, and hand the state to a reader only
 *           |  if its scope allows (no privacy widening).
 *  How      |  `TaskStateLog` holds all the rules once: it validates
 *           |  each event against the closed list, refuses what an
 *           |  extension has not declared, numbers events, folds each
 *           |  onto the cached state and writes both in one
 *           |  transaction per run. `PgTaskBackend` (core.run_state_
 *           |  events, core.task_states) and `MemoryTaskBackend` only
 *           |  store. A run's first event creates its row from the
 *           |  state of the run before it; a new thread's goal is its
 *           |  title, marked "title", until the first refresh.
 *  Note     |  `expectedRev` lets a second window be refused with
 *           |  `task_state.changed_since` instead of overwriting. The
 *           |  cache can always be rebuilt from the log (`rebuild`).
 *           |  Every committed write calls `onChanged` (ids and the new
 *           |  revision), which main.ts turns into the bus topic
 *           |  task.state.changed. `appendMany` writes several events
 *           |  in one transaction and one revision step.
 * ------------------------------------------------------------------
 */

import {
  AncileError,
  canReadState,
  DEFAULT_TRUST,
  EXTENSION_KIND,
  type RunStateEvent,
  STATE_EVENT_VERSION,
  StateEventBody,
  type StateScopeRef,
  type StateTrust,
  TASK_STATE_VERSION,
  TaskState,
  type TaskStateRow,
  upcastStateEvent,
} from '@nvx/contracts';
import type { Sql } from 'postgres';
import { applyEvent, foldEvents, startFrom } from './fold';

/** Where a run's record lives: the thread, the notebook, how private, what it continues, what to call the goal. */
export interface RunStateContext {
  runId: string;
  threadId: string;
  notebookId: string | null;
  private: boolean;
  /** The run before this one on the same branch, whose state this run starts from. */
  baseRunId: string | null;
  /** The thread's title: the goal until the first refresh. */
  title?: string | null;
  principal?: string | null;
}

export interface AppendInput {
  kind: string;
  payload: unknown;
  /** Who is believed. Defaults per kind (DEFAULT_TRUST). */
  trust?: StateTrust;
  /** What caused it: a run, a tool call, an approval. Defaults to the run. */
  cause?: string;
  /** Refuse unless the cached row is at this revision (a second window, a person's edit). */
  expectedRev?: number;
}

export interface AppendResult {
  seq: number;
  rev: number;
  state: TaskState;
}

/** The storage under the log. One call at a time per run. */
export interface TaskBackend {
  withRun<T>(runId: string, fn: (tx: TaskTx) => Promise<T>): Promise<T>;
  events(runId: string): Promise<RunStateEvent[]>;
  row(runId: string): Promise<TaskStateRow | null>;
  latestForThread(threadId: string): Promise<TaskStateRow | null>;
  /** When one event was written (ISO), or null if there is no such event. */
  eventAt(runId: string, seq: number): Promise<string | null>;
}

export interface TaskTx {
  row(runId: string): Promise<TaskStateRow | null>;
  insertEvent(
    e: RunStateEvent,
    scope: { threadId: string; notebookId: string | null; private: boolean },
  ): Promise<void>;
  putRow(row: TaskStateRow): Promise<void>;
}

export const changedSince = (have: number, want: number, state: TaskState) =>
  new AncileError({
    code: 'task_state.changed_since',
    title: 'The task state changed since you opened it',
    hint: 'Reload it to see the newer version, then make your change again.',
    status: 409,
    errorClass: 'permanent',
    context: { rev: have, expected_rev: want, state },
  });

export class TaskStateLog {
  constructor(
    private readonly backend: TaskBackend,
    private readonly now: () => Date = () => new Date(),
    /** Called after each committed write with ids and the new revision (the bus topic task.state.changed). */
    private readonly onChanged?: (c: { thread: string; run: string; rev: number }) => void,
  ) {}

  /** Check an event against the closed list. An extension's kind is refused until its fields are declared. */
  static prepare(input: AppendInput): StateEventBody {
    if (EXTENSION_KIND.test(input.kind) || input.kind.startsWith('ext:'))
      throw new AncileError({
        code: 'run_state.undeclared_field',
        title: 'An extension wrote a field it has not declared',
        hint: 'The extension must declare the field in its manifest. Nothing was recorded.',
        status: 422,
        errorClass: 'policy',
        context: { kind: input.kind },
      });
    const parsed = StateEventBody.safeParse({ kind: input.kind, payload: input.payload });
    if (!parsed.success)
      throw new AncileError({
        code: 'run_state.invalid_event',
        title: 'That task-state event is not in the list Ancile records',
        hint: 'Check the kind and keep every line short, with paths relative to the project folder.',
        status: 422,
        errorClass: 'bug',
        context: { kind: input.kind, issues: parsed.error.issues.slice(0, 5).map((i) => i.message) },
      });
    return parsed.data;
  }

  async append(ctx: RunStateContext, input: AppendInput): Promise<AppendResult> {
    return this.appendMany(
      ctx,
      [input],
      input.expectedRev !== undefined ? { expectedRev: input.expectedRev } : {},
    );
  }

  /**
   * Several events in one transaction: all land, with one revision step, or none do. A refresh or a person's
   * edit of several lines is one change to a second window, and a fault part way leaves nothing half-written.
   */
  async appendMany(
    ctx: RunStateContext,
    inputs: readonly AppendInput[],
    opts: { expectedRev?: number } = {},
  ): Promise<AppendResult> {
    const bodies = inputs.map((i) => TaskStateLog.prepare(i));
    if (!bodies.length) {
      const row = await this.backend.row(ctx.runId);
      return { seq: row?.last_seq ?? 0, rev: row?.rev ?? 0, state: row?.state ?? emptyBase() };
    }
    const result = await this.backend.withRun(ctx.runId, async (tx) => {
      let row = await tx.row(ctx.runId);
      if (opts.expectedRev !== undefined && (row?.rev ?? 0) !== opts.expectedRev)
        throw changedSince(row?.rev ?? 0, opts.expectedRev, row?.state ?? emptyBase());
      const scope = { threadId: ctx.threadId, notebookId: ctx.notebookId, private: ctx.private };
      const pending: { body: StateEventBody; trust: StateTrust; cause: string }[] = [];
      if (!row) {
        const base = ctx.baseRunId ? await tx.row(ctx.baseRunId) : null;
        const state = startFrom(base?.state ?? null);
        row = {
          run_id: ctx.runId,
          thread_id: ctx.threadId,
          notebook_id: ctx.notebookId,
          private: ctx.private,
          base_run_id: ctx.baseRunId,
          state,
          last_seq: state.last_seq,
          v: TASK_STATE_VERSION,
          rev: 0,
          updated_at: this.now().toISOString(),
        };
        const title = oneLine(ctx.title ?? '', 300);
        // A new thread's goal is its title, marked, until a refresh or the person says better.
        if (!state.goal && title && !bodies.some((b) => b.kind === 'goal.set'))
          pending.push({
            body: { kind: 'goal.set', payload: { text: title, source: 'title' } },
            trust: 'own',
            cause: `run:${ctx.runId}`,
          });
      }
      bodies.forEach((body, i) => {
        const input = inputs[i] as AppendInput;
        pending.push({
          body,
          trust: input.trust ?? DEFAULT_TRUST[body.kind],
          cause: input.cause ?? `run:${ctx.runId}`,
        });
      });
      let state = row.state;
      let seq = row.last_seq;
      for (const p of pending) {
        seq += 1;
        const at = this.now().toISOString();
        await tx.insertEvent(
          {
            run_id: ctx.runId,
            seq,
            v: STATE_EVENT_VERSION,
            at,
            principal: ctx.principal ?? null,
            cause: p.cause,
            trust: p.trust,
            body: p.body,
          },
          scope,
        );
        state = applyEvent(state, seq, p.body, p.trust);
      }
      row = { ...row, state, last_seq: seq, rev: row.rev + 1, updated_at: this.now().toISOString() };
      await tx.putRow(row);
      return { seq, rev: row.rev, state };
    });
    // It is written. Tell whoever listens that this thread's state moved; a fault there never undoes it.
    try {
      this.onChanged?.({ thread: ctx.threadId, run: ctx.runId, rev: result.rev });
    } catch {
      /* the state is the record; the message only says it moved */
    }
    return result;
  }

  events(runId: string): Promise<RunStateEvent[]> {
    return this.backend.events(runId);
  }

  /** The cached state of a run. */
  get(runId: string): Promise<TaskStateRow | null> {
    return this.backend.row(runId);
  }

  /** When one event of a run was written. */
  eventAt(runId: string, seq: number): Promise<string | null> {
    return this.backend.eventAt(runId, seq);
  }

  /**
   * The state of a thread: its latest run's. Returns null both when there is none and when the reader's
   * scope may not see it, so the answer never says that a more private record exists.
   */
  async forThread(reader: StateScopeRef, threadId: string): Promise<TaskStateRow | null> {
    const row = await this.backend.latestForThread(threadId);
    if (!row) return null;
    const scope: StateScopeRef = {
      level: row.private ? 'private' : row.notebook_id ? 'notebook' : 'workspace',
      notebook_id: row.notebook_id,
    };
    return canReadState(reader, scope) ? row : null;
  }

  /** Fold the log again from the run before it. The cache must equal this; a test says so. */
  async rebuild(runId: string): Promise<TaskState> {
    const row = await this.backend.row(runId);
    const base = row?.base_run_id ? await this.backend.row(row.base_run_id) : null;
    const events = await this.backend.events(runId);
    return foldEvents(startFrom(base?.state ?? null), events);
  }
}

const emptyBase = (): TaskState => foldEvents(null, []);

function oneLine(s: string, max: number): string {
  return s.replace(/\s+/g, ' ').trim().slice(0, max).trim();
}

/** Read stored rows at the current version; a row from a newer Ancile is skipped, not guessed at. */
export function readEvents(rows: readonly Record<string, unknown>[]): RunStateEvent[] {
  const out: RunStateEvent[] = [];
  for (const r of rows) {
    const up = upcastStateEvent({
      v: Number(r.v),
      body: { kind: r.kind, payload: r.payload },
    });
    if (!up) continue;
    const body = StateEventBody.safeParse(up.body);
    if (!body.success) continue;
    out.push({
      run_id: String(r.run_id),
      seq: Number(r.seq),
      v: up.v,
      at: r.at instanceof Date ? r.at.toISOString() : String(r.at),
      principal: (r.principal as string | null) ?? null,
      cause: String(r.cause),
      trust: r.trust as StateTrust,
      body: body.data,
    });
  }
  return out.sort((a, b) => a.seq - b.seq);
}

// ---- memory (tests, and a Core with no database) ----

export class MemoryTaskBackend implements TaskBackend {
  readonly log = new Map<string, RunStateEvent[]>();
  readonly rows = new Map<string, TaskStateRow>();
  private readonly chains = new Map<string, Promise<unknown>>();

  async withRun<T>(runId: string, fn: (tx: TaskTx) => Promise<T>): Promise<T> {
    const prev = this.chains.get(runId) ?? Promise.resolve();
    const result = prev.then(async () => {
      // Work on copies; keep them only if fn succeeds, as a transaction would.
      const events = [...(this.log.get(runId) ?? [])];
      let row = this.rows.get(runId) ?? null;
      const out = await fn({
        row: async (id) => (id === runId ? row : (this.rows.get(id) ?? null)),
        insertEvent: async (e) => {
          if (events.some((x) => x.seq === e.seq)) throw new Error('duplicate seq');
          events.push(structuredClone(e));
        },
        putRow: async (r) => {
          row = structuredClone(r);
        },
      });
      this.log.set(runId, events);
      if (row) this.rows.set(runId, row);
      return out;
    });
    this.chains.set(
      runId,
      result.catch(() => undefined),
    );
    return result;
  }

  async events(runId: string): Promise<RunStateEvent[]> {
    return structuredClone(this.log.get(runId) ?? []);
  }
  async row(runId: string): Promise<TaskStateRow | null> {
    const r = this.rows.get(runId);
    return r ? structuredClone(r) : null;
  }
  async eventAt(runId: string, seq: number): Promise<string | null> {
    return this.log.get(runId)?.find((e) => e.seq === seq)?.at ?? null;
  }
  async latestForThread(threadId: string): Promise<TaskStateRow | null> {
    const mine = [...this.rows.values()].filter((r) => r.thread_id === threadId);
    mine.sort((a, b) => b.updated_at.localeCompare(a.updated_at) || b.last_seq - a.last_seq);
    return mine[0] ? structuredClone(mine[0]) : null;
  }
}

// ---- postgres ----

function toRow(r: Record<string, unknown>): TaskStateRow | null {
  const state = TaskState.safeParse(r.state);
  if (!state.success) return null;
  return {
    run_id: String(r.run_id),
    thread_id: String(r.thread_id),
    notebook_id: (r.notebook_id as string | null) ?? null,
    private: Boolean(r.private),
    base_run_id: (r.base_run_id as string | null) ?? null,
    state: state.data,
    last_seq: Number(r.last_seq),
    v: Number(r.v),
    rev: Number(r.rev),
    updated_at: r.updated_at instanceof Date ? r.updated_at.toISOString() : String(r.updated_at),
  };
}

export class PgTaskBackend implements TaskBackend {
  constructor(
    private readonly sql: Sql,
    private readonly workspaceId: string,
  ) {}

  async withRun<T>(runId: string, fn: (tx: TaskTx) => Promise<T>): Promise<T> {
    return (await this.sql.begin(async (q) => {
      // One writer per run: the lock is released with the transaction.
      await q`select pg_advisory_xact_lock(hashtext(${`task_state:${runId}`}))`;
      return fn({
        row: async (id) => {
          const [r] = await q`select * from core.task_states where run_id = ${id}`;
          return r ? toRow(r) : null;
        },
        insertEvent: async (e, scope) => {
          await q`
            insert into core.run_state_events
              (run_id, seq, workspace_id, thread_id, notebook_id, private, kind, payload, principal, cause, trust, v, at)
            values (${e.run_id}, ${e.seq}, ${this.workspaceId}, ${scope.threadId}, ${scope.notebookId}, ${scope.private},
              ${e.body.kind}, ${q.json(e.body.payload as never)}, ${e.principal}, ${e.cause}, ${e.trust}, ${e.v}, ${e.at})`;
        },
        putRow: async (r) => {
          await q`
            insert into core.task_states
              (run_id, workspace_id, thread_id, notebook_id, private, base_run_id, state, last_seq, v, rev, updated_at)
            values (${r.run_id}, ${this.workspaceId}, ${r.thread_id}, ${r.notebook_id}, ${r.private}, ${r.base_run_id},
              ${q.json(r.state as never)}, ${r.last_seq}, ${r.v}, ${r.rev}, ${r.updated_at})
            on conflict (run_id) do update set
              state = excluded.state, last_seq = excluded.last_seq, v = excluded.v, rev = excluded.rev,
              updated_at = excluded.updated_at`;
        },
      });
    })) as T;
  }

  async events(runId: string): Promise<RunStateEvent[]> {
    const rows = await this.sql`select * from core.run_state_events where run_id = ${runId} order by seq`;
    return readEvents(rows);
  }

  async row(runId: string): Promise<TaskStateRow | null> {
    const [r] = await this.sql`select * from core.task_states where run_id = ${runId}`;
    return r ? toRow(r) : null;
  }

  async eventAt(runId: string, seq: number): Promise<string | null> {
    const [r] = await this.sql`select at from core.run_state_events where run_id = ${runId} and seq = ${seq}`;
    return r ? (r.at instanceof Date ? r.at.toISOString() : String(r.at)) : null;
  }

  async latestForThread(threadId: string): Promise<TaskStateRow | null> {
    const [r] = await this.sql`
      select * from core.task_states where thread_id = ${threadId}
      order by updated_at desc, last_seq desc limit 1`;
    return r ? toRow(r) : null;
  }
}
