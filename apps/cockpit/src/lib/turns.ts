/**
 * ------------------------------------------------------------------
 *  Title    |  Sending, regenerating, editing, stopping
 *  Ref      |  DESIGN.md §8
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The four things you do to a conversation, each ending
 *           |  the same way: your message and an empty reply appear in
 *           |  the thread at once, and the reply fills in from its run.
 *  How      |  A turn goes through POST /threads/:id/turns, the one
 *           |  front door for every engine (docs/engines.md); only a
 *           |  message that needs a flow or an @notebook or @repo
 *           |  mention still uses POST /threads/:id/messages. Core
 *           |  answers 202 with the ids it created; those rows go
 *           |  straight into the cached thread (no flash of a refetch)
 *           |  and attachRun() streams the reply. A failure leaves the
 *           |  draft where it was and says what to do.
 * ------------------------------------------------------------------
 */

import type { AttachmentRecord, ImageRecord, Part, SendTurnResult } from '@nvx/contracts';
import { interruptClaudeCode, sendClaudeCode } from '../claudecode/live';
import { useCcStore } from '../claudecode/store';
import { newIdempotencyKey } from '../engines/api';
import { helpDone } from '../help/store';
import { tourEvent } from '../help/tourEvent';
import { notify } from '../state/notify';
import { busyReason, isThreadBusy, markBusy } from '../thread/busy-store';
import { flowKeys, type ResolvedFlow } from '../thread/flowActions';
import { isModelGone, markModelGone } from '../thread/model-gone-store';
import { isMemoryCritical, markStartAnyway } from '../thread/start-anyway-store';
import { ApiCallError, api } from './api';
import { keys } from './data';
import { queryClient } from './query';
import { attachRun } from './run';
import type { MessageView, ThreadView } from './types';

interface Started {
  run_id: string;
  user_message_id: string;
  assistant_message_id: string;
}

function reportFailure(error: unknown, what: string): void {
  if (error instanceof ApiCallError)
    notify({ level: 'error', title: error.body.error.title, body: error.body.error.hint });
  else
    notify({
      level: 'error',
      title: `${what} didn't reach Core`,
      body: 'Check that NVX Ancile is running, then try again. Your text is kept.',
    });
}

/** Put the new rows into the cached path: drop anything after `parentId`, then append. */
function placeTurn(threadId: string, parentId: string | null, rows: MessageView[]): void {
  queryClient.setQueryData<ThreadView>(keys.thread(threadId), (t) => {
    if (!t) return t;
    const cut = parentId ? t.messages.findIndex((m) => m.id === parentId) : -1;
    const kept = parentId ? (cut >= 0 ? t.messages.slice(0, cut + 1) : t.messages) : [];
    // A new root starts a path with nothing before it to page back to.
    const paging = parentId ? {} : { cursor: rows[0]?.id ?? null, hasMore: false };
    return { ...t, messages: [...kept, ...rows], activeRun: null, ...paging };
  });
}

const now = () => new Date().toISOString();

/** The thread mirrors a Claude Code session: turns go to its live session, not to a model. */
function claudeCodeThread(threadId: string): boolean {
  return !!queryClient.getQueryData<ThreadView>(keys.thread(threadId))?.claudeCode;
}

/**
 * A Claude Code turn from an earlier point: Claude Code forks the session
 * there. From the very start (parent null, editing the first message) it
 * starts a new session in the same folder, as a branch at the root.
 */
function sendFromHere(threadId: string, parentId: string | null, text: string): Promise<boolean> {
  const chosen = useCcStore.getState().byThread[threadId];
  return sendClaudeCode({
    threadId,
    parentId,
    text,
    model: chosen?.model,
    effort: chosen?.effort,
    other: chosen?.other ?? null,
  });
}

function assistantRow(s: Started, parentId: string, modelId: string | null): MessageView {
  return {
    id: s.assistant_message_id,
    parentId,
    role: 'assistant',
    blocks: [],
    parts: [],
    modelId,
    createdAt: now(),
    status: 'streaming',
    runId: s.run_id,
  };
}

