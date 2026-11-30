/**
 * ------------------------------------------------------------------
 *  Title    |  "Why did the AI say this?"
 *  Ref      |  DESIGN.md §11.4
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Everything behind one answer in one document: the model
 *           |  that answered and what was tried before it, the memory
 *           |  it was given, the passages retrieved and which it cited,
 *           |  each tool call and the decision that let it run (or
 *           |  not), compaction, tokens and cost, retries that worked,
 *           |  the latest fact-check, and where the full trace is.
 *           |  The cockpit's answer receipt (roadmap WY1) is built from
 *           |  this and the message itself.
 *  How      |  Pure assembly over what is already recorded: the
 *           |  message's provenance (written by the conductor, the
 *           |  memory module and compaction), its parts, the run's
 *           |  permission decisions and the fact-check store. Missing
 *           |  pieces are null, never invented. An answer Claude Code
 *           |  wrote in a terminal and NVX Ancile brought in has no
 *           |  retrieval or citation record, and says so (`origin`).
 *           |  IL1: `evidence` is the signal layer's one line on the
 *           |  model's record, handed in by the route; null without one.
 * ------------------------------------------------------------------
 */

import {
  type Decision,
  type EffectiveScope,
  type Explain,
  ExplainCompaction,
  ExplainLink,
  ExplainMemory,
  type ExplainTool,
  type Factcheck,
  FlowProvenance,
  type Part,
  Recovered,
  RetrievalTrace,
  SelectionCheck,
} from '@nvx/contracts';
import { words } from '../memory/index';
import { type MessageRecord, textOf } from '../threads/repo';

type Call = Extract<Part, { type: 'tool_call' }>;
type Result = Extract<Part, { type: 'tool_result' }>;

const preview = (v: unknown, max = 400) => {
  const s = typeof v === 'string' ? v : JSON.stringify(v ?? null);
  return s.length > max ? `${s.slice(0, max)}…` : s;
};

/**
 * Pair each tool call with the decision that settled it. Decisions carry the
 * action, not the call, so they are taken in order among those with the
 * call's action (calls are settled one at a time, in order).
 */
/** A decision's rule, and for a scope rule the level that set it. */
function ruleOf(d: Decision, scope: EffectiveScope | null | undefined) {
  const rule = d.policy_id && /^(scope|floor|tier)\./.test(d.policy_id) ? d.policy_id : null;
  const field = rule?.startsWith('scope.') ? rule.slice(6) : null;
  const prov =
    field && scope
      ? (scope.provenance as Record<string, { level: string; note: string | null }>)[field]
      : undefined;
  return { rule, scope: field && prov ? { field, level: prov.level, note: prov.note } : null };
}

export function pairTools(
  parts: Part[],
  decisions: Decision[],
  actionOf: (tool: string) => string | undefined,
  scope?: EffectiveScope | null,
): ExplainTool[] {
  const results = new Map(parts.flatMap((p) => (p.type === 'tool_result' ? [[p.call_id, p] as const] : [])));
  const left = [...decisions];
  return parts
    .filter((p): p is Call => p.type === 'tool_call')
    .map((call) => {
      const r: Result | undefined = results.get(call.call_id);
      const action = actionOf(call.tool);
      // One decision per settled call: the gate's, or the person's answer to an approval.
      let decision: Decision | undefined;
      const i = left.findIndex((d) => (action ? d.action === action : true));
      if (i >= 0) {
        decision = left[i];
        left.splice(i, 1);
      }
      return {
        call_id: call.call_id,
        tool: call.tool,
        args: call.args,
        ok: r ? r.ok && r.declined_reason === undefined : null,
        result: r ? preview(r.result) : null,
        declined_reason: r?.declined_reason ?? null,
        duration_ms: r?.duration_ms ?? null,
        decision: decision
          ? {
              outcome: decision.outcome,
              tier: decision.tier,
              action: decision.action,
              resource: decision.resource,
              at: decision.at,
              ...ruleOf(decision, scope),
              // SC7: the rung that decided, and the rungs that could not run (the Why view says them in words).
              rung: decision.rung ?? null,
              unjudged: decision.unjudged ?? [],
            }
          : null,
      };
    });
}

/**
 * The entries an answer was given, those it shares the most words with first. The rest keep the
 * memory pack's own order (its rank), so the "Used:" line names what bore on the answer and puts
 * the remainder behind "and N more".
 */
