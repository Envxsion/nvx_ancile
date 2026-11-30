/**
 * ------------------------------------------------------------------
 *  Title    |  Seam notes when the source changes
 *  Ref      |  roadmap FB1, PS1 · DESIGN.md §7.2 (every change of
 *           |  answering model leaves a seam part)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A source failing mid-turn falls back, and the thread
 *           |  says so: never silent. These build the seam parts the
 *           |  conductor puts on the message, so the words are the
 *           |  same wherever the change happened.
 *  How      |  Pure. The gateway already says when a stream broke and
 *           |  another model carried on (`seam`), or another model
 *           |  answered the whole turn; these add the two sources and
 *           |  the cause when the payment source changed too.
 * ------------------------------------------------------------------
 */

import { type SeamPart, type SourceSeam, seamWords } from '@nvx/contracts';
import type { z } from 'zod';

type Seam = z.infer<typeof SeamPart>;

export interface SourceNames {
  sourceOf: (modelId: string) => string | null;
  nameOf: (sourceId: string) => string;
}

/** The two sources either side of a model change, when they differ. */
export function crossed(
  from: string,
  to: string,
  n: Pick<SourceNames, 'sourceOf'>,
): { from_source: string; to_source: string } | null {
  const a = n.sourceOf(from);
  const b = n.sourceOf(to);
  return a && b && a !== b ? { from_source: a, to_source: b } : null;
}

/** A stream that broke part-way and another model carried on (the gateway's `seam`). */
export function continuedSeam(ev: { from: string; to: string; reason: string }, n: SourceNames): Seam {
  const x = crossed(ev.from, ev.to, n);
  return {
    type: 'seam',
    from_model: ev.from,
    to_model: ev.to,
    reason: ev.reason,
    ...(x && {
      ...x,
      cause: 'failure' as const,
      detail: seamWords({
        cause: 'failure',
        fromName: n.nameOf(x.from_source),
        toName: n.nameOf(x.to_source),
      }),
    }),
  };
}

/** The model asked for never started, so another answered the whole turn; `detail` says why. */
export function answeredBySeam(
  a: { from: string; to: string; reason: string; detail: string },
  n: Pick<SourceNames, 'sourceOf'>,
): Seam {
  const x = crossed(a.from, a.to, n);
  return {
    type: 'seam',
    kind: 'answered_by',
    from_model: a.from,
    to_model: a.to,
    reason: a.reason,
    detail: a.detail,
    ...(x && { ...x, cause: 'failure' as const }),
  };
}

/** The fabric moved the answer before it started (your limit, the vendor ran out, the ladder). */
export function fabricSeam(
  s: SourceSeam,
  fromModel: string,
  toModel: string,
  /** PV2a: the thread's one note that answers now bill per use, added to this seam's sentence. */
  billedNote?: string | null,
): Seam {
  return {
    type: 'seam',
    kind: 'answered_by',
    from_model: fromModel,
    to_model: toModel,
    reason: s.cause,
    detail: billedNote ? `${s.words} ${billedNote}` : s.words,
    from_source: s.from_source,
    ...(s.to_source && { to_source: s.to_source }),
    cause: s.cause,
    ...(billedNote && { billed: true }),
  };
}

/** PV2a: has this thread already said, once, that answers now bill per use instead of this plan? */
export function billedSaid(
  parts: readonly { type: string; billed?: boolean; from_source?: string }[],
  fromSource: string,
): boolean {
  return parts.some((p) => p.type === 'seam' && p.billed === true && p.from_source === fromSource);
}
