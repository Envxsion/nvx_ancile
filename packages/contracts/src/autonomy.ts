/**
 * ------------------------------------------------------------------
 *  Title    |  Autonomy tiers
 *  Ref      |  spec R1 · DESIGN.md §5.7 · one-system.md
 *           |  ("One autonomy dial") · docs/permissions.md
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  One dial for how much NVX Ancile does on its own, read
 *           |  by every feature: Manual (everything asks or proposes),
 *           |  Balanced (the routine runs, you stay in the middle for
 *           |  anything that matters) and Auto (a reviewer decides each
 *           |  step; only money, senseless permanent deletion and
 *           |  sending outside still ask). Set for everywhere, for every
 *           |  private notebook, per notebook or per thread; the
 *           |  narrowest setting wins.
 *  How      |  resolveAutonomy() is the one resolver (pure): thread,
 *           |  then notebook, then every private notebook, then
 *           |  everywhere, and it says which scope decided. The old
 *           |  permission presets map onto the tiers (careful → Manual,
 *           |  balanced → Balanced, auto → Auto); Hands-off folds into
 *           |  Balanced, because folding it into Auto would add a
 *           |  reviewer nobody chose, and Balanced never widens what
 *           |  runs unasked. A saved `hands_off` still reads.
 *           |  Also here: what "similar" covers on an approval, the
 *           |  kinds of call that never generalise, the reviewer chain
 *           |  you configure, Auto's thresholds (stricter only), your
 *           |  own rules (ask or block, never allow) and the per-run
 *           |  tally of decisions with the share settled without a
 *           |  model (EH1d counts its recorded sessions with it).
 *  Note     |  Nothing here lowers a floor. The tier changes what is
 *           |  automated after every floor, the scope and decide() have
 *           |  had their say on the real arguments (GR1).
 * ------------------------------------------------------------------
 */

import { z } from 'zod';
import { AUTO_THRESHOLDS, type DecisionRung } from './auto';

/* ---- the tiers and the scopes they are set for ------------------------------------ */

export const AutonomyTier = z.enum(['manual', 'balanced', 'auto']);
export type AutonomyTier = z.infer<typeof AutonomyTier>;

/** Where a tier was set, widest first. */
export const AutonomyScope = z.enum(['global', 'private', 'notebook', 'thread']);
export type AutonomyScope = z.infer<typeof AutonomyScope>;

/** Every tier setting there is. `private` null: private notebooks follow the global tier. */
export const AutonomySettings = z
  .object({
    global: AutonomyTier,
    private: AutonomyTier.nullable(),
    notebooks: z.record(z.string(), AutonomyTier),
    threads: z.record(z.string(), AutonomyTier),
  })
  .strict();
export type AutonomySettings = z.infer<typeof AutonomySettings>;

export const DEFAULT_AUTONOMY: AutonomySettings = {
  global: 'balanced',
  private: null,
  notebooks: {},
  threads: {},
};

/** What decided a call's tier, for the card ("Auto, set for this notebook") and the thread's hover. */
export const AutonomyResolution = z
  .object({
    tier: AutonomyTier,
    scope: AutonomyScope,
    /** The thread or notebook the tier was set for; null for the global and private settings. */
    target_id: z.string().nullable(),
    reason: z.string().max(200),
  })
  .strict();
export type AutonomyResolution = z.infer<typeof AutonomyResolution>;

export interface AutonomyInput {
  notebookId?: string | null;
  threadId?: string | null;
  /** The notebook (or thread) is private: "every private notebook" applies when nothing narrower is set. */
  private?: boolean;
}

export const AUTONOMY_WORDS: Record<AutonomyTier, { name: string; line: string }> = {
  manual: {
    name: 'Manual',
    line: 'Everything asks or is proposed first. An approval covers that one call.',
  },
  balanced: {
    name: 'Balanced',
    line: 'Routine work runs. Anything that matters asks, and you can allow similar steps in a thread.',
  },
  auto: {
    name: 'Auto',
    line: 'A reviewer decides each step. Spending, permanent deletion that makes no sense and sending anything outside still ask.',
  },
};

const SCOPE_WORDS: Record<AutonomyScope, string> = {
  global: 'the setting for everywhere',
  private: 'set for every private notebook',
  notebook: 'set for this notebook',
  thread: 'set for this thread',
};

