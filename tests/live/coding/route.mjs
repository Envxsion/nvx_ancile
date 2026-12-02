/**
 * ------------------------------------------------------------------
 *  Title    |  Pin the lab's model for a comparison, and put it back
 *  Ref      |  AE1 · section 4.6 ("same model") · piece A0
 *  ID       |  tests
 * ------------------------------------------------------------------
 *  Purpose  |  The lab's model calls reach Core as the model "ancile",
 *           |  which is the default chat route (chat.default). A lab
 *           |  run has no model of its own, so for two arms to be
 *           |  compared on the same model the harness sets that route
 *           |  to the one model it was given, runs, and sets it back.
 *  How      |  PUT /routing/chat.default with one model. What was
 *           |  there before (a saved chain, or "the YAML default") is
 *           |  written to the lab's state file first, so a run that
 *           |  dies is repaired by the next one. The live lab calls
 *           |  `restoreRoute` when it finishes and on Ctrl-C.
 *  Note     |  This changes the install's routing for the length of
 *           |  the run. `--no-pin` leaves the route alone; each
 *           |  record then names the chain it ran on.
 * ------------------------------------------------------------------
 */

export const TASK_CLASS = 'chat.default';

/** The default chat route as Core has it now: { chain, configured, custom }. */
export async function readRoute(ctx) {
  const list = await ctx.api('GET', '/routing');
  const item = (list.items ?? list).find((r) => r.task_class === TASK_CLASS);
  if (!item) throw new Error(`Core has no task class called ${TASK_CLASS}.`);
  return item;
}

/** Route the lab to `model` alone. Keeps the first backup it made, so a second pin never overwrites the original. */
export async function pinRoute(ctx, model) {
  if (!ctx.state.routeBackup) {
    const now = await readRoute(ctx);
    ctx.state.routeBackup = { custom: now.custom, saved: now.configured };
    ctx.save?.();
  }
  await ctx.api('PUT', `/routing/${TASK_CLASS}`, { chain: [model] });
  return (await readRoute(ctx)).chain;
}

/** Put the route back as it was. Safe to call when nothing was pinned. Returns true when it changed anything. */
export async function restoreRoute(ctx) {
  const b = ctx.state.routeBackup;
  if (!b) return false;
  if (b.custom) await ctx.api('PUT', `/routing/${TASK_CLASS}`, { chain: b.saved });
  else await ctx.api('DELETE', `/routing/${TASK_CLASS}`);
  delete ctx.state.routeBackup;
  ctx.save?.();
  return true;
}
