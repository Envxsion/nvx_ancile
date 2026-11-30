/**
 * ------------------------------------------------------------------
 *  Title    |  The efficiency layer in words (the Why panel)
 *  Ref      |  RF1a · contracts/efficiency.ts EfficiencyProvenance ·
 *           |  receipt/Receipt.tsx (Worth knowing)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One line for each thing the stuck check did in an
 *           |  answer, and one for the tools its thread started
 *           |  without. Quiet: a look that spared the turn says
 *           |  nothing.
 * ------------------------------------------------------------------
 */

import type { EfficiencyProvenance, StuckNote } from '@nvx/contracts';

const sure = (n: StuckNote) =>
  n.basis === 'free' ? 'by the free check' : `${Math.round(n.confidence * 100)}% sure`;

export function efficiencyLines(e: EfficiencyProvenance | null | undefined): string[] {
  if (!e) return [];
  const out: string[] = [];
  for (const n of e.stuck ?? []) {
    if (n.act === 'redirected')
      out.push(
        `Stuck check: the same kind of failure kept coming back, so the model was asked once, at step ${n.at_call}, to try a different approach (${sure(n)}).`,
      );
    else if (n.act === 'told')
      out.push(`Still stuck after that, at step ${n.at_call}: you were told, and the answer carried on.`);
  }
  const left = e.left_out ?? [];
  if (left.length)
    out.push(
      `This thread started without ${left.length} ${left.length === 1 ? 'tool' : 'tools'} its notebook never uses${
        e.saved_tokens ? ` (about ${e.saved_tokens.toLocaleString('en-GB')} tokens a request)` : ''
      }; find_tools can still reach ${left.length === 1 ? 'it' : 'them'}.`,
    );
  return out;
}
