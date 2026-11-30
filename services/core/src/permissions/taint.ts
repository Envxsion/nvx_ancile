/**
 * ------------------------------------------------------------------
 *  Title    |  Taint: a run that read outside content
 *  Ref      |  SC3 item 8 · docs/permissions.md (Taint and need to
 *           |  know) · docs/redteam.md (RT-15) · agent-guards A9
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Once a run has read something it did not write and you
 *           |  did not write (a web page, search results, mail, an
 *           |  issue, a tool server's output), anything it then tries to
 *           |  send out asks you every time, even under a grant. It is
 *           |  the control that holds when the model has been fooled.
 *  How      |  The gate notes a call that brings outside content in
 *           |  (taintSourceOf) once it is allowed, on the run and on its
 *           |  thread. Before deciding a call it reads the taint back
 *           |  (run, then thread) and gives it to the policies as
 *           |  Cedar's `context.tainted`; base.cedar's
 *           |  `base.escalate-tainted-outward` (and BuiltinPolicy, which
 *           |  also covers `*.send` and tool-server writes) raises an
 *           |  outward-capable call to critical. Critical asks every
 *           |  time and is never remembered (permissions/routes.ts).
 *           |  Kept in core.run_taint (migration 0072): a resumed run
 *           |  reads it back, the thread's later runs inherit it, and a
 *           |  handoff carries it (carry()).
 *  Note     |  Fail closed: a store that cannot be read counts as
 *           |  tainted. Nothing here is ever an allow. A shell command
 *           |  that SC5 proves only reads (auto/readonly.ts) cannot send
 *           |  anything, so the gate does not give it the taint.
 * ------------------------------------------------------------------
 */

import { AncileError, type RunTaint, type TaintSource, type ThreadTaintClear } from '@nvx/contracts';
import type { Sql } from 'postgres';
import { ulid } from 'ulid';
import { type OwnerAction, requireOwnerAction } from '../http/owner';
import { logFor } from '../obs/logger';
import { inputOf, outward, type SourceCall } from './auto/sources';
import { type OutsideEntry, OutsideFiles, type OutsideStore, PgOutsideStore } from './outsideFiles';

const log = logFor('taint');

export type TaintKind = 'run' | 'thread';

export interface TaintStore extends Partial<OutsideStore> {
  /** B19: forget a thread's mark, and the marks its runs only carried from it. */
  clearThread?(threadId: string): Promise<void>;
  putClear?(threadId: string, c: ThreadTaintClear): Promise<void>;
  listClears?(threadId: string): Promise<ThreadTaintClear[]>;
  get(kind: TaintKind, refId: string): Promise<RunTaint | null>;
  /** Insert, or add the sources to what is there (the first action and time stay). */
  put(kind: TaintKind, refId: string, t: RunTaint): Promise<void>;
}

/** Mail, chat and issue text read through a connector: written by strangers. */
const MAIL_READ =
  /^(email|mail|gmail|outlook|slack|chat|sms|teams|discord)\.(read|get|list|search|fetch|history|inbox|thread|messages?)(_\w+)?$/i;
const ISSUE_READ = /^github\.(issue|issues|comment|comments)_(list|view|get|read)$/;

/** The kind of outside content a call brings into the run when it runs, or null (your project, the agent's own work). */
export function taintSourceOf(call: SourceCall): TaintSource | null {
  if (MAIL_READ.test(call.action)) return 'mail';
  if (ISSUE_READ.test(call.action)) return 'web';
  return inputOf(call);
}

/** Calls that can carry data out of this computer: the ones a tainted run asks about every time. */
const HTTP_WRITE = /^http\.(post|put|patch|delete)$/;
const SENDS = /\.(send|send_message|post_message|reply|forward|invite|broadcast|publish)$/;
const GIT_PUSH = /^git\.(push|push_force)$/;

