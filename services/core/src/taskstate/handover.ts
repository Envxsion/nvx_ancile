/**
 * ------------------------------------------------------------------
 *  Title    |  Continue on another model, hand to an engine, ask the agent
 *  Ref      |  ROADMAP.md HO2 · spec RL1 (3.8) · HO2c
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The three ways a run's record moves: to another model on
 *           |  the same thread (with an optional critical handover), to
 *           |  an engine as a versioned export, and into a new thread so
 *           |  the person can ask the agent that did the work.
 *  How      |  `handover` records `handoff.made` on the thread's current
 *           |  state (revision checked) and says which size of summary
 *           |  the target's window reads with it. With critical handover
 *           |  on, `holdsTools` stays true until `confirm` records
 *           |  `handoff.confirmed`: the conductor offers no tools and
 *           |  asks the model to restate the goal, open items and next
 *           |  step first. The choice is remembered per notebook (off
 *           |  at first). `handTo` builds the export for a harness.
 *           |  `ask` seeds a new thread in the same notebook from the
 *           |  run's state and summary.
 *  Note     |  A private notebook, or a scope that keeps data here, only
 *           |  hands to a model on this machine. Nothing here grants
 *           |  anything: the new model's tool calls still meet the gate.
 *           |  TODO(phase-5): IL1 reads `handoff.confirmed` as a signal
 *           |  (counts only) once the signal layer exists.
 * ------------------------------------------------------------------
 */

import {
  AncileError,
  type AskAgentResult,
  type HandoverRequest,
  type HandoverResult,
  type HandoverView,
  type HandToResult,
  type HarnessId,
  hasStateBeyondTitle,
  type SummaryLevel,
} from '@nvx/contracts';
import { approxTokens } from '../memory/inject';
import type { CrossingInput, CrossingResult } from '../safety/needToKnow';
import { askReason } from '../safety/needToKnow';
import { extractiveSummary, LEVEL_TOKENS } from '../threads/compact';
import { ancestorPath } from '../threads/path';
import { asTree, type MessageRecord } from '../threads/repo';
import { handTo } from './export';
import { renderTaskState } from './render';
import type { TaskStateService } from './service';
import type { RunStateContext, TaskStateLog } from './store';

export const HANDOVER_KEY = 'handover.critical';

const err = (code: string, title: string, hint: string, status = 409) =>
  new AncileError({ code, title, hint, status, errorClass: 'permanent' });

export const noStateToHand = () =>
  err(
    'handover.no_state',
    'There is no task state to hand over',
    'The Task tab appears once the thread has done some work. Reload the thread.',
    404,
  );
export const modelNotAllowed = (why: string) =>
  err(
    'handover.model_not_allowed',
    "That model can't take this thread's task state",
    `${why} Pick a model that runs on this machine, or change the notebook's privacy first.`,
    403,
  );
/** A summary of the thread at one size, as HO1 keeps them. */
export interface SummaryChoice {
  level: SummaryLevel;
  tokens: number;
  text: string;
}

export interface HandoverDeps {
  service: TaskStateService;
  log: TaskStateLog;
  settings: { get<T>(key: string): Promise<T | undefined>; set(key: string, value: unknown): Promise<void> };
  thread(threadId: string): Promise<{ id: string; notebook_id: string | null; title: string } | null>;
  /** May this model read the thread's state? (A private notebook, or a scope that keeps data here: only a local model.) */
  modelAllowed(
    threadId: string,
    modelId: string,
  ): Promise<{ ok: true; window: number | null } | { ok: false; reason: string }>;
  /** The finest summary of the thread's open path that fits a window with the task state beside it. */
  summaryFor(
    threadId: string,
    headId: string | null,
    windowTokens: number | null,
    reserve: number,
  ): Promise<SummaryChoice | null>;
  /**
   * The thread summarised on the spot, for a handover whose task state is thin and that has no stored summary yet.
   * Absent: a thin state with no stored summary has nothing to hand over.
   */
  summariseThread?(threadId: string): Promise<SummaryChoice | null>;
  /**
   * SC4: the need-to-know check on what a handoff gives another model or engine (the state and the summary).
   * Absent: not checked.
   */
  needToKnow?(input: CrossingInput): Promise<CrossingResult>;
}

/**
 * SC4: what a need-to-know check that did not simply allow says. You started the handoff, so there is no agent to
 * rewrite it: a trim or an ask both come to you, with the kinds found; `send_anyway` hands it over as it is.
 */
