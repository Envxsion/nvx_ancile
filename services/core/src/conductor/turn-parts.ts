/**
 * ------------------------------------------------------------------
 *  Title    |  The conductor: small helpers that build an answer’s
 *           |  parts
 *  Ref      |  LF1 · moved out of pipeline.ts unchanged
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Shape what a turn records: its route, epoch and
 *           |  compaction provenance, the previews of tool arguments
 *           |  and results, and the text and reasoning parts as they
 *           |  stream in.
 *  How      |  Pure functions over the turn’s checkpoint and parts;
 *           |  settleUnreported counts an estimate when a round was
 *           |  asked and stopped before the provider reported usage.
 *  Note     |  watched runs each step of a model stream inside a
 *           |  recovery collector, so a retry that worked is noted.
 * ------------------------------------------------------------------
 */

import type { AnswerRoute, CompactionProvenance, EpochProvenance, ModelConfig, Part } from '@nvx/contracts';
import { collectRecoveries, type RecoveryInfo } from '@nvx/resilience';
import { noteCall } from './receipt';
import type { TurnCheckpoint, TurnFrame } from './turn-types';

/** What the reply records about its compaction (the note itself lives in the summary). */
/** provenance.route: recorded at the flow check; a turn without Flows answers by model. */
export const routeOf = (cp: TurnCheckpoint): AnswerRoute => {
  let r: AnswerRoute = cp.route ?? { kind: 'model', from: cp.input.modelFrom ?? 'default' };
  if (cp.input.threadModelUnready) r = { ...r, thread_model_unready: cp.input.threadModelUnready };
  return r.kind === 'model' && cp.answeredBy ? { ...r, model_id: cp.answeredBy } : r;
};

/** provenance.epoch: which epoch the answer was written in, and why it began. */
export const epochOut = (f: TurnFrame): EpochProvenance => ({
  id: f.epochId,
  reason: f.reason,
  started: f.started,
  model_family: f.lane,
  tools_hash: f.toolsHash,
  memory_commit: f.memoryCommit,
  end_context: f.endContext,
});

export const compactionOut = ({
  note: _n,
  skipThrough: _s,
  ...rest
}: NonNullable<TurnCheckpoint['compaction']>) => rest satisfies CompactionProvenance;

export function argsPreview(args: unknown): unknown {
  const s = JSON.stringify(args ?? {});
  if (s.length <= 2_000) return args;
  return { preview: `${s.slice(0, 2_000)}…`, truncated: true };
}

export function resultPreview(result: unknown): string {
  const s = typeof result === 'string' ? result : JSON.stringify(result);
  return s.length > 280 ? `${s.slice(0, 280)}…` : s;
}

/** Keep who served an OpenRouter call, and flag an answer cut off at the endpoint's output cap. */
export function noteServed(
  cp: TurnCheckpoint,
  c: { finishReason: string; served?: { provider: string | null; model: string | null } },
) {
  if (!c.served) return;
  cp.usage.served = { ...c.served, cut_off: c.finishReason === 'length' };
}

/**
 * Iterate `source` with every step run inside a recovery collector, so a retry
 * that worked anywhere under the model call is noted. Async iteration resumes in
 * the caller's context, which is why each `next()` is wrapped, not the loop.
 */
export async function* watched<T>(
  source: AsyncIterable<T>,
  sink: (info: RecoveryInfo) => void,
): AsyncGenerator<T> {
  const it = source[Symbol.asyncIterator]();
  try {
    for (;;) {
      const step = await collectRecoveries(sink, () => it.next());
      if (step.done) return;
      yield step.value;
    }
  } finally {
    await it.return?.().catch(() => undefined);
  }
}

export function appendText(parts: Part[], type: 'text' | 'reasoning', delta: string) {
  const last = parts.at(-1);
  if (last && last.type === type) last.text += delta;
  else parts.push(type === 'text' ? { type: 'text', text: delta } : { type: 'reasoning', text: delta });
}

/**
 * CA1: reasoning exactly as it arrived. A new block starts its own part; what the
 * provider signed (Anthropic's signature, OpenRouter's reasoning_details) is kept
 * on that part and goes back verbatim. `state.fresh` marks that the next piece
 * opens a new part rather than extending the last.
 */
export function appendReasoning(
  parts: Part[],
  c: { delta: string; block?: true; meta?: Record<string, unknown> },
  state: { fresh: boolean },
) {
  if (c.block) state.fresh = true;
  if (!c.delta && !c.meta) return;
  const last = parts.at(-1);
  let target: Extract<Part, { type: 'reasoning' }>;
  if (last?.type === 'reasoning' && !state.fresh) target = last;
  else {
    target = { type: 'reasoning', text: '' };
    parts.push(target);
    state.fresh = false;
  }
  target.text += c.delta;
  if (c.meta) target.provider_meta = { ...target.provider_meta, ...c.meta };
}

/**
 * A turn stopped (or failed) after a model round was asked but before the
 * provider said what it used. The provider bills what it received, so count an
 * estimate rather than nothing: the request's size in, the text so far out, marked
 * as an estimate (usage.estimated) so meters read "about", not exact.
 */
export function settleUnreported(
  cp: TurnCheckpoint,
  status: 'complete' | 'stopped' | 'error',
  price?: (m: string) => ModelConfig | undefined,
) {
  const open = cp.roundOpen;
  if (!open) return;
  cp.roundOpen = null;
  // A person's stop sent the request, so its input was billed; a failure that streamed nothing was not.
  if (status !== 'stopped' && open.outChars === 0) return;
  const now = Date.now();
  noteCall(cp.usage, {
    model: price?.(open.modelId),
    modelId: open.modelId,
    usage: { inputTokens: open.inTokens, outputTokens: Math.ceil(open.outChars / 4) },
    startedMs: open.startedAt - (cp.startedAt ?? open.startedAt),
    at: open.startedAt,
    ms: now - open.startedAt,
  });
  cp.usage.estimated = true;
}
