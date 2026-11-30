/**
 * ------------------------------------------------------------------
 *  Title    |  Where the signals come from
 *  Ref      |  IL1a · contracts/signals.ts · DESIGN.md §11.7
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Turn what NVX Ancile already records into signals,
 *           |  without a second copy of any of it and without work on
 *           |  a turn's path beyond a push onto the queue.
 *  How      |  One small adapter per producer:
 *           |  - finishedCall: the gateway's finished calls (the same
 *           |    moment note() feeds the ledger): latency and cost;
 *           |  - observeRunEvents: the run event log, wrapped as
 *           |    telemetry wraps it: tool.result ok or not, per tool
 *           |    or connector (MCP server);
 *           |  - checked: a finished fact check: the writer passed or
 *           |    failed it; the judge is weighed later (below);
 *           |  - receipt: each decision model's answer, a pick that
 *           |    holds up unless overturned (signals/service.ts);
 *           |  - drift: the model watch's changes (window or abilities
 *           |    moved under the same id) reset that model's record;
 *           |  - observeApi: regenerate, edit and route again, from the
 *           |    same routes telemetry reads (ROUTES): regenerated,
 *           |    corrected, an override when you named another model,
 *           |    a judge's sealed verdict overturned (or a failed one
 *           |    upheld), and the turn's routing picks overturned.
 *  Note     |  Only ids and numbers cross here. The body of a request
 *           |  is read for one field (`model`), never kept.
 *           |  Search sources are WB2a's (search/reliability.ts): its
 *           |  counts are the source records, absorbed, not copied.
 *           |  TODO(phase-5): Knowledge's RetrievalTrace cited flags
 *           |  and source integrity as source signals; flow_decisions
 *           |  and Flow lab's learn.ts route hint as decision signals.
 * ------------------------------------------------------------------
 */

import type { DecisionReceipt } from '@nvx/contracts';
import type { FinishedCall } from '../gateway/gateway';
import type { RunEventInput, RunEventLog } from '../runs/events';
import type { ApiObservation } from '../telemetry/collect';
import type { SignalService } from './service';

/** The task kind of a gateway call, from what it was made for (usage/ledger.ts purposes). */
export function purposeTask(purpose: string): string | null {
  if (purpose === 'decision') return null; // the decision router counts its own (receipt)
  if (purpose === 'chat' || purpose === 'flow' || purpose.startsWith('chat')) return 'chat.default';
  if (purpose.startsWith('factcheck')) return 'factcheck.verify';
  if (purpose.startsWith('knowledge.context')) return 'knowledge.context';
  if (purpose === 'embed' || purpose.startsWith('embed')) return null;
  return 'utility';
}

/** Gateway: every finished call's latency and cost, per model and task kind. */
export function finishedCall(signals: Pick<SignalService, 'count'>) {
  return (c: FinishedCall): void => {
    const task = purposeTask(c.purpose);
    if (!task) return;
    const base = {
      subject_kind: 'model' as const,
      subject: c.model.id,
      task,
      notebook_id: c.notebookId,
      run_id: c.runId,
    };
    signals.count({ ...base, signal: 'latency', value: Math.max(0, c.ms) });
    signals.count({ ...base, signal: 'cost', value: Math.max(0, c.costUsd) });
  };
}

/** A tool's name as a subject: an MCP server's tools count for the server (a connector). */
export type ToolSubject = (tool: string) => { kind: 'tool' | 'connector'; subject: string };
export const plainTool: ToolSubject = (tool) => ({ kind: 'tool', subject: tool });

/** Runs: each tool result, ok or failed, per tool or connector. Wraps the log as telemetry does. */
export function observeRunEvents(
  log: RunEventLog,
  signals: Pick<SignalService, 'count'>,
  subjectOf: ToolSubject = plainTool,
): RunEventLog {
  const calls = new Map<string, string>();
  const see = (runId: string, e: RunEventInput) => {
    try {
      if (e.type === 'tool.call') {
        if (calls.size > 2_000) calls.delete(calls.keys().next().value as string);
        calls.set(`${runId}|${e.call_id}`, e.tool);
      } else if (e.type === 'tool.result') {
        const tool = calls.get(`${runId}|${e.call_id}`);
        calls.delete(`${runId}|${e.call_id}`);
        if (!tool) return;
        const s = subjectOf(tool);
        signals.count({
          subject_kind: s.kind,
          subject: s.subject,
          task: 'any',
          signal: e.ok ? 'tool_ok' : 'tool_failed',
          run_id: runId,
        });
      }
    } catch {
      /* never */
    }
  };
  return {
    async append(runId, event) {
      const r = await log.append(runId, event);
      see(runId, event);
      return r;
    },
    since: (runId, after) => log.since(runId, after),
    subscribe: (runId, fn) => log.subscribe(runId, fn),
  };
}

