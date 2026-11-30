/**
 * ------------------------------------------------------------------
 *  Title    |  The plans' bus topics
 *  Ref      |  roadmap PV2 (PV2a) · plans.ts · bus.ts (IB1a)
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  The two events a plan publishes: its allowance moved
 *           |  (numbers only), and its engine says it is signed out.
 *  How      |  bus.ts spreads PLAN_TOPICS into TOPICS; Core publishes
 *           |  them through IB1b's outbox.
 *  Note     |  Apart from plans.ts, because bus.ts is in the Cockpit's
 *           |  first download.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';
import type { Topic } from './bus';

export const PlanAllowanceChanged = z.object({
  plan: z.string().max(40),
  windows: z
    .array(
      z.object({
        id: z.string().max(60),
        used: z.number().min(0).nullable(),
        resets_at: z.string().nullable(),
        from: z.enum(['vendor_report', 'ancile_count']),
      }),
    )
    .max(8),
});
export type PlanAllowanceChanged = z.infer<typeof PlanAllowanceChanged>;

export const PlanSignedOut = z.object({ plan: z.string().max(40), engine: z.string().max(40) });
export type PlanSignedOut = z.infer<typeof PlanSignedOut>;

function planTopic<P>(name: string, schema: z.ZodType<P>, fixture: P): Topic<P> {
  return {
    name,
    kind: 'event',
    v: 1,
    schema,
    versions: [{ v: 1, schema, fixtures: [fixture] }],
    durability: 'durable',
    merge: 'latest',
    content: [],
    publishers: ['core'],
    subscribers: 'open',
    retention_days: 7,
    trust: 'own',
    key: (p) => (p as { plan: string }).plan,
  };
}

/** PV2's topics, registered in bus.ts's TOPICS. */
export const PLAN_TOPICS = {
  'plan.allowance.changed': planTopic('plan.allowance.changed', PlanAllowanceChanged, {
    plan: 'chatgpt',
    windows: [{ id: 'primary', used: 0.34, resets_at: '2026-11-08T09:00:00.000Z', from: 'vendor_report' }],
  }),
  'plan.signed_out': planTopic('plan.signed_out', PlanSignedOut, { plan: 'kimi', engine: 'kimi' }),
} as const;