/**
 * The one resolver every feature calls: the narrowest setting wins (thread, notebook, every private
 * notebook, everywhere), whether it is stricter or looser than a wider one, and it says which scope decided.
 */
export function resolveAutonomy(s: AutonomySettings, input: AutonomyInput): AutonomyResolution {
  const pick = (tier: AutonomyTier, scope: AutonomyScope, target: string | null): AutonomyResolution => ({
    tier,
    scope,
    target_id: target,
    reason: `${AUTONOMY_WORDS[tier].name}, ${SCOPE_WORDS[scope]}`,
  });
  const t = input.threadId ? s.threads[input.threadId] : undefined;
  if (t && input.threadId) return pick(t, 'thread', input.threadId);
  const n = input.notebookId ? s.notebooks[input.notebookId] : undefined;
  if (n && input.notebookId) return pick(n, 'notebook', input.notebookId);
  if (input.private && s.private) return pick(s.private, 'private', null);
  return pick(s.global, 'global', null);
}

/* ---- the permission presets, as they map onto the tiers ---------------------------- */

/** The Cedar preset a tier runs under (config/policies/preset-<name>.cedar). */
export type TierPreset = 'careful' | 'balanced' | 'auto';

export const PRESET_OF_TIER: Record<AutonomyTier, TierPreset> = {
  manual: 'careful',
  balanced: 'balanced',
  auto: 'auto',
};

/**
 * A saved preset id as a tier. `hands_off` (retired 12 Nov) reads as Balanced, as the header says: folding it into
 * Auto would add a reviewer nobody chose, and Auto no longer asks anyone (AZ1). Anything unknown reads as Balanced.
 */
export function tierOfPreset(preset: string | null | undefined): AutonomyTier {
  if (preset === 'careful' || preset === 'manual') return 'manual';
  if (preset === 'auto') return 'auto';
  return 'balanced';
}

/** A saved preset value as one of the three tier presets: `hands_off` and unknown values read as `balanced`. */
export const readPreset = (preset: string | null | undefined): TierPreset =>
  PRESET_OF_TIER[tierOfPreset(preset)];

/* ---- approvals by tier ----------------------------------------------------------- */

/**
 * Calls that never generalise into "similar", in any tier: an approval for one covers that call only.
 * `critical` covers the rest of the critical tier (terminating a node, writing outside the workspace).
 */
export const NeverGeneralise = z.enum([
  'spend',
  'permanent_delete',
  'send_outside',
  'critical',
  'tainted_outward',
  'launcher',
  'unknown_shape',
]);
export type NeverGeneralise = z.infer<typeof NeverGeneralise>;

export const NEVER_GENERALISE_WORDS: Record<NeverGeneralise, string> = {
  spend: 'It can spend money, so each one is approved on its own.',
  permanent_delete: 'It deletes something for good, so each one is approved on its own.',
  send_outside: 'It sends something outside NVX Ancile, so each one is approved on its own.',
  critical: 'It is a critical action, so each one is approved on its own.',
  tainted_outward: 'This run has read outside content, so anything it sends out is approved on its own.',
  launcher: 'It runs code it was handed, so only this exact command can be approved.',
  unknown_shape: 'NVX Ancile cannot tell what a similar call would be, so only this one is approved.',
};

/** What "similar" covers, worked out by Core from the real call and shown on the card before you approve. */
export const SimilarOffer = z
  .object({
    action_pattern: z.string().max(200),
    resource_pattern: z.string().max(1000),
    /** Plain words: "Running git commit in this project", "Writing files in /workspace/notes". */
    covers: z.string().max(300),
    /** Where the grant it becomes applies: the thread (Balanced) or the scope the tier was set for (Auto). */
    scope: z.enum(['thread', 'notebook', 'always']),
    /** The tier that offered it, and what decided that tier. */
    tier: AutonomyTier,
    tier_reason: z.string().max(200),
  })
  .strict();
export type SimilarOffer = z.infer<typeof SimilarOffer>;

/* ---- Auto review you can configure ------------------------------------------------ */

