/**
 * ------------------------------------------------------------------
 *  Title    |  Authorship trailers
 *  Ref      |  spec RL1 (3.6) · HI1 (who made this change)
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Every git-backed write an agent makes names the run that
 *           |  made it, so History can say "Changed by an agent, run
 *           |  01J..., Sonnet". One writer and one parser, shared by the
 *           |  memory module now and by notes and checkpoints later.
 *  How      |  authorshipTrailers() gives the trailer lines for a commit
 *           |  message. parseAuthorship() reads them back from a commit
 *           |  body; a commit with none returns null, which History
 *           |  shows as "Before authorship was recorded", never guessed.
 *  Note     |  Ids only, never content: a value that is not an id, a
 *           |  principal or a model id is dropped, so a trailer cannot
 *           |  carry a title, a quote or a second line. A trailer is
 *           |  never trusted for permission, only shown.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';

export const TRAILER_RUN = 'Ancile-Run';
export const TRAILER_AUTHOR = 'Ancile-Author';
export const TRAILER_MODEL = 'Ancile-Model';
export const TRAILER_PROPOSED_BY = 'Ancile-Proposed-By';

const RUN_ID = /^[A-Za-z0-9_]{6,64}$/;
const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/@+-]{0,127}$/;
/** The IB1 principals a git write can name. */
const AUTHOR = /^(person|agent:[A-Za-z0-9_-]{1,64}|automation:[A-Za-z0-9_-]{1,64}|service:core)$/;
const PROPOSED_BY = /^agent:[A-Za-z0-9_]{6,64}$/;

export const Authorship = z.object({
  /** The run that made the change; null for a person's own edit. */
  run: z.string().regex(RUN_ID).nullable(),
  /** Who made it: `person`, `agent:<id>`, `automation:<id>` or `service:core`. */
  author: z.string().regex(AUTHOR),
  /** The model that wrote it, when one did and it is known. */
  model: z.string().regex(MODEL_ID).nullable(),
  /** `agent:<run id>` when an agent proposed it and a person accepted it. */
  proposed_by: z.string().regex(PROPOSED_BY).nullable(),
});
export type Authorship = z.infer<typeof Authorship>;

export interface AuthorshipInput {
  run?: string | null | undefined;
  author: string;
  model?: string | null | undefined;
  /** The run id of the agent that proposed it (the `agent:` prefix is added). */
  proposedByRun?: string | null | undefined;
}

/** The trailer lines for a commit message. Anything that is not an id is left out. */
export function authorshipTrailers(a: AuthorshipInput): Record<string, string> {
  const out: Record<string, string> = {};
  if (a.run && RUN_ID.test(a.run)) out[TRAILER_RUN] = a.run;
  if (AUTHOR.test(a.author)) out[TRAILER_AUTHOR] = a.author;
  if (a.model && MODEL_ID.test(a.model)) out[TRAILER_MODEL] = a.model;
  if (a.proposedByRun && RUN_ID.test(a.proposedByRun)) out[TRAILER_PROPOSED_BY] = `agent:${a.proposedByRun}`;
  return out;
}

const line = (body: string, name: string): string | null => {
  // The last one wins, as git's own trailer reading does; a value is one line, trimmed.
  const all = [...body.matchAll(new RegExp(`^${name}: ([^\\r\\n]+?)\\s*$`, 'gm'))];
  return all.length ? (all[all.length - 1]?.[1] ?? null) : null;
};

/**
 * What a commit body says about who made it. Null when it says nothing usable (an older
 * commit): the caller shows "Before authorship was recorded". A value that does not parse
 * is treated as absent, never repaired.
 */
export function parseAuthorship(body: string): Authorship | null {
  const author = line(body, TRAILER_AUTHOR);
  if (!author || !AUTHOR.test(author)) return null;
  const run = line(body, TRAILER_RUN);
  const model = line(body, TRAILER_MODEL);
  const by = line(body, TRAILER_PROPOSED_BY);
  return {
    run: run && RUN_ID.test(run) ? run : null,
    author,
    model: model && MODEL_ID.test(model) ? model : null,
    proposed_by: by && PROPOSED_BY.test(by) ? by : null,
  };
}
