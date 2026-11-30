/**
 * ------------------------------------------------------------------
 *  Title    |  Compute: what the rules decide when they disagree
 *  Ref      |  0.2.0 row C2 · packages/contracts/src/compute-rules.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Two caps that cover the same node, or a start and a
 *           |  stop at the same time, are said in a sentence under the
 *           |  list of rules: which one wins and why.
 *  How      |  Reads the stored rules through the one rule model
 *           |  (readRules) and writes plain sentences. Nothing is
 *           |  written when the rules do not disagree.
 * ------------------------------------------------------------------
 */

import { capWinners, readRules, scheduleClashes } from '@nvx/contracts';
import type { ComputeNode, Rule } from '@nvx/contracts/controller';
import { usd } from '../lib/format';

const capWords = (limit: number | null, effect: string) =>
  `${usd(limit ?? 0, 0)} cap (${
    effect === 'stop_nodes' ? 'stops nodes' : effect === 'block_routing' ? 'blocks routing' : 'only tells you'
  })`;

/** One sentence for each disagreement; none when the rules agree. */
export function ruleNotes(
  rules: readonly Rule[],
  nodes: readonly Pick<ComputeNode, 'id' | 'name'>[],
): string[] {
  const lines = readRules(rules);
  const names = new Map(nodes.map((n) => [n.id, n.name]));
  const out: string[] = [];
  const winners = capWinners(
    lines,
    nodes.map((n) => n.id),
  );
  for (const [id, w] of winners) {
    if (!w.overridden.length) continue;
    out.push(
      `On ${names.get(id) ?? 'a node'}, the ${capWords(w.winner.limit, w.winner.effect)} decides. ${w.overridden
        .map((o) => `The ${capWords(o.rule.limit, o.rule.effect)} does not: ${o.why.toLowerCase()}`)
        .join(' ')}`,
    );
  }
  for (const [a, b] of scheduleClashes(lines))
    out.push(
      `Two schedules ${a.effect} and ${b.effect} at the same time (${a.when?.cron ?? ''}). Both run, in the order they were made; change one so they do not meet.`,
    );
  return out;
}