/**
 * Is this call outward-capable (SC3 item 8)? http.post|put|patch|delete, anything that sends, shell.exec,
 * git push, and everything SC7 counts as sending data to another place (a tool server's write, a pull request).
 * Keep in step with `base.escalate-tainted-outward` in config/policies/base.cedar.
 */
export function outwardCapable(call: SourceCall): boolean {
  const a = call.action;
  if (HTTP_WRITE.test(a) || SENDS.test(a) || GIT_PUSH.test(a)) return true;
  if (a === 'shell.exec' || call.resource.startsWith('shell:')) return true;
  return outward(call);
}

export const TAINT_RULE = 'taint.outward';

const SOURCE_WORDS: Record<TaintSource, string> = {
  web: 'a web page',
  tool: "a tool server's output",
  extension: 'an extension',
  mail: 'mail or chat',
};

/** The sentence a tainted outward call asks with. */
export function taintReason(t: RunTaint): string {
  const what = t.sources.map((s) => SOURCE_WORDS[s] ?? 'outside content');
  const list =
    what.length <= 1 ? (what[0] ?? 'outside content') : `${what.slice(0, -1).join(', ')} and ${what.at(-1)}`;
  return `This run read ${list} earlier, so anything it sends out asks every time, even where you allowed it before. Check that this is what you asked for, not something the page told it to do.`;
}

/* ---- the ledger --------------------------------------------------------------- */

export interface TaintRef {
  runId: string | null;
  threadId?: string | null | undefined;
}

const key = (kind: TaintKind, id: string) => `${kind}:${id}`;
const MAX_HELD = 5_000;

/** What a run that could not be checked is treated as: tainted (fail closed). */
const UNKNOWN = (at: number): RunTaint => ({
  sources: ['tool'],
  first_action: 'unknown',
  first_at: new Date(at).toISOString(),
  carried_from: null,
});

const merge = (a: RunTaint | null, b: RunTaint | null): RunTaint | null => {
  if (!a) return b;
  if (!b) return a;
  const first = Date.parse(a.first_at) <= Date.parse(b.first_at) ? a : b;
  return { ...first, sources: [...new Set([...a.sources, ...b.sources])] };
};

export class TaintLedger {
  /** Held reads: a taint never goes away, so a held one never goes stale. A held null is re-read after a minute. */
  private readonly held = new Map<string, { t: RunTaint | null; at: number }>();
  private readonly now: () => number;
  /** B12: files a clone, an install or a download made; reading one is an input (outsideFiles.ts). */
  readonly files: OutsideFiles;
  /** B19: clears kept here when no store is given (tests). */
  private readonly kept = new Map<string, ThreadTaintClear[]>();

  constructor(private readonly opts: { store?: TaintStore; now?: () => number } = {}) {
    this.now = opts.now ?? Date.now;
    const s = opts.store;
    this.files = new OutsideFiles(s?.putFiles && s.listFiles ? (s as OutsideStore) : undefined, this.now);
  }

  private remember(k: string, t: RunTaint | null) {
    this.held.delete(k);
    this.held.set(k, { t, at: this.now() });
    while (this.held.size > MAX_HELD) this.held.delete(this.held.keys().next().value as string);
  }

  private async read(kind: TaintKind, id: string): Promise<RunTaint | null> {
    const k = key(kind, id);
    const have = this.held.get(k);
    if (have && (have.t || this.now() - have.at < 60_000)) return have.t;
    if (!this.opts.store) return have?.t ?? null;
    try {
      const t = await this.opts.store.get(kind, id);
      this.remember(k, t);
      return t;
    } catch (err) {
      log.warn(
        { kind, ref_id: id, err: (err as Error).message },
        'taint: could not read; counted as tainted',
      );
      return UNKNOWN(this.now());
    }
  }

  private async write(kind: TaintKind, id: string, t: RunTaint): Promise<void> {
    const k = key(kind, id);
    this.remember(k, merge(this.held.get(k)?.t ?? null, t));
    await this.opts.store?.put(kind, id, t).catch((err: unknown) => {
      log.warn(
        { kind, ref_id: id, err: (err as Error).message },
        'taint: could not keep it with the run record',
      );
    });
  }

