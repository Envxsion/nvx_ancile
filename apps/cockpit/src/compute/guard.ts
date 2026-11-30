/**
 * ------------------------------------------------------------------
 *  Title    |  This computer's guards: what the screens read and do
 *  Ref      |  DESIGN.md §7.4 · 0.2.0 row C2 · services/core/src/guard
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The guard's state (memory, disk, CPU, what is waiting,
 *           |  stray processes) for the status bar and the Compute
 *           |  screen, and the two things you can do: Stop strays and
 *           |  Allow starting anyway.
 *  How      |  One query, stale when Core says guard.changed and, on
 *           |  the Compute screen only, re-read every 15 s (readings
 *           |  move without a message).
 *           |  A read that fails is "no state": nothing is drawn in
 *           |  the bar and the screen says Unknown.
 * ------------------------------------------------------------------
 */

import { GuardState, type GuardStopStraysResult } from '@nvx/contracts';
import { useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { queryClient } from '../lib/query';

export type { GuardState } from '@nvx/contracts';

export const guardKeys = {
  all: ['guard'] as const,
  state: ['guard', 'state'] as const,
};

/**
 * `live`: the Compute screen is open, so readings are asked for again every 15 s. The status bar's segment is not
 * live: it waits for guard.changed (a level moved) and asks nothing at rest.
 */
export const useGuard = (enabled = true, live = false) =>
  useQuery({
    enabled,
    queryKey: guardKeys.state,
    queryFn: () => api.get('/guard', GuardState),
    refetchInterval: () => (live ? 15_000 : false),
    // An answer that is not a guard state (an older Core) is no state, so nothing is drawn from it.
    select: (d) => (GuardState.safeParse(d).success ? d : undefined),
    // A guard that cannot be read is not shown; it must not toast on every poll.
    retry: false,
  });

const refresh = () => queryClient.invalidateQueries({ queryKey: guardKeys.all });

/** Stop strays Ancile started. Absent ids: every stray listed now. */
export async function stopStrays(ids?: string[]): Promise<GuardStopStraysResult> {
  const out = await api.post<GuardStopStraysResult>('/guard/strays/stop', ids ? { ids } : {});
  await refresh();
  return out;
}

/** "Allow starting anyway": a turn you start skips the very-low-memory question for two minutes. */
export async function startAnyway(): Promise<void> {
  await api.post('/guard/start-anyway', {});
  await refresh();
}
