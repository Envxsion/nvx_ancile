/**
 * ------------------------------------------------------------------
 *  Title    |  Live runs
 *  Ref      |  DESIGN.md §4.1 (run stream)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  While an answer is being written, the message on screen
 *           |  is drawn from its run's event stream, not from the last
 *           |  fetch: text as it arrives, which model is writing, tool
 *           |  steps, a pause for your approval, a fallback.
 *  How      |  One zustand entry per assistant message being written.
 *           |  attachRun() opens /runs/:id/stream (resumable by seq,
 *           |  so a closed laptop or a reload picks up where it left
 *           |  off) and folds each event into that entry. On `done`
 *           |  the thread is refetched and the entry is dropped once
 *           |  the saved message has replaced it.
 * ------------------------------------------------------------------
 */

import type { Part, RunStatus } from '@nvx/contracts';
import { RunEvent } from '@nvx/contracts/events';
import { create } from 'zustand';
import { noteAutoEvent } from '../auto/store';
import { noteRunWarning } from '../claudecode/store';
import { showContextNotice } from '../engines/notice';
import { finishTeam, isFlowEvent, pushFlowEvent } from '../thread/teamworkState';
import { keys } from './data';
import { queryClient } from './query';
import { openStream } from './sse';

export interface LiveTurn {
  runId: string;
  threadId: string;
  messageId: string;
  parts: Part[];
  status: RunStatus;
  modelId: string | null;
  modelName: string | null;
  fallback: { from: string; to: string; reason: string } | null;
  /** The model's GPU node is waking (Phase 5); cleared when an answer starts. */
  waking: {
    nodeId: string;
    modelId: string | null;
    etaS: number | null;
    canUseCloud: boolean;
    detail: string | null;
    since: string;
  } | null;
  /** Waiting on this approval (the latest still open). */
  approvalId: string | null;
  /** Every approval still open, by the tool call it is for: each step opens its own. */
  approvals: Record<string, string>;
  error: {
    title: string;
    hint: string;
    code?: string;
    options?: { model_id: string; name: string; price?: string }[];
  } | null;
  done: boolean;
  lastSeq: number;
  /** When the run's first event came (server time), for the live footer's clock. */
  startedAt: string | null;
  /**
   * When each tool step started and finished (server time), for its timer
   * and the "Working now" strip; a finished step's result also carries the
   * difference as duration_ms, as the saved message will.
   */
  calls: Record<string, StepClock>;
  /** Characters of text and thinking streamed so far: about four to a token. */
  streamedChars: number;
  /** Output tokens the engine reported so far, when it reports them before the end. */
  reportedTokens: number | null;
  /** What the run is doing between steps (hooks, compaction), from `activity` events. */
  activity: { phase: 'hooks' | 'compacting'; detail: string | null } | null;
  /** What the search of the notebook's sources found, once it is done (EV2). */
  retrieval?: LiveRetrieval | null;
  /** GEN2: calls begun (tool.call.started) whose whole tool.call has not come yet, by call id. */
  early?: Record<string, true>;
}

/** The search step of a turn: what was asked, where it looked and each passage with its score. */
export interface LiveRetrieval {
  query: string;
  searched: 'notebook' | 'mentioned' | 'links';
  chunks: number;
  sources: number;
  ms: number;
  found: { source_title: string; page: number | null; score: number }[];
}

export interface StepClock {
  start: string;
  end: string | null;
  /** What the step is doing, in words, from its tool.call (Core makes it from the full arguments). */
  title?: string;
}

/** Milliseconds between two server times; undefined when either is missing or they run backwards. */
export function between(start: string | undefined, end: string): number | undefined {
  const ms = Date.parse(end) - Date.parse(start ?? '');
  return Number.isFinite(ms) && ms >= 0 ? Math.round(ms) : undefined;
}

interface RunsState {
  turns: Record<string, LiveTurn>;
  apply: (messageId: string, event: RunEvent) => void;
  start: (t: Pick<LiveTurn, 'runId' | 'threadId' | 'messageId'>) => void;
  drop: (messageId: string) => void;
}

function appendText(parts: Part[], type: 'text' | 'reasoning', delta: string): Part[] {
  const last = parts.at(-1);
  if (last && last.type === type) return [...parts.slice(0, -1), { ...last, text: last.text + delta }];
  return [...parts, type === 'text' ? { type: 'text', text: delta } : { type: 'reasoning', text: delta }];
}

/** GEN2: a call that began and never came whole (the stream ended) leaves no step standing. */
function settleEarly(t: LiveTurn): LiveTurn {
  const left = Object.keys(t.early ?? {});
  if (left.length === 0) return t;
  return {
    ...t,
    early: {},
    parts: t.parts.filter((p) => !(p.type === 'tool_call' && left.includes(p.call_id))),
  };
}

