/**
 * ------------------------------------------------------------------
 *  Title    |  The folders a notebook can reach
 *  Ref      |  RP2b · DESIGN §4.1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The one place the Cockpit reads and changes the folders
 *           |  linked to a notebook, and the one place the words of
 *           |  the link card live, so the card under a thread and the
 *           |  folders view say the same thing.
 *  How      |  GET /notebooks/:id/folders (useNotebookFolders) lists
 *           |  the main folder, the linked ones and the offers
 *           |  waiting for a yes; POST /reach/offers/:id/answer is the
 *           |  tap on a card; POST /notebooks/:id/folders/link links a
 *           |  folder the person chose; DELETE unlinks. Each change
 *           |  reads the list again.
 *  Note     |  The path is device-only and never leaves this
 *           |  computer. Wording is plain and British: a button says
 *           |  what happens ("Link it", "Not now").
 * ------------------------------------------------------------------
 */

import type { LinkedFolder, LinkMode, NotebookFolders, ReachOffer } from '@nvx/contracts/reach';
import { useQuery } from '@tanstack/react-query';
import { notify } from '../state/notify';
import { useUi } from '../state/ui';
import { ApiCallError, api } from './api';
import { queryClient } from './query';

export type { LinkedFolder, LinkMode, NotebookFolders, ReachOffer };

export const reachKey = (notebookId: string, threadId?: string | null) =>
  ['reach', notebookId, threadId ?? ''] as const;

export function useNotebookFolders(notebookId: string | null | undefined, threadId?: string | null) {
  const demo = useUi((s) => s.demo);
  return useQuery({
    queryKey: reachKey(notebookId ?? '', threadId),
    queryFn: () =>
      api.get<NotebookFolders>(
        `/notebooks/${notebookId}/folders${threadId ? `?thread_id=${encodeURIComponent(threadId)}` : ''}`,
      ),
    enabled: !!notebookId && !demo,
    staleTime: 15_000,
    retry: false,
  });
}

const refresh = (notebookId: string) => queryClient.invalidateQueries({ queryKey: ['reach', notebookId] });

const fail = (e: unknown) => {
  const f = e instanceof ApiCallError ? e.body.error : null;
  notify({ level: 'error', title: f?.title ?? 'That did not work', body: f?.hint ?? 'Try again.' });
};

/** The tap on a card: yes (read, or `mode` when the person widens it) or no. */
export async function answerOffer(o: ReachOffer, answer: 'yes' | 'no', mode?: LinkMode): Promise<void> {
  try {
    await api.post(`/reach/offers/${o.id}/answer`, { answer, ...(mode && { mode }) });
    await refresh(o.notebook_id);
  } catch (e) {
    fail(e);
  }
}

export async function linkFolder(notebookId: string, path: string, mode: LinkMode): Promise<boolean> {
  try {
    await api.post(`/notebooks/${notebookId}/folders/link`, { path, mode, origin: 'manual' });
    await refresh(notebookId);
    return true;
  } catch (e) {
    fail(e);
    return false;
  }
}

export async function setLinkMode(l: LinkedFolder, mode: LinkMode): Promise<void> {
  // The same link again with the wider mode widens it; going back to read only is an unlink and a link.
  try {
    if (mode === 'read') await api.del(`/notebooks/${l.notebook_id}/folders/${l.id}`);
    await api.post(`/notebooks/${l.notebook_id}/folders/link`, { path: l.path, mode, origin: l.origin });
    await refresh(l.notebook_id);
  } catch (e) {
    fail(e);
  }
}

export async function unlinkFolder(l: LinkedFolder): Promise<void> {
  try {
    await api.del(`/notebooks/${l.notebook_id}/folders/${l.id}`);
    await refresh(l.notebook_id);
    notify({ level: 'info', title: `${l.label} is no longer linked` });
  } catch (e) {
    fail(e);
  }
}

/** The question a card asks. A blocked reach is worded as the one-tap fix; the rest say why it is offered. */
export function offerQuestion(o: ReachOffer): { title: string; detail: string | null } {
  if (o.origin === 'blocked')
    return {
      title:
        o.mode === 'write'
          ? `I can't change files in ${o.label} yet. Link it for writing?`
          : `I can't reach ${o.label} yet. Link it?`,
      detail: null,
    };
  return {
    title: o.mode === 'write' ? `Link ${o.label} for writing?` : `Link ${o.label}?`,
    detail: o.reason,
  };
}

export const MODE_WORDS: Record<LinkMode, string> = { read: 'Read only', write: 'Read and write' };
