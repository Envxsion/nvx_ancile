/**
 * ------------------------------------------------------------------
 *  Title    |  Test support: the views as the registry defines them
 *  Ref      |  K4 · DI3c · spec DI3 §3.3
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  The ids, params and phrases of the views DI3b registers
 *           |  (packages/contracts/src/surface-views.ts there), copied as
 *           |  they stand on 24 Nov, and the two computer views this
 *           |  build adds, so the matcher is tested against what the real
 *           |  registry will hold. When a view's params change there,
 *           |  change them here and in keystone/viewPhrases.ts.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';
import type { ViewDefLike } from '../../src/keystone/viewPhrases';

const days = (max: number, def = 7) => z.number().int().min(1).max(max).default(def);
const p = <T extends z.ZodType>(s: T) =>
  ({
    safeParse: (raw: unknown) => {
      const r = s.safeParse(raw);
      return r.success
        ? { success: true as const, data: r.data as Record<string, unknown> }
        : { success: false as const };
    },
  }) as ViewDefLike['params'];

export const FAKE_DEFS: readonly ViewDefLike[] = [
  {
    id: 'usage.spend',
    title: 'Spend and tokens from the usage ledger',
    kinds: ['chart'],
    params: p(
      z
        .object({
          by: z.enum(['model', 'day', 'engine']).default('model'),
          days: days(90),
          measure: z.enum(['cost', 'tokens']).default('cost'),
        })
        .strict(),
    ),
    phrases: [
      'what did this cost',
      'what have i spent',
      'how much have i spent',
      'spend by model',
      'cost by model',
      'usage this week',
      'usage this month',
      'token usage',
      'spend this week',
      'spend this month',
    ],
  },
  {
    id: 'usage.figures',
    title: 'This period against the one before',
    kinds: ['figures'],
    params: p(z.object({ days: days(30) }).strict()),
    phrases: [
      'this week against last',
      'this week compared with last',
      'spend this week against last week',
      'how does this week compare',
    ],
  },
  {
    id: 'runs.recent',
    title: 'Recent runs from the run ledger',
    kinds: ['table'],
    params: p(
      z
        .object({ days: days(90), failed: z.boolean().default(false), kind: z.string().max(24).optional() })
        .strict(),
    ),
    phrases: [
      'recent runs',
      'what ran',
      'what happened while i was away',
      'which runs failed',
      'failed runs',
      'runs that failed',
      'last runs',
    ],
  },
  {
    id: 'runs.timeline',
    title: 'What one run did, step by step',
    kinds: ['timeline'],
    params: p(z.object({ run: z.string().max(80).default('latest') }).strict()),
    phrases: [
      'what did the last run do',
      'timeline of the last run',
      'show the last run',
      'what happened in that run',
      'steps of the last run',
    ],
  },
  {
    id: 'usage.rhythm',
    title: 'When NVX Ancile is used, by weekday and hour',
    kinds: ['chart'],
    params: p(
      z
        .object({
          days: z.number().int().min(7).max(90).default(28),
          measure: z.enum(['answers', 'cost', 'tokens']).default('answers'),
        })
        .strict(),
    ),
    phrases: [
      'when do i use it most',
      'when am i busiest',
      'busiest hour',
      'usage by hour',
      'usage by weekday',
      'heatmap of usage',
      'when do i work',
    ],
  },
  {
    id: 'cache.savings',
    title: 'Whether prompt caching is working',
    kinds: ['figures'],
    params: p(z.object({ days: days(30) }).strict()),
    phrases: ['is caching working', 'cache savings', 'how much has caching saved', 'cache hit rate'],
  },
  {
    id: 'computer.resources',
    title: 'What this computer has and NVX Ancile uses',
    kinds: ['figures'],
    params: p(z.object({}).strict()),
    phrases: ['what is using the disk', 'how much memory is free'],
  },
  {
    id: 'computer.fit',
    title: 'Which models fit this computer',
    kinds: ['table'],
    params: p(z.object({}).strict()),
    phrases: ['will this model fit', 'which models fit'],
  },
];
