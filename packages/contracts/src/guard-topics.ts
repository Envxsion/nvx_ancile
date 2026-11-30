/**
 * ------------------------------------------------------------------
 *  Title    |  The guard's bus topic
 *  Ref      |  0.2.0 row C2 · guard.ts · bus.ts (IB1a)
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  One topic, `guard.changed`: a level on this computer
 *           |  moved (memory, disk), or the strays list did, or work
 *           |  started waiting or resumed because of one.
 *  How      |  Kept apart from bus.ts, which is in the Cockpit's first
 *           |  download. The screen asks Core for the state itself, so
 *           |  the payload is a reason to ask again: the resource, the
 *           |  level and a count, never a path or a process name.
 *  Note     |  Not an IL1 signal: that list is closed over models,
 *           |  tools and sources.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';
import type { Topic } from './bus';

export const GuardChanged = z.object({
  resource: z.enum(['memory', 'disk', 'strays', 'waiting']),
  /** ok, low, critical, warn, paused or unknown for the resources that have levels; otherwise "changed". */
  level: z.string().max(16),
  count: z.number().int().nonnegative(),
});
export type GuardChanged = z.infer<typeof GuardChanged>;

const guardChanged: Topic<GuardChanged> = {
  name: 'guard.changed',
  kind: 'event',
  v: 1,
  schema: GuardChanged,
  versions: [{ v: 1, schema: GuardChanged, fixtures: [{ resource: 'memory', level: 'low', count: 2 }] }],
  durability: 'durable',
  merge: 'latest',
  content: [],
  publishers: ['core'],
  subscribers: 'open',
  retention_days: 7,
  trust: 'own',
  key: (p) => p.resource,
};

/** C2's topics, registered in bus.ts's TOPICS. */
export const GUARD_TOPICS = { 'guard.changed': guardChanged } as const;