  /**
   * The run's taint: its own, or its thread's (the thread's earlier runs read outside content that is still in
   * the conversation, or a handoff carried it). A run that inherits it gets its own row, so its record says so.
   */
  async state(ref: TaintRef): Promise<RunTaint | null> {
    const own = ref.runId ? await this.read('run', ref.runId) : null;
    const thread = ref.threadId ? await this.read('thread', ref.threadId) : null;
    if (!own && thread && ref.runId)
      await this.write('run', ref.runId, { ...thread, carried_from: `thread:${ref.threadId}` });
    return merge(own, thread);
  }

  /** The run took in outside content: kept on the run and its thread for the rest of their lives. */
  async note(ref: TaintRef, source: TaintSource, action: string): Promise<void> {
    const t: RunTaint = {
      sources: [source],
      first_action: action.slice(0, 200),
      first_at: new Date(this.now()).toISOString(),
      carried_from: null,
    };
    if (ref.runId) await this.write('run', ref.runId, t);
    if (ref.threadId) await this.write('thread', ref.threadId, t);
  }

  /**
   * B12: a call has run (or is about to). What it brings in taints the run and its thread: a page, a tool's
   * output, and now a clone, a pull, an install and a download (their files are kept as outside text), and a
   * file that one of those made, opened later by the file tool or a shell reader. `root` is where the shell starts.
   */
  async noteCall(ref: TaintRef, call: SourceCall, root: string): Promise<void> {
    const opened: OutsideEntry | null = await this.files.opened(call, root).catch(() => null);
    const made = await this.files.noteWrites(call, root).catch(() => null);
    const source = taintSourceOf(call) ?? (made || opened ? 'web' : null);
    if (!source) return;
    const what = made ? ` (${made.origin})` : opened ? ` (a file from ${opened.origin})` : '';
    await this.note(ref, source, `${call.action}${what}`);
  }

  /**
   * B19: the person clears a thread's mark, in the paired window, with a reason that is kept. The thread's later
   * runs start clean; a run that read a page itself keeps its own mark; reading a page again taints again; the
   * files a clone, install or download made stay outside text (outsideFiles.ts). Returns what was cleared.
   */
  async clearThread(threadId: string, reason: string, owner: OwnerAction | null): Promise<RunTaint | null> {
    requireOwnerAction(owner, "A thread's outside-text mark can only be cleared by you.");
    const why = reason.trim();
    if (why.length < 3 || why.length > 300)
      throw new AncileError({
        code: 'request.invalid',
        title: 'Say why in a few words',
        hint: 'Write why this thread can be trusted again (3 to 300 characters). It is kept in the thread’s history.',
        status: 400,
        errorClass: 'permanent',
      });
    const was = await this.read('thread', threadId);
    if (!was) return null;
    this.held.delete(key('thread', threadId));
    for (const [k, v] of this.held) if (v.t?.carried_from === `thread:${threadId}`) this.held.delete(k);
    await this.opts.store?.clearThread?.(threadId);
    const record: ThreadTaintClear = {
      at: new Date(this.now()).toISOString(),
      reason: why,
      sources: was.sources,
      first_action: was.first_action,
    };
    this.kept.set(threadId, [...(this.kept.get(threadId) ?? []), record]);
    await this.opts.store?.putClear?.(threadId, record);
    // The kinds and the thread only; the person's words stay in the history.
    log.info(
      { thread_id: threadId, sources: was.sources, reason_chars: why.length },
      'taint: cleared by the owner',
    );
    return was;
  }

  /** B19: what was cleared on a thread before, oldest first. */
  async clears(threadId: string): Promise<ThreadTaintClear[]> {
    return (await this.opts.store?.listClears?.(threadId).catch(() => null)) ?? this.kept.get(threadId) ?? [];
  }

