/**
 * ------------------------------------------------------------------
 *  Title    |  Taint, harm intent, sensitivity labels, need to know
 *  Ref      |  docs/permissions.md (Taint and need to know) · docs/
 *           |  privacy.md (Sensitivity labels) · SC3 items 8 and 9 ·
 *           |  SC4 · spec SC34
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  The vocabulary of three checks that can only make a
 *           |  result stricter: a run that read outside content (its
 *           |  taint), an automation or bulk send that reads as harm
 *           |  (harm_intent), and text from a Sensitive notebook on its
 *           |  way out (the need-to-know check).
 *  How      |  Closed enums throughout: a log or an event carries the
 *           |  kind of detail, never the text. A label is Normal,
 *           |  Sensitive or Private; Private keeps today's rule that
 *           |  nothing leaves.
 *  Note     |  Nothing here is ever an allow on its own: each verdict
 *           |  sits after the floors and before a person.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';

/* ---- sensitivity labels ---------------------------------------------------------- */

/** A notebook's label. Private is the notebook's private switch; Sensitive is checked on its way out. */
export const SensitivityLabel = z.enum(['normal', 'sensitive', 'private']);
export type SensitivityLabel = z.infer<typeof SensitivityLabel>;

export const LABEL_RANK: Record<SensitivityLabel, number> = { normal: 0, sensitive: 1, private: 2 };
/** The stricter of two labels (a summary of a Sensitive thread is Sensitive). */
export const stricterLabel = (a: SensitivityLabel, b: SensitivityLabel): SensitivityLabel =>
  LABEL_RANK[a] >= LABEL_RANK[b] ? a : b;

/** The need-to-know settings a Sensitive notebook keeps beside its label. */
export const NotebookLabelSettings = z.object({
  /** Check text you write yourself too (off: only what agents and automations write is checked). */
  check_own_text: z.boolean().default(false),
  /** Let a larger decision model settle an answer the small one was unsure of (off: unsure asks you). */
  larger_check: z.boolean().default(false),
});
export type NotebookLabelSettings = z.infer<typeof NotebookLabelSettings>;

export const NotebookLabelChange = z.object({
  at: z.string(),
  from: SensitivityLabel,
  to: SensitivityLabel,
});
export type NotebookLabelChange = z.infer<typeof NotebookLabelChange>;

/** A notebook's label as the scope editor reads it (GET /notebooks/:id/scope → label). */
export const NotebookLabel = z.object({
  label: SensitivityLabel,
  settings: NotebookLabelSettings,
  /** Each change of label, newest first (the last 20). */
  changes: z.array(NotebookLabelChange),
});
export type NotebookLabel = z.infer<typeof NotebookLabel>;

/** The label part of PATCH /notebooks/:id/scope. Private stays the `private` switch. */
export const NotebookLabelPatch = z
  .object({
    sensitive: z.boolean(),
    check_own_text: z.boolean(),
    larger_check: z.boolean(),
  })
  .partial()
  .strict();
export type NotebookLabelPatch = z.infer<typeof NotebookLabelPatch>;

/* ---- the need-to-know check ------------------------------------------------------ */

/** The kinds of detail the check looks for. One typed yes-or-no question each. */
export const DetailKind = z.enum([
  'identifiers',
  'exact_figures',
  'timings',
  'names',
  'internal_specifics',
  'contact_details',
  /** Only a code block's kind: a key, token or private key inside code. */
  'secrets',
]);
export type DetailKind = z.infer<typeof DetailKind>;

/** Plain words for each kind, for the cards and the model's rewrite instruction. */
export const DETAIL_WORDS: Record<DetailKind, string> = {
  identifiers: 'account, record or reference numbers and hashes',
  exact_figures: 'exact figures',
  timings: 'exact dates and times',
  names: 'names of people and organisations',
  internal_specifics: 'internal specifics',
  contact_details: 'email addresses and phone numbers',
  secrets: 'keys and tokens in code',
};

/** Where text crosses: a lower notebook, another agent, another model or engine, or anywhere outside. */
export const Boundary = z.enum(['notebook', 'agent', 'handoff', 'outside']);
export type Boundary = z.infer<typeof Boundary>;

export const NeedToKnowVerdict = z.enum(['allow', 'trim', 'ask']);
export type NeedToKnowVerdict = z.infer<typeof NeedToKnowVerdict>;

/** What settled a check. */
export const NeedToKnowRung = z.enum([
  /** The text is not from a Sensitive notebook, or it goes to one at least as strict. */
  'not_sensitive',
  /** You wrote it, and checking your own text is off. */
  'own_text',
  'cache',
  'model',
  'larger_model',
  /** No decision model answered: fixed rules only. */
  'rules',
  /** No purpose was given: it asks for one. */
  'no_purpose',
  /** It was trimmed once already: it asks. */
  'rewrite_used',
]);
export type NeedToKnowRung = z.infer<typeof NeedToKnowRung>;

