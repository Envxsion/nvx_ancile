/**
 * ------------------------------------------------------------------
 *  Title    |  Rewind files to here
 *  Ref      |  spec SB16 (item 2) · HO2c
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Put a Claude Code thread's files back to how they were
 *           |  at one of your prompts, after you have seen which
 *           |  files that touches.
 *  How      |  Two calls to the same route: `preview: true` asks
 *           |  Claude Code what it would put back and moves nothing;
 *           |  the second does it. Core records every file as
 *           |  reverted, so the Task tab is stale afterwards.
 *  Note     |  Only the files move. The conversation stays as it is.
 * ------------------------------------------------------------------
 */

import type { RewindFilesResult } from '@nvx/contracts';
import { notify } from '../state/notify';
import { ApiCallError, api } from './api';
import { queryClient } from './query';

const route = (threadId: string) => `/claude-code/threads/${threadId}/rewind-files`;

function fail(error: unknown): null {
  notify({
    level: 'error',
    title: error instanceof ApiCallError ? error.body.error.title : 'The files were not put back',
    body:
      error instanceof ApiCallError
        ? error.body.error.hint
        : 'Check that NVX Ancile is running, then try again.',
  });
  return null;
}

/** The files a rewind to this prompt would put back; nothing moves. Null (with a notice) on a fault. */
export async function previewRewind(threadId: string, messageId: string): Promise<string[] | null> {
  try {
    const r = await api.post<RewindFilesResult>(route(threadId), { message_id: messageId, preview: true });
    return r.files;
  } catch (error) {
    return fail(error);
  }
}

/** Put the files back. True when Claude Code did it. */
export async function rewindFilesTo(threadId: string, messageId: string): Promise<boolean> {
  try {
    const r = await api.post<RewindFilesResult>(route(threadId), { message_id: messageId, preview: false });
    notify({
      level: 'success',
      title: r.files.length === 1 ? 'One file put back' : `${r.files.length} files put back`,
      body: 'They are as they were at that prompt. The conversation is unchanged.',
    });
    void queryClient.invalidateQueries({ queryKey: ['task-state', threadId] });
    return true;
  } catch (error) {
    fail(error);
    return false;
  }
}