export function fold(t: LiveTurn, e: RunEvent): LiveTurn {
  const next = { ...t, lastSeq: Math.max(t.lastSeq, e.seq), startedAt: t.startedAt ?? e.at };
  switch (e.type) {
    case 'run.status':
      return { ...next, status: e.status };
    case 'message.snapshot':
      return { ...next, parts: e.parts };
    case 'model':
      return { ...next, modelId: e.model_id, modelName: e.display_name, waking: null };
    case 'retrieval.done':
      return {
        ...next,
        retrieval: {
          query: e.query,
          searched: e.searched,
          chunks: e.chunks,
          sources: e.sources,
          ms: e.ms,
          found: e.found,
        },
      };
    case 'text.delta':
      return {
        ...next,
        parts: appendText(t.parts, 'text', e.delta),
        waking: null,
        activity: null,
        streamedChars: t.streamedChars + e.delta.length,
      };
    case 'compute.waiting':
      return {
        ...next,
        waking: {
          nodeId: e.node_id,
          modelId: e.model_id ?? null,
          etaS: e.eta_s,
          canUseCloud: e.can_use_cloud,
          detail: e.detail ?? null,
          since: t.waking?.since ?? e.at,
        },
      };
    case 'reasoning.delta':
      return {
        ...next,
        parts: appendText(t.parts, 'reasoning', e.delta),
        activity: null,
        streamedChars: t.streamedChars + e.delta.length,
      };
    case 'tool.call.started':
      if (t.parts.some((p) => p.type === 'tool_call' && p.call_id === e.call_id)) return next;
      return {
        ...next,
        parts: [...t.parts, { type: 'tool_call', call_id: e.call_id, tool: e.tool, args: '' }],
        calls: { ...t.calls, [e.call_id]: { start: e.at, end: null } },
        early: { ...t.early, [e.call_id]: true },
        activity: null,
      };
    case 'tool.call.args':
      if (!t.early?.[e.call_id]) return next;
      return {
        ...next,
        parts: t.parts.map((p) =>
          p.type === 'tool_call' && p.call_id === e.call_id ? { ...p, args: e.partial } : p,
        ),
      };
    case 'tool.call':
      // GEN2: the whole call takes over the step its start made: same call id, so the step is not redrawn.
      if (t.early?.[e.call_id]) {
        const { [e.call_id]: _begun, ...early } = t.early;
        const clock = t.calls[e.call_id];
        return {
          ...next,
          early,
          parts: t.parts.map((p) =>
            p.type === 'tool_call' && p.call_id === e.call_id ? { ...p, args: e.args_preview } : p,
          ),
          calls: {
            ...t.calls,
            [e.call_id]: { start: clock?.start ?? e.at, end: null, ...(e.title ? { title: e.title } : {}) },
          },
        };
      }
      if (t.parts.some((p) => p.type === 'tool_call' && p.call_id === e.call_id)) return next;
      return {
        ...next,
        parts: [...t.parts, { type: 'tool_call', call_id: e.call_id, tool: e.tool, args: e.args_preview }],
        calls: {
          ...t.calls,
          [e.call_id]: { start: e.at, end: null, ...(e.title ? { title: e.title } : {}) },
        },
        activity: null,
      };
    case 'activity':
      return { ...next, activity: e.phase ? { phase: e.phase, detail: e.detail ?? null } : null };
    case 'usage':
      return { ...next, reportedTokens: e.usage.output_tokens };
    case 'tool.result': {
      if (t.parts.some((p) => p.type === 'tool_result' && p.call_id === e.call_id)) return next;
      const declined = /^Declined/.test(e.preview);
      const clock = t.calls[e.call_id];
      // The step's duration from its own clock, as the saved message will carry it (duration_ms).
      const ms = between(clock?.start, e.at);
      return {
        ...next,
        calls: { ...t.calls, [e.call_id]: { ...clock, start: clock?.start ?? e.at, end: e.at } },
        parts: [
          ...t.parts,
          {
            type: 'tool_result',
            call_id: e.call_id,
            ok: e.ok,
            result: e.preview,
            ...(declined && { declined_reason: e.preview.replace(/^Declined:?\s*/, '') }),
            ...(ms !== undefined && { duration_ms: ms }),
          },
        ],
      };
    }
    case 'approval.required':
      return {
        ...next,
        approvalId: e.approval_id,
        approvals: { ...t.approvals, [e.call_id || e.approval_id]: e.approval_id },
      };
    case 'approval.resolved': {
      const approvals = Object.fromEntries(
        Object.entries(t.approvals).filter(([, id]) => id !== e.approval_id),
      );
      const left = Object.values(approvals);
      return {
        ...next,
        approvals,
        approvalId: t.approvalId === e.approval_id ? (left.at(-1) ?? null) : t.approvalId,
      };
    }
    case 'fallback':
      return { ...next, fallback: { from: e.from_model, to: e.to_model, reason: e.reason }, waking: null };
    case 'error':
      return {
        ...settleEarly(next),
        error: {
          title: e.title,
          hint: e.hint,
          code: e.code,
          ...(e.options && { options: e.options }),
        },
        waking: null,
      };
    case 'done':
      return { ...settleEarly(next), done: true, waking: null };
    default:
      return next;
  }
}

