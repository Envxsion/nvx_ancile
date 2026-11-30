/**
 * ------------------------------------------------------------------
 *  Title    |  What decided a call, in plain words
 *  Ref      |  docs/auto-mode.md (The ladder) · SC7 · contracts auto.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every permission decision says which rung decided it
 *           |  (a safety rule, the read-only list, the same call earlier
 *           |  in the run, the decision model...) and which rungs could
 *           |  not run. This turns those into the words the "Ran
 *           |  automatically" tooltip and the receipt use.
 *  How      |  Pure functions over the contract's closed enums, so a
 *           |  new rung fails the typecheck until it has words.
 *  Note     |  Shown on hover and inside the receipt only (QU1): no
 *           |  always-visible words.
 * ------------------------------------------------------------------
 */

import type { DecisionRung, Unjudged } from '@nvx/contracts';

/** "by …": what decided a call. */
export const RUNG_WORDS: Record<DecisionRung, string> = {
  floor: 'a safety rule that holds in every preset',
  scope: "this thread's limits",
  policy: 'your permission preset',
  grant: 'a permission you gave',
  allowlist: 'a command that only reads, inside the project',
  plan: 'the plan you approved',
  cache: 'the same call earlier in this run',
  model: 'the decision model',
  larger_model: 'a larger model, because the decision model was unsure',
  rules: "NVX Ancile's own rules, because no decision model answered",
  input_source: 'a rule: what the run read cannot let data leave without you',
  person: 'you',
};

/** The rungs that are Auto mode's own judgement (or the read-only list), rather than your preset or a grant. */
const LADDER: ReadonlySet<DecisionRung> = new Set([
  'allowlist',
  'plan',
  'cache',
  'model',
  'larger_model',
  'rules',
  'input_source',
]);

const WHO: Record<Unjudged['rung'], string> = {
  model: 'The decision model',
  larger_model: 'The larger model',
};

/** One rung that could not run, and why ("The decision model was not asked: this notebook is private"). */
export function unjudgedWords(u: Unjudged): string {
  const who = WHO[u.rung];
  switch (u.reason) {
    case 'private_notebook':
      return `${who === WHO.model ? 'The hosted decision model' : who} was not asked: this notebook is private`;
    case 'no_key':
      return `${who} is not set up`;
    case 'key_rejected':
      return `${who} turned the key down`;
    case 'network':
      return `${who} could not be reached`;
    case 'model_not_pulled':
      return `${who} is not on this computer`;
    case 'cap':
      return `${who} was not asked: this run used all its model decisions`;
  }
}

/**
 * "How each tool call was decided: 2 by a command that only reads, inside the project; 1 by the decision
 * model." plus a line per rung that could not run. Null when no decision says its rung (older answers).
 */
export function decidedWords(
  decisions: readonly ({ rung?: DecisionRung | null; unjudged?: readonly Unjudged[] } | null)[],
): { decided: string; unjudged: string[] } | null {
  const counts = new Map<DecisionRung, number>();
  const missing = new Map<string, string>();
  for (const d of decisions) {
    if (!d?.rung) continue;
    counts.set(d.rung, (counts.get(d.rung) ?? 0) + 1);
    for (const u of d.unjudged ?? []) missing.set(`${u.rung}:${u.reason}`, unjudgedWords(u));
  }
  // Quiet by default: only when the ladder itself took part (not every call your preset or a grant settled).
  if (![...counts.keys()].some((r) => LADDER.has(r)) && !missing.size) return null;
  const parts = [...counts].map(([rung, n]) => `${n} by ${RUNG_WORDS[rung]}`);
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  return {
    decided: `How ${total === 1 ? 'the tool call was' : 'each tool call was'} decided: ${parts.join('; ')}`,
    unjudged: [...missing.values()],
  };
}
