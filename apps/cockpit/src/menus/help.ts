/**
 * ------------------------------------------------------------------
 *  Title    |  Small helpers the menu bindings share
 *  Ref      |  CX1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The few things more than one kind of object's menu
 *           |  needs: copy with a notice, whether a private scope
 *           |  keeps a thread off the cloud, and the approval that
 *           |  waits in a thread.
 *  How      |  Plain functions over what the app already holds. They
 *           |  read the query cache and never fetch, so a menu opens
 *           |  at once.
 * ------------------------------------------------------------------
 */

import type { StoredScope } from '@nvx/contracts';
import { keys } from '../lib/data';
import { queryClient } from '../lib/query';
import type { PendingApproval } from '../lib/types';
import { allowedEngines, SCOPE_KEYS } from '../scopes/api';
import { notify } from '../state/notify';

/** Copy text and say so; the same words the other copy buttons use. */
export async function copyText(text: string, what = ''): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    notify({ level: 'success', title: what ? `Copied ${what}` : 'Copied' });
  } catch {
    notify({ level: 'warn', title: 'Clipboard is blocked', body: 'Select the text and copy it by hand.' });
  }
}

/** True when this thread's scope keeps text off cloud models (a private notebook, or data kept on this computer). */
export function cloudBlockedFor(threadId: string | null | undefined): boolean {
  if (!threadId) return false;
  const s = queryClient.getQueryData<StoredScope>(SCOPE_KEYS.thread(threadId));
  return !!s && !allowedEngines(s.effective).includes('gateway_cloud');
}

/** The first approval waiting in a thread, or null. */
export function approvalIn(threadId: string): PendingApproval | null {
  return (
    queryClient.getQueryData<PendingApproval[]>(keys.approvals)?.find((a) => a.threadId === threadId) ?? null
  );
}
