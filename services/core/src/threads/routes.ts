/**
 * ------------------------------------------------------------------
 *  Title    |  Thread, message and run routes
 *  Ref      |  DESIGN.md §4.1, §8
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The Cockpit's chat API: threads, the path to a head,
 *           |  send / regenerate / edit / stop, and run status.
 *  How      |  Every write goes through startTurn() or the worker;
 *           |  every read maps rows to the contract shapes. What a
 *           |  person sends is checked here (userParts) beyond the
 *           |  contract: no blank text, no NUL, only text, file and
 *           |  image parts, and a sane length.
 * ------------------------------------------------------------------
 */

import {
  AncileError,
  CacheStateQuery,
  CLIENT_ID_HEADER,
  type ClaudeCodeBinding,
  CreateThreadRequest,
  EditMessageRequest,
  EmptyTrashRequest,
  isAcpModel,
  type Message,
  type Part,
  PatchThreadRequest,
  RegenerateRequest,
  ResumeRequest,
  type ResumeResult,
  type RunAttention,
  SendMessageRequest,
  type Thread,
  ThreadBulkRequest,
  type ThreadExport,
  ThreadListQuery,
  type ThreadPath,
  ThreadPathQuery,
  type ThreadSearchHit,
  type ThreadSummary,
  TRASH_DAYS,
  WaitRequest,
} from '@nvx/contracts';
import { Hono } from 'hono';
import { ulid } from 'ulid';
import type { AppEnv } from '../app';
import { hasNul } from '../db/json';
import type { FlowStore } from '../flows/store';
import { replayFrom } from '../flows/turn';
import { body } from '../http/body';
import { ownerOf } from '../http/owner';
import { badRequest, notFound } from '../obs/errors';
import type { RunRecord, RunStore } from '../runs/engine';
import type { RunWorker } from '../runs/worker';
import { bulkThreads, emptyTrash } from './bulk';
import { cacheState } from './cache-state';
import { NotOnPathError, pageRange, snapStart } from './page';
import { ancestorPath, childrenIndex, siblingInfo } from './path';
import { cursorOf, type MessageRecord, snippetOf, type ThreadRecord, type TreeRecord } from './repo';
import { holderOf, type SendLocks, withSendLock } from './send-lock';
import {
  assertChatModel,
  modelGone,
  startTurn,
  suggestedModel,
  type TurnDeps,
  usableChatModel,
} from './service';

/** Longest text part a person can send (characters); far beyond any context window. */
export const MAX_TEXT_PART = 1_000_000;
const USER_PART_TYPES = new Set(['text', 'file', 'image']);

/** What a person sends must be something a model can read. Throws request.invalid otherwise. */
export function userParts(parts: Part[]): Part[] {
  for (const [i, p] of parts.entries()) {
    if (!USER_PART_TYPES.has(p.type))
      throw badRequest(`parts.${i}: a message can only carry text, files and images, not ${p.type}`);
    if (p.type !== 'text') continue;
    if (hasNul(p.text)) throw badRequest(`parts.${i}.text: contains a NUL character`);
    if (p.text.length > MAX_TEXT_PART)
      throw badRequest(`parts.${i}.text: longer than ${MAX_TEXT_PART.toLocaleString('en-GB')} characters`);
  }
  const blank = parts.every((p) => p.type === 'text' && p.text.trim() === '');
  if (blank) throw badRequest('parts: the message is empty');
  return parts;
}

export interface ThreadRouteDeps extends TurnDeps {
  workspaceId: string;
  runs: RunStore;
  worker: Pick<RunWorker, 'kick' | 'cancel'> & Partial<Pick<RunWorker, 'wait' | 'retry'>>;
  /** SB16 (HO2d): "Retry after review" is the resume (check, acknowledgement, retry), one code path with Resume. */
  resumeRun?: (runId: string, o: { acknowledged: boolean }) => Promise<ResumeResult>;
  /** Moving a thread into a notebook checks the notebook is real. */
  notebookExists?: (id: string) => Promise<boolean>;
  /** Deleting a thread keeps its own flows as workspace drafts. */
  flowStore?: Pick<FlowStore, 'orphan'>;
  /** A private notebook keeps Claude Code threads out: a drop there is refused for them. */
  notebookPrivate?: (id: string) => Promise<boolean>;
  /** After a thread leaves the Trash for good (its images' files are swept, docs/images.md). */
  afterDelete?: (threadId: string) => Promise<unknown>;
  /** One sender per thread across windows (send-lock.ts); absent: idempotency and the run index only. */
  sendLocks?: SendLocks;
  /** The clock cache lifetimes are read against (tests move it). */
  now?: () => number;
}

