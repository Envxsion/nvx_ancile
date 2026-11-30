/**
 * ------------------------------------------------------------------
 *  Title    |  Task state: what a thread shows, what a person edits
 *  Ref      |  ROADMAP.md HO2 · spec RL1 (3.7, 7, HO2b) · DESIGN.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The one place that answers "what is this thread's task
 *           |  state on this branch": for the Task tab (GET), for a
 *           |  person's edits (PATCH, revision checked), for the
 *           |  end-of-request block a model reads, and for the
 *           |  compaction refresh.
 *  How      |  A thread's state is the state of the nearest run on the
 *           |  path to a message (the branch head) that has one, so a
 *           |  branch has its own state and never reads a sibling's.
 *           |  `view` adds what only the service knows: when the last
 *           |  refresh was made, whether it failed, and which applied
 *           |  files no longer match the bytes on disk (the file wins:
 *           |  it is shown as "changed since", never patched). `edit`
 *           |  turns a person's changes into events with trust `person`
 *           |  and writes them in one transaction, refused with
 *           |  `task_state.changed_since` if the run or revision is not
 *           |  the one the person saw. `renderFor` gives the model its
 *           |  block only when the thread has a state beyond its title
 *           |  and the model may read it: a private thread's state goes
 *           |  only to a local model. `refreshHook` is what the
 *           |  compaction call uses.
 *  Note     |  Nothing here decides anything about a tool: the state is
 *           |  history, and a file's hash only marks that the disk has
 *           |  moved on. A fault in the reality check leaves the list
 *           |  empty, never an error.
 * ------------------------------------------------------------------
 */

import { createHash } from 'node:crypto';
import { open, stat } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import {
  AncileError,
  hasStateBeyondTitle,
  type PatchTaskStateRequest,
  type TaskState,
  type TaskStateEdit,
  type TaskStateRender,
  type TaskStateRow,
  type TaskStateView,
} from '@nvx/contracts';
import type { PathSource, ThreadFacts } from './pg-context';
import type { ContextOf } from './recorder';
import { hashContent } from './recorder';
import { type PlannedEvent, refreshEvents, type Split } from './refresh';
import { renderTaskState } from './render';
import { changedSince, type RunStateContext, type TaskStateLog } from './store';
import { summaryTrust } from './summaryTrust';

/** Files larger than this are not read to check them: the check says nothing about them. */
const CHECK_MAX_BYTES = 8 * 1024 * 1024;
/** At most this many applied files are checked per view. */
const CHECK_MAX_FILES = 100;

export const noSuchState = (): AncileError =>
  new AncileError({
    code: 'task_state.not_found',
    title: 'This thread has no task state to change',
    hint: 'A task state appears once the thread has done some work. Reload the thread.',
    status: 404,
    errorClass: 'permanent',
  });

export const lineGone = (what: string): AncileError =>
  new AncileError({
    code: 'task_state.line_gone',
    title: `That ${what} is no longer in the task state`,
    hint: 'Reload the task state to see what it says now, then make your change again.',
    status: 409,
    errorClass: 'permanent',
    context: { line: what },
  });

/** What the compaction call asks of the task state, and does with the reply. */
export interface CompactionStateHook {
  /** The state so far, as the model should see it, or null to ask for no typed block (nothing is allowed). */
  prompt(threadId: string, headId: string): Promise<string | null>;
  /** The call is done: write the refresh (or its failure) to the state. Never throws. */
  apply(a: {
    threadId: string;
    headId: string;
    runId?: string | null;
    summaryId: string;
    split: Split;
    modelId: string | null;
  }): Promise<void>;
}

export interface TaskStateDeps {
  log: TaskStateLog;
  contextOf: ContextOf;
  paths: PathSource;
  /**
   * The folders a thread's files live in, most likely first (its lab folder, then its notebook's project
   * folder when that is ready); used to check applied files against the disk. None: no check.
   */
  rootsOf?: (threadId: string) => Promise<string[]>;
  /** Bytes of a file for the reality check; null when it is gone. Defaults to the disk, size capped. */
  readFile?: (abs: string) => Promise<Uint8Array | null>;
  /** Is the model that would write a refresh on this machine? Called when a private thread is compacted. */
  utilityIsLocal?: () => boolean;
}

