/**
 * ------------------------------------------------------------------
 *  Title    |  Your own rules: ask or block, never allow
 *  Ref      |  spec R1 · docs/auto-mode.md (Your rules)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Rules you add in Settings, Auto review, that make a call
 *           |  ask every time or be refused. They hold in every tier,
 *           |  after the floors and before any grant, so no saved
 *           |  permission satisfies an ask they add.
 *  How      |  An action glob and a resource glob from the grammar of
 *           |  saved permissions (contracts grant-patterns.ts). A file
 *           |  rule is matched without letter case, so it fails closed
 *           |  on every disk (a stricter rule may only reach further).
 *           |  readRule() refuses an "allow" (auto.rule_allows), and
 *           |  previewRule() replays a rule against recent decisions
 *           |  before it is saved: what it would have changed, and
 *           |  whether it stops nearly everything.
 *  Note     |  A rule can never let a call run: there is no "allow"
 *           |  in its type, and nothing reads one as permission.
 *           |  TODO(phase-6): Pro seam. The free build keeps rules while autonomyProGate is absent.
 * ------------------------------------------------------------------
 */

import {
  AncileError,
  type AutoRule,
  type AutoRuleDraft,
  AutoRuleEffect,
  type AutoRulePreview,
  matchAction,
  matchResource,
  RULE_BROAD_SHARE,
} from '@nvx/contracts';
import { ulid } from 'ulid';
import type { FloorHit } from './auto/floors';

const isFs = (s: string) => s.startsWith('fs:');

/** Does the rule cover this call? File paths are compared without case, so a rule never misses by spelling. */
export function ruleCovers(
  rule: Pick<AutoRule, 'action' | 'resource'>,
  call: { action: string; resource: string },
) {
  if (!matchAction(rule.action, call.action)) return false;
  if (isFs(rule.resource) && isFs(call.resource))
    return matchResource(rule.resource.toLowerCase(), call.resource.toLowerCase());
  return matchResource(rule.resource, call.resource);
}

/** The strictest of your enabled rules that covers the call: a block before an ask. Null: none. */
export function userRuleHit(
  rules: readonly AutoRule[],
  call: { action: string; resource: string },
): FloorHit | null {
  let ask: AutoRule | null = null;
  for (const r of rules) {
    if (!r.enabled || !ruleCovers(r, call)) continue;
    if (r.effect === 'block')
      return {
        verdict: 'block',
        rule: `rule.${r.id}`,
        reason: `One of your rules refuses this${r.note ? ` (${r.note})` : ''}. Change the rule in Settings › Privacy and permissions › Auto review to allow it`,
      };
    ask ??= r;
  }
  return ask
    ? {
        verdict: 'ask',
        rule: `rule.${ask.id}`,
        reason: `One of your rules asks about this every time${ask.note ? ` (${ask.note})` : ''}`,
      }
    : null;
}

/** A draft as a rule. An effect other than ask or block is refused: your rules never allow. */
export function readRule(draft: AutoRuleDraft, now: () => number = Date.now): AutoRule {
  const effect = AutoRuleEffect.safeParse(draft.effect);
  if (!effect.success)
    throw new AncileError({
      code: 'auto.rule_allows',
      title: 'A rule can only ask or refuse',
      hint: 'Choose "Ask every time" or "Refuse". To let something run without asking, approve it when it asks and remember the answer.',
      status: 422,
      errorClass: 'permanent',
    });
  return {
    id: `rul_${ulid()}`,
    effect: effect.data,
    action: draft.action.trim(),
    resource: draft.resource.trim(),
    note: draft.note?.trim() || null,
    enabled: draft.enabled ?? true,
    created_at: new Date(now()).toISOString(),
  };
}

/** One recent decision, as the decision log keeps it. */
export interface PastDecision {
  action: string;
  resource: string;
  outcome: string;
}

const RAN = new Set(['auto', 'grant', 'approved']);

/** Fewer decisions than this say too little to call a rule broad by its share alone. */
const MIN_HISTORY = 20;

/**
 * What the rule would have changed on these decisions: how many it covers, how many of those ran and would
 * now ask or be refused, and whether it covers nearly everything (then saving it needs confirm_broad).
 */
export function previewRule(
  rule: Pick<AutoRule, 'action' | 'resource' | 'effect'>,
  recent: readonly PastDecision[],
): AutoRulePreview {
  const matched = recent.filter((d) => ruleCovers(rule, d));
  const changed = matched.filter(
    (d) => RAN.has(d.outcome) || (rule.effect === 'block' && d.outcome !== 'policy_deny'),
  );
  // A rule on every action and every resource of a kind is broad, whatever the history says.
  const broad = /^\*+$/.test(rule.action) && /^(\*\*?|[a-z]+:\/?\*\*?)$/i.test(rule.resource);
  return {
    total: recent.length,
    matched: matched.length,
    changed: changed.length,
    blocks_everything:
      broad || (recent.length >= MIN_HISTORY && matched.length / recent.length >= RULE_BROAD_SHARE),
    examples: changed
      .slice(0, 5)
      .map((d) => ({ action: d.action, resource: d.resource, outcome: d.outcome })),
  };
}
