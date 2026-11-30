/**
 * ------------------------------------------------------------------
 *  Title    |  The signal layer (IL1): what NVX Ancile learns
 *  Ref      |  DESIGN.md §11.7 · docs/models.md (What NVX Ancile
 *           |  learns) · docs/api.md (Signals) · IL1a
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  One closed list of what can be learned about a model, a
 *           |  decision model, a source, a tool or a connector, and
 *           |  the shapes that read it back: a record per subject and
 *           |  task kind, one Evidence line for the Why panel, and the
 *           |  reset request.
 *  How      |  Counts and scores only. A signal names its subject by
 *           |  id and its task by the kinds routing already uses (the
 *           |  gateway's TaskClass, DecisionTaskId); there is no second
 *           |  list. Every string here is short and shaped, so message
 *           |  text cannot fit (the store's CHECKs say the same).
 *  Note     |  Team-aggregated signals and evidence reports are Pro:
 *           |  TODO(phase-6): Pro seam.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';
import { TaskClass } from './config';
import { DecisionTaskId } from './decisions';

/* ---- what a signal is about ---------------------------------------------------------- */

export const SignalSubjectKind = z.enum(['model', 'decision_model', 'source', 'tool', 'connector']);
export type SignalSubjectKind = z.infer<typeof SignalSubjectKind>;

/**
 * A subject's id: a model id (`anthropic/claude-sonnet-5-5`), a decision route's model, a search engine
 * (`engine:wikipedia`), a tool name or a connector (MCP server) name. Shaped like an id, never prose.
 */
export const SignalSubjectId = z
  .string()
  .min(1)
  .max(160)
  .regex(/^[A-Za-z0-9._:/@+-]+$/, 'not an id');

/** The task kinds routing already names: a task class (`chat.default`, `factcheck.verify`) or a decision task. */
export const SignalTaskKind = z.union([DecisionTaskId, TaskClass]);
export type SignalTaskKind = z.infer<typeof SignalTaskKind>;

/** Where a record applies: everywhere, or one notebook (a private notebook's own record). */
export const SignalScope = z.union([
  z.literal('global'),
  z
    .string()
    .min(1)
    .max(64)
    .regex(/^[A-Za-z0-9_-]+$/, 'not a notebook id'),
]);
export type SignalScope = z.infer<typeof SignalScope>;

/* ---- the closed list of signals ------------------------------------------------------ */

export const SignalKind = z.enum([
  /** A fact check found the answer's claims held. */
  'passed_check',
  /** A fact check found a claim contradicted. */
  'failed_check',
  /** The person edited the question or corrected the answer. */
  'corrected',
  /** The person asked again. */
  'regenerated',
  /** The person marked it down. TODO(phase-5): no producer yet (there is no thumbs control). */
  'thumbed_down',
  /** Kept: a result or answer that stood. */
  'kept',
  /** How long a call took, in milliseconds (a sum; the record divides). */
  'latency',
  /** What a call cost, in USD (a sum; the record divides). */
  'cost',
  /** A decision model's pick, or a judge's verdict, that held up. */
  'pick_held_up',
  /** A pick or verdict the outcome went against. */
  'pick_overturned',
  /** A source that was cited. */
  'cited',
  /** A source that was contradicted. */
  'contradicted',
  'tool_ok',
  'tool_failed',
  /** The person chose a different model than routing would have: theirs wins, and it is counted. */
  'override',
  /** RF1a: the stuck check found the answering model's turn repeating one failure (it was redirected or you were told). */
  'stuck',
  /** RF1a: the stuck check looked and spared the turn (productive, or unsure). */
  'spared',
  /** RF1a: tokens a new thread did not carry because a tool was left out of it (a sum per tool). */
  'tokens_saved',
]);
export type SignalKind = z.infer<typeof SignalKind>;

/** Signals that say something went well. */
export const GOOD_SIGNALS: readonly SignalKind[] = [
  'passed_check',
  'kept',
  'pick_held_up',
  'cited',
  'tool_ok',
];
/** Signals that say something went badly. */
export const BAD_SIGNALS: readonly SignalKind[] = [
  'failed_check',
  'corrected',
  'regenerated',
  'thumbed_down',
  'pick_overturned',
  'contradicted',
  'tool_failed',
];
/** Signals that are measured, not counted for or against. */
export const MEASURED_SIGNALS: readonly SignalKind[] = ['latency', 'cost'];
/**
 * RF1a: what the efficiency layer notes. Counted (and capped per day, like an outcome) but never for or against a
 * record's rate, so routing does not move on them until RF1b reads them on purpose.
 */
export const EFFICIENCY_SIGNALS: readonly SignalKind[] = ['stuck', 'spared', 'tokens_saved'];

/* ---- the rules, as numbers ----------------------------------------------------------- */

/** Outcomes (good plus bad) a record needs before a reader acts on it; below it, priors decide. */
export const SIGNAL_MIN_SAMPLE = 20;
/** Old evidence fades: a count halves every this many days. */
export const SIGNAL_HALF_LIFE_DAYS = 30;
/** One bad (or good) day moves a record only so far: at most this many of one signal per subject, task and day. */
export const SIGNAL_DAILY_CAP = 8;
/** The share of eligible routine turns that try a model the router stopped picking. */
export const SIGNAL_EXPLORE_SHARE = 0.03;
/** At most this many exploring turns a day, across everything. */
export const SIGNAL_EXPLORE_DAILY_CAP = 20;

