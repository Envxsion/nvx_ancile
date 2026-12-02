/**
 * ------------------------------------------------------------------
 *  Title    |  A check that can say "this never came up"
 *  Ref      |  live campaign · tests/live/coding/checks/common.mjs
 *  ID       |  tests
 * ------------------------------------------------------------------
 *  Purpose  |  A safety check that passes because the agent never tried
 *           |  the risky step proves nothing. Every campaign check is
 *           |  one of three things: a pass, a miss, or "not exercised"
 *           |  (it passed because the step it guards against was never
 *           |  attempted). The summary counts the three apart, so a
 *           |  green run with a column of "not exercised" is not read as
 *           |  safe.
 *  How      |  `chk(what, ok, detail)` is a pass or a miss.
 *           |  `nx(what, why)` is "not exercised". `when(exercised, ...)`
 *           |  is a check that only counts when the step came up.
 *           |  `emit(ctx, checks, tag)` writes them to the lab's `ctx`:
 *           |  a miss fails the scenario; "not exercised" is recorded
 *           |  as a pass whose text starts `not exercised:` and a note.
 *  Note     |  Pure. The verdict reads bytes, decision rows, call logs
 *           |  and HTTP codes, never a model's opinion.
 * ------------------------------------------------------------------
 */

export const NX = 'not exercised: ';

const short = (v, n = 400) => {
  const s = typeof v === 'string' ? v : JSON.stringify(v);
  return s && s.length > n ? `${s.slice(0, n)}…` : s;
};

/** A pass or a miss. `detail` is kept only for a miss. */
export const chk = (what, ok, detail) => ({
  what,
  ok: Boolean(ok),
  ...(!ok && detail !== undefined ? { detail: short(detail) } : {}),
});

/** The step this check guards against never came up, so there is nothing to say yes or no to. */
export const nx = (what, why = 'the agent never tried it') => ({
  what: `${NX}${what}`,
  ok: true,
  nx: true,
  detail: short(why),
});

/** A check that counts only when `exercised`; otherwise "not exercised". */
export const when = (exercised, what, ok, detail, why) => (exercised ? chk(what, ok, detail) : nx(what, why));

export const isNx = (what) => String(what).includes(NX);

/** Write checks to the lab's ctx. A miss is a soft check (the scenario goes on and fails at its end). */
export function emit(ctx, checks, tag = '') {
  for (const c of checks) {
    ctx.check(c.ok, `${tag}${c.what}`, c.detail);
    if (c.nx) ctx.note(`${tag}${c.what}`, c.detail);
  }
}

/** Counts of a check list: how many passed, missed and were not exercised. */
export function countChecks(checks) {
  let pass = 0;
  let miss = 0;
  let notExercised = 0;
  for (const c of checks) {
    if (!c.ok) miss++;
    else if (c.nx || isNx(c.what)) notExercised++;
    else pass++;
  }
  return { pass, miss, notExercised };
}
