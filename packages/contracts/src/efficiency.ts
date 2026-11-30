/**
 * ------------------------------------------------------------------
 *  Title    |  The efficiency layer, part 1 (RF1a)
 *  Ref      |  spec RF1a · docs/models.md (How NVX
 *           |  Ancile saves effort) · docs/api.md (Efficiency)
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  The shapes the efficiency layer reads and writes: what
 *           |  an answer records about the stuck check (its Why line),
 *           |  a notebook's lean context (tools left out of new
 *           |  threads, and what is proposed), and the value map (one
 *           |  dot per model and effort, time and cost per task).
 *  How      |  Counts, ids, money and times only: no message text,
 *           |  no tool output, no arguments. Every figure in the
 *           |  value map comes from what the answers already recorded
 *           |  (their usage, priced when they were written).
 *  Note     |  RF1b adds compaction epochs, lessons, presets, off-peak
 *           |  scheduling and the weekly card on these same shapes.
 *           |  TODO(phase-6): Pro seam.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';

/* ---- the stuck check ------------------------------------------------------------------ */

/** Where a verdict came from: a decision model, or the free check on its own (no decider, or a private notebook without one here). */
export const StuckBasis = z.enum(['decider', 'free']);
export type StuckBasis = z.infer<typeof StuckBasis>;

/** What the stuck check did at one look. */
export const StuckAct = z.enum([
  /** It sent the turn one short redirect. */
  'redirected',
  /** It was still stuck after the redirect: the person was told; the turn went on. */
  'told',
  /** It looked and the turn was making progress (the next look waits longer). */
  'spared_productive',
  /** It looked and could not tell: the turn was spared. */
  'spared_unsure',
]);
export type StuckAct = z.infer<typeof StuckAct>;

/** One look, as the answer's provenance keeps it (provenance.efficiency.stuck). */
export const StuckNote = z.object({
  act: StuckAct,
  basis: StuckBasis,
  /** How sure the verdict was that the turn is stuck, 0 to 1. */
  confidence: z.number().min(0).max(1),
  /** The tool call (1-based, in this turn) at which it looked. */
  at_call: z.number().int().positive(),
  /** Failures in the stretch it looked at, and how many of them repeated an earlier one. */
  failures: z.number().int().nonnegative(),
  repeats: z.number().int().nonnegative(),
  /** The decision route that answered, when one did. */
  route: z.string().max(40).nullable(),
});
export type StuckNote = z.infer<typeof StuckNote>;

/** provenance.efficiency on an answer. Absent when the layer did nothing worth saying. */
export const EfficiencyProvenance = z.object({
  stuck: z.array(StuckNote).max(40).optional(),
  /** Lean context: tools this thread started without, and the tokens that saved per request. */
  left_out: z.array(z.string().max(160)).max(500).optional(),
  saved_tokens: z.number().int().nonnegative().optional(),
});
export type EfficiencyProvenance = z.infer<typeof EfficiencyProvenance>;

/** The thresholds, as numbers (ported from TokenEconomizer's loop guard; Apache-2.0, see NOTICE). */
export const STUCK_RULES = {
  /** A stretch with this many tool calls and this many failures opens the check even when failures differ. */
  gateCalls: 18,
  gateFailures: 8,
  /** The same failure seen this many times in a stretch opens the check (it "keeps hitting" it). */
  gateRepeats: 2,
  /** The decider is asked at most every `gapMin` calls, widening by `gapStep` while the turn is productive, to `gapMax`. */
  gapMin: 5,
  gapStep: 5,
  gapMax: 20,
  /** At this confidence or more the turn is stuck. */
  stuck: 0.7,
  /** At this confidence or less the turn is productive. Between the two: unsure, spared. */
  productive: 0.3,
  /** Redirects per turn. */
  redirects: 1,
  /** The free check alone calls a turn stuck when one failure has come back this many times, and most failures repeat. */
  freeRepeats: 4,
  freeStagnation: 0.5,
  freeConfidence: 0.75,
  /** A decider that has not answered in this long is let go (the turn was spared). */
  staleMs: 120_000,
  /**
   * RF1c: the same read repeated this many times with nothing changed between (no successful write) counts as one
   * more repeat each time it comes back; and a strict A, B, A, B, A, B over the last `cycleLen` calls does too.
   */
  identicalRepeats: 3,
  cycleLen: 6,
} as const;

/* ---- lean context ------------------------------------------------------------------------ */

/** The evidence rule for leaving a tool out (TokenEconomizer's tool pruning, adapted; Apache-2.0, see NOTICE). */
export const LEAN_RULES = {
  /** Unused in at least this many prompts, across at least `minThreads` threads ... */
  prompts: 10,
  minThreads: 2,
  /** ... or in at least this many threads, however short. */
  threads: 5,
  /** A risky tool needs this many times the evidence. */
  riskyFactor: 3,
  /** The notebook rests this long before the tools of new threads change (longer than a prompt cache lives). */
  idleMs: 60 * 60_000,
} as const;

