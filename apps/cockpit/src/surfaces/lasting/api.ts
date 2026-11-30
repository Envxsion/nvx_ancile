/**
 * ------------------------------------------------------------------
 *  Title    |  The schedule and memory cards: Core's side
 *  Ref      |  roadmap DI1, GU1 · docs/fragments/api/di3f-lasting.md
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Read what a schedule or memory card shows, and send the
 *           |  person's presses (Create, Try it once, Keep, choose,
 *           |  Undo, Not now) to Core, which does the work.
 *  How      |  One small client over /surfaces/:id/... that a story or
 *           |  a test can replace. A card carries `initial` when it is
 *           |  already in hand (a gallery story), so it draws at once;
 *           |  Core's client has none and reads it. Every reply is
 *           |  parsed against the contract.
 *  Note     |  Nothing here works anything out: the next runs, the cost
 *           |  and a disagreement with a kept line are Core's.
 * ------------------------------------------------------------------
 */

import {
  type AutomationTestRun,
  LastingCard,
  MemoryCard,
  type MemoryKeepRequest,
  ScheduleCard,
  type ScheduleEdits,
} from '@nvx/contracts';
import { ApiCallError, api } from '../../lib/api';

export interface LastingClient {
  /** A card already in hand: drawn at once, read again only when something changes it. */
  initial?: LastingCard;
  card(id: string): Promise<LastingCard>;
  /** The schedule card as the person's edits would make it. Nothing is saved. */
  preview(id: string, edits: ScheduleEdits): Promise<ScheduleCard>;
  tryOnce(id: string, edits: ScheduleEdits): Promise<AutomationTestRun>;
  create(id: string, edits: ScheduleEdits): Promise<ScheduleCard>;
  scheduleUndo(id: string): Promise<ScheduleCard>;
  keep(id: string, req: MemoryKeepRequest): Promise<MemoryCard>;
  choose(id: string, keep: 'new' | 'old'): Promise<MemoryCard>;
  memoryUndo(id: string): Promise<MemoryCard>;
  decline(id: string): Promise<LastingCard>;
}

const at = (id: string, path: string) => `/surfaces/${id}/${path}`;

export const coreLasting: LastingClient = {
  card: (id) => api.get<LastingCard>(at(id, 'lasting'), LastingCard),
  preview: (id, edits) => api.post<ScheduleCard>(at(id, 'schedule/preview'), edits, ScheduleCard),
  tryOnce: (id, edits) => api.post<AutomationTestRun>(at(id, 'schedule/try'), edits),
  create: (id, edits) => api.post<ScheduleCard>(at(id, 'schedule/create'), edits, ScheduleCard),
  scheduleUndo: (id) => api.post<ScheduleCard>(at(id, 'schedule/undo'), {}, ScheduleCard),
  keep: (id, req) => api.post<MemoryCard>(at(id, 'memory/keep'), req, MemoryCard),
  choose: (id, keep) => api.post<MemoryCard>(at(id, 'memory/choose'), { keep }, MemoryCard),
  memoryUndo: (id) => api.post<MemoryCard>(at(id, 'memory/undo'), {}, MemoryCard),
  decline: (id) => api.post<LastingCard>(at(id, 'decline'), {}, LastingCard),
};

/** One plain sentence for why a press did not go through: Core's hint when it has one. */
export function whyNot(err: unknown): string {
  if (err instanceof ApiCallError) return err.body.error.hint || err.body.error.title;
  const e = err as { hint?: string; title?: string; message?: string };
  return e?.hint ?? e?.title ?? 'That did not go through. Try again.';
}
