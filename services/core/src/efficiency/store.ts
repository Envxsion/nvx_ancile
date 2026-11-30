/**
 * ------------------------------------------------------------------
 *  Title    |  Lean context: where its evidence and state are kept
 *  Ref      |  RF1a · migration 0075 · efficiency/lean.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Keep, per notebook, how often each tool went unused
 *           |  and the lean context's lists, so a restart forgets
 *           |  nothing.
 *  How      |  core.tool_evidence is folded in one statement per
 *           |  finished turn (an increment, so two turns finishing at
 *           |  once both count); core.lean_context is one row per
 *           |  notebook, written whole. MemoryLeanStore for tests.
 *  Note     |  Tool names and counts only: nothing anyone wrote.
 * ------------------------------------------------------------------
 */

import type { Sql } from 'postgres';
import { emptyLean, foldEvidence, type LeanState, MAX_THREADS, type ToolEvidence } from './lean';

export interface LeanStore {
  evidence(notebookId: string): Promise<Map<string, ToolEvidence>>;
  fold(notebookId: string, q: { threadId: string; offered: string[]; used: string[] }): Promise<void>;
  state(notebookId: string): Promise<LeanState>;
  save(notebookId: string, s: LeanState): Promise<void>;
}

export class MemoryLeanStore implements LeanStore {
  readonly rows = new Map<string, Map<string, ToolEvidence>>();
  readonly states = new Map<string, LeanState>();

  async evidence(notebookId: string) {
    return new Map(this.rows.get(notebookId) ?? []);
  }
  async fold(notebookId: string, q: { threadId: string; offered: string[]; used: string[] }) {
    this.rows.set(notebookId, foldEvidence(this.rows.get(notebookId) ?? new Map(), q));
  }
  async state(notebookId: string) {
    return structuredClone(this.states.get(notebookId) ?? emptyLean());
  }
  async save(notebookId: string, s: LeanState) {
    this.states.set(notebookId, structuredClone(s));
  }
}

const NAME = /^[A-Za-z0-9._:/@+-]{1,160}$/;
const iso = (d: Date | string | null) => (d ? new Date(d).toISOString() : null);

export class PgLeanStore implements LeanStore {
  constructor(private readonly sql: Sql) {}

  async evidence(notebookId: string) {
    const rows = await this.sql<{ tool: string; prompts: number; threads: string[]; used: boolean }[]>`
      select tool, prompts, threads, used from core.tool_evidence where notebook_id = ${notebookId}`;
    return new Map(
      rows.map((r) => [r.tool, { tool: r.tool, prompts: r.prompts, threads: r.threads, used: r.used }]),
    );
  }

  async fold(notebookId: string, q: { threadId: string; offered: string[]; used: string[] }) {
    const used = [...new Set(q.used.filter((n) => NAME.test(n)))];
    const unused = [...new Set(q.offered.filter((n) => NAME.test(n) && !used.includes(n)))];
    await this.sql.begin(async (tx) => {
      if (used.length)
        await tx`
          insert into core.tool_evidence (notebook_id, tool, used)
          select ${notebookId}, t, true from unnest(${tx.array(used)}::text[]) as t
          on conflict (notebook_id, tool) do update set used = true, updated_at = now()`;
      if (unused.length)
        await tx`
          insert into core.tool_evidence (notebook_id, tool, prompts, threads)
          select ${notebookId}, t, 1, array[${q.threadId}::text] from unnest(${tx.array(unused)}::text[]) as t
          on conflict (notebook_id, tool) do update set
            prompts = core.tool_evidence.prompts + 1,
            threads = case
              when ${q.threadId}::text = any(core.tool_evidence.threads)
                or cardinality(core.tool_evidence.threads) >= ${MAX_THREADS}
              then core.tool_evidence.threads
              else core.tool_evidence.threads || ${q.threadId}::text end,
            updated_at = now()
          where not core.tool_evidence.used`;
    });
  }

  async state(notebookId: string): Promise<LeanState> {
    const [r] = await this.sql<
      {
        left_out: string[];
        pending: string[];
        proposed: string[];
        kept: string[];
        undo_left_out: string[] | null;
        undo_pending: string[] | null;
        applied_at: Date | null;
        last_active_at: Date | null;
      }[]
    >`select left_out, pending, proposed, kept, undo_left_out, undo_pending, applied_at, last_active_at
      from core.lean_context where notebook_id = ${notebookId}`;
    if (!r) return emptyLean();
    return {
      left_out: r.left_out,
      pending: r.pending,
      proposed: r.proposed,
      kept: r.kept,
      undo: r.undo_left_out ? { left_out: r.undo_left_out, pending: r.undo_pending ?? [] } : null,
      applied_at: iso(r.applied_at),
      last_active_at: iso(r.last_active_at),
    };
  }

  async save(notebookId: string, s: LeanState) {
    const a = (l: string[]) => this.sql.array(l.filter((n) => NAME.test(n)));
    await this.sql`
      insert into core.lean_context
        (notebook_id, left_out, pending, proposed, kept, undo_left_out, undo_pending, applied_at, last_active_at)
      values (${notebookId}, ${a(s.left_out)}, ${a(s.pending)}, ${a(s.proposed)}, ${a(s.kept)},
        ${s.undo ? a(s.undo.left_out) : null}, ${s.undo ? a(s.undo.pending) : null},
        ${s.applied_at}, ${s.last_active_at})
      on conflict (notebook_id) do update set
        left_out = excluded.left_out, pending = excluded.pending, proposed = excluded.proposed,
        kept = excluded.kept, undo_left_out = excluded.undo_left_out, undo_pending = excluded.undo_pending,
        applied_at = excluded.applied_at, last_active_at = excluded.last_active_at, updated_at = now()`;
  }
}
