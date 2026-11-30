/**
 * ------------------------------------------------------------------
 *  Title    |  The agents board's bus topic
 *  Ref      |  roadmap AB1b · fleet.ts · bus.ts (IB1a)
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  One topic, `fleet.session.changed`: an engine session
 *           |  (Claude Code, or an engine over ACP) is now open and
 *           |  waiting for the person's next message, or has closed.
 *  How      |  Kept apart from bus.ts, which is in the Cockpit's first
 *           |  download. The board asks Core for itself (GET
 *           |  /fleet/board), so the payload is only a reason to ask
 *           |  again: the thread and whether a session is open. A turn
 *           |  starting is already said by `run.ledger.changed`.
 *  Note     |  Ids and a flag only: no title, notebook, engine name or
 *           |  path, so nothing here can name a private notebook.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';
import type { Topic } from './bus';

export const FleetSessionChanged = z.object({
  thread: z.string(),
  /** True: open and idle (the turn ended and the session stayed open). False: the session closed. */
  open: z.boolean(),
});
export type FleetSessionChanged = z.infer<typeof FleetSessionChanged>;

const fleetSessionChanged: Topic<FleetSessionChanged> = {
  name: 'fleet.session.changed',
  kind: 'event',
  v: 1,
  schema: FleetSessionChanged,
  versions: [{ v: 1, schema: FleetSessionChanged, fixtures: [{ thread: 'thr_1', open: true }] }],
  // The sessions themselves are the record; this only says one moved, so a burst keeps the latest per thread.
  durability: 'durable',
  merge: 'latest',
  content: [],
  publishers: ['core'],
  subscribers: 'open',
  retention_days: 7,
  trust: 'own',
  key: (p) => p.thread,
};

/** AB1b's topic, registered in bus.ts's TOPICS. */
export const FLEET_TOPICS = { 'fleet.session.changed': fleetSessionChanged } as const;