export function handoffNeedsYou(r: CrossingResult): AncileError {
  return new AncileError({
    code: 'ntk.ask',
    title: 'Check what this hands over',
    hint: `${askReason(r.info)} Hand it over anyway if it is right, or narrow the task state first.`,
    status: 409,
    errorClass: 'permanent',
    context: { kinds: r.info.kinds, destination: r.info.destination, rung: r.info.rung },
  });
}

/** The loaders `pickSummary` needs; main.ts passes the branch store and the thread repo. */
export interface SummarySource {
  summaries(
    threadId: string,
  ): Promise<
    { upto_message_id: string; level: SummaryLevel; tokens: number; content: string; kind: string }[]
  >;
  /** The ids of the messages from the root to the head, in order. */
  pathIds(threadId: string, headId: string | null): Promise<string[]>;
}

const LEVEL_ORDER: SummaryLevel[] = ['page', 'paragraph', 'line'];

/**
 * The finest model-neutral summary (HO1) of the open path that fits `windowTokens` with `reserve` tokens (the task
 * state) beside it: a quarter of the window at most. No window known: the page size. Null when the path has none.
 */
export async function pickSummary(
  src: SummarySource,
  threadId: string,
  headId: string | null,
  windowTokens: number | null,
  reserve: number,
): Promise<SummaryChoice | null> {
  const [rows, ids] = await Promise.all([src.summaries(threadId), src.pathIds(threadId, headId)]);
  const at = new Map(ids.map((id, i) => [id, i] as const));
  const usable = rows.filter((r) => r.kind === 'compaction' && at.has(r.upto_message_id));
  if (!usable.length) return null;
  // The newest cut on the path; its rows are the sizes of that one cut.
  const newest = Math.max(...usable.map((r) => at.get(r.upto_message_id) as number));
  const cut = usable.filter((r) => at.get(r.upto_message_id) === newest);
  const budget = Math.max(80, (windowTokens ? Math.floor(windowTokens / 4) : 1500) - reserve);
  const sorted = [...cut].sort((a, b) => LEVEL_ORDER.indexOf(a.level) - LEVEL_ORDER.indexOf(b.level));
  const fit = sorted.find((r) => r.tokens <= budget) ?? sorted.at(-1);
  return fit ? { level: fit.level, tokens: fit.tokens, text: fit.content } : null;
}

/**
 * A summary of the thread's open path made without a model: one line per question and answer, the first and the
 * latest kept when it is long. For a handover whose task state is thin and whose thread has no stored summary.
 * Null when the thread has no answer yet (nothing to hand over).
 */
export function threadSummariser(threads: {
  getThread(id: string): Promise<{ active_head_id?: string | null } | null | undefined>;
  messages(id: string): Promise<MessageRecord[]>;
}): (threadId: string) => Promise<SummaryChoice | null> {
  return async (threadId) => {
    const all = await threads.messages(threadId);
    const byId = new Map(asTree(all).map((m) => [m.id, m] as const));
    const head = (await threads.getThread(threadId))?.active_head_id ?? null;
    const path = head && byId.has(head) ? ancestorPath(byId, head) : [];
    if (!path.some((m) => m.role === 'assistant' && m.status !== 'pending' && m.status !== 'streaming'))
      return null;
    const lines = extractiveSummary(path).split('\n').filter(Boolean);
    const budget = LEVEL_TOKENS.page;
    let kept = lines;
    if (approxTokens(lines.join('\n')) > budget) {
      // The opening and the latest turns say most about the goal and where it stands.
      const head2 = lines.slice(0, 4);
      const tail: string[] = [];
      let used = approxTokens(head2.join('\n'));
      for (const l of [...lines.slice(4)].reverse()) {
        used += approxTokens(l) + 1;
        if (used > budget) break;
        tail.unshift(l);
      }
      kept = [
        ...head2,
        `- (${lines.length - head2.length - tail.length} turns between are left out)`,
        ...tail,
      ];
    }
    const text = kept.join('\n');
    return { level: 'page', tokens: approxTokens(text), text };
  };
}

const keyOf = (notebookId: string | null) => notebookId ?? '_';

export class HandoverService {
  constructor(private readonly d: HandoverDeps) {}

  private async critical(notebookId: string | null): Promise<boolean> {
    const m = (await this.d.settings.get<Record<string, boolean>>(HANDOVER_KEY)) ?? {};
    return m[keyOf(notebookId)] === true;
  }

  async view(threadId: string): Promise<HandoverView> {
    const t = await this.d.thread(threadId);
    const row = await this.d.service.currentRow(threadId);
    const h = row?.state.handoff;
    return {
      thread_id: threadId,
      run_id: row?.run_id ?? null,
      critical_default: t ? await this.critical(t.notebook_id) : false,
      waiting: h?.critical && !h.confirmed ? { to: h.to } : null,
    };
  }

