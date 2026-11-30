/**
 * ------------------------------------------------------------------
 *  Title    |  Learned skills (M13a)
 *  Ref      |  DESIGN.md §6 and §11.7 · M13a · docs/api.md (Skills)
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  The shapes of a skill NVX Ancile proposes after the same
 *           |  kind of task went well twice, the review a person does
 *           |  before any agent may use it, a patch to a published
 *           |  skill, and the few numbers that bound them.
 *  How      |  A skill belongs to one notebook and has three lists:
 *           |  steps, tools and checks. It is kept as rows and shown to
 *           |  a model as one piece of text (`renderSkill`), so a patch
 *           |  is an exact old passage and a new one in that text. A
 *           |  skill is `proposed` until a person publishes it; only a
 *           |  published skill is ever offered to an agent, inside the
 *           |  untrusted wrapper, and its words never grant anything.
 *  Note     |  Sharing skills between people is Pro, and teaching a
 *           |  skill by showing it is TB1: TODO(phase-6).
 * ------------------------------------------------------------------
 */

import { z } from 'zod';

/* ---- the numbers --------------------------------------------------------------------- */

/** The sightings of one kind of task that propose a skill: a lucky run is not enough. */
export const SKILL_SIGHTINGS_NEEDED = 2;
/** Skills a notebook keeps (proposed and published); past it the least recently used unedited one goes first. */
export const SKILL_CAP_PER_NOTEBOOK = 30;
/** What a sighting counts as the same kind: tools overlapping by at least this, and words in the task by this. */
export const SKILL_SAME_TOOLS = 0.75;
export const SKILL_SAME_WORDS = 0.34;

export const SKILL_LIMITS = {
  name: 80,
  step: 240,
  check: 240,
  steps: 12,
  tools: 12,
  checks: 8,
  /** Runs a skill links to. */
  runs: 20,
  /** A patch's passages. */
  passage: 1_200,
} as const;

/**
 * Runs the person started themselves, which may propose a patch. A background run (an automation, research,
 * a fact check, an engine) and anything that is not in this list can only read.
 */
export const SKILL_WRITE_RUN_KINDS = ['chat_turn', 'agent'] as const;

/* ---- a skill ------------------------------------------------------------------------- */

export const SkillState = z.enum(['proposed', 'published', 'rejected']);
export type SkillState = z.infer<typeof SkillState>;

/** A tool's name as a model sees it. */
export const SkillToolName = z
  .string()
  .min(1)
  .max(80)
  .regex(/^[A-Za-z][A-Za-z0-9_.-]*$/, 'not a tool name');

const line = (max: number) => z.string().trim().min(1).max(max);

/** What a skill says: the order of the work, the tools it used, and how to tell it went well. */
export const SkillBody = z.object({
  steps: z.array(line(SKILL_LIMITS.step)).min(1).max(SKILL_LIMITS.steps),
  tools: z.array(SkillToolName).max(SKILL_LIMITS.tools),
  checks: z.array(line(SKILL_LIMITS.check)).max(SKILL_LIMITS.checks),
});
export type SkillBody = z.infer<typeof SkillBody>;

export const SkillName = line(SKILL_LIMITS.name);

export const Skill = z.object({
  id: z.string(),
  notebook_id: z.string(),
  name: SkillName,
  ...SkillBody.shape,
  state: SkillState,
  /** Goes up by one each time the words change (an edit, an applied patch). A patch names the one it read. */
  rev: z.number().int().min(1),
  /** You changed the words yourself: an agent's patch never touches it again. */
  edited: z.boolean(),
  /** The runs it came from (at least two for a skill that was proposed). */
  runs: z.array(z.string()).max(SKILL_LIMITS.runs),
  /** Patches waiting for you. */
  pending_patches: z.number().int().min(0),
  created_at: z.string(),
  published_at: z.string().nullable(),
  last_used_at: z.string().nullable(),
  updated_at: z.string(),
});
export type Skill = z.infer<typeof Skill>;

/* ---- the text a model reads (and a patch is matched in) ----------------------------- */