export async function createThread(
  model?: string | null,
  notebookId?: string | null,
): Promise<string | null> {
  try {
    const t = await api.post<{ id: string }>('/threads', {
      ...(model && { model }),
      ...(notebookId && { notebook_id: notebookId }),
    });
    void queryClient.invalidateQueries({ queryKey: keys.threads });
    return t.id;
  } catch (error) {
    reportFailure(error, 'The new thread');
    return null;
  }
}

/**
 * What a plain turn asks for. A model picked for this message wins; else
 * the thread's own model decides on Core's side (null). With neither, your
 * default goes along only when no flow answers here: a flow must keep the
 * turn. Undefined: the flow is not known yet, so the older route decides.
 */
function turnModelFor(threadId: string, model?: string | null, defaultModel?: string | null) {
  if (model) return model;
  const t = queryClient.getQueryData<ThreadView>(keys.thread(threadId));
  if (t?.model || !defaultModel) return null;
  const resolved = queryClient.getQueryData<ResolvedFlow>(flowKeys.resolve(threadId));
  if (resolved === undefined) return undefined;
  return resolved.flow ? null : defaultModel;
}

/** Send a message as a reply to `parentId`. Resolves false when nothing was sent. */
export async function sendMessage(opts: {
  threadId: string;
  parentId: string | null;
  text: string;
  /** A model chosen for this message: it answers instead of any flow. */
  model?: string | null;
  /** Your default for plain chat: used only when no flow or thread model decides. */
  defaultModel?: string | null;
  /** @-mentions: sources narrow the search, a notebook grounds a loose thread. */
  mentions?: { kind: 'source' | 'notebook' | 'repo'; id: string }[];
  /** Answer through this flow (`@flow`), for this one message. */
  flowId?: string | null;
  /** Images attached to this message (POST /threads/:id/images); they go through /turns only. */
  images?: ImageRecord[];
  /** Files attached to this message only (POST /threads/:id/attachments); they go through /turns only. */
  attachments?: AttachmentRecord[];
}): Promise<boolean> {
  const images = opts.images ?? [];
  const attachments = opts.attachments ?? [];
  const parts: Part[] = [
    { type: 'text', text: opts.text },
    // The file's text lives on Core; the row shows its name and pages until the thread is read again.
    ...attachments.map(
      (a): Part => ({
        type: 'file',
        name: a.name,
        mime: a.mime,
        url: '',
        text: '',
        ...(a.pages && { pages: a.pages }),
        ...(a.truncated && { truncated: true }),
      }),
    ),
    ...images.map(
      (i): Part => ({
        type: 'image',
        url: i.url,
        mime: i.mime,
        image_id: i.id,
        ...(i.alt && { alt: i.alt }),
        ...(i.width !== null && { width: i.width }),
        ...(i.height !== null && { height: i.height }),
      }),
    ),
  ];
  const sourceIds = (opts.mentions ?? []).filter((m) => m.kind === 'source').map((m) => m.id);
  const turnModel = turnModelFor(opts.threadId, opts.model, opts.defaultModel);
  // /turns takes sources only; a flow, a notebook or a repo still go the older way.
  const viaTurns =
    !opts.flowId && turnModel !== undefined && (opts.mentions ?? []).every((m) => m.kind === 'source');
  if ((images.length || attachments.length) && !viaTurns) {
    notify({
      level: 'info',
      title: `${attachments.length ? 'Files' : 'Images'} go to one model, not a flow`,
      body: `Pick a model for this message with @, or send it without the ${attachments.length ? 'files' : 'images'}.`,
    });
    return false;
  }
  let s: Started;
  try {
    if (viaTurns) {
      const r = await api.post<SendTurnResult>(`/threads/${opts.threadId}/turns`, {
        text: opts.text,
        parent_id: opts.parentId,
        ...(turnModel && { model: turnModel }),
        ...(sourceIds.length && { source_ids: sourceIds }),
        ...(images.length && { image_ids: images.map((i) => i.id) }),
        ...(attachments.length && { attachment_ids: attachments.map((a) => a.id) }),
        idempotency_key: newIdempotencyKey(),
      });
      s = {
        run_id: r.run_id,
        user_message_id: r.user_message_id,
        assistant_message_id: r.assistant_message_id ?? `pending-${r.run_id}`,
      };
    } else {
      const intent = `send:${opts.threadId}:${opts.parentId ?? ''}:${JSON.stringify(parts)}`;
      s = await api
        .post<Started>(
          `/threads/${opts.threadId}/messages`,
          {
            parent_id: opts.parentId,
            parts,
            ...(opts.model && { model: opts.model }),
            ...(opts.defaultModel && !opts.model && { default_model: opts.defaultModel }),
            ...(opts.mentions?.length && { mentions: opts.mentions }),
            ...(opts.flowId && { flow_id: opts.flowId }),
          },
          undefined,
          intentNonce(intent),
        )
        .finally(() => intentDone(intent));
    }
  } catch (error) {
    // Another window is sending here: the notice above the composer offers to send it as a branch.
    if (error instanceof ApiCallError && isThreadBusy(error.body.error.code)) {
      markBusy(opts.threadId, () => sendMessage(opts), busyReason(error.body.error.context));
      return false;
    }
    // The model named is gone: a picker on the notice sends it again with another.
    if (error instanceof ApiCallError && isModelGone(error.body.error.code)) {
      markModelGone(opts.threadId, error.body.error.context, (model) => sendMessage({ ...opts, model }));
      return false;
    }
    // Memory is very low: the row above the composer offers Start anyway, which sends this once.
    if (error instanceof ApiCallError && isMemoryCritical(error.body.error.code)) {
      markStartAnyway(opts.threadId, () => sendMessage(opts));
      return false;
    }
    reportFailure(error, 'Your message');
    return false;
  }
  placeTurn(opts.threadId, opts.parentId, [
    {
      id: s.user_message_id,
      parentId: opts.parentId,
      role: 'user',
      blocks: [],
      parts,
      modelId: null,
      createdAt: now(),
      status: 'complete',
    },
    assistantRow(s, s.user_message_id, opts.model ?? opts.defaultModel ?? null),
  ]);
  attachRun({ runId: s.run_id, threadId: opts.threadId, messageId: s.assistant_message_id });
  void queryClient.invalidateQueries({ queryKey: keys.threads });
  helpDone('first-thread');
  tourEvent('sent');
  return true;
}