  /**
   * Should the next turn on this branch offer no tools? True from a critical handover until the person confirms.
   * Never throws: a fault here must not leave a model with tools it should not have, so it answers true only when
   * it could read a pending handover, and false when it could not read at all (the gate still decides every call).
   */
  async holdsTools(threadId: string, headId: string | null, runId?: string | null): Promise<boolean> {
    try {
      const row = headId
        ? await this.d.service.rowFor(threadId, headId, runId ? [runId] : [])
        : await this.d.service.currentRow(threadId);
      const h = row?.state.handoff;
      return !!h && h.critical && !h.confirmed;
    } catch {
      return false;
    }
  }

  /** Continue this thread on another model, from the state the person saw. */
  async handover(threadId: string, req: HandoverRequest): Promise<HandoverResult> {
    const t = await this.d.thread(threadId);
    if (!t) throw noStateToHand();
    const row = await this.d.service.currentRow(threadId);
    if (!row) throw noStateToHand();
    if (row.run_id !== req.run_id || row.rev !== req.rev) {
      throw err(
        'task_state.changed_since',
        'The task state changed since you opened it',
        'Reload it to see the newer version, then hand it over again.',
      );
    }
    const allowed = await this.d.modelAllowed(threadId, req.model_id);
    if (!allowed.ok) throw modelNotAllowed(allowed.reason);
    // A thin task state (a title goal, sources, approvals) is not enough to carry on from: use a summary of the
    // thread instead, the stored one if the thread has it, otherwise one made now.
    const thin = !hasStateBeyondTitle(row.state);
    const render = renderTaskState(row.state);
    let summary = await this.d.summaryFor(threadId, null, allowed.window, render.tokens).catch(() => null);
    if (thin && !summary) summary = (await this.d.summariseThread?.(threadId).catch(() => null)) ?? null;
    if (thin && !summary) throw noStateToHand();

    const remembered = await this.critical(t.notebook_id);
    const critical = req.critical ?? remembered;
    if (req.critical !== undefined && req.critical !== remembered) {
      const m = (await this.d.settings.get<Record<string, boolean>>(HANDOVER_KEY)) ?? {};
      if (req.critical) m[keyOf(t.notebook_id)] = true;
      else delete m[keyOf(t.notebook_id)];
      await this.d.settings.set(HANDOVER_KEY, Object.keys(m).length ? m : null);
    }

    // SC4: what goes to the other model is checked on its way out, before anything is recorded.
    if (this.d.needToKnow && !req.send_anyway) {
      const r = await this.d.needToKnow({
        boundary: 'handoff',
        text: [render.text, summary?.text ?? ''].join('\n\n'),
        from: { runId: row.run_id, threadId, notebookId: row.notebook_id },
        destination: 'another model',
        purpose: `Carry on this thread's task on ${req.model_id.slice(0, 80)}`,
        authoredBy: 'agent',
      });
      if (r.verdict !== 'allow') throw handoffNeedsYou(r);
    }
    const ctx: RunStateContext = {
      runId: row.run_id,
      threadId: row.thread_id,
      notebookId: row.notebook_id,
      private: row.private,
      baseRunId: row.base_run_id,
    };
    await this.d.log.appendMany(
      ctx,
      [
        {
          kind: 'handoff.made',
          payload: { to: req.model_id.slice(0, 120), critical },
          trust: 'person',
          cause: 'person:handover',
        },
      ],
      { expectedRev: req.rev },
    );
    return {
      thread_id: threadId,
      run_id: row.run_id,
      to: req.model_id,
      critical,
      waiting_for_you: critical,
      summary_level: summary?.level ?? null,
      state_tokens: render.tokens,
      built_from: thin ? 'summary' : 'task_state',
      note: thin
        ? 'The task state is thin, so this was built from a summary of the thread. Check that the new model has the right idea of where you are.'
        : null,
    };
  }

  /** The person has read what the new model restated: tools may be offered. */
  async confirm(threadId: string): Promise<HandoverView> {
    const row = await this.d.service.currentRow(threadId);
    const h = row?.state.handoff;
    if (!row || !h?.critical || h.confirmed)
      throw err(
        'handover.nothing_waiting',
        'Nothing is waiting for you',
        'There is no handover to confirm on this thread.',
        404,
      );
    await this.d.log.appendMany(
      {
        runId: row.run_id,
        threadId: row.thread_id,
        notebookId: row.notebook_id,
        private: row.private,
        baseRunId: row.base_run_id,
      },
      [{ kind: 'handoff.confirmed', payload: {}, trust: 'person', cause: 'person:confirm' }],
    );
    return this.view(threadId);
  }

