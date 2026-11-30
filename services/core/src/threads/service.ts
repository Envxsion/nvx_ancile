/**
 * ------------------------------------------------------------------
 *  Title    |  Starting turns
 *  Ref      |  DESIGN.md §8 (send, regenerate, edit)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Send, regenerate and edit all end the same way: a user
 *           |  message (new, reused or edited), an empty assistant
 *           |  reply under it, the thread's head moved to that reply,
 *           |  and a queued chat_turn run that will fill it in.
 *  How      |  One function, startTurn(), so the three routes cannot
 *           |  drift. A thread that is already answering refuses a
 *           |  second turn (run.already_running) instead of racing: the
 *           |  run store allows one live run per thread, atomically, so
 *           |  two sends at once cannot both win. The loser's messages
 *           |  are discarded.
 * ------------------------------------------------------------------
 */

import { AncileError, type ModelConfig, type Part } from '@nvx/contracts';
import { ulid } from 'ulid';
import type { JobSwitches } from '../automations/settings';
import { initialCheckpoint, titleFrom } from '../conductor/pipeline';
import { currentContext, newTraceId } from '../context';
import { canChat, type ModelRegistry } from '../gateway/registry';
import { notFound } from '../obs/errors';
import type { ReplayInput } from '../obs/replay';
import type { RunStore } from '../runs/engine';
import type { RunWorker } from '../runs/worker';
import type { BranchStore } from './branches';
import type { ThreadRecord, ThreadRepo } from './repo';

export interface TurnDeps {
  repo: ThreadRepo;
  runs: RunStore;
  worker: Pick<RunWorker, 'kick'>;
  registry: ModelRegistry;
  /** Named branches follow their tip as turns are answered on them. */
  branches?: Pick<BranchStore, 'advance' | 'list'>;
  /** After a new message is sent (not regenerate): the topic-shift detector. Never awaited. */
  afterSend?: (thread: ThreadRecord, userMessageId: string) => Promise<void>;
  /** The built-in automations' switches (Name new threads); absent: all on. */
  switches?: JobSwitches;
}

export interface StartTurn {
  thread: ThreadRecord;
  /** An existing user message to answer (regenerate), or a new one to create. */
  user: { existingId: string } | { parentId: string | null; parts: Part[]; editOfId?: string | null };
  model?: string | null | undefined;
  /** Plain chat only: used when no flow, message model or thread model decides. */
  defaultModel?: string;
  taskClass?: string;
  /** @-mentions from the composer: sources narrow retrieval, a notebook grounds a loose thread. */
  mentions?: { kind: string; id: string }[];
  /** A re-run from a recorded run (Phase 5): its tools are answered from the record. */
  replay?: ReplayInput;
  /** Parts the new answer starts with (the steps a re-run keeps). */
  seedParts?: Part[];
  /** Flows (Phase 5b): this message's own flow (`@flow`). */
  flowId?: string;
  /** Flows: repeat a recorded route (regenerate, same route). */
  flowReplay?: import('../flows/turn').FlowReplay | null;
  /** Flows: answer through this flow version (route again). */
  routeAgain?: import('../flows/turn').RouteAgain;
  /**
   * Answer beside the thread's own turn: the run is not tied to the thread,
   * so several can run at once (answers compared side by side). The caller
   * checks the thread is idle first; nothing else may use this.
   */
  detached?: boolean;
  /** Extra instructions for this answer only, after the system prompt. */
  instructions?: string;
  /** The caller's own record for this answer, kept in its provenance. */
  provenanceExtra?: Record<string, unknown>;
  /**
   * Started by an automation, with nobody watching: its tool calls are
   * decided with context.automation set, so base.cedar makes anything with
   * side effects critical.
   */
  automation?: boolean;
  /**
   * QF15f: the person typed the message this turn answers (the composer's send, regenerate and edit). Left out by
   * every other caller (Beam, Insights, flows, re-runs, automations), so the task state takes no decision or
   * goal from the turn in the person's name.
   */
  typedByPerson?: boolean;
}

export interface StartedTurn {
  run_id: string;
  user_message_id: string;
  assistant_message_id: string;
  stream_url: string;
}

