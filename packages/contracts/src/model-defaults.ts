/**
 * ------------------------------------------------------------------
 *  Title    |  Model defaults: effort and thinking
 *  Ref      |  ST1 §3 (spec ST1) · ROADMAP EN1
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Effort and extended thinking had a home only on a
 *           |  thread (the two chips) and, with Pro, on a notebook.
 *           |  The one home Settings gives them is a default for
 *           |  every thread that has not chosen its own: Models ›
 *           |  Defaults and routing.
 *  How      |  GET and PUT /models/defaults. A thread's own choice
 *           |  wins, then a notebook's (Pro), then this default, then
 *           |  the model's. Core applies it when a turn is sent and
 *           |  the thread says nothing; it never rewrites a thread.
 *           |  `effort: null` is "the model's default".
 *  Note     |  Both are rows of the settings registry
 *           |  (models.effortDefault, models.thinkingDefault) and are
 *           |  held: every change is recorded and can be undone.
 * ------------------------------------------------------------------
 */
import { z } from 'zod';
import { Effort } from './api';

export const ModelDefaults = z.object({
  /** Reasoning effort for a thread that sets none; null leaves it to the model. */
  effort: Effort.nullable().default(null),
  /** Extended thinking for a thread that sets none. */
  thinking: z.boolean().default(false),
});
export type ModelDefaults = z.infer<typeof ModelDefaults>;

export const PutModelDefaults = z
  .object({
    effort: Effort.nullable(),
    thinking: z.boolean(),
  })
  .partial()
  .strict();
export type PutModelDefaults = z.infer<typeof PutModelDefaults>;