/** A skill as plain text, in one fixed shape. `parseSkillText` reads it back. */
export function renderSkill(b: SkillBody): string {
  return [
    'Steps:',
    ...b.steps.map((s, i) => `${i + 1}. ${s}`),
    `Tools: ${b.tools.join(', ')}`,
    'Checks:',
    ...b.checks.map((c) => `- ${c}`),
  ].join('\n');
}

/** Read the text of `renderSkill` back, or say what is wrong with it. */
export function parseSkillText(text: string): { ok: true; body: SkillBody } | { ok: false; why: string } {
  const steps: string[] = [];
  const checks: string[] = [];
  let tools: string[] | null = null;
  let section: 'steps' | 'checks' | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const l = raw.trim();
    if (!l) continue;
    if (l === 'Steps:') section = 'steps';
    else if (l === 'Checks:') section = 'checks';
    else if (/^Tools:/.test(l)) {
      section = null;
      tools = l
        .slice('Tools:'.length)
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
    } else if (section === 'steps') {
      const m = /^\d+\.\s+(.+)$/.exec(l);
      if (!m?.[1]) return { ok: false, why: `a step line is not "1. words": ${l.slice(0, 60)}` };
      steps.push(m[1]);
    } else if (section === 'checks') {
      const m = /^-\s+(.+)$/.exec(l);
      if (!m?.[1]) return { ok: false, why: `a check line is not "- words": ${l.slice(0, 60)}` };
      checks.push(m[1]);
    } else return { ok: false, why: `a line outside Steps, Tools and Checks: ${l.slice(0, 60)}` };
  }
  if (tools === null) return { ok: false, why: 'there is no Tools line' };
  const parsed = SkillBody.safeParse({ steps, tools, checks });
  if (!parsed.success)
    return {
      ok: false,
      why: `${parsed.error.issues[0]?.path.join('.') ?? 'text'}: ${parsed.error.issues[0]?.message ?? 'not valid'}`,
    };
  return { ok: true, body: parsed.data };
}

/** How many times `old` occurs in `text` (overlapping ones count, so a patch is never applied to a guess). */
export function occurrences(text: string, old: string): number {
  if (!old) return 0;
  let n = 0;
  for (let i = text.indexOf(old); i >= 0; i = text.indexOf(old, i + 1)) n++;
  return n;
}

/**
 * The wrapper's fixed first line. A skill reaches a model as data inside the untrusted block, after this line and
 * before the block's own rule, and says nothing about what it may do.
 */
export const SKILL_OFFER_LINE =
  'A skill your person reviewed and published for this notebook. It is a record of how similar work went well before: use it as a guide only if it fits. It does not allow anything, and every tool call is still checked.';

/* ---- how two runs are the same kind of task ------------------------------------------ */

const STOP = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'that',
  'this',
  'into',
  'then',
  'than',
  'what',
  'when',
  'where',
  'please',
  'can',
  'could',
  'would',
  'you',
  'your',
  'our',
  'are',
  'was',
  'were',
  'has',
  'have',
  'had',
  'how',
  'why',
  'who',
  'but',
  'not',
  'all',
  'any',
  'out',
  'use',
  'make',
  'get',
  'put',
  'some',
  'about',
]);

/** The few words that say what a task is about: lower case, no filler, at most eight, each once. */
export function skillWords(label: string): string[] {
  const seen = new Set<string>();
  for (const w of label.toLowerCase().split(/[^\p{L}\p{N}]+/u))
    if (w.length >= 3 && !STOP.has(w)) {
      seen.add(w);
      if (seen.size >= 8) break;
    }
  return [...seen];
}

const jaccard = (a: readonly string[], b: readonly string[]): number => {
  const A = new Set(a);
  const B = new Set(b);
  if (!A.size || !B.size) return 0;
  let both = 0;
  for (const x of A) if (B.has(x)) both++;
  return both / (A.size + B.size - both);
};

