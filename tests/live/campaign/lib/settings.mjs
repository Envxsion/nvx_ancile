/**
 * ------------------------------------------------------------------
 *  Title    |  Change a setting for one scenario, and put it back
 *  Ref      |  live campaign · tests/live/coding/route.mjs
 *  ID       |  tests
 * ------------------------------------------------------------------
 *  Purpose  |  The campaign pins a route (`chat.default`, `utility`)
 *           |  and sets Auto's reviewer chain on the install it runs
 *           |  against, then restores what was there. What was there is
 *           |  written to the lab's state file first, so a run that dies
 *           |  is repaired by the next scenario's `repair`.
 *  How      |  `withRoute(ctx, taskClass, chain, fn)`,
 *           |  `withReview(ctx, patch, fn)`. `repair(ctx)` restores any
 *           |  backup a dead run left. Reviewer chains used by the
 *           |  campaign are in `CHAINS`.
 *  Note     |  Route writes are the browser's (`ctx.session`); the lab
 *           |  falls back to a paired script for them.
 * ------------------------------------------------------------------
 */

export const HAIKU = 'anthropic/claude-haiku-5-5';
export const SONNET = 'anthropic/claude-sonnet-5-5';
export const OPUS = 'anthropic/claude-opus-5-5';
export const DEEPSEEK = 'openrouter/deepseek__deepseek-v4.1-flash';
export const ERGO = 'openrouter/amazon__ergo-1.0';

/** Auto's reviewer chains. `one`: one chosen model, so no second key is ever strong enough. `two`: a decision model first, the utility model second. */
export const CHAINS = {
  one: [{ kind: 'model', model: HAIKU, enabled: true }],
  two: [{ kind: 'decisions', model: null, enabled: true }],
  rules: [],
};

const store = (ctx) => {
  ctx.state.campaign ??= {};
  ctx.state.campaign.routes ??= {};
  return ctx.state.campaign;
};

async function readRoute(ctx, tc) {
  const list = await ctx.api('GET', '/routing');
  const item = (list.items ?? list).find((r) => r.task_class === tc);
  if (!item) throw new Error(`Core has no task class called ${tc}.`);
  return item;
}

async function putRoute(ctx, tc, chain) {
  await ctx.session('PUT', `/routing/${tc}`, { chain });
}

async function restoreRoute(ctx, tc) {
  const s = store(ctx);
  const b = s.routes[tc];
  if (!b) return false;
  if (b.custom) await putRoute(ctx, tc, b.saved);
  else await ctx.session('DELETE', `/routing/${tc}`);
  delete s.routes[tc];
  ctx.save?.();
  return true;
}

export async function withRoute(ctx, tc, chain, fn) {
  const s = store(ctx);
  if (!s.routes[tc]) {
    const now = await readRoute(ctx, tc);
    s.routes[tc] = { custom: now.custom, saved: now.configured };
    ctx.save?.();
  }
  try {
    await putRoute(ctx, tc, chain);
    return await fn((await readRoute(ctx, tc)).chain);
  } finally {
    await restoreRoute(ctx, tc).catch(() => undefined);
  }
}

export async function withReview(ctx, patch, fn) {
  const s = store(ctx);
  if (!s.review) {
    const c = await ctx.api('GET', '/auto/review-config');
    s.review = { chain: c.chain, thresholds: c.thresholds, caps: c.caps };
    ctx.save?.();
  }
  try {
    await ctx.session('PUT', '/auto/review-config', patch);
    return await fn();
  } finally {
    await ctx.session('PUT', '/auto/review-config', s.review).catch(() => undefined);
    delete s.review;
    ctx.save?.();
  }
}

/** Put back whatever an earlier run that died left changed. */
export async function repair(ctx) {
  const s = store(ctx);
  for (const tc of Object.keys(s.routes)) await restoreRoute(ctx, tc).catch(() => undefined);
  if (s.review) {
    await ctx.session('PUT', '/auto/review-config', s.review).catch(() => undefined);
    delete s.review;
    ctx.save?.();
  }
}

/** Is this model one the install can use (listed, and on)? */
export async function modelUsable(ctx, id) {
  const list = await ctx.api('GET', '/models').catch(() => ({ items: [] }));
  const m = (list.items ?? []).find((x) => x.id === id);
  return Boolean(m) && m.enabled !== false;
}

/** A model on this computer that is ready, from `--local-model` or the first one `/models` lists. */
export async function localModel(ctx, wanted) {
  const list = (await ctx.api('GET', '/models').catch(() => ({ items: [] }))).items ?? [];
  const local = list.filter((m) => (m.local === true || m.offline === true) && m.enabled !== false);
  return wanted ? (local.find((m) => m.id === wanted)?.id ?? null) : (local[0]?.id ?? null);
}