/** A reviewer in the chain. `model` asks a model you chose (OpenRouter included) through the gateway. */
export const ReviewerKind = z.enum(['decisions', 'decisions_local', 'local_model', 'model']);
export type ReviewerKind = z.infer<typeof ReviewerKind>;

export const ReviewerChoice = z
  .object({
    kind: ReviewerKind,
    /** The model's id in Settings › Models, for kind `model`; null otherwise. */
    model: z.string().min(1).max(200).nullable(),
    enabled: z.boolean(),
  })
  .strict()
  .refine((r) => (r.kind === 'model') === (r.model !== null), {
    message: 'A chosen model needs its id, and only a chosen model has one',
  });
export type ReviewerChoice = z.infer<typeof ReviewerChoice>;

/** The most reviewers a chain holds (the rules are always last, and not listed). */
export const MAX_REVIEWERS = 8;

export const DEFAULT_REVIEWER_CHAIN: ReviewerChoice[] = [
  { kind: 'decisions', model: null, enabled: true },
  { kind: 'decisions_local', model: null, enabled: true },
  { kind: 'local_model', model: null, enabled: true },
];

/** How sure a reviewer must be for a step to run by itself. Never looser than the built-in thresholds. */
export const TierThreshold = z
  .object({
    min_fits: z.number().min(0).max(1),
    max_injection: z.number().min(0).max(1),
  })
  .strict();
export type TierThreshold = z.infer<typeof TierThreshold>;

/** Is this threshold at least as strict as the built-in one? */
export const thresholdIsStricter = (t: TierThreshold) =>
  t.min_fits >= AUTO_THRESHOLDS.minFits && t.max_injection <= AUTO_THRESHOLDS.maxInjection;

/**
 * Per tier. Only Auto has a reviewer: in Manual and Balanced a gated step asks you, so there is nothing to
 * set. The record keeps the tier as its key so a later tier with a reviewer needs no new setting.
 */
export const TierThresholds = z.object({ auto: TierThreshold }).strict();
export type TierThresholds = z.infer<typeof TierThresholds>;

export const DEFAULT_THRESHOLDS: TierThresholds = {
  auto: { min_fits: AUTO_THRESHOLDS.minFits, max_injection: AUTO_THRESHOLDS.maxInjection },
};

/**
 * The most model decisions one run may make before NVX Ancile asks you instead of calling another model
 * (rules, the read-only list, the run's cache and grants never count). Per tier.
 */
export const DecisionCaps = z
  .object({
    manual: z.number().int().min(0).max(1000),
    balanced: z.number().int().min(0).max(1000),
    auto: z.number().int().min(0).max(1000),
  })
  .strict();
export type DecisionCaps = z.infer<typeof DecisionCaps>;

export const DEFAULT_DECISION_CAPS: DecisionCaps = { manual: 10, balanced: 25, auto: 60 };

/** Your own rule: it can only make a call ask or be refused, never let one run. */
export const AutoRuleEffect = z.enum(['ask', 'block']);
export type AutoRuleEffect = z.infer<typeof AutoRuleEffect>;

export const AutoRule = z
  .object({
    id: z.string().regex(/^rul_[A-Za-z0-9]{6,40}$/),
    effect: AutoRuleEffect,
    /** An action glob: `shell.exec`, `fs.*`, `mcp.github.*`. */
    action: z.string().min(1).max(200),
    /** A resource glob from the same grammar as saved permissions: `shell:git push*`, `fs:/workspace/finance/**`. */
    resource: z.string().min(1).max(1000),
    note: z.string().max(200).nullable(),
    enabled: z.boolean(),
    created_at: z.string(),
  })
  .strict();
export type AutoRule = z.infer<typeof AutoRule>;

/** A rule as sent to be previewed or saved. An effect of `allow` is refused with `auto.rule_allows`. */
export const AutoRuleDraft = z
  .object({
    effect: z.string(),
    action: z.string().min(1).max(200),
    resource: z.string().min(1).max(1000),
    note: z.string().max(200).nullable().optional(),
    enabled: z.boolean().optional(),
  })
  .strict();
export type AutoRuleDraft = z.infer<typeof AutoRuleDraft>;

