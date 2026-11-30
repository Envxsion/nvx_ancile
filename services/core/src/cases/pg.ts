/**
 * ------------------------------------------------------------------
 *  Title    |  SC11: reading one decision, and where it happened
 *  Ref      |  SC11 · spec DX6-SC11
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The two reads the case store needs and the permission
 *           |  store's API does not offer: one decision by id (the log
 *           |  list only holds the newest 500), and whether it ran in
 *           |  a private notebook.
 *  How      |  Two read-only selects on core.decisions and core.runs.
 *           |  This is the smallest hook, in a new file; permissions/
 *           |  is untouched. A decision with no run, or a run whose
 *           |  place cannot be found, counts as private: when unsure,
 *           |  the case stays on this machine.
 * ------------------------------------------------------------------
 */

import type { Sql } from 'postgres';
import type { DecisionView } from './store';

export interface PlaceDeps {
  /** The notebook a thread is in. */
  notebookOf: (threadId: string) => Promise<string | null>;
  /** Is this thread or notebook private (the scope resolver)? */
  privateOf: (ref: { threadId: string | null; notebookId: string | null }) => Promise<boolean>;
}

export function pgDecisionReads(sql: Sql, place: PlaceDeps) {
  return {
    decision: async (id: string): Promise<DecisionView | undefined> => {
      const rows = await sql<DecisionView[]>`
        select id, principal, action, resource, tier, outcome from core.decisions where id = ${id}`;
      return rows[0];
    },
    isPrivate: async (id: string): Promise<boolean> => {
      const rows = await sql<{ thread_id: string | null }[]>`
        select r.thread_id from core.decisions d left join core.runs r on r.id = d.run_id where d.id = ${id}`;
      const threadId = rows[0]?.thread_id ?? null;
      if (!threadId) return true;
      const notebookId = await place.notebookOf(threadId);
      return place.privateOf({ threadId, notebookId });
    },
  };
}