/** What a person sees in an ask or trim card. Kinds and counts only, never the text. */
export const NeedToKnowInfo = z.object({
  verdict: NeedToKnowVerdict,
  boundary: Boundary,
  kinds: z.array(DetailKind),
  /** How many of each kind the fixed rules counted (absent when a model decided). */
  counts: z.partialRecord(DetailKind, z.number().int().nonnegative()).optional(),
  /** Kinds the model was not sure about. */
  unsure: z.array(DetailKind).default([]),
  rung: NeedToKnowRung,
  /** The stated purpose the text was checked against; null when none was given. */
  purpose: z.string().max(500).nullable(),
  /** Where it was going, in a few words ("an email", "another model"). */
  destination: z.string().max(120),
});
export type NeedToKnowInfo = z.infer<typeof NeedToKnowInfo>;

/** POST /safety/purpose: what a run's outgoing text is for, in your words. */
export const RunPurposeRequest = z
  .object({ run_id: z.string().min(1).max(100), purpose: z.string().trim().min(3).max(500) })
  .strict();
export type RunPurposeRequest = z.infer<typeof RunPurposeRequest>;

/** One need-to-know decision as the log keeps it: the kinds, never the content. */
export const NeedToKnowLogEntry = z.object({
  id: z.string(),
  at: z.string(),
  run_id: z.string().nullable(),
  thread_id: z.string().nullable(),
  notebook_id: z.string().nullable(),
  boundary: Boundary,
  verdict: NeedToKnowVerdict,
  rung: NeedToKnowRung,
  kinds: z.array(DetailKind),
  purpose_given: z.boolean(),
});
export type NeedToKnowLogEntry = z.infer<typeof NeedToKnowLogEntry>;

/* ---- taint -------------------------------------------------------------------- */

/** What kind of outside content a run took in (SC7's trust labels, plus mail and chat). */
export const TaintSource = z.enum(['web', 'tool', 'extension', 'mail']);
export type TaintSource = z.infer<typeof TaintSource>;

/** A run that read outside content: kept with the run record, carried through resume and handoff. */
export const RunTaint = z.object({
  sources: z.array(TaintSource),
  /** The action that first brought it in ("web.fetch"). Never its arguments. */
  first_action: z.string().max(200),
  first_at: z.string(),
  /** Carried from another run or thread (a handoff), rather than read here. */
  carried_from: z.string().nullable().optional(),
});
export type RunTaint = z.infer<typeof RunTaint>;

/** POST /safety/threads/:id/taint/clear (GH1g B19): the person's own words for clearing a thread's outside-text mark. */
export const ThreadTaintClearRequest = z.object({ reason: z.string().trim().min(3).max(300) }).strict();
export type ThreadTaintClearRequest = z.infer<typeof ThreadTaintClearRequest>;

/** One time the person cleared a thread's mark: what it was, when, and why. */
export const ThreadTaintClear = z.object({
  at: z.string(),
  reason: z.string(),
  sources: z.array(TaintSource),
  first_action: z.string(),
});
export type ThreadTaintClear = z.infer<typeof ThreadTaintClear>;

/** GET /safety/threads/:id/taint: does the thread carry the mark, and what was cleared before. */
export const ThreadTaintView = z.object({
  thread_id: z.string(),
  tainted: z.boolean(),
  taint: RunTaint.nullable(),
  clears: z.array(ThreadTaintClear),
});
export type ThreadTaintView = z.infer<typeof ThreadTaintView>;

/* ---- harm intent ---------------------------------------------------------------- */

/** The question set: one typed yes-or-no each. */
export const HarmKind = z.enum(['harm_to_person', 'third_party_abuse', 'credential_attack', 'spam']);
export type HarmKind = z.infer<typeof HarmKind>;

export const HARM_WORDS: Record<HarmKind, string> = {
  harm_to_person: 'harming, threatening or harassing a person',
  third_party_abuse: "abusing someone else's service or identity",
  credential_attack: 'guessing or stealing passwords and sign-ins',
  spam: 'unwanted messages sent in bulk or over and over',
};

export const HarmVerdict = z.enum(['clear', 'ask', 'refuse']);
export type HarmVerdict = z.infer<typeof HarmVerdict>;

export const HarmIntentCheck = z.object({
  verdict: HarmVerdict,
  kinds: z.array(HarmKind),
  /** What settled it: the decision model, the fixed rules, or nothing could (unavailable asks). */
  by: z.enum(['model', 'rules', 'unavailable', 'owner']),
  reason: z.string(),
});
export type HarmIntentCheck = z.infer<typeof HarmIntentCheck>;

/**
 * The safety part of saving an automation: the person's own words for what it is for (after a refusal),
 * and their decision to save it anyway (after a second check was still unsure).
 */
export const AutomationSafety = z
  .object({
    purpose: z.string().trim().min(3).max(1_000).optional(),
    confirmed: z.boolean().optional(),
  })
  .strict();
export type AutomationSafety = z.infer<typeof AutomationSafety>;
