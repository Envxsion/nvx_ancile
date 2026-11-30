/**
 * ------------------------------------------------------------------
 *  Title    |  A reason worth showing
 *  Ref      |  DESIGN.md §5.3 · CT1 (agents, GPU nodes and repositories)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  An agent that rents a GPU, pushes code or merges a
 *           |  pull request says why. The person reads it in the
 *           |  approval and in the log, so "needed" or "for the
 *           |  task" is not a reason: it asks.
 *  How      |  reasonProblem() is pure: it returns what is wrong with
 *           |  a reason (missing, too short, a stock phrase) or null.
 *           |  It judges the look of the text, not whether it is
 *           |  true; the person still reads it. The text is shown
 *           |  as text and never followed.
 * ------------------------------------------------------------------
 */

/** Stock phrases that say nothing, compared after folding case and punctuation. */
const STOCK =
  /^(needed|it is needed|i need it|i need this|needed for the task|for the task|for the task at hand|for this task|for the job|to do the task|to complete the task|to finish the task|to get the job done|required|it is required|necessary|it is necessary|because|just because|as requested|as asked|requested|the user asked|the user asked for it|the user wants it|user request|per the user|as the user asked|test|testing|just testing|n a|na|none|no reason|reason|why not|to proceed|to continue|to run|to run the task|to help|to assist|asap|please)$/;

export function reasonText(reason: unknown): string {
  return typeof reason === 'string' ? reason.replace(/\s+/g, ' ').trim() : '';
}

/** What is wrong with this reason, in words for the person; null when it will do. */
export function reasonProblem(reason: unknown): string | null {
  const text = reasonText(reason);
  if (!text) return 'It gave no reason';
  const folded = text
    .toLowerCase()
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const words = folded.split(' ').filter(Boolean);
  if (STOCK.test(folded) || folded.length < 12 || words.length < 3)
    return `Its reason ("${text.slice(0, 80)}") does not say what it is for`;
  return null;
}