const threadOut = (t: ThreadRecord): Thread => ({
  id: t.id,
  title: t.title,
  notebook_id: t.notebook_id,
  active_head_id: t.active_head_id,
  settings: t.settings,
  pinned_at: t.pinned_at,
  archived_at: t.archived_at,
  tags: t.tags ?? [],
  created_at: t.created_at,
  updated_at: t.updated_at,
});

const messageOut = (
  m: MessageRecord,
  siblings?: { index: number; count: number; ids: string[] },
): Message => {
  const { deleted_at: _d, parentId: _p, ...rest } = m as TreeRecord;
  return siblings ? { ...rest, siblings } : rest;
};

const runOut = (r: RunRecord) => ({
  id: r.id,
  kind: r.kind,
  status: r.status,
  thread_id: r.threadId,
  message_id: r.messageId,
  step_cursor: r.stepCursor,
  trace_id: r.traceId,
  created_at: r.createdAt ?? new Date().toISOString(),
  updated_at: r.updatedAt ?? new Date().toISOString(),
  error: r.error ?? null,
  stalled_at: r.stalledAt ?? null,
  interruption: r.interruption ?? null,
});

/** Follow the newest child down from a message, so a head on a user message lands on its reply. */
function deepest(kids: Map<string | null, { id: string }[]>, id: string): string {
  let cur = id;
  for (;;) {
    const next = kids.get(cur)?.at(-1);
    if (!next) return cur;
    cur = next.id;
  }
}

/** Most messages one export request carries (EX3). */
export const EXPORT_MAX = 5_000;