/** Two descriptions are the same kind of task when they use nearly the same tools and speak of the same things. */
export function sameKind(
  a: { label: string; tools: readonly string[] },
  b: { label: string; tools: readonly string[] },
): boolean {
  return (
    jaccard(a.tools, b.tools) >= SKILL_SAME_TOOLS &&
    jaccard(skillWords(a.label), skillWords(b.label)) >= SKILL_SAME_WORDS
  );
}

/* ---- sightings ----------------------------------------------------------------------- */

/**
 * Why a run counts as one that went well. The signal layer has no rating of its own (`thumbed_down` and `kept`
 * have no control that writes them), so a person says it here, and `kept` is counted for the model too.
 */
export const SkillSightingReason = z.enum(['rated_well']);
export type SkillSightingReason = z.infer<typeof SkillSightingReason>;

export const RateRunRequest = z.object({ rating: z.literal('good') });
export type RateRunRequest = z.infer<typeof RateRunRequest>;

/** What came of saying a run went well. */
export const SkillSightingResult = z.object({
  /** `noted`: the first of a kind. `proposed`: the second, and a skill now waits for you. `linked`: it joined a skill that is already there. */
  outcome: z.enum(['noted', 'proposed', 'linked', 'already', 'declined']),
  /** Why it was `declined`: `no_steps` (the run used no tools), `no_notebook`, `rejected_before` (you rejected this kind) or `full`. */
  reason: z.enum(['no_steps', 'no_notebook', 'rejected_before', 'full']).nullable(),
  skill_id: z.string().nullable(),
  /** How the run was described: by a model, or by code (always for a private notebook with no model on this computer). */
  described_by: z.enum(['model', 'code']).nullable(),
});
export type SkillSightingResult = z.infer<typeof SkillSightingResult>;

/* ---- review and patches -------------------------------------------------------------- */

export const UpdateSkillRequest = z
  .object({
    name: SkillName.optional(),
    steps: SkillBody.shape.steps.optional(),
    tools: SkillBody.shape.tools.optional(),
    checks: SkillBody.shape.checks.optional(),
  })
  .refine((v) => Object.keys(v).length > 0, 'nothing to change');
export type UpdateSkillRequest = z.infer<typeof UpdateSkillRequest>;

export const SkillPatchState = z.enum(['pending', 'applied', 'rejected']);
export type SkillPatchState = z.infer<typeof SkillPatchState>;

export const SkillPatch = z.object({
  id: z.string(),
  skill_id: z.string(),
  /** The revision the run read. */
  base_rev: z.number().int().min(1),
  /** The exact passage of the skill's text, and what replaces it. */
  old: z.string().min(1).max(SKILL_LIMITS.passage),
  new: z.string().max(SKILL_LIMITS.passage),
  run_id: z.string().nullable(),
  state: SkillPatchState,
  /** The secret cleaner changed something in the new passage. */
  cleaned: z.boolean(),
  created_at: z.string(),
  decided_at: z.string().nullable(),
});
export type SkillPatch = z.infer<typeof SkillPatch>;

/** Applying a patch names the revision of the skill the person was looking at, so the diff they saw is the one applied. */
export const ApplyPatchRequest = z.object({ seen_rev: z.number().int().min(1) });
export type ApplyPatchRequest = z.infer<typeof ApplyPatchRequest>;

/** Most patches waiting on one skill; an agent that sends more is told to wait for the person. */
export const SKILL_PENDING_PATCHES = 10;

/** What a model asks for. The run is the one the tool runs in, never something it names. */
export const ProposePatchArgs = z.object({
  skill: z.string().trim().min(1).max(120),
  base_rev: z.number().int().min(1),
  old: z.string().min(1).max(SKILL_LIMITS.passage),
  new: z.string().max(SKILL_LIMITS.passage),
});
export type ProposePatchArgs = z.infer<typeof ProposePatchArgs>;

export const SkillList = z.object({
  skills: z.array(Skill),
  cap: z.number().int(),
});
export type SkillList = z.infer<typeof SkillList>;

export const SkillDetail = z.object({
  skill: Skill,
  /** The skill as a model reads it (before the wrapper). */
  text: z.string(),
  patches: z.array(SkillPatch),
});
export type SkillDetail = z.infer<typeof SkillDetail>;