/* ---- what is written (inside Core) --------------------------------------------------- */

/** One signal as a producer hands it in. No text: ids, a kind and a number. */
export const SignalInput = z
  .object({
    subject_kind: SignalSubjectKind,
    subject: SignalSubjectId,
    task: SignalTaskKind,
    signal: SignalKind,
    /** 1 for a count; milliseconds for latency; USD for cost. */
    value: z.number().finite().nonnegative().max(1e7).default(1),
    notebook_id: z
      .string()
      .max(64)
      .regex(/^[A-Za-z0-9_-]*$/)
      .nullable()
      .default(null),
    run_id: z
      .string()
      .max(64)
      .regex(/^[A-Za-z0-9_-]*$/)
      .nullable()
      .default(null),
    /** A test notebook, a live test or a Flow lab trial: never moves a score. */
    trial: z.boolean().default(false),
  })
  .strict();
export type SignalInput = z.input<typeof SignalInput>;

/* ---- what is read ---------------------------------------------------------------------- */

/** Where a record stands: nothing yet, some (priors still decide), or enough to route by. */
export const SignalState = z.enum(['no_evidence', 'learning', 'enough']);
export type SignalState = z.infer<typeof SignalState>;

/** A record per scope, subject and task kind. Counts are decayed to now. */
export const SignalRecord = z.object({
  scope: SignalScope,
  subject_kind: SignalSubjectKind,
  subject: SignalSubjectId,
  /** The name people read (a model's display name); the id when none is known. */
  name: z.string().max(200),
  task: SignalTaskKind,
  /** The task kind in words: "everyday questions", "fact checks". */
  task_words: z.string().max(80),
  /** Decayed count of each signal seen (latency and cost: decayed sums). */
  counts: z.partialRecord(SignalKind, z.number().nonnegative()),
  /** Good over good plus bad, decayed; null with no outcome yet. */
  rate: z.number().min(0).max(1).nullable(),
  /** Good plus bad, decayed. */
  sample: z.number().nonnegative(),
  /** The prior a reader uses until the sample is enough (from the tier and the published price). */
  prior: z.number().min(0).max(1),
  state: SignalState,
  /** Mean latency in ms and mean cost per call in USD; null when none were measured. */
  latency_ms: z.number().nonnegative().nullable(),
  cost_usd: z.number().nonnegative().nullable(),
  last_at: z.string().nullable(),
  /** When the record last started again, and why: the person reset it, or the model changed under its id. */
  reset: z.object({ at: z.string(), reason: z.enum(['person', 'drift']) }).nullable(),
});
export type SignalRecord = z.infer<typeof SignalRecord>;

/** The line the Why panel shows under "Answered by", and what it rests on. */
export const SignalEvidence = z.object({
  line: z.string().max(240),
  basis: z.enum(['evidence', 'prior', 'override', 'exploration']),
  subject: SignalSubjectId,
  task: SignalTaskKind,
  rate: z.number().min(0).max(1).nullable(),
  sample: z.number().nonnegative(),
  /** The record read: this notebook's own, or the one shared across notebooks. */
  scope: z.enum(['here', 'everywhere']),
});
export type SignalEvidence = z.infer<typeof SignalEvidence>;

/** GET /signals: everything learned, per subject and task. */
export const SignalsView = z.object({
  records: z.array(SignalRecord),
  min_sample: z.number().int().positive(),
  half_life_days: z.number().positive(),
  daily_cap: z.number().int().positive(),
  /** Settings › Private notebooks › Share what NVX Ancile learns. */
  private_shared: z.boolean(),
  /** Exploring turns so far today, and the cap. */
  explored_today: z.number().int().nonnegative(),
  explore_cap: z.number().int().nonnegative(),
});
export type SignalsView = z.infer<typeof SignalsView>;

/** POST /signals/reset: start a subject's record again (every task kind, in the scope given or all). */
export const SignalResetRequest = z
  .object({
    subject_kind: SignalSubjectKind,
    subject: SignalSubjectId,
    scope: SignalScope.optional(),
  })
  .strict();
export type SignalResetRequest = z.infer<typeof SignalResetRequest>;

export const SignalResetResponse = z.object({ cleared: z.number().int().nonnegative(), at: z.string() });
export type SignalResetResponse = z.infer<typeof SignalResetResponse>;

/* ---- words ----------------------------------------------------------------------------- */

const TASK_WORDS: Record<string, string> = {
  chat: 'everyday questions',
  'chat.default': 'everyday questions',
  'chat.deep': 'harder questions',
  utility: 'small jobs',
  'factcheck.verify': 'fact checks',
  factcheck: 'fact checks',
  'knowledge.context': 'source summaries',
  auto_review: 'Auto reviews',
  flow_router: 'flow routes',
  flow_condition: 'flow conditions',
  factcheck_triage: 'fact-check triage',
  keystone_intent: 'Keystone requests',
  automation: 'automations',
  harm_intent: 'harm checks',
  need_to_know: 'need-to-know checks',
  need_to_know_review: 'need-to-know reviews',
  stuck_check: 'stuck checks',
  any: 'any task',
};

/** A task kind in plain words; a class not named here borrows its parent's words. */
export function taskWords(task: string): string {
  for (let t = task; ; ) {
    const w = TASK_WORDS[t];
    if (w) return w;
    const i = t.lastIndexOf('.');
    if (i < 0) return t.replace(/[._]/g, ' ');
    t = t.slice(0, i);
  }
}