export function modelNotReady(id: string, status: string): AncileError {
  return new AncileError({
    code: 'model.not_configured',
    title:
      status === 'needs_key'
        ? `${id} has no key yet`
        : status === 'signed_out'
          ? `${id} needs Claude Code signed in`
          : `${id} is switched off`,
    hint:
      status === 'needs_key'
        ? 'Add its key in Settings → Models, or pick another model.'
        : status === 'signed_out'
          ? 'Sign in to Claude Code in Settings → Models → Claude Code, or pick another model.'
          : 'Turn it on in Settings → Models, or pick another model.',
    status: 422,
    errorClass: 'permanent',
  });
}

export function modelNotChat(m: ModelConfig): AncileError {
  return new AncileError({
    code: 'model.not_chat',
    title: `${m.display_name} can't answer messages`,
    hint: 'It is an embedding or rerank model. Pick a chat model in the model switcher.',
    status: 422,
    errorClass: 'permanent',
  });
}

/**
 * A model that answered (or was picked) before is no longer in the list:
 * removed, or renamed on its server. The Cockpit offers a picker on the
 * error, preset to `suggested`, and sends again with the one chosen.
 */
export function modelGone(id: string, suggested: string | null): AncileError {
  return new AncileError({
    code: 'model.gone',
    title: `${id} is no longer available`,
    hint: 'It was removed or renamed. Pick another model and send again.',
    status: 409,
    errorClass: 'permanent',
    context: { model_id: id, suggested_model: suggested },
  });
}

/**
 * The id names no model Ancile has ever listed: a typo, or a model from another install.
 * Not `model.gone`, which says something was removed.
 */
export function modelUnknown(id: string, suggested: string | null): AncileError {
  return new AncileError({
    code: 'model.unknown',
    title: `There is no model called ${id}`,
    hint: 'Check the id in Settings → Models, or pick a model from the switcher.',
    status: 404,
    errorClass: 'permanent',
    context: { model_id: id, suggested_model: suggested },
  });
}

/** The model to offer in place of a gone one: the thread's, else the first the default route would use. */
export function suggestedModel(registry: ModelRegistry, threadModel?: string | null): string | null {
  if (threadModel && usableChatModel(registry, threadModel)) return threadModel;
  try {
    return registry.chain('chat.default').find((m) => canChat(m))?.id ?? null;
  } catch {
    return null;
  }
}

/** A model a person picked must exist, be a chat model, and be ready. */
export function assertChatModel(
  registry: ModelRegistry,
  id: string,
  threadModel?: string | null,
): ModelConfig {
  const m = registry.get(id);
  if (!m) {
    const suggested = suggestedModel(registry, threadModel);
    throw registry.wasKnown(id) ? modelGone(id, suggested) : modelUnknown(id, suggested);
  }
  if (!canChat(m)) throw modelNotChat(m);
  const status = registry.status(m);
  if (status !== 'ready') throw modelNotReady(m.display_name, status);
  return m;
}

/** True when a turn could use this model now (regenerate falls back when it cannot). */
export function usableChatModel(registry: ModelRegistry, id: string | null | undefined): boolean {
  const m = id ? registry.get(id) : undefined;
  return !!m && canChat(m) && registry.status(m) === 'ready';
}