export async function readCapped(abs: string): Promise<Uint8Array | null> {
  try {
    const s = await stat(abs);
    if (!s.isFile()) return null;
    if (s.size > CHECK_MAX_BYTES) throw new Error('too large');
    const fh = await open(abs, 'r');
    try {
      return new Uint8Array(await fh.readFile());
    } finally {
      await fh.close();
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return null;
    throw err;
  }
}

const itemIdFor = (text: string): string =>
  `p_${createHash('sha256').update(text.toLowerCase().replace(/\s+/g, ' ').trim()).digest('hex').slice(0, 12)}`;

export class TaskStateService {
  constructor(private readonly d: TaskStateDeps) {}

  /** The nearest run on the path that has a state. `extra` runs (this turn's own) are tried first. */
  async rowFor(
    threadId: string,
    headId: string | null,
    extra: readonly string[] = [],
  ): Promise<TaskStateRow | null> {
    const ids = [...extra, ...(await this.d.paths.runsOnPath(threadId, headId))];
    const tried = new Set<string>();
    for (const id of ids) {
      if (tried.has(id)) continue;
      tried.add(id);
      const row = await this.d.log.get(id);
      if (row && row.thread_id === threadId) return row;
    }
    return null;
  }

  /** The state of the thread's open branch (or of `headId`), or null: the row the Task tab shows. */
  async currentRow(threadId: string, headId?: string | null): Promise<TaskStateRow | null> {
    const h = await this.head(threadId, headId);
    return h ? this.rowFor(threadId, h.head) : null;
  }

  private async head(
    threadId: string,
    headId?: string | null,
  ): Promise<{ facts: ThreadFacts; head: string | null } | null> {
    const facts = await this.d.paths.thread(threadId);
    if (!facts) return null;
    return { facts, head: headId ?? facts.active_head_id };
  }

  /** Applied files whose bytes on disk are not the ones the record left (or that are gone). */
  async changedSince(threadId: string, state: TaskState): Promise<string[]> {
    if (!this.d.rootsOf) return [];
    try {
      const roots = (await this.d.rootsOf(threadId)).map((r) => resolve(r));
      if (!roots.length) return [];
      const read = this.d.readFile ?? readCapped;
      const out: string[] = [];
      const files = state.files.filter((f) => f.status === 'applied' && f.hash_after).slice(-CHECK_MAX_FILES);
      for (const f of files) {
        try {
          // The first folder that has the file decides; a file that is in none of them is gone.
          let verdict: boolean | null = null;
          for (const root of roots) {
            const abs = resolve(root, ...f.path.split('/'));
            // A path that leaves the folder is never read.
            if (abs !== root && !abs.startsWith(root + sep)) continue;
            const bytes = await read(abs);
            if (bytes === null) continue;
            verdict = hashContent(bytes) !== f.hash_after;
            break;
          }
          if (verdict !== false) out.push(f.path);
        } catch {
          /* unreadable or too large: the check says nothing about it */
        }
      }
      return out;
    } catch {
      return [];
    }
  }

  async view(threadId: string, headId?: string | null): Promise<TaskStateView | null> {
    const h = await this.head(threadId, headId);
    if (!h) return null;
    const row = await this.rowFor(threadId, h.head);
    const empty: TaskStateView = {
      thread_id: threadId,
      run_id: null,
      rev: 0,
      shown: false,
      state: null,
      render: null,
      refreshed_at: null,
      refresh_failed: false,
      head_id: h.head,
      changed_since: [],
      private_unrefreshed: false,
    };
    if (!row) return empty;
    const state = row.state;
    const shown = hasStateBeyondTitle(state);
    const refreshedAt = state.refreshed_seq
      ? await this.d.log.eventAt(row.run_id, state.refreshed_seq)
      : null;
    const isPrivate = row.private || h.facts.private;
    return {
      thread_id: threadId,
      run_id: row.run_id,
      rev: row.rev,
      shown,
      state,
      render: shown ? renderTaskState(state) : null,
      refreshed_at: refreshedAt,
      refresh_failed: state.refresh_failed_seq !== null,
      head_id: h.head,
      changed_since: shown ? await this.changedSince(threadId, state) : [],
      private_unrefreshed: isPrivate && shown && state.refreshed_seq === null,
    };
  }

  /** A person's changes, as events. Throws when a line they changed is no longer there. */
  private plan(state: TaskState, edits: readonly TaskStateEdit[]): { kind: string; payload: unknown }[] {
    const out: { kind: string; payload: unknown }[] = [];
    for (const e of edits) {
      switch (e.op) {
        case 'goal':
          out.push({ kind: 'goal.set', payload: { text: e.text, source: 'person' } });
          break;
        case 'next':
          out.push({ kind: 'next.set', payload: { text: e.text, source: 'person' } });
          break;
        case 'plan':
          out.push({ kind: 'plan.set', payload: { steps: e.steps, source: 'person' } });
          break;
        case 'decision_edit':
          if (!state.decisions.some((d) => d.seq === e.seq)) throw lineGone('decision');
          out.push({
            kind: 'decision.edited',
            payload: { decision_seq: e.seq, what: e.what, why: e.why },
          });
          break;
        case 'decision_remove':
          if (!state.decisions.some((d) => d.seq === e.seq)) throw lineGone('decision');
          out.push({ kind: 'decision.removed', payload: { decision_seq: e.seq } });
          break;
        case 'item_add':
          out.push({
            kind: 'item.opened',
            payload: { item_id: itemIdFor(e.text), item_kind: e.kind, text: e.text },
          });
          break;
        case 'item_edit': {
          const old = state.items.find((i) => i.item_id === e.item_id);
          if (!old) throw lineGone('item');
          // The new words get a person's id, so a later model refresh never closes or rewrites them.
          const id = itemIdFor(e.text);
          if (id !== old.item_id) out.push({ kind: 'item.closed', payload: { item_id: old.item_id } });
          out.push({ kind: 'item.opened', payload: { item_id: id, item_kind: old.kind, text: e.text } });
          break;
        }
        case 'item_close':
          if (!state.items.some((i) => i.item_id === e.item_id)) throw lineGone('item');
          out.push({ kind: 'item.closed', payload: { item_id: e.item_id } });
          break;
        case 'item_reopen': {
          const old = state.items.find((i) => i.item_id === e.item_id);
          if (!old) throw lineGone('item');
          out.push({
            kind: 'item.opened',
            payload: { item_id: old.item_id, item_kind: old.kind, text: old.text },
          });
          break;
        }
        case 'file_mark': {
          const f = state.files.find((x) => x.path === e.path);
          if (!f) throw lineGone('file');
          out.push({
            kind: 'file.touched',
            payload: {
              path: f.path,
              hash_before: f.hash_before,
              hash_after: f.hash_after,
              status: e.status,
              call_id: f.call_id,
            },
          });
          break;
        }
      }
    }
    return out;
  }

  /**
   * Apply a person's edits to the state they saw. The run and revision must still be current for this branch;
   * otherwise `task_state.changed_since` carries the current state so the window can offer to reload.
   */
  async edit(threadId: string, req: PatchTaskStateRequest, headId?: string | null): Promise<TaskStateView> {
    const h = await this.head(threadId, headId);
    if (!h) throw noSuchState();
    const row = await this.rowFor(threadId, h.head);
    if (!row) throw noSuchState();
    if (row.run_id !== req.run_id || row.rev !== req.rev) throw changedSince(row.rev, req.rev, row.state);
    const events = this.plan(row.state, req.edits);
    const ctx: RunStateContext = {
      runId: row.run_id,
      threadId: row.thread_id,
      notebookId: row.notebook_id,
      private: row.private,
      baseRunId: row.base_run_id,
    };
    await this.d.log.appendMany(
      ctx,
      events.map((e) => ({
        kind: e.kind,
        payload: e.payload,
        trust: 'person' as const,
        cause: 'person:edit',
      })),
      { expectedRev: req.rev },
    );
    const view = await this.view(threadId, h.head);
    return view as TaskStateView;
  }

  /**
   * The block a model reads at the end of its request, or null: no state beyond the title, or a model that may
   * not read it. A private thread's state goes only to a model on this machine, and so does any thread whose
   * scope keeps data on this machine (`cloudOk` false).
   */
  async renderFor(
    threadId: string,
    headId: string | null,
    o: { runId?: string | null; local: boolean; cloudOk: boolean },
  ): Promise<TaskStateRender | null> {
    const facts = await this.d.paths.thread(threadId);
    if (!facts) return null;
    const row = await this.rowFor(threadId, headId, o.runId ? [o.runId] : []);
    if (!row || !hasStateBeyondTitle(row.state)) return null;
    const isPrivate = row.private || facts.private;
    if (!o.local && (isPrivate || !o.cloudOk)) return null;
    return renderTaskState(row.state);
  }

  /**
   * Merge: give a new thread the state of one branch of another. The new state is a run of its own (the merged
   * thread has no run yet), made of the lines the source state holds: goal, plan, decisions, open items, files,
   * notes, sources and the next step, each with the author it had. Nothing in the source changes. Returns the run
   * id the messages of the new thread point at (provenance.merge.state_run), or null when there was nothing to give.
   */
  async seedMerged(a: {
    fromThreadId: string;
    head: string;
    toThreadId: string;
    notebookId: string | null;
    newRunId: string;
  }): Promise<string | null> {
    const row = await this.rowFor(a.fromThreadId, a.head);
    return this.seedFrom(row, a.fromThreadId, a.toThreadId, a.notebookId, a.newRunId, 'merge');
  }

  /**
   * HO2c, Ask the agent that did this: give a new thread the state one run left. Same lines, same authors, as a
   * merge; the source is the run itself, not the branch. Null when the run has no state beyond its title.
   */
  async seedFromRun(a: {
    runId: string;
    toThreadId: string;
    notebookId: string | null;
    newRunId: string;
  }): Promise<string | null> {
    const row = await this.d.log.get(a.runId);
    return this.seedFrom(row, row?.thread_id ?? '', a.toThreadId, a.notebookId, a.newRunId, 'ask');
  }

  private async seedFrom(
    row: TaskStateRow | null,
    fromThreadId: string,
    toThreadId: string,
    notebookId: string | null,
    newRunId: string,
    why: 'merge' | 'ask',
  ): Promise<string | null> {
    if (!row || !hasStateBeyondTitle(row.state)) return null;
    const s = row.state;
    const events: PlannedEvent[] = [];
    if (s.goal) events.push({ kind: 'goal.set', payload: { text: s.goal.text, source: s.goal.source } });
    if (s.plan.length)
      events.push({ kind: 'plan.set', payload: { steps: s.plan, source: s.plan_source ?? 'model' } });
    for (const d of [...s.decisions].sort((x, y) => x.seq - y.seq))
      events.push({ kind: 'decision.made', payload: { what: d.what, why: d.why } });
    for (const i of s.items.filter((x) => x.open).sort((x, y) => x.seq - y.seq))
      events.push({ kind: 'item.opened', payload: { item_id: i.item_id, item_kind: i.kind, text: i.text } });
    for (const f of [...s.files].sort((x, y) => x.seq - y.seq))
      events.push({
        kind: 'file.touched',
        payload: {
          path: f.path,
          hash_before: f.hash_before,
          hash_after: f.hash_after,
          status: f.status,
          call_id: f.call_id,
        },
      });
    for (const n of s.notes)
      events.push({ kind: 'note.touched', payload: { note_id: n.note_id, ref: n.ref } });
    for (const x of s.sources)
      events.push({ kind: 'source.used', payload: { id: x.id, version: x.version } });
    if (s.next)
      events.push({ kind: 'next.set', payload: { text: s.next, source: s.next_source ?? 'model' } });
    await this.d.log.appendMany(
      {
        runId: newRunId,
        threadId: toThreadId,
        notebookId,
        // The new thread is no less private than the state it took.
        private: row.private,
        baseRunId: null,
      },
      events.map((e) => ({ kind: e.kind, payload: e.payload, cause: `${why}:${fromThreadId}` })),
    );
    return newRunId;
  }

  /** What the compaction call uses to ask for, and to write, a refresh. */
  refreshHook(): CompactionStateHook {
    const allowed = async (threadId: string): Promise<boolean> => {
      const facts = await this.d.paths.thread(threadId);
      if (!facts) return false;
      return !facts.private || (this.d.utilityIsLocal?.() ?? false);
    };
    return {
      prompt: async (threadId, headId) => {
        try {
          if (!(await allowed(threadId))) return null;
          const row = await this.rowFor(threadId, headId);
          return row ? renderTaskState(row.state, { maxTokens: 700 }).text : '';
        } catch {
          return null;
        }
      },
      apply: async (a) => {
        try {
          if (!(await allowed(a.threadId))) return;
          const row = await this.rowFor(a.threadId, a.headId, a.runId ? [a.runId] : []);
          let ctx: RunStateContext | null = null;
          if (row) {
            ctx = {
              runId: row.run_id,
              threadId: row.thread_id,
              notebookId: row.notebook_id,
              private: row.private,
              baseRunId: row.base_run_id,
            };
          } else {
            const target = a.runId ?? (await this.d.paths.runsOnPath(a.threadId, a.headId))[0];
            ctx = target ? await this.d.contextOf(target) : null;
          }
          if (!ctx) return;
          let events: PlannedEvent[];
          if (a.split.block) events = refreshEvents(row?.state ?? null, a.split.block, [a.summaryId]);
          // A refresh that did not come back leaves the last state alone and says so, but only where a state exists.
          else if (row) events = [{ kind: 'summary.failed', payload: {} }];
          else return;
          // GH1g B11: the model read the whole thread; what it writes as the goal and decisions carries the taint's trust.
          const trust = await summaryTrust(this.d.paths, a.threadId, ctx.runId);
          await this.d.log.appendMany(
            ctx,
            events.map((e) => ({
              kind: e.kind,
              payload: e.payload,
              cause: `summary:${a.summaryId}`,
              ...(trust !== null && /^(goal\.set|decision\.made)$/.test(e.kind) && { trust }),
            })),
          );
        } catch {
          /* a state fault never blocks a compaction */
        }
      },
    };
  }
}
