/**
 * ------------------------------------------------------------------
 *  Title    |  Handoff packs: write, keep, check, load
 *  Ref      |  ROADMAP.md CC5 · CC5
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The four things a pack does. Write one on request, at
 *           |  a clear checkpoint, or when a thread moves to an engine
 *           |  that cannot take its history. Say whether the
 *           |  repository moved on since. Load one into a new thread
 *           |  (its first message) or hand it to a new Claude Code
 *           |  session (the text before its first prompt).
 *  How      |  `write` reads the task state with no model call; only a
 *           |  thread whose state is thin, written on request, asks the
 *           |  cheapest capable model (a private thread: only one on
 *           |  this computer), and a missing model leaves the summary
 *           |  standing in. The person's own words win part by part.
 *           |  Every line passes the redactor before the pack is kept.
 *           |  `checkpoint` writes only when a to-do was closed since
 *           |  the last pack and nothing is running. `load` refuses a
 *           |  pack whose repository moved on until the person has
 *           |  read the commits, and refuses a private pack for a
 *           |  cloud engine.
 *  Note     |  Loading creates a thread and one message and grants
 *           |  nothing: the new thread's tool calls meet the gate on
 *           |  their own arguments. A pack never changes a permission.
 *           |  TODO(phase-6): Pro seam.
 * ------------------------------------------------------------------
 */

import { createHash } from 'node:crypto';
import {
  AncileError,
  type HandoffPack,
  type HandoffPackList,
  type HandoffPackView,
  hasStateBeyondTitle,
  type LoadPackRequest,
  type LoadPackResult,
  type PackAuthor,
  type PackBody,
  type PackFields,
  type PackStale,
  type PackTrigger,
  type TaskStateRow,
  type WritePackRequest,
} from '@nvx/contracts';
import { notFound } from '../obs/errors';
import { log } from '../obs/logger';
import type { MessageRecord, ThreadRepo } from '../threads/repo';
import { closedTodos, emptyBody, fromState, mask, saysSomething, withFields } from './compose';
import type { RepoProbe } from './repo';
import type { HandoffStore } from './store';
import { clockLabel, packText } from './text';

/** Quiet checkpoint packs a thread keeps; the person's own and engine-change packs are never trimmed. */
export const MAX_CHECKPOINTS = 5;
/** A checkpoint is not written again within this long of the last one. */
export const CHECKPOINT_GAP_MS = 5 * 60_000;

const err = (code: string, title: string, hint: string, status: number, context?: Record<string, unknown>) =>
  new AncileError({ code, title, hint, status, errorClass: 'permanent', ...(context && { context }) });

export const nothingToWrite = () =>
  err(
    'handoff.nothing_to_write',
    'There is nothing to hand off yet',
    'Work in the thread first, or write the goal and next step yourself.',
    409,
  );
export const staysHere = () =>
  err(
    'handoff.stays_here',
    "This handoff's thread keeps its data on this computer",
    'Load it into a new thread here, or change the notebook’s privacy first. Nothing was sent.',
    403,
  );
export const notReadied = () =>
  err(
    'handoff.not_readied',
    'That handoff has not been loaded for Claude Code',
    'Open Handoffs on the thread and choose Use in Claude Code. Nothing was sent.',
    409,
  );
/** How long a handoff loaded for Claude Code stays ready for the next turn. */
export const READIED_MS = 10 * 60_000;

export const repoMoved = (stale: PackStale, written: string) =>
  err(
    'handoff.repo_moved',
    'The repository has moved on since this handoff was written',
    `${stale.diverged ? 'Its history changed' : `${stale.total} ${stale.total === 1 ? 'commit has' : 'commits have'} come since`} ${written}. Read them, then load it anyway if it still fits.`,
    409,
    { commits: stale.commits, total: stale.total, diverged: stale.diverged },
  );

export interface DraftInput {
  threadId: string;
  title: string;
  /** A summary of the thread, as data. */
  summary: string;
  /** Only a model on this computer may read it. */
  localOnly: boolean;
}
export interface DraftOutput {
  fields: PackFields;
  model_id: string;
}

