/**
 * ------------------------------------------------------------------
 *  Title    |  Run worktrees: what the card reads and sends
 *  Ref      |  packages/contracts/src/worktrees.ts · services/core/src/worktrees/routes.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Query keys and calls for a run's worktree card, and
 *           |  the words an answer from Core turns into.
 *  How      |  GET /worktrees?run_id= (a run with no separate folder
 *           |  gets an empty list and the card draws nothing),
 *           |  GET /worktrees/:id/merge-preview, and POST
 *           |  /worktrees/:id/actions.
 * ------------------------------------------------------------------
 */

import type {
  WorktreeAction,
  WorktreeActionResult,
  WorktreeCard,
  WorktreeContinueResult,
  WorktreeMergePreview,
  WorktreeSharedOffer,
} from '@nvx/contracts';
import { api } from '../lib/api';

export const worktreeKey = (runId: string) => ['worktrees', runId] as const;

export const fetchRunWorktrees = async (runId: string): Promise<WorktreeCard[]> =>
  (await api.get<{ items: WorktreeCard[] }>(`/worktrees?run_id=${encodeURIComponent(runId)}`)).items;

/** RP2c: a resumed Claude Code session sharing its folder with a live run is offered "Continue in a copy". */
export const offersKey = (runId: string) => ['worktree-offers', runId] as const;
export const fetchRunOffers = async (runId: string): Promise<WorktreeSharedOffer[]> =>
  (await api.get<{ shared?: WorktreeSharedOffer[] }>(`/worktrees?run_id=${encodeURIComponent(runId)}`))
    .shared ?? [];
export const continueInCopy = (runId: string) =>
  api.post<WorktreeContinueResult>('/worktrees/continue-in-copy', { run_id: runId });

export const fetchMergePreview = (id: string, into?: string) =>
  api.get<WorktreeMergePreview>(
    `/worktrees/${id}/merge-preview${into ? `?into=${encodeURIComponent(into)}` : ''}`,
  );

export const actOnWorktree = (id: string, action: WorktreeAction) =>
  api.post<WorktreeActionResult>(`/worktrees/${id}/actions`, action);

/** "3 files changed, 12 added and 4 removed, in 1 commit." (a copy has no commits). */
export function summaryOf(card: WorktreeCard): string {
  const c = card.changes;
  if (!c) return '';
  if (!c.files && !c.commits && !c.uncommitted) return 'Nothing was changed.';
  const files = `${c.files} file${c.files === 1 ? '' : 's'} changed`;
  const lines =
    c.additions !== null && c.deletions !== null ? `, ${c.additions} added and ${c.deletions} removed` : '';
  const commits =
    card.mode === 'worktree' && c.commits ? `, in ${c.commits} commit${c.commits === 1 ? '' : 's'}` : '';
  return `${files}${lines}${commits}.`;
}

/** The head of the card for each status. */
export function headOf(card: WorktreeCard): string {
  switch (card.status) {
    case 'running':
      return card.mode === 'snapshot' ? 'Working on a copy of the folder' : 'Working in its own folder';
    case 'finished':
      return card.mode === 'snapshot' ? 'Finished on a copy of the folder' : 'Finished in its own folder';
    case 'interrupted':
      return 'Stopped before it finished. What it had done is kept';
    case 'merged':
      return card.mode === 'snapshot'
        ? 'Copied back into your folder'
        : `Merged into ${card.base_branch ?? 'your folder'}`;
    case 'kept':
      return card.mode === 'snapshot' ? 'Kept as a copy' : 'Kept on its branch';
    case 'discarded':
      return 'Discarded';
  }
}
