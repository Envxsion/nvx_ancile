/**
 * ------------------------------------------------------------------
 *  Title    |  The API of the schedule and memory cards
 *  Ref      |  roadmap DI1, GU1 · docs/fragments/api/di3f-lasting.md · DI3f
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Say, once, what the card for a schedule or a line of
 *           |  memory shows (read from Core) and what a press sends
 *           |  back, so the Cockpit draws what Core worked out and
 *           |  never works out a time, a cost or a conflict itself.
 *  How      |  GET /surfaces/:id/lasting answers a LastingCard: the
 *           |  state (nothing made yet, working, made, taken back,
 *           |  declined, or for memory a line that disagrees with one
 *           |  kept), the next three runs and the likely cost for a
 *           |  schedule, the line, its target and any conflict for
 *           |  memory. The presses are POSTs under /surfaces/:id/.
 *  Note     |  Every text in a card that came from a model is data:
 *           |  the Cockpit draws it as a text node.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';
import { AutomationSafety } from '../safety';
import { MEMORY_LIMITS, MEMORY_SCOPES } from './memory';
import { SCHEDULE_LIMITS, SCHEDULE_WHERE } from './schedule';

/** What the person may change on a schedule card before pressing Create or Try it once. Every field is optional. */
export const ScheduleEdits = z
  .object({
    request: z
      .string()
      .max(SCHEDULE_LIMITS.request * 8)
      .optional(),
    when: z
      .string()
      .max(SCHEDULE_LIMITS.when * 8)
      .optional(),
    title: z
      .string()
      .max(SCHEDULE_LIMITS.title * 8)
      .optional(),
    where: z.enum(SCHEDULE_WHERE).optional(),
    model: z.string().max(SCHEDULE_LIMITS.model).optional(),
    /** SC3b: what the automation is for in the person's words, and their decision to save it anyway, after a harm check. */
    safety: AutomationSafety.optional(),
  })
  .strict();
export type ScheduleEdits = z.infer<typeof ScheduleEdits>;

/** The line, edited before keeping, and where it applies. */
export const MemoryKeepRequest = z
  .object({
    line: z
      .string()
      .max(MEMORY_LIMITS.line * 8)
      .optional(),
    scope: z.enum(MEMORY_SCOPES).optional(),
  })
  .strict();
export type MemoryKeepRequest = z.infer<typeof MemoryKeepRequest>;

/** When a new line disagrees with one already kept: which stays. */
export const MemoryChooseRequest = z.object({ keep: z.enum(['new', 'old']) }).strict();
export type MemoryChooseRequest = z.infer<typeof MemoryChooseRequest>;

export const LastingState = z.enum([
  /** Nothing made yet: the card offers its buttons. */
  'ready',
  /** A press is on its way. */
  'working',
  /** Made (an automation exists, a line is kept). */
  'done',
  /** Memory only: the new line disagrees with one kept; the person chooses which stays. */
  'conflict',
  /** Not now. */
  'declined',
  /** Taken back with Undo. */
  'undone',
  /** The automation it made was removed somewhere else. */
  'removed',
]);
export type LastingState = z.infer<typeof LastingState>;

export const ScheduleCard = z.object({
  kind: z.literal('schedule'),
  state: LastingState,
  title: z.string(),
  request: z.string(),
  when: z.object({
    phrase: z.string(),
    /** The time in words ("Every Monday at 9:00 am"), or null when it cannot be read. */
    words: z.string().nullable(),
    zone: z.string(),
    /** The next three runs (ISO), by the automations' own time rule. Empty when the phrase cannot be read. */
    next: z.array(z.string()).max(3),
    /** One sentence, when the phrase cannot be read or runs too often. */
    problem: z.string().nullable(),
  }),
  cost: z.object({
    /** What one run is likely to cost in US dollars, from the person's own usage; null when there is none to go on. */
    usd: z.number().nullable(),
    /** The answers it is worked out from, and over how many days. */
    answers: z.number().int(),
    days: z.number().int(),
    /** The model the figure is for, or null for every model together. */
    model: z.string().nullable(),
  }),
  /** Where each run is grounded; null when it is not tied to a notebook. */
  notebook: z.object({ id: z.string(), title: z.string().nullable() }).nullable(),
  model: z.string().nullable(),
  /** Set once it is made: what exists now. */
  automation: z
    .object({
      id: z.string(),
      title: z.string(),
      words: z.string().nullable(),
      next: z.string().nullable(),
      href: z.string(),
    })
    .nullable(),
  /** The run that proposed it read outside content: the card says so. */
  outside: z.boolean(),
  private: z.boolean(),
});
export type ScheduleCard = z.infer<typeof ScheduleCard>;

export const MemoryCard = z.object({
  kind: z.literal('memory'),
  state: LastingState,
  /** The line as proposed, or as kept. */
  line: z.string(),
  why: z.string().nullable(),
  /** Where it will go, or went, in words ("every notebook", the notebook's name, "this thread only"). */
  target: z.string(),
  /** The scope the line will be kept at (a private notebook keeps it in the notebook whatever was asked). */
  scope: z.enum(MEMORY_SCOPES),
  /** Why the scope differs from what was proposed, or null. */
  scope_note: z.string().nullable(),
  /** A line already kept that this one disagrees with, when the person has to choose. */
  conflict: z.object({ old: z.string(), new: z.string() }).nullable(),
  /** Once kept: the commit and the file. */
  kept: z.object({ commit: z.string().nullable(), path: z.string() }).nullable(),
  /** Why nothing was kept ("Memory learning is off", "Already kept"), or null. */
  note: z.string().nullable(),
  outside: z.boolean(),
  private: z.boolean(),
});
export type MemoryCard = z.infer<typeof MemoryCard>;

export const LastingCard = z.discriminatedUnion('kind', [ScheduleCard, MemoryCard]);
export type LastingCard = z.infer<typeof LastingCard>;