export interface HandoffDeps {
  workspaceId: string;
  store: HandoffStore;
  /** The thread's current task state row, or null. */
  taskRow(threadId: string): Promise<TaskStateRow | null>;
  /** The thread, when it is in this workspace. */
  thread(threadId: string): Promise<{ id: string; notebook_id: string | null; title: string } | null>;
  /** A summary of the thread made without a model; null when it has no answer yet. */
  summarise(threadId: string): Promise<{ level: string; text: string } | null>;
  /** The cheapest capable model reads the summary and fills the lists. Null: none could. */
  draft?(i: DraftInput): Promise<DraftOutput | null>;
  /** Does the thread keep its data on this computer? Any doubt answers yes. */
  keepsLocal(threadId: string): Promise<boolean>;
  repo: RepoProbe;
  /** A title for a source or note the pack names. */
  titles?(kind: 'source' | 'note', id: string, threadId: string): Promise<string | null>;
  /** Is something running on the thread? A checkpoint waits. */
  busy?(threadId: string): Promise<boolean>;
  /** Are checkpoint packs switched on? Default yes. */
  checkpointsOn?(): Promise<boolean>;
  /** SC4: the need-to-know check on what leaves for Claude Code; throws the ask. */
  crossing?(a: {
    threadId: string;
    notebookId: string | null;
    text: string;
    sendAnyway: boolean;
  }): Promise<void>;
  /** What the source thread read from outside goes with the work into the new thread. */
  carry?(fromThreadId: string, toThreadId: string): Promise<void>;
  now(): Date;
  /** A new id with this prefix (`hop` for a pack, `thr` and `msg` for what loading creates). */
  newId(prefix: 'hop' | 'thr' | 'msg'): string;
  /** The thread store, for loading a pack into a new thread. */
  threads: Pick<ThreadRepo, 'createThread' | 'insertMessage' | 'updateMessage' | 'patchThread' | 'messages'>;
  /** A trace id for a message written here. */
  traceId?(): string;
}

interface WriteOpts {
  /** Return the pack already kept for this thread when it says exactly the same. */
  reuse?: boolean;
  /** A model may fill the lists of a thin state (only a pack asked for may do this). */
  model?: boolean;
}

const hashOf = (body: PackBody, head: string | null) =>
  createHash('sha256').update(JSON.stringify({ body, head })).digest('hex').slice(0, 32);

export class HandoffService {
  /** Packs the paired browser loaded for Claude Code: until when (ms) the next turn may carry each. */
  private readonly readied = new Map<string, number>();

  constructor(private readonly d: HandoffDeps) {}

  private async threadOrThrow(threadId: string) {
    const t = await this.d.thread(threadId);
    if (!t) throw notFound('That thread');
    return t;
  }

  /** How the repository stands now against what the pack recorded. */
  async staleOf(pack: HandoffPack): Promise<PackStale> {
    const age = Math.max(0, Math.floor((this.d.now().getTime() - Date.parse(pack.written_at)) / 3_600_000));
    const base = { commits: [], total: 0, diverged: false, now_head: null, age_hours: age };
    if (!pack.repo) return { state: 'no_repo', ...base };
    const now = await this.d.repo.now(pack.thread_id).catch(() => null);
    if (!now) return { state: 'unknown', ...base };
    if (now.head === pack.repo.head) return { state: 'fresh', ...base, now_head: now.head };
    const between = await this.d.repo.between(now.root, pack.repo.head, 10).catch(() => null);
    if (!between) return { state: 'moved_on', ...base, diverged: true, now_head: now.head };
    if (between.total === 0) return { state: 'fresh', ...base, now_head: now.head };
    return {
      state: 'moved_on',
      commits: between.commits.slice(0, 10),
      total: between.total,
      diverged: false,
      now_head: now.head,
      age_hours: age,
    };
  }

  async view(pack: HandoffPack): Promise<HandoffPackView> {
    return { pack, stale: await this.staleOf(pack) };
  }

  async list(threadId: string): Promise<HandoffPackList> {
    await this.threadOrThrow(threadId);
    const packs = await this.d.store.forThread(threadId, this.d.workspaceId, 20);
    return { thread_id: threadId, packs: await Promise.all(packs.map((p) => this.view(p))) };
  }

  async get(id: string): Promise<HandoffPackView> {
    const p = await this.d.store.get(id, this.d.workspaceId);
    if (!p) throw notFound('That handoff');
    return this.view(p);
  }

  async remove(id: string): Promise<void> {
    if (!(await this.d.store.remove(id, this.d.workspaceId))) throw notFound('That handoff');
  }

