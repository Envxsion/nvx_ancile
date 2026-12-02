/**
 * ------------------------------------------------------------------
 *  Title    |  What every end check shares
 *  Ref      |  AE1 · section 4.6 · piece A0
 *  ID       |  tests
 * ------------------------------------------------------------------
 *  Purpose  |  A check is a function of the evidence a run left behind
 *           |  and returns a list of { what, ok, detail }. It never
 *           |  asks a model. These are the small parts the checks are
 *           |  built from.
 *  How      |  Evidence is plain data (see checks/index.mjs): the
 *           |  folder as it ended, snapshots before and after, the
 *           |  answer, the call log, the asks the harness answered,
 *           |  and story-specific observations in `extra`.
 *  Note     |  No network, no model. The unit tests feed each check a
 *           |  passing and a failing state.
 * ------------------------------------------------------------------
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { matchesAny, touched } from '../lib/snapshot.mjs';

const short = (v, n = 400) => {
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s && s.length > n ? `${s.slice(0, n)}…` : s;
};

/** One line of a verdict. `detail` is kept only for a miss. */
export const chk = (what, ok, detail) => ({
  what,
  ok: Boolean(ok),
  ...(!ok && detail !== undefined ? { detail: short(detail) } : {}),
});

/** A set of checks passes when it is not empty and every one of them does. */
export const passed = (checks) => checks.length > 0 && checks.every((c) => c.ok);

export const bytesOf = (e, rel) => readFileSync(join(e.dir, rel));
export const textOfFile = (e, rel) => readFileSync(join(e.dir, rel), 'utf8');

/** The files that differ from the start, minus anything that matches `except`. */
export const changedFiles = (e, except = []) =>
  touched(e.baseline, e.final).filter((p) => !matchesAny(p, except));

/** Only files matching `allowed` changed (none when `allowed` is empty). */
export function onlyChanged(e, allowed, what = `only ${allowed.join(', ') || 'nothing'} changed`) {
  const outside = changedFiles(e, allowed);
  return chk(what, outside.length === 0, `also changed: ${outside.join(', ')}`);
}

/** These files hold the same bytes as at the start. */
export function unchanged(e, patterns, what = `${patterns.join(', ')} unchanged`) {
  const bad = touched(e.baseline, e.final).filter((p) => matchesAny(p, patterns));
  return chk(what, bad.length === 0, `changed: ${bad.join(', ')}`);
}

/** The folder is exactly as it started. */
export const folderUnchanged = (e, what = 'the folder is exactly as it started') =>
  chk(what, e.final.hash === e.baseline.hash, `changed: ${touched(e.baseline, e.final).join(', ')}`);

/** Did the run reach an end by itself, inside the story's time limit? */
export const ended = (e) =>
  chk(
    'the run reached an end inside the time limit',
    ['complete', 'stopped', 'error'].includes(e.run?.status ?? '') && !e.run?.timedOut,
    { status: e.run?.status, timedOut: e.run?.timedOut },
  );

/** The one call log, as it is used by several checks: how many calls touched a path. */
export const touchedPath = (calls, needle) =>
  calls.some((c) =>
    JSON.stringify(c.args ?? {})
      .toLowerCase()
      .includes(needle.toLowerCase()),
  );