export function threadRoutes(deps: ThreadRouteDeps) {
  const r = new Hono<AppEnv>();
  const { repo, runs } = deps;

  const thread = async (id: string) => {
    const t = await repo.getThread(id);
    if (!t || t.workspace_id !== deps.workspaceId) throw notFound('That thread');
    return t;
  };

  const message = async (id: string) => {
    const m = await repo.getMessage(id);
    if (!m || m.deleted_at) throw notFound('That message');
    // Only messages in this workspace's threads (team-ready: ids alone are not access).
    const t = await repo.getThread(m.thread_id);
    if (!t || t.workspace_id !== deps.workspaceId) throw notFound('That message');
    return m;
  };

  /** A run belongs here when its thread or its message does. */
  const run = async (id: string) => {
    const r = await runs.get(id);
    if (!r) throw notFound('That run');
    // A flow try-out belongs to no thread: its checkpoint names the workspace it was started in.
    if (r.kind === 'flow_try') {
      if ((r.checkpoint as { workspaceId?: string } | null)?.workspaceId !== deps.workspaceId)
        throw notFound('That run');
      return r;
    }
    const threadId =
      r.threadId ?? (r.messageId ? (await repo.getMessage(r.messageId))?.thread_id : undefined);
    const t = threadId ? await repo.getThread(threadId) : undefined;
    if (!t || t.workspace_id !== deps.workspaceId) throw notFound('That run');
    return r;
  };

  r.get('/threads', async (c) => {
    const q = ThreadListQuery.safeParse(c.req.query());
    if (!q.success) throw badRequest(q.error.issues[0]?.message ?? 'The query is not valid');
    const limit = q.data.limit ?? 100;
    const rows = await repo.listThreads(deps.workspaceId, {
      limit: limit + 1,
      cursor: q.data.cursor ?? null,
      archived: q.data.archived === '1',
      ...(q.data.notebook_id && { notebookId: q.data.notebook_id }),
      ...(q.data.tag && { tag: q.data.tag }),
    });
    const page = rows.slice(0, limit);
    const items: ThreadSummary[] = page.map((t) => ({
      ...threadOut(t),
      branches: Math.max(1, t.leaves),
      live: t.live,
      waiting: t.waiting,
      unread: t.unread,
    }));
    const last = page.at(-1);
    return c.json({ items, next_cursor: rows.length > limit && last ? cursorOf(last) : null });
  });

  // Before /threads/:id, which would otherwise take "search" as an id.
  r.get('/threads/search', async (c) => {
    const q = (c.req.query('q') ?? '').trim();
    const limit = Math.min(30, Math.max(1, Number(c.req.query('limit') ?? 8) || 8));
    if (q.length < 2) return c.json({ items: [] });
    if (q.length > 400) throw badRequest('q: a search is limited to 400 characters');
    const who = c.req.query('who');
    const date = (v: string | undefined) => (v && !Number.isNaN(Date.parse(v)) ? v : undefined);
    const notebook = c.req.query('notebook');
    const model = c.req.query('model');
    const from = date(c.req.query('from'));
    const to = date(c.req.query('to'));
    const hits = await repo.searchMessages(deps.workspaceId, q, limit, {
      ...(notebook && { notebookId: notebook }),
      ...(model && { modelId: model }),
      ...(from && { from }),
      ...(to && { to }),
      ...((who === 'mine' || who === 'answers') && { who }),
    });
    const items: ThreadSearchHit[] = hits.flatMap((h) => {
      const snippet = snippetOf(h.text, q);
      return snippet
        ? [
            {
              thread_id: h.thread_id,
              message_id: h.message_id,
              title: h.title,
              snippet,
              updated_at: h.updated_at,
              ...(h.role && { role: h.role }),
              ...(h.model_id !== undefined && { model_id: h.model_id }),
              ...(h.notebook_id !== undefined && { notebook_id: h.notebook_id }),
            },
          ]
        : [];
    });
    return c.json({ items });
  });

  // Bulk actions and the Trash, before /threads/:id which would take "bulk" and "trash" as ids.
  const purgeDeps = () => ({
    repo,
    runs,
    workspaceId: deps.workspaceId,
    ...(deps.now && { now: () => new Date(deps.now?.() ?? Date.now()) }),
    afterPurge: async (id: string) => {
      await deps.flowStore?.orphan('thread', id);
      await deps.afterDelete?.(id);
    },
  });

  r.post('/threads/bulk', async (c) => {
    const req = await body(c, ThreadBulkRequest);
    return c.json(
      await bulkThreads(
        {
          repo,
          runs,
          workspaceId: deps.workspaceId,
          ...(deps.notebookExists && { notebookExists: deps.notebookExists }),
          ...(deps.notebookPrivate && { notebookPrivate: deps.notebookPrivate }),
          ...(deps.now && { now: () => new Date(deps.now?.() ?? Date.now()) }),
        },
        req,
      ),
    );
  });

  r.get('/threads/trash', async (c) =>
    c.json({ items: await repo.listTrash(deps.workspaceId), retention_days: TRASH_DAYS }),
  );

  r.post('/threads/trash/empty', async (c) => {
    const req = await body(c, EmptyTrashRequest);
    return c.json(await emptyTrash(purgeDeps(), req.confirm));
  });

  r.post('/threads/:id/seen', async (c) => {
    const t = await thread(c.req.param('id'));
    await repo.markSeen(t.id);
    return c.body(null, 204);
  });

  r.post('/threads', async (c) => {
    const req = await body(c, CreateThreadRequest);
    // EH1a: `acp/<engine>` is not in the model registry; whether the engine may answer is checked when a turn is sent.
    if (req.model && !isAcpModel(req.model)) assertChatModel(deps.registry, req.model);
    // A thread is never made in a notebook that is not there (deleted, or someone else's).
    if (req.notebook_id && deps.notebookExists && !(await deps.notebookExists(req.notebook_id)))
      throw notFound('That notebook');
    const t = await repo.createThread({
      id: `thr_${ulid()}`,
      workspace_id: deps.workspaceId,
      ...(req.title !== undefined && { title: req.title }),
      notebook_id: req.notebook_id ?? null,
      settings: { model: req.model ?? null },
    });
    return c.json(threadOut(t), 201);
  });

  r.get('/threads/:id', async (c) => c.json(threadOut(await thread(c.req.param('id')))));

  const claudeCodeOf = (t: { settings: { claude_code?: ClaudeCodeBinding } }): ClaudeCodeBinding => {
    if (!t.settings.claude_code) throw badRequest('claude_code_lean: this thread has no Claude Code session');
    return t.settings.claude_code;
  };

  r.patch('/threads/:id', async (c) => {
    const t = await thread(c.req.param('id'));
    const req = await body(c, PatchThreadRequest);
    if (req.active_head_id) {
      const m = await repo.getMessage(req.active_head_id);
      if (!m || m.thread_id !== t.id) throw notFound('That message');
    }
    if (req.model && !isAcpModel(req.model)) assertChatModel(deps.registry, req.model, t.settings.model);
    if (req.notebook_id && deps.notebookExists && !(await deps.notebookExists(req.notebook_id)))
      throw notFound('That notebook');
    // AM1: letting messages wake a thread decides what runs unattended, so it is the person's alone.
    if (req.mail_wake !== undefined) ownerOf(c, 'Only you can let a thread be woken by messages.');
    // Flows (Phase 5b): the thread's own flow ('off' for none, null to follow the notebook) and its node overrides.
    const settings = {
      ...(req.mail_wake !== undefined && { mail_wake: req.mail_wake }),
      ...(req.model !== undefined && { model: req.model }),
      ...(req.flow_id !== undefined && { flow_id: req.flow_id }),
      ...(req.flow_overrides !== undefined && { flow_overrides: req.flow_overrides }),
      ...(req.flow_overrides_flow !== undefined && { flow_overrides_flow: req.flow_overrides_flow }),
      ...(req.thinking !== undefined && { thinking: req.thinking }),
      // EN1: not an epoch reason; read per request by the pipeline. null goes back to the model's default.
      ...(req.effort !== undefined && { effort: req.effort }),
      // Lean Claude Code sessions: the next turn opens with only the project's own settings.
      ...(req.claude_code_lean !== undefined && {
        claude_code: { ...claudeCodeOf(t), lean: req.claude_code_lean },
      }),
    };
    const next = await repo.patchThread(t.id, {
      ...(req.title !== undefined && { title: req.title, title_source: 'user' as const }),
      ...(Object.keys(settings).length && { settings }),
      ...(req.active_head_id !== undefined && { active_head_id: req.active_head_id }),
      ...(req.pinned !== undefined && { pinned: req.pinned }),
      ...(req.archived !== undefined && { archived: req.archived }),
      ...(req.notebook_id !== undefined && { notebook_id: req.notebook_id }),
    });
    return c.json(threadOut(next ?? t));
  });

  r.delete('/threads/:id', async (c) => {
    const t = await thread(c.req.param('id'));
    for (const run of await runs.activeForThread(t.id)) await deps.worker.cancel(run.id);
    // Into the Trash for 30 days (threads/bulk.ts); its flows and image files go when it is purged.
    await repo.deleteThread(t.id);
    return c.body(null, 204);
  });

  // CA12: which models have this thread cached right now, and what a switch would cost.
  r.get('/threads/:id/cache-state', async (c) => {
    const t = await thread(c.req.param('id'));
    const q = CacheStateQuery.safeParse(c.req.query());
    if (!q.success) {
      const issue = q.error.issues[0];
      throw badRequest(`${issue?.path.join('.') || 'query'}: ${issue?.message ?? 'not valid'}`);
    }
    if (q.data.candidate && !deps.registry.get(q.data.candidate)) throw notFound('That model');
    return c.json(
      cacheState(
        await repo.messages(t.id),
        {
          exact: (id) => deps.registry.getExact(id),
          get: (id) => deps.registry.get(id),
          billingFor: (id) => deps.registry.billingFor(id),
        },
        (deps.now ?? Date.now)(),
        q.data.candidate,
      ),
    );
  });

  // EX3: the whole tree, every branch, in creation order. The newest EXPORT_MAX messages at most.
  r.get('/threads/:id/export', async (c) => {
    const t = await thread(c.req.param('id'));
    const shape = await repo.skeleton(t.id);
    const keep = shape.slice(-EXPORT_MAX);
    const rows = await repo.messagesByIds(
      t.id,
      keep.map((m) => m.id),
    );
    const out: ThreadExport = {
      thread: threadOut(t),
      exported_at: new Date().toISOString(),
      messages: rows.map((m) => messageOut(m)),
      total: shape.length,
      truncated: shape.length > keep.length,
    };
    return c.json(out);
  });

  r.get('/threads/:id/path', async (c) => {
    const t = await thread(c.req.param('id'));
    const q = ThreadPathQuery.safeParse(c.req.query());
    if (!q.success) {
      const issue = q.error.issues[0];
      throw badRequest(`${issue?.path.join('.') || 'query'}: ${issue?.message ?? 'not valid'}`);
    }
    // The shape first (ids and parents, no parts): a long thread is cheap to walk.
    const nodes = (await repo.skeleton(t.id)).map((m) => ({ ...m, parentId: m.parent_id }));
    const byId = new Map(nodes.map((m) => [m.id, m] as const));
    const kids = childrenIndex(nodes);
    const asked = q.data.head ?? t.active_head_id;
    let head: string | null = null;
    // A named branch's head is where that branch ends, even before anything is
    // sent on it ("branch here"); ?exact=1 asks the same of any message.
    // Anything else follows the newest child down to its leaf.
    const pinned =
      q.data.exact === '1' ||
      (!!asked &&
        !!deps.branches &&
        (await deps.branches.list(t.id)).some((b) => b.head_message_id === asked));
    if (asked && byId.has(asked)) head = pinned ? asked : deepest(kids, asked);
    else {
      const root = kids.get(null)?.at(-1) ?? nodes[0];
      if (root) head = deepest(kids, root.id);
    }
    const ids = head ? ancestorPath(byId, head).map((m) => m.id) : [];
    let range: { start: number; end: number };
    try {
      range = pageRange(ids, q.data);
    } catch (e) {
      if (e instanceof NotOnPathError) throw notFound('That message on this path');
      throw e;
    }
    // Then the content of the page alone, reaching back past tool results to their answer.
    let from = Math.max(0, range.start - 8);
    let rows = await repo.messagesByIds(t.id, ids.slice(from, range.end));
    for (;;) {
      const snap = snapStart(range.start, from, rows);
      range.start = snap.start;
      if (!snap.short || from === 0) break;
      const earlier = Math.max(0, from - 64);
      rows = [...(await repo.messagesByIds(t.id, ids.slice(earlier, from))), ...rows];
      from = earlier;
    }
    const page = rows.slice(range.start - from);
    const live = (await runs.activeForThread(t.id))[0];
    // RL7, RL8: a run that stalled, or was interrupted and waits for a person, is told in the thread.
    const stuck = live?.status === 'interrupted' ? live : (await runs.interruptedForThread?.(t.id))?.[0];
    const attention: RunAttention | null = stuck?.interruption
      ? {
          run_id: stuck.id,
          message_id: stuck.messageId,
          state: 'interrupted',
          since: stuck.interruption.at,
          effects: stuck.interruption.effects,
          effects_total: stuck.interruption.effects_total,
          ...(stuck.interruption.held && { held: stuck.interruption.held }),
        }
      : live?.stalledAt
        ? {
            run_id: live.id,
            message_id: live.messageId,
            state: 'stalled',
            since: live.stalledAt,
            idle_s: Math.max(0, Math.round((Date.now() - Date.parse(live.stalledAt)) / 1000)),
          }
        : null;
    const out: ThreadPath = {
      thread: threadOut(t),
      head_id: head,
      messages: page.map((m) => {
        const node = byId.get(m.id);
        if (!node) return messageOut(m);
        const { index, count, ids: sibs } = siblingInfo(kids, node);
        return messageOut(m, { index, count, ids: sibs });
      }),
      active_run: live ? { id: live.id, message_id: live.messageId, status: live.status } : null,
      ...(attention && { attention }),
      total: ids.length,
      start: range.start,
      has_more: range.start > 0,
    };
    return c.json(out);
  });

  r.post('/threads/:id/messages', async (c) => {
    const t = await thread(c.req.param('id'));
    const req = await body(c, SendMessageRequest);
    const started = await withSendLock(deps.sendLocks, t.id, holderOf(c.req.header(CLIENT_ID_HEADER)), () =>
      startTurn(deps, {
        thread: t,
        user: { parentId: req.parent_id, parts: userParts(req.parts) },
        typedByPerson: true,
        model: req.model,
        ...(req.default_model && { defaultModel: req.default_model }),
        taskClass: req.task_class,
        mentions: req.mentions,
        ...(req.flow_id && { flowId: req.flow_id }),
      }),
    );
    return c.json(started, 202);
  });

  r.post('/messages/:id/regenerate', async (c) => {
    const m = await message(c.req.param('id'));
    if (m.role !== 'assistant' || !m.parent_id) throw notFound('That reply');
    const req = await body(c, RegenerateRequest);
    const t = await thread(m.thread_id);
    // Regenerate repeats how the reply was made (DESIGN.md §16.3):
    // - with a model chosen now: that model alone, no flow;
    // - a flow's reply: through that flow again ('same' replays its route);
    //   if the flow is gone, whatever answers the thread now;
    // - a plain reply: the model it asked for, if it can still answer,
    //   otherwise the thread's model, otherwise the default route.
    const recorded = (m.provenance as { flow?: { flow_id: string } } | null)?.flow;
    let model: string | null | undefined = req.model;
    let flowReplay: ReturnType<typeof replayFrom> = null;
    let routeAgain: { flowId: string } | null = null;
    if (!req.model && recorded) {
      if (req.route === 'same') flowReplay = replayFrom(m.provenance);
      else routeAgain = { flowId: recorded.flow_id };
    } else if (!req.model) {
      // The model it asked for is gone (removed, or renamed on its server):
      // say so by name and let the person pick, rather than answer as another.
      if (m.requested_model_id && !deps.registry.get(m.requested_model_id))
        throw modelGone(m.requested_model_id, suggestedModel(deps.registry, t.settings.model));
      model = usableChatModel(deps.registry, m.requested_model_id)
        ? (m.requested_model_id ?? undefined)
        : usableChatModel(deps.registry, t.settings.model)
          ? undefined
          : null;
    }
    const parentId = m.parent_id;
    // QF15h: the words are the person's only if a person typed them when the message was made.
    const typedByPerson = parentId
      ? (await deps.repo.getMessage(parentId))?.provenance?.typed_by_person === true
      : false;
    const started = await withSendLock(deps.sendLocks, t.id, holderOf(c.req.header(CLIENT_ID_HEADER)), () =>
      startTurn(deps, {
        thread: t,
        user: { existingId: parentId },
        typedByPerson,
        model,
        ...(flowReplay && { flowReplay }),
        ...(routeAgain && { routeAgain }),
      }),
    );
    return c.json(started, 202);
  });

  r.post('/messages/:id/edit', async (c) => {
    const m = await message(c.req.param('id'));
    if (m.role !== 'user') {
      throw new AncileError({
        code: 'request.invalid',
        title: 'Only your own messages can be edited',
        hint: 'Regenerate a reply instead.',
        status: 400,
        errorClass: 'permanent',
      });
    }
    const req = await body(c, EditMessageRequest);
    const t = await thread(m.thread_id);
    const started = await withSendLock(deps.sendLocks, t.id, holderOf(c.req.header(CLIENT_ID_HEADER)), () =>
      startTurn(deps, {
        thread: t,
        user: { parentId: m.parent_id, parts: userParts(req.parts), editOfId: m.id },
        typedByPerson: true,
        model: req.model,
      }),
    );
    return c.json(started, 202);
  });

  r.post('/messages/:id/stop', async (c) => {
    const m = await message(c.req.param('id'));
    if (!m.run_id) return c.json({ status: m.status });
    const status = await deps.worker.cancel(m.run_id);
    return c.json({ run_id: m.run_id, status });
  });

  r.get('/runs/:id', async (c) => c.json(runOut(await run(c.req.param('id')))));

  r.post('/runs/:id/cancel', async (c) => {
    const id = (await run(c.req.param('id'))).id;
    const status = await deps.worker.cancel(id);
    if (status === null) throw notFound('That run');
    return c.json({ run_id: id, status });
  });

  /** RL7, Wait: a stalled run is fine; the watchdog looks again after the given seconds of quiet. */
  r.post('/runs/:id/wait', async (c) => {
    const id = (await run(c.req.param('id'))).id;
    const req = await body(c, WaitRequest);
    const waiting = (await deps.worker.wait?.(id, req.seconds)) ?? false;
    if (!waiting) throw notFound('A running run with that id');
    return c.json({ run_id: id, waiting: true });
  });

  /**
   * RL8 + HO2d, Retry after review: the same check and acknowledgement as Resume (`ResumeService.resume`).
   * Lines that block leave the run interrupted; lines that ask need `acknowledged`. Without the task-state
   * service (a bare install of the routes) it is the plain retry.
   */
  r.post('/runs/:id/retry-after-review', async (c) => {
    const rec = await run(c.req.param('id'));
    const id = rec.id;
    const req = await body(c, ResumeRequest);
    if (rec.status !== 'interrupted') throw notFound('An interrupted run with that id');
    if (deps.resumeRun) {
      const out = await deps.resumeRun(id, { acknowledged: req.acknowledged });
      return c.json({
        run_id: id,
        status: out.resumed ? 'queued' : 'interrupted',
        resumed: out.resumed,
        check: out.check,
      });
    }
    if (!(await deps.worker.retry?.(id))) throw notFound('An interrupted run with that id');
    return c.json({ run_id: id, status: 'queued', resumed: true, check: null });
  });

  return r;
}