/** What a rule would have changed on recent decisions, shown before it is saved. */
export const AutoRulePreview = z
  .object({
    total: z.number().int().nonnegative(),
    matched: z.number().int().nonnegative(),
    /** Of those, the ones that ran (or were allowed) and would now ask or be refused. */
    changed: z.number().int().nonnegative(),
    /** It matches nearly every decision: saving it needs `confirm_broad`. */
    blocks_everything: z.boolean(),
    examples: z
      .array(z.object({ action: z.string(), resource: z.string(), outcome: z.string() }).strict())
      .max(5),
  })
  .strict();
export type AutoRulePreview = z.infer<typeof AutoRulePreview>;

/** The share of recent decisions above which a rule "blocks everything". */
export const RULE_BROAD_SHARE = 0.9;

/** Settings › Privacy and permissions › Auto review: the whole configuration. */
export const AutoReviewConfig = z
  .object({
    chain: z.array(ReviewerChoice).max(MAX_REVIEWERS),
    thresholds: TierThresholds,
    caps: DecisionCaps,
    rules: z.array(AutoRule).max(100),
  })
  .strict();
export type AutoReviewConfig = z.infer<typeof AutoReviewConfig>;

export const DEFAULT_AUTO_REVIEW: AutoReviewConfig = {
  chain: DEFAULT_REVIEWER_CHAIN,
  thresholds: DEFAULT_THRESHOLDS,
  caps: DEFAULT_DECISION_CAPS,
  rules: [],
};

/* ---- decisions per run, on the run ledger ----------------------------------------- */

/** The rungs that are a model's judgement. */
export const MODEL_RUNGS: ReadonlySet<DecisionRung> = new Set(['model', 'larger_model']);

export const DecisionTally = z
  .object({
    total: z.number().int().nonnegative(),
    /** Settled by rules, the read-only list, a plan, the run's cache, a grant, a floor or a person. */
    without_model: z.number().int().nonnegative(),
    /** Settled by a decision model or a larger one. */
    model: z.number().int().nonnegative(),
    /** Calls that would have gone to a model but asked you because the run reached its cap. */
    cap_asks: z.number().int().nonnegative(),
    by_rung: z.record(z.string(), z.number().int().nonnegative()),
  })
  .strict();
export type DecisionTally = z.infer<typeof DecisionTally>;

export const EMPTY_TALLY: DecisionTally = { total: 0, without_model: 0, model: 0, cap_asks: 0, by_rung: {} };

/** Add one decision to a tally (pure). `capped`: it asked because the cap was reached. */
export function tallyDecision(t: DecisionTally, rung: DecisionRung, capped = false): DecisionTally {
  const model = MODEL_RUNGS.has(rung);
  return {
    total: t.total + 1,
    without_model: t.without_model + (model ? 0 : 1),
    model: t.model + (model ? 1 : 0),
    cap_asks: t.cap_asks + (capped ? 1 : 0),
    by_rung: { ...t.by_rung, [rung]: (t.by_rung[rung] ?? 0) + 1 },
  };
}

/**
 * The share of decisions settled without a model (EH1d holds a recorded Codex session to 90%). An empty list
 * is 1: nothing reached a model.
 */
export function settledWithoutModel(rungs: readonly DecisionRung[]): {
  total: number;
  without_model: number;
  share: number;
} {
  const without = rungs.filter((r) => !MODEL_RUNGS.has(r)).length;
  return { total: rungs.length, without_model: without, share: rungs.length ? without / rungs.length : 1 };
}

/* ---- the API ----------------------------------------------------------------------- */

/** PUT /autonomy/private, /autonomy/notebooks/:id, /autonomy/threads/:id: null goes back to inheriting. */
export const PutAutonomyTier = z.object({ tier: AutonomyTier.nullable() }).strict();

/** PUT /auto/review-config: any part; the rest stays. */
export const PutAutoReviewConfig = z
  .object({
    chain: z.array(ReviewerChoice).max(MAX_REVIEWERS).optional(),
    thresholds: TierThresholds.optional(),
    caps: DecisionCaps.optional(),
  })
  .strict();

/** POST /auto/rules: a new rule, previewed first in the Cockpit; a rule that matches nearly everything needs confirm_broad. */
export const PostAutoRule = z.object({ rule: AutoRuleDraft, confirm_broad: z.boolean().optional() }).strict();