export const useRuns = create<RunsState>((set) => ({
  turns: {},
  start: (t) =>
    set((s) =>
      s.turns[t.messageId]
        ? s
        : {
            turns: {
              ...s.turns,
              [t.messageId]: {
                ...t,
                parts: [],
                status: 'queued',
                modelId: null,
                modelName: null,
                fallback: null,
                waking: null,
                approvalId: null,
                approvals: {},
                error: null,
                done: false,
                lastSeq: 0,
                startedAt: null,
                calls: {},
                streamedChars: 0,
                reportedTokens: null,
                activity: null,
              },
            },
          },
    ),
  apply: (messageId, event) =>
    set((s) => {
      const t = s.turns[messageId];
      return t ? { turns: { ...s.turns, [messageId]: fold(t, event) } } : s;
    }),
  drop: (messageId) =>
    set((s) => {
      const { [messageId]: _gone, ...rest } = s.turns;
      return { turns: rest };
    }),
}));

const open = new Map<string, { threadId: string; close: () => void }>();
/** Streams closed because their thread left the screen, not because they finished. */
const parked = new Set<string>();

/** Attach to a run's stream. Idempotent: a second call for the same message is a no-op. */
export function attachRun(t: { runId: string; threadId: string; messageId: string }): void {
  if (open.has(t.messageId)) return;
  useRuns.getState().start(t);
  const after = useRuns.getState().turns[t.messageId]?.lastSeq ?? 0;
  const close = openStream({
    url: `/api/v1/runs/${t.runId}/stream`,
    schema: RunEvent,
    after,
    onEvent: (e) => {
      // Flow teamwork goes to its own store, batched per frame (Teamwork.tsx).
      if (isFlowEvent(e)) return pushFlowEvent(t.messageId, e);
      if (e.type === 'done') finishTeam(t.messageId, e.at);
      // A restart during a Claude Code turn: the composer says what was brought in.
      if (e.type === 'warning') noteRunWarning(t.threadId, e.code);
      // TX1: the Saver stopped folding a tool the model kept opening in full: said once, as a quiet line.
      if (e.type === 'warning' && e.code === 'saver.backoff') showContextNotice(t.threadId, e.message, null);
      // RF1a: the stuck check redirected the turn once, or it still looked stuck: said as a quiet line, never a stop.
      if (e.type === 'warning' && (e.code === 'efficiency.redirect' || e.code === 'efficiency.still_stuck'))
        showContextNotice(t.threadId, e.message, null);
      // LB46: Plan or Build was switched while this run works: said once, as a quiet line (it applies from the next step).
      if (e.type === 'warning' && e.code === 'lab.mode_changed')
        showContextNotice(t.threadId, e.message, null);
      // Auto mode's quiet marks, grouped asks and plan changes (auto/store.ts).
      noteAutoEvent(t.threadId, t.runId, e);
      // A turn that sends this thread to Claude Code says so once (engines/notice.ts).
      if (e.type === 'context.shared') showContextNotice(t.threadId, e.notice, e.message_id);
      useRuns.getState().apply(t.messageId, e);
      if (e.type === 'approval.required' || e.type === 'approval.resolved') {
        void queryClient.invalidateQueries({ queryKey: keys.approvals });
      }
    },
    isTerminal: (e) => e.type === 'done',
    onState: (state) => {
      if (state !== 'closed') return;
      open.delete(t.messageId);
      if (parked.delete(t.messageId)) return;
      // The saved message replaces the live one: refetch, then let go.
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: keys.thread(t.threadId) }),
        queryClient.invalidateQueries({ queryKey: keys.threads }),
        queryClient.invalidateQueries({ queryKey: ['cache-state', t.threadId] }),
      ]).finally(() => useRuns.getState().drop(t.messageId));
    },
  });
  open.set(t.messageId, { threadId: t.threadId, close });
}

/**
 * Leave a thread: close its streams so they stop holding connections (a
 * browser allows six per origin). The live state stays, so coming back
 * re-attaches from the last event seen.
 */
export function detachThread(threadId: string): void {
  for (const [messageId, s] of open) {
    if (s.threadId !== threadId) continue;
    parked.add(messageId);
    s.close();
  }
}

/**
 * Come back to a thread: pick up every turn left unfinished when its stream
 * was let go. The stream resumes after the last event seen, so a run that
 * ended meanwhile delivers its ending at once (without this it read
 * "Thinking" until a reload).
 */
export function resumeThread(threadId: string): void {
  for (const t of Object.values(useRuns.getState().turns)) {
    if (t.threadId !== threadId || t.done || open.has(t.messageId)) continue;
    attachRun({ runId: t.runId, threadId: t.threadId, messageId: t.messageId });
  }
}

export function detachAll(): void {
  for (const s of open.values()) s.close();
  open.clear();
}

export function useLiveTurn(messageId: string | undefined): LiveTurn | undefined {
  return useRuns((s) => (messageId ? s.turns[messageId] : undefined));
}

/** Any run in this thread still writing or waiting. */
export function useThreadBusy(threadId: string): LiveTurn | undefined {
  return useRuns((s) => Object.values(s.turns).find((t) => t.threadId === threadId && !t.done));
}