export async function startTurn(deps: TurnDeps, req: StartTurn): Promise<StartedTurn> {
  const { repo, runs, registry } = deps;
  const thread = req.thread;
  const traceId = currentContext()?.traceId ?? newTraceId();

  // One answer at a time per thread: runs.create() below is the atomic check
  // (a unique index), and a refused send leaves nothing behind. No separate
  // read first: it cost every message a round trip before its first word.

  // A model chosen for this message beats any flow; the thread's model only
  // answers when no flow does (DESIGN.md §16.3).
  const fallback = req.defaultModel && usableChatModel(registry, req.defaultModel) ? req.defaultModel : null;
  // A thread's model that can no longer answer (its key removed, switched
  // off, or the model deleted) is passed over, never a reason to refuse the
  // message; a model picked for this message still has to be able to answer.
  const saved = thread.settings.model ?? null;
  const threadModel = saved && usableChatModel(registry, saved) ? saved : null;
  const explicit = req.model === undefined ? (threadModel ?? fallback) : req.model;
  const modelFrom = req.model ? 'message' : threadModel ? 'thread' : null;
  if (explicit) assertChatModel(registry, explicit, threadModel ?? fallback);

  const written: string[] = [];
  let userId: string;
  if ('existingId' in req.user) {
    userId = req.user.existingId;
  } else {
    const parentId = req.user.parentId;
    if (parentId) {
      const parent = await repo.getMessage(parentId);
      if (!parent || parent.thread_id !== thread.id || parent.deleted_at)
        throw notFound('The message you replied to');
    }
    userId = `msg_${ulid()}`;
    await repo.insertMessage({
      id: userId,
      thread_id: thread.id,
      parent_id: parentId,
      role: 'user',
      parts: req.user.parts,
      status: 'complete',
      edit_of_id: req.user.editOfId ?? null,
      trace_id: traceId,
      // QF15h: remember that a person typed it, so asking for another answer later keeps the same trust.
      ...(req.typedByPerson && !req.automation && { provenance: { typed_by_person: true } }),
    });
    written.push(userId);
  }

  const sourceIds = (req.mentions ?? []).filter((m) => m.kind === 'source').map((m) => m.id);
  const repoId = req.mentions?.find((m) => m.kind === 'repo')?.id;
  const assistantId = `msg_${ulid()}`;
  const runId = `run_${ulid()}`;
  await repo.insertMessage({
    id: assistantId,
    thread_id: thread.id,
    parent_id: userId,
    role: 'assistant',
    parts: req.seedParts ?? [],
    status: 'pending',
    requested_model_id: explicit,
    run_id: runId,
    trace_id: traceId,
  });
  written.push(assistantId);

  try {
    await runs.create({
      id: runId,
      kind: 'chat_turn',
      traceId,
      threadId: req.detached ? null : thread.id,
      messageId: assistantId,
      checkpoint: initialCheckpoint({
        threadId: thread.id,
        workspaceId: thread.workspace_id,
        notebookId: thread.notebook_id ?? req.mentions?.find((m) => m.kind === 'notebook')?.id ?? null,
        ...(sourceIds.length && { sourceIds }),
        ...(repoId && { repoId }),
        userMessageId: userId,
        assistantMessageId: assistantId,
        explicitModel: explicit,
        modelFrom,
        ...(saved && !threadModel && req.model === undefined && { threadModelUnready: saved }),
        taskClass: req.taskClass ?? 'chat.default',
        ...(req.replay && { replay: req.replay }),
        ...(req.seedParts?.length && { seedParts: req.seedParts }),
        ...(req.flowId && { flowId: req.flowId }),
        ...(req.flowReplay && { flowReplay: req.flowReplay }),
        ...(req.routeAgain && { routeAgain: req.routeAgain }),
        ...(req.instructions && { instructions: req.instructions }),
        ...(req.provenanceExtra && { provenanceExtra: req.provenanceExtra }),
        ...(req.automation && { automation: true }),
        ...(req.typedByPerson && !req.automation && { typedByPerson: true }),
      }),
    });
  } catch (err) {
    // Another send won the thread a moment ago: leave no trace of this one.
    await repo.discardMessages(written);
    throw err;
  }
  // The run is queued: start it now, while the thread is brought up to date.
  // Nothing the run reads before its first word depends on these writes.
  deps.worker.kick();
  // "Name new threads" (Admin → Automations): off leaves the thread as New thread.
  const title =
    'parts' in req.user &&
    thread.title_source === 'auto' &&
    thread.title === 'New thread' &&
    (deps.switches?.on('auto_title') ?? true)
      ? titleFrom(req.user.parts)
      : null;
  await repo.patchThread(thread.id, {
    active_head_id: assistantId,
    root_message_id: userId,
    ...(title && { title }),
  });
  // A name on the message this turn continues from moves to the new reply.
  const from = 'existingId' in req.user ? [userId] : req.user.parentId ? [req.user.parentId] : [];
  await deps.branches?.advance(thread.id, from, assistantId);
  if (!('existingId' in req.user) && !req.user.editOfId && deps.afterSend)
    void deps.afterSend(thread, userId).catch(() => undefined);

  return {
    run_id: runId,
    user_message_id: userId,
    assistant_message_id: assistantId,
    stream_url: `/api/v1/runs/${runId}/stream`,
  };
}
