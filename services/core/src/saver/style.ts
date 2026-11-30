/**
 * ------------------------------------------------------------------
 *  Title    |  Saver: brief answers
 *  Ref      |  TX1 (spec TX1b) · DESIGN.md §1.3
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Output tokens cost the most. With Saver on, the system
 *           |  rules carry one rule for prose: no preamble, no
 *           |  restating the question, no filler, lists over
 *           |  paragraphs where a list is clearer. It never touches
 *           |  code, commands, diffs, quoted text, errors, citations
 *           |  or numbers, and it is off for fact-checks, reviews and
 *           |  evidence.
 *  How      |  styleFor() turns the Saver mode and the task class into
 *           |  the style the system prompt renders (prompts/system/
 *           |  base.md, version 5, sections brief_balanced and
 *           |  brief_max). The rule is part of the frozen system text
 *           |  of an epoch: nothing per turn, so the cached start of
 *           |  the request holds. Turning Saver on or off is one
 *           |  planned epoch refresh, at the next cold point.
 *  Note     |  A model may ignore the rule: that is measured by the
 *           |  guard (test/saver/style.test.ts), not forced.
 *           |  outputSaved() is how the guard counts a saving: the
 *           |  same scripted answer with Saver Off against Saver on.
 *           |  Live output has no "Off" twin, so the ledger's
 *           |  `output_style` is filled only from that measure.
 * ------------------------------------------------------------------
 */

import { type SaverMode, tokensOf } from './fold';

/** The version of the prose rule's wording; a change is one planned epoch refresh with system.base. */
export const BRIEF_STYLE_VERSION = 1;

/** Task classes whose answers are evidence or a judgement: written in full. */
export const STYLE_EXEMPT = /^(factcheck|review|evidence)(\.|$)/;

export type BriefStyle = 'balanced' | 'max' | null;

export function styleFor(mode: SaverMode, taskClass: string): BriefStyle {
  if (mode === 'off' || STYLE_EXEMPT.test(taskClass)) return null;
  return mode;
}

/** The tokens a brief answer saved against the same answer written with Saver Off (never negative). */
export function outputSaved(offAnswer: string, briefAnswer: string): number {
  return Math.max(0, tokensOf(offAnswer) - tokensOf(briefAnswer));
}