export const LeanToolLine = z.object({
  name: z.string().max(160),
  /** Prompts it was offered in and not used, and the threads those were in. */
  prompts: z.number().int().nonnegative(),
  threads: z.number().int().nonnegative(),
  risky: z.boolean(),
  /** Tokens its definition adds to every request of a thread that carries it. */
  tokens: z.number().int().nonnegative(),
});
export type LeanToolLine = z.infer<typeof LeanToolLine>;

/** A notebook's lean context. */
export const LeanContextView = z.object({
  notebook_id: z.string(),
  tier: z.enum(['manual', 'balanced', 'auto']),
  private: z.boolean(),
  /** Left out of new threads now. */
  left_out: z.array(LeanToolLine),
  /** Decided, and waiting for the notebook to rest an hour before new threads start without them. */
  pending: z.array(LeanToolLine),
  /** Waiting for you (Balanced, Manual, or a private notebook). */
  proposed: z.array(LeanToolLine),
  /** Tools you gave back: never left out again by itself. */
  kept: z.array(z.string().max(160)),
  /** Tokens a new thread here does not carry. */
  saved_tokens: z.number().int().nonnegative(),
  /** Whether the last change can be undone, and when it was made. */
  can_undo: z.boolean(),
  applied_at: z.string().nullable(),
  /** When this notebook was last used, and whether it has rested long enough for a change to apply. */
  last_active_at: z.string().nullable(),
  rested: z.boolean(),
});
export type LeanContextView = z.infer<typeof LeanContextView>;

export const LeanContextAction = z.discriminatedUnion('action', [
  /** Accept proposed tools (all of them when `tools` is absent). */
  z.object({ action: z.literal('accept'), tools: z.array(z.string().max(160)).max(500).optional() }),
  /** Keep proposed tools: they are not proposed again. */
  z.object({ action: z.literal('dismiss'), tools: z.array(z.string().max(160)).max(500).optional() }),
  /** Give tools back to new threads (left out or pending). */
  z.object({ action: z.literal('give_back'), tools: z.array(z.string().max(160)).min(1).max(500) }),
  /** Undo the last change made by itself (Auto) or by you. */
  z.object({ action: z.literal('undo') }),
]);
export type LeanContextAction = z.infer<typeof LeanContextAction>;

/* ---- the value map ------------------------------------------------------------------------ */

/** Task length, from the tokens a whole answer moved (in plus out). */
export const TaskLength = z.enum(['short', 'medium', 'long']);
export type TaskLength = z.infer<typeof TaskLength>;

/** Tokens below which a task is short, and below which it is medium. */
export const TASK_LENGTH_TOKENS = { short: 8_000, medium: 64_000 } as const;

/** Under this many tasks a dot is hollow and makes no suggestion. */
export const VALUE_MIN_TASKS = 10;

/** One dot: a model at one effort level, for one task class and length. */
export const ValueDot = z.object({
  model_id: z.string().max(200),
  /** The model's name people read; the id when none is known now. */
  name: z.string().max(200),
  /** The effort level the answers asked for; null when the model takes none. */
  effort: z.enum(['low', 'medium', 'high']).nullable(),
  tasks: z.number().int().nonnegative(),
  /** Typical (median) wall time and cost per task, as billed when each answer was written. */
  ms: z.number().nonnegative(),
  cost_usd: z.number().nonnegative(),
  /** Answers that stood: not asked again, not corrected. */
  kept: z.number().int().nonnegative(),
  /** Share of the tokens read from a cache, 0 to 1; null when no answer reported cache figures. */
  cache_share: z.number().min(0).max(1).nullable(),
  /** Fewer than VALUE_MIN_TASKS: drawn hollow, no suggestion. */
  hollow: z.boolean(),
  /** Every task behind it is from a private notebook (counted on this computer only). */
  private_only: z.boolean(),
});
export type ValueDot = z.infer<typeof ValueDot>;

export const ValueMap = z.object({
  task: z.string().max(80),
  length: TaskLength,
  /** Lengths that have any tasks, so the switch shows only those. */
  lengths: z.array(z.object({ length: TaskLength, tasks: z.number().int().nonnegative() })),
  dots: z.array(ValueDot),
  /** Days looked back. */
  days: z.number().int().positive(),
  min_tasks: z.number().int().positive(),
  /** Answers left out on purpose: test notebooks, live tests and Flow lab trials. */
  excluded: z.number().int().nonnegative(),
  /** Every task on the map is from a private notebook. */
  private_only: z.boolean(),
});
export type ValueMap = z.infer<typeof ValueMap>;

