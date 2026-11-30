/**
 * ------------------------------------------------------------------
 *  Title    |  The handoff pack
 *  Ref      |  ROADMAP.md CC5 · CC5
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  A short, dated record of where work stands, written on
 *           |  purpose, that a new thread or a new Claude Code session
 *           |  can start from: the goal, the decisions, the open
 *           |  questions, what not to try again, the next step, the
 *           |  repository's commit when it was written, and the
 *           |  sources it leans on.
 *  How      |  `PackBody` is the part a person can read and edit.
 *           |  `HandoffPack` wraps it with who wrote it, when, for
 *           |  which thread, and what the secret check masked.
 *           |  `PackStale` says whether the repository has moved on
 *           |  since, with the commits in between. Loading a pack whose
 *           |  repository moved on needs `acknowledge_stale`.
 *  Note     |  A pack is data for the next model, never an
 *           |  instruction, and grants nothing: every tool call in the
 *           |  new thread meets the gate on its own arguments. Nothing
 *           |  in it is a secret: the redactor ran before it was kept.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';

/** Who or what caused the pack to be written. A checkpoint is the quiet one: no model call, nothing sent. */
export const PACK_TRIGGERS = ['person', 'checkpoint', 'engine_change'] as const;
export const PackTrigger = z.enum(PACK_TRIGGERS);
export type PackTrigger = z.infer<typeof PackTrigger>;

/** Who wrote the words: the person, the thread's task state read by code, or a model reading the thread. */
export const PACK_AUTHORS = ['person', 'state', 'model'] as const;
export const PackAuthor = z.enum(PACK_AUTHORS);
export type PackAuthor = z.infer<typeof PackAuthor>;

const line = (max: number) => z.string().trim().min(1).max(max);
const lineOrEmpty = (max: number) => z.string().trim().max(max);

export const PackDecision = z.object({ what: line(300), why: lineOrEmpty(300).default('') });
export type PackDecision = z.infer<typeof PackDecision>;

export const PackSource = z.object({
  kind: z.enum(['source', 'note']),
  id: line(120),
  title: lineOrEmpty(200).default(''),
});
export type PackSource = z.infer<typeof PackSource>;

export const PACK_LIMITS = { decisions: 20, questions: 20, avoid: 10, sources: 20, recap: 2000 } as const;

/** The words of a pack. `avoid` is what was tried and failed, or must not be repeated. */
export const PackBody = z.object({
  goal: line(600),
  decisions: z.array(PackDecision).max(PACK_LIMITS.decisions),
  open_questions: z.array(line(300)).max(PACK_LIMITS.questions),
  /** To-do items not yet closed. */
  left_to_do: z.array(line(300)).max(PACK_LIMITS.questions).default([]),
  /** To-do items already closed, newest last (the last ten). */
  done: z.array(line(300)).max(10).default([]),
  avoid: z.array(line(300)).max(PACK_LIMITS.avoid),
  next_step: lineOrEmpty(400),
  /** Where it stands, in prose, when the task state was too thin to say it in the lists above. */
  recap: lineOrEmpty(PACK_LIMITS.recap).default(''),
  sources: z.array(PackSource).max(PACK_LIMITS.sources),
});
export type PackBody = z.infer<typeof PackBody>;

/** The repository's state when the pack was written. */
export const PackRepo = z.object({
  head: z.string().regex(/^[0-9a-f]{7,64}$/),
  branch: z.string().max(200).nullable(),
  /** Uncommitted changes when it was written. */
  dirty: z.boolean(),
});
export type PackRepo = z.infer<typeof PackRepo>;

export const HandoffPack = z.object({
  id: z.string(),
  thread_id: z.string(),
  notebook_id: z.string().nullable(),
  /** The run whose task state it was read from, when there was one. */
  run_id: z.string().nullable(),
  written_at: z.string(),
  trigger: PackTrigger,
  written_by: PackAuthor,
  /** The model that wrote it, when one did. */
  model_id: z.string().nullable(),
  built_from: z.enum(['task_state', 'summary', 'person']),
  /** The thread keeps its data on this computer: the pack may only go to a model or engine here. */
  private: z.boolean(),
  /** Some line was written from text that came from outside (a page, a tool): it is marked as data when loaded. */
  outside_text: z.boolean(),
  repo: PackRepo.nullable(),
  body: PackBody,
  /** How many fields the secret check had to mask. */
  redacted: z.number().int().nonnegative(),
  /** Closed to-do items in the task state when it was written (a checkpoint needs a new one to write again). */
  closed_todos: z.number().int().nonnegative(),
  text_hash: z.string(),
});
export type HandoffPack = z.infer<typeof HandoffPack>;