/**
 * HD1: one nonce per intent while it is in flight, so a double click or Enter sends the same one twice and
 * Core does it once. Forgotten when the answer is known, so asking again later is a new intent.
 */
const inflight = new Map<string, string>();
function intentNonce(key: string): string {
  let n = inflight.get(key);
  if (!n) {
    n = `n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}${Math.random().toString(36).slice(2, 8)}`;
    inflight.set(key, n);
  }
  return n;
}
function intentDone(key: string): void {
  inflight.delete(key);
}

export async function regenerate(threadId: string, m: MessageView, model?: string): Promise<boolean> {
  if (!m.parentId) return false;
  if (claudeCodeThread(threadId)) {
    // Ask Claude Code the same prompt again, from where it was first asked.
    const t = queryClient.getQueryData<ThreadView>(keys.thread(threadId));
    const prompt = t?.messages.find((x) => x.id === m.parentId);
    const text = prompt ? partsText(prompt) : '';
    if (!prompt || !text.trim()) return false;
    return sendFromHere(threadId, prompt.parentId, text);
  }
  try {
    const intent = `regenerate:${m.id}:${model ?? ''}`;
    const s = await api
      .post<Started>(`/messages/${m.id}/regenerate`, model ? { model } : {}, undefined, intentNonce(intent))
      .finally(() => intentDone(intent));
    placeTurn(threadId, m.parentId, [assistantRow(s, m.parentId, model ?? null)]);
    attachRun({ runId: s.run_id, threadId, messageId: s.assistant_message_id });
    helpDone('branch');
    return true;
  } catch (error) {
    if (error instanceof ApiCallError && isModelGone(error.body.error.code)) {
      markModelGone(threadId, error.body.error.context, (picked) => regenerate(threadId, m, picked));
      return false;
    }
    reportFailure(error, 'Regenerate');
    return false;
  }
}