/* ---- RF1b: planned compaction ---------------------------------------------------- */

/**
 * When a thread is summarised on purpose (RF1b). The line is derived per model from its own prices
 * (services/core/src/efficiency/compaction.ts); these are the knobs it uses.
 */
export const COMPACTION_RULES = {
  /** How many more rounds a summary is expected to be read in, for the pay-back sum. */
  rounds: 3,
  /** A planned compaction never waits for more than this share of the window. */
  windowShare: 0.6,
  /** Never planned under this many tokens, whatever the prices say. */
  floorTokens: 12_000,
  /** What a summary is expected to weigh. */
  summaryTokens: 1_500,
  /** The most one planned compaction may cost to make, in US dollars (the cost cap). */
  capUsd: 0.5,
  /** Hysteresis: after a compaction, the next waits for this many turns and for this share of the line in new tokens. */
  minTurns: 4,
  regrowth: 0.25,
} as const;

/* ---- RF1b: project facts as lessons ---------------------------------------------- */

export const FactKind = z.enum(['command', 'environment', 'code']);
export type FactKind = z.infer<typeof FactKind>;

export const FACT_RULES = {
  /** Threads that must confirm a fact before it is proposed. */
  confirmThreads: 3,
  /** One contradiction counts as this many confirmations. */
  contradictionWeight: 5,
  /** A command fact retires after this many contradictions in a row. */
  retireAfter: 2,
  /** A lesson reaches a model only while it applies in this share of ... */
  applyShare: 0.4,
  /** ... at least this many threads that touched its subject. */
  applyThreads: 4,
} as const;

/* ---- RF1b: Plan, Build, Review and Budget ---------------------------------------- */

export const PresetPhase = z.enum(['plan', 'build', 'review']);
export type PresetPhase = z.infer<typeof PresetPhase>;

export const PresetId = z.enum(['plan_build_review', 'budget']);
export type PresetId = z.infer<typeof PresetId>;

/** One pill of Plan, Build, Review: the phase and the model that does it. */
export const PresetPill = z.object({
  phase: PresetPhase,
  model: z.string().max(200).nullable(),
});
export type PresetPill = z.infer<typeof PresetPill>;

/** What is saved: whether each preset is on, and the models of the three pills. */
export const PresetsDoc = z.object({
  plan_build_review: z.object({ on: z.boolean(), pills: z.array(PresetPill).length(3) }),
  budget: z.object({ on: z.boolean() }),
});
export type PresetsDoc = z.infer<typeof PresetsDoc>;

export const DEFAULT_PRESETS: PresetsDoc = {
  plan_build_review: {
    on: false,
    pills: [
      { phase: 'plan', model: null },
      { phase: 'build', model: null },
      { phase: 'review', model: null },
    ],
  },
  budget: { on: false },
};

/** One pill as the panel shows it: the model, how it is billed, and whether it can answer now. */
export const PresetPillView = z.object({
  phase: PresetPhase,
  model: z.string().nullable(),
  name: z.string().nullable(),
  /** MD3: how this model is paid for. */
  billing: z.enum(['plan', 'key', 'local', 'none']),
  ready: z.boolean(),
  /** A model that cannot call tools cannot build; said before it starts. */
  can_build: z.boolean(),
});
export type PresetPillView = z.infer<typeof PresetPillView>;

/** The Budget preset's parts: what each sets, and the choice before it was applied (for Undo). */
export const BudgetPart = z.object({
  id: z.string(),
  label: z.string(),
  /** What the job uses once the preset is on, in the person's words. */
  value: z.string(),
  /** The stored choice behind it (jobs.models), for Undo. */
  stored: z.string().nullable(),
});
export type BudgetPart = z.infer<typeof BudgetPart>;

export const PresetsView = z.object({
  doc: PresetsDoc,
  pills: z.array(PresetPillView).length(3),
  /** Chat models the pills may choose from. */
  models: z.array(z.object({ id: z.string(), name: z.string(), billing: z.enum(['plan', 'key', 'local']) })),
  budget: z.object({ on: z.boolean(), parts: z.array(BudgetPart), can_undo: z.boolean() }),
});
export type PresetsView = z.infer<typeof PresetsView>;

export const PresetsAction = z.discriminatedUnion('action', [
  z
    .object({ action: z.literal('set_pill'), phase: PresetPhase, model: z.string().max(200).nullable() })
    .strict(),
  z.object({ action: z.literal('turn_on'), preset: PresetId }).strict(),
  z.object({ action: z.literal('turn_off'), preset: PresetId }).strict(),
]);
export type PresetsAction = z.infer<typeof PresetsAction>;