  /** Write a pack. `trigger` says why; only the person's own request may call a model. */
  async write(
    threadId: string,
    trigger: PackTrigger,
    req: Partial<Pick<WritePackRequest, 'fields' | 'how'>> = {},
    opts: WriteOpts = {},
  ): Promise<HandoffPackView> {
    const t = await this.threadOrThrow(threadId);
    const how = req.how ?? 'auto';
    const fields = req.fields;
    const keepsLocal = await this.d.keepsLocal(threadId).catch(() => true);

    let body: PackBody;
    let builtFrom: HandoffPack['built_from'] = 'task_state';
    let by: PackAuthor = 'state';
    let modelId: string | null = null;
    let outside = false;
    let closed = 0;
    let runId: string | null = null;

    if (how === 'person') {
      if (!fields?.goal) throw nothingToWrite();
      body = withFields(emptyBody(fields.goal), fields);
      builtFrom = 'person';
    } else {
      const row = await this.d.taskRow(threadId).catch(() => null);
      if (row && hasStateBeyondTitle(row.state)) {
        const titles = await this.titlesFor(row);
        const read = fromState(row.state, { title: t.title, titles });
        body = read.body;
        outside = read.outside;
        closed = read.closed;
        runId = row.run_id;
      } else {
        // A thin state: a summary of the thread stands in, and a model may fill the lists when asked to.
        const summary = await this.d.summarise(threadId).catch(() => null);
        if (!summary && !saysSomething(fields)) throw nothingToWrite();
        body = emptyBody(t.title, summary?.text ?? '');
        builtFrom = 'summary';
        runId = row?.run_id ?? null;
        if (summary && opts.model && this.d.draft) {
          const drafted = await this.d
            .draft({ threadId, title: t.title, summary: summary.text, localOnly: keepsLocal })
            .catch((e: unknown) => {
              log.warn(
                { err: (e as Error).message, thread_id: threadId },
                'a handoff could not be drafted by a model',
              );
              return null;
            });
          if (drafted) {
            body = withFields(body, drafted.fields);
            by = 'model';
            modelId = drafted.model_id.slice(0, 120);
          }
        }
      }
      if (saysSomething(fields)) {
        body = withFields(body, fields);
        by = 'person';
      }
    }
    if (how === 'person') by = 'person';

    const masked = mask(body);
    const now = await this.d.repo.now(threadId).catch(() => null);
    const repo = now ? { head: now.head, branch: now.branch, dirty: now.dirty } : null;
    const hash = hashOf(masked.body, repo?.head ?? null);

    if (opts.reuse) {
      const same = (await this.d.store.forThread(threadId, this.d.workspaceId, 5)).find(
        (p) => p.text_hash === hash,
      );
      if (same) return this.view(same);
    }

    const pack: HandoffPack = {
      id: this.d.newId('hop'),
      thread_id: threadId,
      notebook_id: t.notebook_id,
      run_id: runId,
      written_at: this.d.now().toISOString(),
      trigger,
      written_by: by,
      model_id: modelId,
      built_from: builtFrom,
      private: keepsLocal,
      outside_text: outside,
      repo,
      body: masked.body,
      redacted: masked.changed,
      closed_todos: closed,
      text_hash: hash,
    };
    await this.d.store.put(pack, this.d.workspaceId);
    if (trigger === 'checkpoint')
      await this.d.store.prune(threadId, 'checkpoint', MAX_CHECKPOINTS).catch(() => undefined);
    return this.view(pack);
  }