export async function editMessage(
  threadId: string,
  m: MessageView,
  text: string,
  model?: string,
): Promise<boolean> {
  if (claudeCodeThread(threadId)) return sendFromHere(threadId, m.parentId, text);
  const parts: Part[] = [{ type: 'text', text }];
  try {
    const s = await api.post<Started>(`/messages/${m.id}/edit`, { parts, ...(model && { model }) });
    placeTurn(threadId, m.parentId, [
      {
        id: s.user_message_id,
        parentId: m.parentId,
        role: 'user',
        blocks: [],
        parts,
        modelId: null,
        createdAt: now(),
        status: 'complete',
      },
      assistantRow(s, s.user_message_id, null),
    ]);
    attachRun({ runId: s.run_id, threadId, messageId: s.assistant_message_id });
    helpDone('branch');
    return true;
  } catch (error) {
    if (error instanceof ApiCallError && isModelGone(error.body.error.code)) {
      markModelGone(threadId, error.body.error.context, (picked) => editMessage(threadId, m, text, picked));
      return false;
    }
    reportFailure(error, 'The edit');
    return false;
  }
}

/** Hand one of your messages to the lab: the engine works on it in this thread's lab folder. */
export async function runInLab(threadId: string, m: MessageView): Promise<void> {
  try {
    const s = await api.post<Started>(`/messages/${m.id}/lab`, {});
    placeTurn(threadId, m.id, [assistantRow(s, m.id, null)]);
    attachRun({ runId: s.run_id, threadId, messageId: s.assistant_message_id });
  } catch (error) {
    reportFailure(error, 'Starting the lab');
  }
}

export interface LabChange {
  file?: string;
  patch?: string;
  additions: number;
  deletions: number;
  status?: 'added' | 'deleted' | 'modified';
}

export function labChanges(runId: string): Promise<{ items: LabChange[]; undo: boolean }> {
  return api.get(`/runs/${runId}/diff`);
}

/**
 * SB16: put one file the lab changed back as it was before the run. Core records it as reverted in the run's task
 * state, so the Task tab is stale afterwards.
 */
export async function undoLabFile(runId: string, path: string, threadId: string): Promise<boolean> {
  try {
    const r = await api.post<{ path: string; result: 'restored' | 'removed' }>(`/runs/${runId}/undo-file`, {
      path,
    });
    notify({
      level: 'success',
      title: r.result === 'removed' ? 'File removed' : 'File put back',
      body:
        r.result === 'removed'
          ? `${r.path} was added by this run, so it is gone again.`
          : `${r.path} is back as it was before this run.`,
    });
    void queryClient.invalidateQueries({ queryKey: ['task-state', threadId] });
    return true;
  } catch (error) {
    reportFailure(error, 'Undo');
    return false;
  }
}

export async function stopMessage(messageId: string, threadId?: string): Promise<void> {
  if (threadId && claudeCodeThread(threadId)) return interruptClaudeCode(threadId);
  try {
    await api.post(`/messages/${messageId}/stop`);
  } catch (error) {
    reportFailure(error, 'Stop');
  }
}

/** Show another version (‹ 2 / 3 ›) by moving the thread's head to it. */
function partsText(m: MessageView): string {
  return (m.parts ?? []).flatMap((p) => (p.type === 'text' ? [p.text] : [])).join('');
}

export async function showVersion(threadId: string, messageId: string): Promise<void> {
  try {
    await api.patch(`/threads/${threadId}`, { active_head_id: messageId });
    await queryClient.invalidateQueries({ queryKey: keys.thread(threadId) });
  } catch (error) {
    reportFailure(error, 'Switching version');
  }
}
