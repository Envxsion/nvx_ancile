/**
 * ------------------------------------------------------------------
 *  Title    |  Plans: queries, actions and words
 *  Ref      |  roadmap PV2 (PV2a) · docs/api.md (Plans) · contracts plans.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What the plan cards read and do: GET /plans, confirming
 *           |  a plan's terms, asking for the verdict list again, and
 *           |  the short words each state shows.
 *  How      |  React Query on GET /plans. Nothing polls at rest: a run
 *           |  that ends, a plan event and a model change read it again
 *           |  (lib/events.ts). Confirming puts Core's answer straight
 *           |  into the cache, and reads the fabric and the engine
 *           |  cards again, since a confirmed plan changes both.
 *  Note     |  Only the plan cards import this (the Models panel's
 *           |  chunk), never the first download.
 * ------------------------------------------------------------------
 */

import type { ConfirmPlanRequest, PlanCard, PlanCardList } from '@nvx/contracts';
import { useQuery } from '@tanstack/react-query';
import { ENGINE_CARD_KEYS } from '../engines/cards';
import { api } from '../lib/api';
import { queryClient } from '../lib/query';
import { reportFailure } from '../ops/common';
import { useUi } from '../state/ui';
import { FABRIC_KEY } from './api';

export const PLANS_KEY = ['plans'] as const;

export function usePlans() {
  const demo = useUi((s) => s.demo);
  return useQuery({
    queryKey: PLANS_KEY,
    queryFn: () => api.get<PlanCardList>('/plans'),
    enabled: !demo,
    staleTime: 15_000,
    retry: false,
  });
}

const settle = (next: PlanCardList) => {
  queryClient.setQueryData(PLANS_KEY, next);
  void queryClient.invalidateQueries({ queryKey: FABRIC_KEY });
  void queryClient.invalidateQueries({ queryKey: ENGINE_CARD_KEYS.cards });
};

/** You read the maker's words (checked on the day the card shows) and connect the plan. */
export async function confirmPlan(card: Pick<PlanCard, 'plan'>): Promise<boolean> {
  try {
    const body: ConfirmPlanRequest = { confirm: true, checked_on: card.plan.checked_on };
    settle(await api.post<PlanCardList>(`/plans/${encodeURIComponent(card.plan.id)}/confirm`, body));
    return true;
  } catch (error) {
    reportFailure(error, 'Connecting the plan');
    return false;
  }
}

/** The card's state word. Status colours carry it, never violet. */
export const PLAN_STATE_WORDS: Record<PlanCard['state'], string> = {
  connecting: 'Not connected',
  needs_tool: 'Needs its tool',
  connected: 'Connected',
  approaching: 'Nearly used',
  exhausted: 'Out',
  waiting: 'Waiting for a report',
  signed_out: 'Signed out',
  not_allowed: 'Not allowed in other apps',
  unclear: 'Off by default',
};

/** Where the card's figures come from, for its hover and its details. */
export function readingWords(card: Pick<PlanCard, 'plan' | 'quotas'>): string {
  if (card.quotas.some((q) => q.from === 'vendor_report'))
    return `From ${card.plan.short}’s own report, through its own tool.`;
  if (card.quotas.some((q) => q.from === 'ancile_count'))
    return `NVX Ancile’s own count of the turns it sent. ${card.plan.short} does not report its plan’s allowance here.`;
  return card.plan.reading === 'vendor_report'
    ? `${card.plan.short} reports its allowance through its own tool; no report has come in yet.`
    : `${card.plan.short} reports no allowance. NVX Ancile counts the turns it sends once the plan is used.`;
}

/** "Interactive use only", "One request at a time": what the plan's terms ask of NVX Ancile. */
export function keepsWords(p: PlanCard['plan']): string[] {
  const out: string[] = [];
  if (p.use === 'interactive')
    out.push('Interactive use only: schedules and automations never use it, and say so.');
  if (p.concurrency === 1) out.push('One request at a time: more turns wait in line instead of failing.');
  else if (p.concurrency) out.push(`${p.concurrency} requests at a time: more wait in line.`);
  return out;
}
