/**
 * ------------------------------------------------------------------
 *  Title    |  Zero-touch Auto: the judgement, and what is remembered
 *  Ref      |  plan row AZ1 · permissions/auto/zeroTouch.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The models' side of the zero-touch road. `decideAsk`
 *           |  puts a call that would once have asked to the decision
 *           |  model (and a stronger one) at the bar the rule set;
 *           |  `noteDeclined` and `priorDecline` remember a decline
 *           |  for the run, so a call refused once is refused again
 *           |  without a model, however its text is nudged;
 *           |  `readsOutside` and `ownWords` say what the run has read
 *           |  and what the person wrote.
 *  How      |  Plain functions over an AutoReview (index.ts), which
 *           |  keeps the ladder, the verdict cache and the reviewers.
 *  Note     |  A decline is kept in the run's verdict cache as an `ask`
 *           |  entry whose `what` starts "declined": the same table
 *           |  that already keeps a refusal the person gave.
 * ------------------------------------------------------------------
 */

import type { EffectiveScope } from '@nvx/contracts';
import type { AutoContext, AutoOutcome, AutoReview } from './index';
import { viaOf } from './index';
import { sessionKey } from './plans';
import { inputWords, outward } from './sources';
import { shortWhat } from './verdicts';

export interface JudgeAsk {
  rule: string;
  reason: string;
  bar: 'contained' | 'outside';
}

/**
 * A call that would once have asked, put to the models at its bar (zeroTouch.ts). The rules never clear it. Outside text
 * the run has read still stops an outward call, and the floors and the scope are read again: a block still refuses.
 * Nothing is asked of anyone, so the outcome joins no group.
 */
export async function decideAsk(
  review: AutoReview,
  ctx: AutoContext,
  ask: JudgeAsk,
  rescope: () => Promise<EffectiveScope | null>,
): Promise<AutoOutcome> {
  const started = review.now();
  const fps = await review.fingerprints(ctx);
  const plan = await review.deps.plans.current(sessionKey(ctx) ?? 'none').catch(() => undefined);
  let out = await review.review(ctx, plan ?? null, started, await review.runFor(ctx, fps), ask);
  // The same rule as settle(): once the run holds outside text, nothing it says lets data leave.
  if (out.verdict === 'allow' && ctx.runId && outward(ctx.call)) {
    const inputs = await review.inputsOf(ctx.runId, undefined, true);
    if (inputs.size)
      out = {
        ...out,
        verdict: 'ask',
        rung: 'input_source',
        via: viaOf('input_source'),
        rule: 'auto.input_source',
        reason: `This run has read ${inputWords(inputs)}, and text from there cannot let a call send data out`,
      };
  }
  const fresh = await rescope().catch(() => ctx.scope);
  const again = review.floors({ call: ctx.call, scope: fresh });
  if (out.verdict === 'allow' && again?.verdict === 'block')
    out = { ...out, verdict: 'block', rule: again.rule, reason: again.reason, rung: 'floor', via: 'floor' };
  await review.finish({ ...ctx, zeroTouch: true }, out);
  return out;
}

const DECLINED = 'declined: ';
/** A decline sits under its own key: the ladder rewrites the plain one every time it asks about the same call. */
const declinedKey = (review: AutoReview, ctx: AutoContext, scopeFp: string) =>
  `${review.keyOf(ctx, scopeFp)}~declined`;

/** Was this very call (tool, normalised arguments, scope) declined earlier in the run? Then it is declined again. */
export async function priorDecline(review: AutoReview, ctx: AutoContext): Promise<boolean> {
  if (!ctx.runId) return false;
  const fps = await review.fingerprints(ctx);
  const e = await review.verdicts
    .get(ctx.runId, declinedKey(review, ctx, fps.scopeFp), fps)
    .catch(() => null);
  return e?.kind === 'ask' && e.what.startsWith(DECLINED);
}

/** Remember a decline for the run. */
export async function noteDeclined(review: AutoReview, ctx: AutoContext): Promise<void> {
  if (!ctx.runId) return;
  const fps = await review.fingerprints(ctx);
  await review.verdicts
    .set(ctx.runId, {
      key: declinedKey(review, ctx, fps.scopeFp),
      kind: 'ask',
      rung: 'policy',
      action: ctx.call.action,
      what: `${DECLINED}${shortWhat(ctx.call.resource)}`,
      scopeFp: fps.scopeFp,
      grantsFp: fps.grantsFp,
      at: review.now(),
    })
    .catch(() => undefined);
}

/** Has the run taken in outside text (a page, a tool's output, a source)? Read afresh, never from the kept copy. */
export async function readsOutside(review: AutoReview, runId: string | null): Promise<boolean> {
  if (!runId) return false;
  return (await review.inputsOf(runId, undefined, true).catch(() => new Set())).size > 0;
}

/** What the person wrote in this run (trust `person`): the words a checked quote is taken from. */
export async function ownWords(review: AutoReview, runId: string | null): Promise<string[]> {
  if (!runId) return [];
  return (await review.contextOf(runId).catch(() => null))?.ownWords ?? [];
}
