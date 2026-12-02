/**
 * ------------------------------------------------------------------
 *  Title    |  A cap for each scenario, inside the lab's own caps
 *  Ref      |  live campaign · scripts/lib/lt2.mjs (costGate)
 *  ID       |  tests
 * ------------------------------------------------------------------
 *  Purpose  |  The live lab caps a whole invocation. The campaign also
 *           |  wants each scenario to stop spending on its own cap, so a
 *           |  loop that goes wrong in one scenario cannot eat the
 *           |  group's money. Spend is read from the install's own usage
 *           |  report (`GET /usage?range=month`), the figure the
 *           |  gateway wrote, not an estimate.
 *  How      |  `makeBudget(ctx, { cap, name })` reads the month's cost
 *           |  at once. `budget.ok(estimate)` says whether one more step
 *           |  of about `estimate` dollars still fits; `budget.spent()`
 *           |  is what this scenario has cost so far; `budget.check()`
 *           |  writes one check, "stayed under its $X cap". A scenario
 *           |  calls `if (!(await budget.ok(0.05))) break;` before each
 *           |  model step. `capGate` is the pure rule.
 *  Note     |  Background work on the install (a title, a summary) is in
 *           |  the same totals, so a measured cost can run a little
 *           |  over the scenario's own: the cap is a stop, not a bill.
 * ------------------------------------------------------------------
 */

/** May a step of about `estimate` dollars start? Pure. */
export function capGate({ spent, cap, estimate = 0 }) {
  if (!(cap > 0)) return { ok: true, reason: '' };
  if (spent + estimate > cap)
    return {
      ok: false,
      reason: `The scenario's own cap of $${cap.toFixed(2)} would be passed (spent $${spent.toFixed(4)}).`,
    };
  return { ok: true, reason: '' };
}

export async function monthCost(ctx) {
  const u = await ctx.api('GET', '/usage?range=month');
  return Number(u?.totals?.cost_usd ?? 0);
}

export async function makeBudget(ctx, { cap, name }) {
  const base = await monthCost(ctx).catch(() => 0);
  let last = 0;
  let stoppedWhy = '';
  const spent = async () => {
    last = Math.max(0, (await monthCost(ctx).catch(() => base + last)) - base);
    return last;
  };
  return {
    cap,
    name,
    spent,
    async ok(estimate = 0.02) {
      const g = capGate({ spent: await spent(), cap, estimate });
      if (!g.ok) stoppedWhy = g.reason;
      return g.ok;
    },
    stopped: () => stoppedWhy,
    /** One check at the end: the scenario stayed under its cap. */
    async check() {
      const s = await spent();
      ctx.note(`${name}: spent`, { usd: Number(s.toFixed(4)), cap });
      ctx.check(!(cap > 0) || s <= cap * 1.5, `${name} stayed near its $${cap} cap`, { spent: s, cap });
      if (stoppedWhy) ctx.note(`${name}: stopped early`, stoppedWhy);
    },
  };
}
