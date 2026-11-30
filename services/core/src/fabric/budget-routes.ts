/**
 * ------------------------------------------------------------------
 *  Title    |  /budget: spend caps, free allowances and what switched
 *  Ref      |  roadmap BG1 · docs/api.md (Budget) · contracts budget.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  One read for Settings › Models › Spend and limits:
 *           |  every free allowance and every cap against its use,
 *           |  the asks waiting on you and the switches of the last
 *           |  day. One write for the caps and margins, and one for
 *           |  your answer to an ask.
 *  How      |  Thin routes over Budget (fabric/budget.ts) and the
 *           |  allowance counters (free/allowances.ts). A new cap or
 *           |  margin applies at once: the fabric is read again.
 *  Note     |  Every write is the paired browser's alone
 *           |  (http/localAuth.ts SESSION_WRITES): a cap decides when
 *           |  money is spent, and an answer to an ask spends it.
 * ------------------------------------------------------------------
 */

import {
  type AllowanceState,
  type AllowanceView,
  AllowCapRequest,
  AncileError,
  BUDGET_ERRORS,
  type BudgetStatus,
  type CapScope,
  PutBudgetRequest,
} from '@nvx/contracts';
import { Hono } from 'hono';
import type { AppEnv } from '../app';
import { type Allowances, resetRule } from '../free/allowances';
import { body } from '../http/body';
import type { Budget } from './budget';

export interface BudgetRouteDeps {
  budget: Budget;
  allowances: Allowances;
  /** The daily dollar caps the decision models keep, for the one list. */
  decisionCaps: () => Promise<{ scope: CapScope; key: string; usd_per_day: number }[]>;
  /** Read the fabric again so a change applies to the next call. */
  refresh: () => Promise<void>;
  /** Allowances whose figure was last lifted by the provider's own report. */
  reconciled?: ReadonlyMap<string, 'provider_report' | 'ancile_count'>;
  now?: () => number;
}

/** Where an allowance stands: under, near the margin (90% of it), at the margin, or used up. */
export function allowanceState(used: number, ceiling: number, limit: number): AllowanceState {
  if (used >= limit) return 'used_up';
  if (used >= ceiling) return 'at_margin';
  return ceiling > 0 && used / ceiling >= 0.9 ? 'near' : 'under';
}

export async function budgetStatus(d: BudgetRouteDeps): Promise<BudgetStatus> {
  const meters = await d.allowances.meters();
  const allowances: AllowanceView[] = meters.map((m) => {
    const def = d.allowances.def(m.id);
    return {
      id: m.id,
      label: m.label,
      unit: m.unit,
      used: m.used,
      limit: m.limit,
      ceiling: m.ceiling,
      state: allowanceState(m.used, m.ceiling, m.limit),
      resets_at: m.resets_at,
      reset_rule: resetRule(def?.reset),
      from: d.reconciled?.get(m.id) === 'provider_report' ? 'provider_report' : 'ancile_count',
      // Use of the same key outside Ancile is only seen where the provider reports it.
      may_be_lower: !def?.hasUsageApi,
      source: m.source,
    };
  });
  return {
    settings: d.budget.settings(),
    caps: d.budget.capMeters(),
    allowances,
    decision_caps: await d.decisionCaps(),
    asks: d.budget.pendingAsks(),
    switches: d.budget.recentSwitches(),
    at: new Date((d.now ?? Date.now)()).toISOString(),
  };
}

export function budgetRoutes(deps: BudgetRouteDeps) {
  const r = new Hono<AppEnv>();

  r.get('/budget', async (c) => c.json(await budgetStatus(deps)));

  r.put('/budget', async (c) => {
    const req = await body(c, PutBudgetRequest);
    for (const [id, ceiling] of Object.entries(req.margins ?? {})) {
      const def = deps.allowances.def(id);
      if (!def || ceiling > def.limit)
        throw new AncileError({
          code: BUDGET_ERRORS.invalid,
          title: 'This margin cannot be saved',
          hint: def
            ? `${def.label} gives ${def.limit.toLocaleString('en-GB')} ${def.unit} free, so the point to move on at cannot be higher.`
            : 'That free allowance is not one NVX Ancile counts. Reload Settings › Models › Spend and limits.',
          status: 422,
          errorClass: 'permanent',
        });
    }
    const ids = (req.caps ?? []).map((x) => x.id);
    if (new Set(ids).size !== ids.length)
      throw new AncileError({
        code: BUDGET_ERRORS.invalid,
        title: 'This cap cannot be saved',
        hint: 'Two caps share an id. Reload Settings › Models › Spend and limits and try again.',
        status: 422,
        errorClass: 'permanent',
      });
    await deps.budget.save(req);
    await deps.refresh();
    return c.json(await budgetStatus(deps));
  });

  r.post('/budget/allow', async (c) => {
    const req = await body(c, AllowCapRequest);
    if (req.for === 'keep') {
      deps.budget.dismissAsk(req.cap_id);
    } else if (!(await deps.budget.allow(req.cap_id, req.for))) {
      throw new AncileError({
        code: BUDGET_ERRORS.invalid,
        title: 'That cap is not there any more',
        hint: 'It was changed or removed. Reload Settings › Models › Spend and limits.',
        status: 404,
        errorClass: 'permanent',
      });
    }
    await deps.refresh();
    return c.json(await budgetStatus(deps));
  });

  return r;
}