/** A finished fact check: the answer's writer passed or failed it (one signal per check, not per claim). */
export function checked(signals: Pick<SignalService, 'count'>) {
  return (c: {
    notebookId: string | null;
    generatorModelId: string | null;
    counts: { verified: number; partly: number; contradicted: number };
  }): void => {
    if (!c.generatorModelId) return;
    const signal =
      c.counts.contradicted > 0
        ? 'failed_check'
        : c.counts.verified + c.counts.partly > 0
          ? 'passed_check'
          : null;
    if (!signal) return;
    signals.count({
      subject_kind: 'model',
      subject: c.generatorModelId,
      task: 'chat.default',
      signal,
      notebook_id: c.notebookId,
    });
  };
}

/** A decision model's answer: its cost now; whether its pick held up, later. */
/**
 * The decision tasks whose outcome the person can overturn today (route again, ask again). Any other task's
 * pick is not weighed: with nothing that could overturn it, "held up" would only ever mean "not asked".
 * TODO(phase-5): Auto review (an approval answered against it) and fact-check triage (a claim escalated).
 */
export const OVERTURNABLE: ReadonlySet<string> = new Set([
  'flow_router',
  'flow_condition',
  'keystone_intent',
]);

export function receipt(
  signals: Pick<SignalService, 'count' | 'notePick'>,
  trial: () => boolean = () => false,
) {
  return (r: DecisionReceipt, ctx: { traceId: string | null; notebookId: string | null }): void => {
    const base = {
      subject_kind: 'decision_model' as const,
      subject: r.model,
      task: r.task,
      notebook_id: ctx.notebookId,
    };
    signals.count({ ...base, signal: 'cost', value: r.cost_usd });
    if (!OVERTURNABLE.has(r.task)) return;
    signals.notePick(ctx.traceId, {
      model: r.model,
      task: r.task,
      notebookId: ctx.notebookId,
      trial: trial(),
    });
  };
}

/** The change kinds that mean a model changed under the same id (drift), as opposed to a price or a line moving. */
export const DRIFT_KINDS: ReadonlySet<string> = new Set(['capability', 'unsupported_capability', 'context']);

/** The model watch: a model whose window or abilities changed under its id starts its record again. */
export function drift(signals: Pick<SignalService, 'drift'>) {
  return (changes: readonly { kind: string; model_id: string }[]): void => {
    const models = new Set(changes.filter((c) => DRIFT_KINDS.has(c.kind)).map((c) => c.model_id));
    for (const id of models) void signals.drift(id).catch(() => undefined);
  };
}

/** What the API observer needs to know about a message, looked up after the request has answered. */
export interface MessageFacts {
  role: string;
  model_id: string | null;
  notebook_id: string | null;
  trace_id: string | null;
  /** For a question: the model that answered it (the answer being corrected by an edit). */
  answer_model_id?: string | null;
  answer_trace_id?: string | null;
  /** The latest finished fact check of the answer, as counts and the judge. */
  check?: { verifier: string | null; sealed: boolean; contradicted: number } | null;
}

const field = (b: unknown, k: string): unknown =>
  b && typeof b === 'object' ? (b as Record<string, unknown>)[k] : undefined;

/** The routes that say the person did not keep an answer, and what each one teaches. */
export function observeApi(
  signals: Pick<SignalService, 'count' | 'overturnPicks'>,
  facts: (messageId: string, side: 'answer' | 'question') => Promise<MessageFacts | null>,
) {
  return (o: ApiObservation): void => {
    if (o.method !== 'POST' || o.status >= 400) return;
    const m = /^\/messages\/([^/]+)\/(regenerate|edit|route-again)$/.exec(o.path);
    if (!m?.[1]) return;
    const id = m[1];
    const what = m[2] as 'regenerate' | 'edit' | 'route-again';
    void (async () => {
      const body = o.body ? await o.body().catch(() => undefined) : undefined;
      const f = await facts(id, what === 'edit' ? 'question' : 'answer').catch(() => null);
      if (!f) return;
      const model = what === 'edit' ? (f.answer_model_id ?? null) : f.model_id;
      const trace = what === 'edit' ? (f.answer_trace_id ?? null) : f.trace_id;
      const nb = f.notebook_id;
      if (model)
        signals.count({
          subject_kind: 'model',
          subject: model,
          task: 'chat.default',
          signal: what === 'edit' ? 'corrected' : 'regenerated',
          notebook_id: nb,
        });
      // You named another model: yours answers, and the choice is counted for it.
      const chosen = field(body, 'model');
      if (what === 'regenerate' && typeof chosen === 'string' && chosen && chosen !== model)
        signals.count({
          subject_kind: 'model',
          subject: chosen,
          task: 'chat.default',
          signal: 'override',
          notebook_id: nb,
        });
      // A judge that sealed an answer the person then did not keep was overturned; one that found it wrong held up.
      if (f.check?.verifier) {
        const signal = f.check.contradicted > 0 ? 'pick_held_up' : f.check.sealed ? 'pick_overturned' : null;
        if (signal)
          signals.count({
            subject_kind: 'model',
            subject: f.check.verifier,
            task: 'factcheck.verify',
            signal,
            notebook_id: nb,
          });
      }
      // The turn's routing picks did not hold up: asked again, or routed again.
      signals.overturnPicks(
        trace,
        what === 'edit'
          ? ['flow_router', 'flow_condition']
          : ['flow_router', 'flow_condition', 'keystone_intent'],
      );
    })().catch(() => undefined);
  };
}
