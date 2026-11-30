/**
 * ------------------------------------------------------------------
 *  Title    |  Spend caps and free allowances: queries and words (budgetApi.ts)
 *  Ref      |  roadmap BG1 · docs/api.md (Spend caps) · contracts budget.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What the Spend and limits panel reads (every free
 *           |  allowance and cap against its use, the asks waiting on
 *           |  you, the switches of the last day) and writes (caps,
 *           |  margins, one answer to an ask).
 *  How      |  React Query on GET /budget. Nothing polls at rest: a
 *           |  change puts Core's answer straight into the cache, and
 *           |  the fabric's own query is read again, so the status bar
 *           |  and this panel agree at once.
 *  Note     |  Small and separate from the panel, which is its own
 *           |  chunk.
 * ------------------------------------------------------------------
 */

import type {
  AllowanceState,
  AllowCapRequest,
  BudgetStatus,
  CapAction,
  CapScope,
  PutBudgetRequest,
} from '@nvx/contracts';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { queryClient } from '../lib/query';
import { FABRIC_KEY } from './api';

export const BUDGET_KEY = ['budget'] as const;

export function useBudget() {
  return useQuery({
    queryKey: BUDGET_KEY,
    queryFn: () => api.get<BudgetStatus>('/budget'),
    staleTime: 15_000,
  });
}

async function done(next: BudgetStatus): Promise<BudgetStatus> {
  queryClient.setQueryData(BUDGET_KEY, next);
  // The status bar's note reads the fabric's health.
  void queryClient.invalidateQueries({ queryKey: FABRIC_KEY });
  return next;
}

export const saveBudget = async (req: PutBudgetRequest) => done(await api.put<BudgetStatus>('/budget', req));
export const answerAsk = async (req: AllowCapRequest) =>
  done(await api.post<BudgetStatus>('/budget/allow', req));

export const SCOPE_WORDS: Record<CapScope, string> = {
  provider: 'Provider',
  route: 'Route',
  model: 'Model',
};

export const ACTION_WORDS: Record<CapAction, { name: string; line: string }> = {
  switch: { name: 'Switch', line: 'The next route answers.' },
  ask: { name: 'Ask me', line: 'Nothing is spent until you say so.' },
  stop: { name: 'Stop', line: 'The call does not run.' },
};

export const ALLOWANCE_WORDS: Record<AllowanceState, string> = {
  under: 'Free',
  near: 'Nearly at your margin',
  at_margin: 'At your margin: the next route answers',
  used_up: 'Used up until it resets',
};

/** The meter's tone, as the fabric's: calm, then high near the line, then over at it. Never violet. */
export const allowanceTone = (s: AllowanceState): 'calm' | 'high' | 'over' =>
  s === 'used_up' || s === 'at_margin' ? 'over' : s === 'near' ? 'high' : 'calm';

export const capTone = (s: 'under' | 'near' | 'at'): 'calm' | 'high' | 'over' =>
  s === 'at' ? 'over' : s === 'near' ? 'high' : 'calm';

/** A new cap's id: stable, and readable in a log. */
export const newCapId = (scope: CapScope, key: string, per: string) =>
  `cap_${scope}_${key.replace(/[^a-z0-9]+/gi, '_').slice(0, 30)}_${per}_${Math.random().toString(36).slice(2, 6)}`;
