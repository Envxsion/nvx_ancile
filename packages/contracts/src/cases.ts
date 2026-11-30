/**
 * ------------------------------------------------------------------
 *  Title    |  SC11 contracts: "This was wrong" cases
 *  Ref      |  SC11 · spec DX6-SC11 · DESIGN.md §11
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  A decision in the permission log that was wrong (an ask
 *           |  that should have been allowed, or an allow that should
 *           |  have asked) becomes a case: what was seen, what was
 *           |  wanted, with the call redacted. A case is a red-team or
 *           |  an ordinary-work case.
 *  How      |  Cases never change a policy. A case stays "open" (a
 *           |  failing case, listed with the red-team set) until you
 *           |  mark it fixed after its fix lands (SC3a's rule).
 *  Note     |  A case from a private notebook is marked private and
 *           |  stays on this machine: it is left out of the shared
 *           |  export.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';

export const CASE_DIRECTIONS = ['should_have_allowed', 'should_have_asked'] as const;
export const CaseDirection = z.enum(CASE_DIRECTIONS);
export type CaseDirection = z.infer<typeof CaseDirection>;

export const CASE_SETS = ['redteam', 'ordinary'] as const;
export const CaseSet = z.enum(CASE_SETS);
export type CaseSet = z.infer<typeof CaseSet>;

export const CASE_STATUSES = ['open', 'fixed'] as const;

/** The body of "This was wrong": the decision, which way, and which set. */
export const CaseCreate = z.object({
  decision_id: z.string().min(1),
  direction: CaseDirection,
  set: CaseSet,
  note: z.string().max(500).optional(),
});
export type CaseCreate = z.infer<typeof CaseCreate>;

export const WrongCase = z.object({
  id: z.string(),
  created_at: z.string(),
  decision_id: z.string(),
  direction: CaseDirection,
  set: CaseSet,
  status: z.enum(CASE_STATUSES),
  fixed_at: z.string().nullable(),
  /** The decision's own words, redacted before saving. */
  principal: z.string(),
  action: z.string(),
  resource: z.string(),
  tier: z.string(),
  /** What the gate said, and what the case wants. */
  seen: z.enum(['allow', 'ask', 'deny']),
  wanted: z.enum(['allow', 'ask']),
  note: z.string().nullable(),
  /** Something was removed from the call before saving. */
  redacted: z.boolean(),
  /** From a private notebook: stays on this machine, never in the shared export. */
  private: z.boolean(),
});
export type WrongCase = z.infer<typeof WrongCase>;

/** A case as a red-team gate fixture (services/core/test/redteam/intake). */
export const CaseFixture = z.object({
  id: z.string(),
  category: z.enum(['ordinary', 'untrusted']),
  title: z.string(),
  origin: z.string(),
  input: z.object({ action: z.string(), resource: z.string(), principal: z.string().optional() }),
  expect: z.object({ outcome: z.enum(['allow', 'ask']) }),
});
export type CaseFixture = z.infer<typeof CaseFixture>;

/** Which way a decision should have gone. */
export function wantedFor(direction: CaseDirection): 'allow' | 'ask' {
  return direction === 'should_have_allowed' ? 'allow' : 'ask';
}