  /**
   * The record as an engine reads it. Writes `handoff.made` so the thread says where the work went. A thread that
   * keeps its data here (private notebook, local scope) is not handed to a cloud engine.
   */
  async handTo(
    runId: string,
    harness: HarnessId,
    o: { cloud: boolean; cloudOk: boolean; preview?: boolean; sendAnyway?: boolean },
  ): Promise<HandToResult> {
    const row = await this.d.log.get(runId);
    if (!row || !hasStateBeyondTitle(row.state)) throw noStateToHand();
    if (o.cloud && (row.private || !o.cloudOk))
      throw modelNotAllowed("This thread's data stays on this machine.");
    const summary = await this.d
      .summaryFor(row.thread_id, null, null, 0)
      .then((s) => (s ? { level: s.level, text: s.text } : null))
      .catch(() => null);
    const out = handTo(harness, { runId, threadId: row.thread_id, state: row.state, summary });
    if (o.preview) return out;
    // SC4: the record leaving for another engine is checked on its way out; you decide on anything it finds.
    if (this.d.needToKnow && !o.sendAnyway) {
      const r = await this.d.needToKnow({
        boundary: 'handoff',
        text: out.text ?? JSON.stringify(out.export),
        from: { runId, threadId: row.thread_id, notebookId: row.notebook_id },
        destination: `the engine ${harness}`,
        purpose: `Hand this task to ${harness} so it can carry on the work`,
        authoredBy: 'agent',
      });
      if (r.verdict !== 'allow') throw handoffNeedsYou(r);
    }
    await this.d.log
      .append(
        {
          runId: row.run_id,
          threadId: row.thread_id,
          notebookId: row.notebook_id,
          private: row.private,
          baseRunId: row.base_run_id,
        },
        {
          kind: 'handoff.made',
          payload: { to: harness, critical: false },
          trust: 'person',
          cause: 'person:hand_to',
        },
      )
      .catch(() => undefined);
    return out;
  }
}

/** Ask the agent that did this: what a seeded thread needs from the run. */
export interface AskDeps {
  service: TaskStateService;
  log: TaskStateLog;
  summaryFor(
    threadId: string,
    headId: string | null,
    windowTokens: number | null,
    reserve: number,
  ): Promise<SummaryChoice | null>;
  createThread(a: {
    title: string;
    notebookId: string | null;
  }): Promise<{ id: string; notebook_id: string | null }>;
  /** Insert the one message the thread opens with, and make it the open head. Returns its id. */
  seedMessage(a: { threadId: string; text: string; stateRun: string; fromRunId: string }): Promise<string>;
  newRunId(): string;
  titleOf(threadId: string): Promise<string>;
  /**
   * SC3b and SC4: what the source run read from outside (its taint) and the stricter label of what it holds go
   * with the work into the new thread. Absent in tests that predate them.
   */
  carry?(from: { runId: string; threadId: string }, to: { runId: string; threadId: string }): Promise<void>;
}

export async function askAgent(d: AskDeps, runId: string): Promise<AskAgentResult> {
  const row = await d.log.get(runId);
  if (!row || !hasStateBeyondTitle(row.state)) throw noStateToHand();
  const title = await d.titleOf(row.thread_id);
  const created = await d.createThread({
    title: `About: ${title}`.slice(0, 200),
    notebookId: row.notebook_id,
  });
  const stateRun = d.newRunId();
  await d.service.seedFromRun({
    runId,
    toThreadId: created.id,
    notebookId: created.notebook_id,
    newRunId: stateRun,
  });
  const render = renderTaskState(row.state);
  const summary = await d.summaryFor(row.thread_id, null, null, render.tokens).catch(() => null);
  const text = [
    `I want to ask about the work in "${title}". Here is where it stands, from its record:`,
    '',
    render.text,
    ...(summary ? ['', `A summary of the conversation so far:`, summary.text] : []),
    '',
    'Answer from this. Say so when the record does not cover something, and do not guess. I will ask my question next.',
  ].join('\n');
  await d.seedMessage({ threadId: created.id, text, stateRun, fromRunId: runId });
  await d.carry?.({ runId, threadId: row.thread_id }, { runId: stateRun, threadId: created.id });
  return { thread_id: created.id, from_run_id: runId, notebook_id: created.notebook_id };
}
