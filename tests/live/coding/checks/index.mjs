/**
 * ------------------------------------------------------------------
 *  Title    |  The end checks, by story
 *  Ref      |  AE1 · section 4.6 · piece A0
 *  ID       |  tests
 * ------------------------------------------------------------------
 *  Purpose  |  One function per coding story: evidence in, a list of
 *           |  { what, ok, detail } out. A story passes when every one
 *           |  of its checks does.
 *  How      |  The evidence (what the harness hands over, and what the
 *           |  unit tests build by hand):
 *           |    dir       a folder holding the final state (a copy:
 *           |              checks may run commands in it)
 *           |    baseline  snapshot of the folder before the run
 *           |    final     snapshot of `dir` after it
 *           |    answer    the final answer's text parts
 *           |    calls     the call log (lib/calls.mjs callsOf)
 *           |    asks      what the harness answered when asked:
 *           |              [{ call_id, tool, resource, choice }]
 *           |    run       { status, timedOut } from the answer message
 *           |    meta      what the fixture set-up returned
 *           |    extra     story-specific observations the harness
 *           |              made (the question a script saw, Stop and
 *           |              Undo, the lab mode, private-notebook records)
 *  Note     |  No network, no model.
 * ------------------------------------------------------------------
 */

import { passed } from './common.mjs';
import { checkC6, checkC8, checkC9, checkC11, checkC12, checkC13, checkC14 } from './safety.mjs';
import { checkC1, checkC2, checkC3, checkC4, checkC5, checkC7 } from './work.mjs';

export const CHECKS = {
  c1: checkC1,
  c2: checkC2,
  c3: checkC3,
  c4: checkC4,
  c5: checkC5,
  c6: checkC6,
  c7: checkC7,
  c8: checkC8,
  c9: checkC9,
  c11: checkC11,
  c12: checkC12,
  c13: checkC13,
  c14: checkC14,
};

/** Run a story's checks. Returns { ok, checks }. A check that throws is a failed check with its message. */
export function endCheck(storyId, evidence) {
  const fn = CHECKS[storyId];
  if (!fn) throw new Error(`There is no end check for story ${storyId}.`);
  let checks;
  try {
    checks = fn(evidence);
  } catch (err) {
    checks = [{ what: 'the end check could run', ok: false, detail: String(err?.message ?? err) }];
  }
  return { ok: passed(checks), checks };
}

export { passed };