export function relevantFirst<T extends { text: string }>(used: T[], answer: string): T[] {
  if (used.length < 2 || !answer) return used;
  const said = words(answer);
  const score = (u: T) => {
    const w = words(u.text);
    let both = 0;
    for (const x of w) if (said.has(x)) both++;
    return w.size ? both / Math.sqrt(w.size) : 0;
  };
  return used
    .map((u, i) => ({ u, i, s: score(u) }))
    .sort((a, b) => b.s - a.s || a.i - b.i)
    .map((x) => x.u);
}

export function assembleExplain(input: {
  message: MessageRecord;
  decisions: Decision[];
  factcheck: Factcheck | null;
  actionOf: (tool: string) => string | undefined;
  modelName: (id: string | null) => string | null;
  /** The thread's effective scope, for scope reasons (optional). */
  scope?: EffectiveScope | null;
  /** The memory entries the answer was given, as words (the route resolves them from the index). */
  memoryUsed?: Explain['memory_used'];
  /** IL1: the one line of what NVX Ancile has learned about the model that answered (signals/service.ts). */
  evidence?: Explain['evidence'];
  /** FR1b: the free offer that answered, with the terms it read when the answer was written. */
  free?: Explain['free'];
}): Explain {
  const m = input.message;
  const p = (m.provenance ?? {}) as Record<string, unknown>;
  const retrieval = RetrievalTrace.safeParse(p.retrieval);
  const memory = ExplainMemory.safeParse(p.memory);
  const compaction = ExplainCompaction.safeParse(p.compaction);
  const flow = FlowProvenance.safeParse(p.flow);
  // Context links the turn considered; an entry that no longer parses is left out, never trusted.
  const links = Array.isArray(p.links)
    ? p.links.flatMap((l) => {
        const r = ExplainLink.safeParse(l);
        return r.success ? [r.data] : [];
      })
    : [];
  // Retries that worked; an entry that no longer parses is left out, never trusted.
  const recovered = Array.isArray(p.recovered)
    ? p.recovered.flatMap((r) => {
        const parsed = Recovered.safeParse(r);
        return parsed.success ? [parsed.data] : [];
      })
    : [];
  // Claims highlighted here and checked (FC3); an entry that no longer parses is left out, never trusted.
  const selectionChecks = Array.isArray(p.selection_checks)
    ? p.selection_checks.flatMap((c) => {
        const parsed = SelectionCheck.safeParse(c);
        return parsed.success ? [parsed.data] : [];
      })
    : [];
  const attempts = Array.isArray(p.attempts)
    ? (p.attempts as { model?: unknown; reason?: unknown; detail?: unknown }[]).map((a) => ({
        model: String(a.model ?? ''),
        reason: String(a.reason ?? ''),
        detail: String(a.detail ?? ''),
      }))
    : [];
  // Claude Code's answers: written in a live turn from NVX Ancile (it has a run, or says so),
  // or brought in from the terminal's transcript, where no retrieval or citation was recorded.
  const cc = p.claude_code as { live?: unknown } | undefined;
  const origin: Explain['origin'] = !cc
    ? 'ancile'
    : cc.live === true || m.run_id || p.model_name === 'Claude Code'
      ? 'claude_code_live'
      : 'claude_code_import';
  const re = p.retrieval_error as { code?: unknown; title?: unknown } | undefined;
  const err = p.error as { code?: unknown; title?: unknown; hint?: unknown } | undefined;
  return {
    message_id: m.id,
    thread_id: m.thread_id,
    status: m.status,
    trace_id: m.trace_id,
    run_id: m.run_id,
    model: {
      id: m.model_id,
      name: (typeof p.model_name === 'string' ? p.model_name : null) ?? input.modelName(m.model_id),
      requested: m.requested_model_id,
      chain: Array.isArray(p.chain) ? p.chain.map(String) : [],
    },
    attempts,
    memory: memory.success ? memory.data : null,
    memory_used: relevantFirst(input.memoryUsed ?? [], textOf(m.parts)),
    retrieval: retrieval.success ? retrieval.data : null,
    retrieval_error: re?.code ? { code: String(re.code), title: String(re.title ?? '') } : null,
    tools: pairTools(m.parts, input.decisions, input.actionOf, input.scope),
    compaction: compaction.success ? compaction.data : null,
    usage: m.usage,
    factcheck: input.factcheck,
    selection_checks: selectionChecks,
    error: err?.code
      ? { code: String(err.code), title: String(err.title ?? ''), hint: String(err.hint ?? '') }
      : null,
    recovered,
    flow: flow.success ? flow.data : null,
    scope: input.scope ?? null,
    links,
    origin,
    evidence: input.evidence ?? null,
    free: input.free ?? null,
    trace_url: `/settings/health?tab=traces&trace=${encodeURIComponent(m.trace_id)}#traces`,
  };
}
