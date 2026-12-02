/**
 * ------------------------------------------------------------------
 *  Title    |  Retries by tier (GR14)
 *  Ref      |  spec R1 · DESIGN.md §5.5a (Resume
 *           |  check) · GR14
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Decide whether a run that lost its worker goes back in
 *           |  the queue by itself or waits for the person, by the
 *           |  tier of its thread.
 *  How      |  The resume check (taskstate/resume.ts) lists what
 *           |  differs and what may have run. Manual: nothing retries
 *           |  by itself; the run waits. Balanced: as before, any line
 *           |  holds it. Auto: it retries by itself when the only lines
 *           |  are steps that may have run and every one of them is
 *           |  safe to repeat or undoable (a file write, a read, a
 *           |  search); anything that spends, sends outside NVX Ancile
 *           |  or deletes, and every line that blocks or reports a
 *           |  change in the world, still holds it for the person.
 *  Note     |  Retrying never skips the gate: the worker decides every
 *           |  step again on its real arguments, and a step's call key
 *           |  (run, tool, arguments, occurrence) keeps an effect that
 *           |  already ran from running twice.
 * ------------------------------------------------------------------
 */

import type { AutonomyTier, ResumeLine } from '@nvx/contracts';

/**
 * Tools whose effect is the same however often it runs, or is put back by Undo: writing or editing a file
 * with given content, reading, listing, searching. Matched on the tool's name as each engine spells it.
 */
const SAFE_TO_REPEAT =
  /^(fs_(read|list|write|edit)|read|write|edit|multi_?edit|glob|grep|ls|list_?dir|read_?file|write_?file|edit_?file|notebook_?read|knowledge_search|memory_read|web_search|web_fetch|search_sources)$/i;

/** Words in a tool's name that mean it spends, sends or deletes: never repeated by itself. */
const NEVER_REPEAT =
  /(delete|remove|rm\b|purge|destroy|terminate|send|post|push|publish|pay|purchase|charge|compute|node|email|mail|slack|message|invite|reply|merge)/i;

export function safeToRepeat(tool: string | null): boolean {
  if (!tool) return false;
  return SAFE_TO_REPEAT.test(tool) && !NEVER_REPEAT.test(tool);
}

/**
 * How many of the check's lines hold a run for the person under this tier. 0: it goes back in the queue by
 * itself. `found` is what the check found when it was asked (the lines count).
 */
export function heldForTier(
  tier: AutonomyTier,
  check: { lines: readonly ResumeLine[]; may_have_run: readonly { step: number; tool: string | null }[] },
): number {
  if (tier === 'manual') return Math.max(1, check.lines.length);
  if (tier === 'balanced') return check.lines.length;
  const repeatable = check.may_have_run.every((s) => safeToRepeat(s.tool));
  // AZ1: a step that would ask or be refused again needs nobody in Auto: the gate settles it again on the same
  // arguments (a decline, or a decision), so those lines no longer hold the run.
  return check.lines.filter(
    (l) =>
      !(repeatable && l.code === 'may_have_run' && l.severity === 'asks') &&
      l.code !== 'step_asks' &&
      l.code !== 'step_denied',
  ).length;
}
