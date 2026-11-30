/**
 * ------------------------------------------------------------------
 *  Title    |  The agents board: what it reads and sends
 *  Ref      |  roadmap AB1 · packages/contracts/src/fleet.ts · docs/api.md (Fleet)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Query keys and calls for GET /fleet/board and for
 *           |  dismissing Ended, and the words a failed call turns into.
 *  How      |  The board is read when something changed, never on a
 *           |  timer: lib/events.ts marks `fleetKeys.all` stale when a
 *           |  run moves (run.ledger.changed) and when an approval is
 *           |  asked or answered. A board that is not on screen has no
 *           |  observer, so it asks for nothing: hidden tiles sleep.
 *  Note     |  Answering a card is not a call made here: an approval
 *           |  goes to POST /approvals/:id and a question to POST
 *           |  /surfaces/:id/answer, the thread's own routes, so the
 *           |  same checks decide.
 * ------------------------------------------------------------------
 */

import { FleetBoard, type FleetDismissResult, type FleetQuery } from '@nvx/contracts';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { queryClient } from '../lib/query';

export const fleetKeys = {
  all: ['fleet'] as const,
  board: (q: BoardFilters, limit: number) => ['fleet', 'board', q, limit] as const,
};

/** What the person has set on the board: words, and the four filters. */
export type BoardFilters = Partial<Pick<FleetQuery, 'q' | 'notebook' | 'engine' | 'model' | 'kind'>>;

/** A page of the board is this many items in each column; "Show more" adds another. */
export const PAGE = 60;
export const MOST = 200;

export function boardPath(f: BoardFilters, limit: number): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(f)) if (v) p.set(k, v as string);
  p.set('limit', String(limit));
  return `/fleet/board?${p.toString()}`;
}

export const fetchBoard = (f: BoardFilters, limit: number) => api.get(boardPath(f, limit), FleetBoard);

/** The board for these filters. No timer: a moved run or an asked approval marks it stale (lib/events.ts). */
export function useBoard(f: BoardFilters, limit: number, enabled = true) {
  return useQuery({
    queryKey: fleetKeys.board(f, limit),
    queryFn: () => fetchBoard(f, limit),
    enabled,
    // Stays on screen while the next read comes, so a filter or "Show more" does not blank the board.
    placeholderData: keepPreviousData,
    retry: false,
  });
}

export const dismissRuns = (runIds: string[]) =>
  api.post<FleetDismissResult>('/fleet/dismiss', { run_ids: runIds });
export const restoreRuns = (runIds: string[]) => api.post('/fleet/restore', { run_ids: runIds });

/** Read the board again now (after an answer given here: the run moves, but the event takes a moment). */
export const refreshBoard = () => queryClient.invalidateQueries({ queryKey: fleetKeys.all });