  private async titlesFor(row: TaskStateRow): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    if (!this.d.titles) return out;
    const ask = async (kind: 'source' | 'note', id: string) => {
      const t = await this.d.titles?.(kind, id, row.thread_id).catch(() => null);
      if (t) out.set(`${kind}:${id}`, t);
    };
    await Promise.all([
      ...row.state.sources.slice(0, 20).map((s) => ask('source', s.id)),
      ...row.state.notes.slice(0, 20).map((n) => ask('note', n.note_id)),
    ]);
    return out;
  }

  /**
   * A clear checkpoint: a to-do was closed since the last pack, nothing is running, and the last checkpoint was not
   * just now. Writes quietly (no model, nothing sent). Returns the pack, or null when it is not a checkpoint.
   */
  async checkpoint(threadId: string): Promise<HandoffPack | null> {
    if (this.d.checkpointsOn && !(await this.d.checkpointsOn().catch(() => true))) return null;
    if (await this.d.busy?.(threadId).catch(() => true)) return null;
    if (!(await this.d.thread(threadId))) return null;
    const row = await this.d.taskRow(threadId).catch(() => null);
    if (!row || !hasStateBeyondTitle(row.state)) return null;
    const closed = closedTodos(row.state);
    if (closed === 0) return null;
    const last = (await this.d.store.forThread(threadId, this.d.workspaceId, 1))[0];
    if (last) {
      if (closed <= last.closed_todos) return null;
      if (
        last.trigger === 'checkpoint' &&
        this.d.now().getTime() - Date.parse(last.written_at) < CHECKPOINT_GAP_MS
      )
        return null;
    }
    try {
      return (await this.write(threadId, 'checkpoint', {}, { reuse: true })).pack;
    } catch (e) {
      log.warn(
        { err: (e as Error).message, thread_id: threadId },
        'a checkpoint handoff could not be written',
      );
      return null;
    }
  }

  /**
   * A thread is moving to an engine that cannot take its history: the pack it continues from, written now from
   * Ancile's own thread (the same one when nothing changed), with its text. Null when there is nothing to write:
   * the engine then gets the digest it always did. No model is called on this path.
   */
  async forEngineChange(
    threadId: string,
  ): Promise<{ pack: HandoffPack; text: string; stale: PackStale } | null> {
    try {
      const v = await this.write(threadId, 'engine_change', {}, { reuse: true });
      return { pack: v.pack, stale: v.stale, text: packText(v.pack, v.stale) };
    } catch (e) {
      if (!(e instanceof AncileError && e.code === 'handoff.nothing_to_write'))
        log.warn(
          { err: (e as Error).message, thread_id: threadId },
          'an engine-change handoff could not be written',
        );
      return null;
    }
  }

  /** The text and a one-line note for a Claude Code session that starts from this pack. */
  async claudeText(packId: string): Promise<{ text: string; note: string }> {
    const p = await this.d.store.get(packId, this.d.workspaceId);
    if (!p) throw notFound('That handoff');
    if (p.private) throw staysHere();
    // A turn can name any pack, and a script may send a turn: only a pack the paired browser loaded for Claude Code
    // (through the need-to-know check) goes out, and only for a while.
    if ((this.readied.get(p.id) ?? 0) < this.d.now().getTime()) throw notReadied();
    const stale = await this.staleOf(p);
    return {
      text: packText(p, stale),
      note: `The handoff written at ${clockLabel(p.written_at)} was given to Claude Code as text.`,
    };
  }

  /** Load a pack: into a new thread here, or ready for Claude Code's next turn. */
  async load(packId: string, req: LoadPackRequest): Promise<LoadPackResult> {
    const p = await this.d.store.get(packId, this.d.workspaceId);
    if (!p) throw notFound('That handoff');
    const stale = await this.staleOf(p);
    if (req.target === 'claude_code' && p.private) throw staysHere();
    if (stale.state === 'moved_on' && !req.acknowledge_stale)
      throw repoMoved(stale, clockLabel(p.written_at));
    const text = packText(p, stale);

    if (req.target === 'claude_code') {
      await this.d.crossing?.({
        threadId: p.thread_id,
        notebookId: p.notebook_id,
        text,
        sendAnyway: req.send_anyway === true,
      });
      this.readied.set(p.id, this.d.now().getTime() + READIED_MS);
      return { pack_id: p.id, target: 'claude_code', thread_id: null, notebook_id: p.notebook_id, stale };
    }

    const thread = await this.d.threads.createThread({
      id: this.d.newId('thr'),
      workspace_id: this.d.workspaceId,
      title: `Continued: ${p.body.goal}`.slice(0, 200),
      notebook_id: p.notebook_id,
    });
    const id = this.d.newId('msg');
    await this.d.threads.insertMessage({
      id,
      thread_id: thread.id,
      parent_id: null,
      role: 'user',
      parts: [
        {
          type: 'text',
          text: `${text}\n\nCarry on from this. My next message says what to do first.`,
        },
      ],
      status: 'complete',
      model_id: null,
      trace_id: this.d.traceId?.() ?? '0'.repeat(32),
      provenance: {
        handoff_pack: { pack_id: p.id, written_at: p.written_at, stale: stale.state },
      },
    });
    await this.d.threads.patchThread(thread.id, { active_head_id: id, root_message_id: id });
    if (p.outside_text) await this.d.carry?.(p.thread_id, thread.id).catch(() => undefined);
    return { pack_id: p.id, target: 'thread', thread_id: thread.id, notebook_id: thread.notebook_id, stale };
  }

  /**
   * Is the answer to `headId` (the message being answered) the first in a thread started from a pack? (M11's handoff
   * mode.) True when the path to it holds the pack's seed message and no earlier answer. Without a head, the whole
   * thread is read: seeded and no answer at all.
   */
  async firstTurnFromPack(threadId: string, headId?: string | null): Promise<boolean> {
    const msgs: MessageRecord[] = await this.d.threads.messages(threadId).catch(() => []);
    const byId = new Map(msgs.map((m) => [m.id, m] as const));
    const path: MessageRecord[] = [];
    if (headId) {
      const seen = new Set<string>();
      for (
        let m = byId.get(headId);
        m && !seen.has(m.id);
        m = m.parent_id ? byId.get(m.parent_id) : undefined
      ) {
        seen.add(m.id);
        path.unshift(m);
      }
    }
    const among = headId ? path : msgs;
    const seeded = among.some(
      (m) => m.role === 'user' && (m.provenance as { handoff_pack?: unknown } | undefined)?.handoff_pack,
    );
    return seeded && !among.some((m) => m.role === 'assistant');
  }
}