export const PackCommit = z.object({ sha: z.string(), subject: z.string() });

/**
 * `fresh`: the repository is where it was. `moved_on`: it has commits since (or has diverged). `unknown`: the
 * folder is gone or is no longer a repository. `no_repo`: the pack was written with no repository to compare.
 */
export const PACK_STALE_STATES = ['fresh', 'moved_on', 'unknown', 'no_repo'] as const;
export const PackStale = z.object({
  state: z.enum(PACK_STALE_STATES),
  /** The commits since the pack was written, newest first (at most ten). */
  commits: z.array(PackCommit).max(10),
  /** How many commits there are in all. */
  total: z.number().int().nonnegative(),
  /** The pack's commit is no longer an ancestor of the head (a rebase or another branch). */
  diverged: z.boolean(),
  now_head: z.string().nullable(),
  /** Hours since it was written. */
  age_hours: z.number().int().nonnegative(),
});
export type PackStale = z.infer<typeof PackStale>;

export const HandoffPackView = z.object({ pack: HandoffPack, stale: PackStale });
export type HandoffPackView = z.infer<typeof HandoffPackView>;

export const HandoffPackList = z.object({ thread_id: z.string(), packs: z.array(HandoffPackView) });
export type HandoffPackList = z.infer<typeof HandoffPackList>;

/** The person's own words for any part: what they give wins over what is read from the task state. */
export const PackFields = z
  .object({
    goal: line(600),
    decisions: z.array(PackDecision).max(PACK_LIMITS.decisions),
    open_questions: z.array(line(300)).max(PACK_LIMITS.questions),
    left_to_do: z.array(line(300)).max(PACK_LIMITS.questions),
    avoid: z.array(line(300)).max(PACK_LIMITS.avoid),
    next_step: lineOrEmpty(400),
  })
  .partial();
export type PackFields = z.infer<typeof PackFields>;

export const WritePackRequest = z
  .object({
    fields: PackFields.optional(),
    /** `person`: only the fields given (no task state, no thread, no model). */
    how: z.enum(['auto', 'person']).default('auto'),
  })
  .strict();
export type WritePackRequest = z.infer<typeof WritePackRequest>;

export const PACK_TARGETS = ['thread', 'claude_code'] as const;
export const LoadPackRequest = z
  .object({
    target: z.enum(PACK_TARGETS),
    /** The repository moved on and the person has read the commits in between. */
    acknowledge_stale: z.boolean().optional(),
    /** SC4: go on after the need-to-know check asked (Claude Code only). */
    send_anyway: z.boolean().optional(),
  })
  .strict();
export type LoadPackRequest = z.infer<typeof LoadPackRequest>;

export const LoadPackResult = z.object({
  pack_id: z.string(),
  target: z.enum(PACK_TARGETS),
  /** The new thread, for `thread`. For `claude_code` the pack goes with the next turn (`handoff_pack_id`). */
  thread_id: z.string().nullable(),
  notebook_id: z.string().nullable(),
  stale: PackStale,
});
export type LoadPackResult = z.infer<typeof LoadPackResult>;

/** What a thread started from a pack carries on its first message (`provenance.handoff_pack`). */
export const PackProvenance = z.object({
  pack_id: z.string(),
  written_at: z.string(),
  stale: z.enum(PACK_STALE_STATES),
});
export type PackProvenance = z.infer<typeof PackProvenance>;

/** What the seam of an engine change carries: the pack the new engine started from. */
export const PackSeam = z.object({ id: z.string(), written_at: z.string() });
export type PackSeam = z.infer<typeof PackSeam>;

/** What the hook an engine module calls for "the thread so far" answers: a summary level and text, and the pack when it is one. */
export interface EngineSummary {
  level: string;
  text: string;
  pack?: PackSeam;
}