  /** A handoff: what the source run or thread read goes with the work to the new run or thread. */
  async carry(from: TaintRef, to: TaintRef): Promise<RunTaint | null> {
    const t = await this.state(from);
    if (!t) return null;
    const carried = { ...t, carried_from: from.runId ? `run:${from.runId}` : `thread:${from.threadId}` };
    if (to.runId) await this.write('run', to.runId, carried);
    if (to.threadId) await this.write('thread', to.threadId, carried);
    return carried;
  }
}

/* ---- stores ------------------------------------------------------------------- */

export class MemoryTaintStore implements TaintStore {
  readonly rows = new Map<string, RunTaint>();
  readonly clearsOf = new Map<string, ThreadTaintClear[]>();
  async clearThread(threadId: string) {
    for (const [k, v] of this.rows)
      if (k === key('thread', threadId) || v.carried_from === `thread:${threadId}`) this.rows.delete(k);
  }
  async putClear(threadId: string, c: ThreadTaintClear) {
    this.clearsOf.set(threadId, [...(this.clearsOf.get(threadId) ?? []), c]);
  }
  async listClears(threadId: string) {
    return this.clearsOf.get(threadId) ?? [];
  }
  async get(kind: TaintKind, refId: string) {
    return this.rows.get(key(kind, refId)) ?? null;
  }
  async put(kind: TaintKind, refId: string, t: RunTaint) {
    this.rows.set(key(kind, refId), merge(this.rows.get(key(kind, refId)) ?? null, t) as RunTaint);
  }
}

interface TaintRow {
  sources: string[];
  first_action: string;
  first_at: Date;
  carried_from: string | null;
}

export class PgTaintStore implements TaintStore {
  constructor(private readonly sql: Sql) {
    const files = new PgOutsideStore(sql);
    this.putFiles = (rows) => files.putFiles(rows);
    this.listFiles = (limit) => files.listFiles(limit);
  }

  async get(kind: TaintKind, refId: string): Promise<RunTaint | null> {
    const [r] = await this.sql<TaintRow[]>`
      select sources, first_action, first_at, carried_from from core.run_taint
      where kind = ${kind} and ref_id = ${refId}`;
    return r
      ? {
          sources: r.sources as TaintSource[],
          first_action: r.first_action,
          first_at: r.first_at.toISOString(),
          carried_from: r.carried_from,
        }
      : null;
  }

  async clearThread(threadId: string): Promise<void> {
    await this.sql`
      delete from core.run_taint
      where (kind = 'thread' and ref_id = ${threadId}) or (kind = 'run' and carried_from = ${`thread:${threadId}`})`;
  }

  async putClear(threadId: string, c: ThreadTaintClear): Promise<void> {
    await this.sql`
      insert into core.taint_clears (id, thread_id, at, reason, sources, first_action)
      values (${`tcl_${ulid()}`}, ${threadId}, ${new Date(c.at)}, ${c.reason}, ${c.sources}, ${c.first_action})`;
  }

  async listClears(threadId: string): Promise<ThreadTaintClear[]> {
    const rows = await this.sql<{ at: Date; reason: string; sources: string[]; first_action: string }[]>`
      select at, reason, sources, first_action from core.taint_clears where thread_id = ${threadId} order by at`;
    return rows.map((r) => ({
      at: r.at.toISOString(),
      reason: r.reason,
      sources: r.sources as TaintSource[],
      first_action: r.first_action,
    }));
  }

  readonly putFiles: (rows: OutsideEntry[]) => Promise<void>;
  readonly listFiles: (limit: number) => Promise<OutsideEntry[]>;

  async put(kind: TaintKind, refId: string, t: RunTaint): Promise<void> {
    await this.sql`
      insert into core.run_taint (kind, ref_id, sources, first_action, first_at, carried_from)
      values (${kind}, ${refId}, ${t.sources}, ${t.first_action}, ${new Date(t.first_at)}, ${t.carried_from ?? null})
      on conflict (kind, ref_id) do update set
        sources = array(select distinct x from unnest(core.run_taint.sources || excluded.sources) as x)`;
  }
}
