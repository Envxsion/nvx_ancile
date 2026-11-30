/**
 * ------------------------------------------------------------------
 *  Title    |  Refresh what History shows
 *  Ref      |  HI1 · lib/history.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One call that says every history list, comparison and
 *           |  storage figure is stale: the bus calls it when a
 *           |  version is added or history is tidied.
 *  How      |  Only the query client, so the first download does not
 *           |  carry the History view or the contracts it draws with.
 * ------------------------------------------------------------------
 */

import { queryClient } from './query';

export function refreshHistory(): void {
  for (const key of ['history', 'history-diff', 'history-storage', 'history-tidy'])
    void queryClient.invalidateQueries({ queryKey: [key] });
}
