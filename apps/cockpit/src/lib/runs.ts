/**
 * ------------------------------------------------------------------
 *  Title    |  What you can do about a stuck run
 *  Ref      |  0.2.0 rows RL7, RL8 · CX1a (packages/contracts/src/actions.ts)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Stop, Wait and Retry after review: the three answers
 *           |  to a run that stalled or was interrupted.
 *  How      |  One handler each, so the thread's notice, the run's
 *           |  row menu and anything later call the same code. Each
 *           |  asks Core and reads the thread again. Failures are
 *           |  reported in Core's own words.
 *  Note     |  Retry after review runs the run again, from where it
 *           |  stopped; what it already did is not repeated. Nothing
 *           |  here changes a permission.
 * ------------------------------------------------------------------
 */

import type { ResumeCheck, ResumeResult } from '@nvx/contracts';
import { notify } from '../state/notify';
import { ApiCallError, api } from './api';
import { queryClient } from './query';

async function ask(path: string, what: string): Promise<boolean> {
  try {
    await api.post(path, {});
    void queryClient.invalidateQueries({ queryKey: ['thread'] });
    return true;
  } catch (error) {
    notify({
      level: 'error',
      title: error instanceof ApiCallError ? error.body.error.title : `${what} did not work`,
      body:
        error instanceof ApiCallError
          ? error.body.error.hint
          : 'Check that NVX Ancile is running, then try again.',
    });
    return false;
  }
}

export const stopRun = (runId: string) => ask(`/runs/${runId}/cancel`, 'Stop');
export const waitOnRun = (runId: string) => ask(`/runs/${runId}/wait`, 'Wait');
/**
 * Retry after review (HO2d) is the resume check and its acknowledgement: Core runs the check, and puts the run
 * back only when nothing blocks and, if a line asks, `acknowledged` is true. Returns Core's answer, or null on a fault.
 */
export async function retryAfterReview(runId: string, acknowledged = false): Promise<ResumeResult | null> {
  try {
    const out = await api.post<{ resumed: boolean; check: ResumeCheck | null }>(
      `/runs/${runId}/retry-after-review`,
      { acknowledged },
    );
    void queryClient.invalidateQueries({ queryKey: ['thread'] });
    void queryClient.invalidateQueries({ queryKey: ['run-row', runId] });
    return out.check ? { run_id: runId, resumed: out.resumed, check: out.check } : null;
  } catch (error) {
    notify({
      level: 'error',
      title: error instanceof ApiCallError ? error.body.error.title : 'Retry after review did not work',
      body:
        error instanceof ApiCallError
          ? error.body.error.hint
          : 'Check that NVX Ancile is running, then try again.',
    });
    return null;
  }
}
