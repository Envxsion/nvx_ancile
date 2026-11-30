/**
 * ------------------------------------------------------------------
 *  Title    |  Plans: the cards, confirming terms, the verdict check
 *  Ref      |  roadmap PV2 (PV2a) · docs/api.md (Plans)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  GET /plans: every plan's card. POST /plans/:id/confirm:
 *           |  you read the maker's words (checked on the day the card
 *           |  showed) and connect the plan. POST /plans/verdicts/check:
 *           |  ask nvx.sh for a newer signed list now.
 *  How      |  Confirming is the paired browser's alone (SESSION_WRITES
 *           |  in http/localAuth.ts), like a payment order. A plan whose
 *           |  engine asks for a one-time confirmation of an unclear
 *           |  verdict takes it with the same press, so you confirm
 *           |  once. The fabric is read again at once.
 *  Note     |  No key, token or account is read or returned.
 * ------------------------------------------------------------------
 */

import { AncileError, ConfirmPlanRequest, type EngineCard, type PlanCardList } from '@nvx/contracts';
import { Hono } from 'hono';
import type { AppEnv } from '../app';
import { body } from '../http/body';
import type { Fabric } from './fabric';
import { buildPlanCards } from './plan-cards';
import type { PlanBook } from './verdicts';

const PLAN_ID = /^[a-z][a-z0-9_-]{1,39}$/;

export interface PlanRouteDeps {
  book: PlanBook;
  fabric: Fabric;
  /** The engines' cards, with NVX Ancile's own count of their turns. */
  engines: () => Promise<EngineCard[]>;
  /** The engine's own one-time confirmation of an unclear verdict (EH1's registry), taken with the plan's. */
  acceptEngineTerms?: (engineId: string) => Promise<void>;
  /**
   * EH1c: ask the makers' own tools for their plans' allowance (native/reporters.ts, at most once per cadence). The
   * cards do not wait: a new figure reaches them through plan.allowance.changed.
   */
  refreshReports?: () => Promise<void>;
  /** EH1c: why a plan shows NVX Ancile's count although its maker reports one (its reply could not be read). */
  reportNote?: (planId: string) => string | null;
  now?: () => number;
}

export async function planCards(deps: PlanRouteDeps): Promise<PlanCardList> {
  void deps.refreshReports?.().catch(() => undefined);
  const snap = await deps.fabric.snapshot();
  const engines = await deps.engines().catch(() => [] as EngineCard[]);
  return {
    items: buildPlanCards({
      plans: deps.book.plans(),
      confirmed: (id) => deps.book.confirmed(id),
      sources: snap.sources,
      engines,
      queues: snap.queues,
      now: (deps.now ?? Date.now)(),
      time: (iso) => deps.fabric.timeOf(iso),
      ...(deps.reportNote && { reportNote: deps.reportNote }),
    }),
    verdicts: deps.book.status(),
  };
}

export function planRoutes(deps: PlanRouteDeps) {
  const r = new Hono<AppEnv>();

  r.get('/plans', async (c) => c.json(await planCards(deps)));

  r.post('/plans/:id/confirm', async (c) => {
    const id = c.req.param('id');
    if (!PLAN_ID.test(id))
      throw new AncileError({
        code: 'request.not_found',
        title: 'That plan is not one NVX Ancile knows',
        hint: 'Reload Settings › Models › Accounts and plans.',
        status: 404,
        errorClass: 'permanent',
      });
    const req = await body(c, ConfirmPlanRequest);
    await deps.book.confirm(id, req.checked_on);
    const plan = deps.book.entry(id);
    // An engine that asks once about an unclear verdict takes this confirmation as its own, and Use anyway
    // on an off-by-default plan (a Google sign-in) is the engine's Use anyway too: one press, said once.
    const engines = await deps.engines().catch(() => [] as EngineCard[]);
    for (const e of engines) {
      if (!plan?.through.includes(e.id) || !deps.acceptEngineTerms) continue;
      if (e.state === 'needs_confirmation' || (plan.verdict === 'unclear_off' && e.state === 'against_terms'))
        await deps.acceptEngineTerms(e.id);
    }
    await deps.fabric.refresh(true);
    return c.json(await planCards(deps));
  });

  r.post('/plans/verdicts/check', async (c) => {
    await deps.book.check(c.req.raw.signal);
    await deps.fabric.refresh(true);
    return c.json(await planCards(deps));
  });

  return r;
}
