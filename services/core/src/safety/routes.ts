/**
 * ------------------------------------------------------------------
 *  Title    |  /safety: a run's stated purpose, and the need-to-know log
 *  Ref      |  SC4 · docs/api.md (Safety) · docs/permissions.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  "No stated purpose: it asks for one." POST
 *           |  /safety/purpose keeps what you said a run's outgoing
 *           |  text is for; the need-to-know check reads it for the
 *           |  rest of the run. GET /safety/need-to-know lists a run's
 *           |  decisions: kinds of detail and verdicts, never text.
 *  How      |  Saving a purpose is the paired browser's alone
 *           |  (http/localAuth.ts): it changes what a check lets
 *           |  through. Reading the log is open to the key, like
 *           |  reading a run.
 * ------------------------------------------------------------------
 */

import { RunPurposeRequest, ThreadTaintClearRequest, type ThreadTaintView } from '@nvx/contracts';
import { Hono } from 'hono';
import type { AppEnv } from '../app';
import { body } from '../http/body';
import { ownerOf } from '../http/owner';
import { badRequest, notFound } from '../obs/errors';
import type { TaintLedger } from '../permissions/taint';
import type { NeedToKnowLog, PurposeStore } from './needToKnow';

export interface SafetyRouteDeps {
  purposes: PurposeStore;
  log: NeedToKnowLog;
  /** Is this a run of this workspace? */
  runExists(runId: string): Promise<boolean>;
  /** GH1g B19: the thread's outside-text mark, which only the person clears. */
  taint: TaintLedger;
}

export function safetyRoutes(d: SafetyRouteDeps) {
  const r = new Hono<AppEnv>();

  r.post('/safety/purpose', async (c) => {
    const req = await body(c, RunPurposeRequest);
    if (!(await d.runExists(req.run_id))) throw notFound('That run');
    await d.purposes.set(req.run_id, req.purpose);
    return c.json({ run_id: req.run_id, purpose: req.purpose });
  });

  r.get('/safety/need-to-know', async (c) => {
    const run = c.req.query('run_id');
    if (!run) throw badRequest('run_id: say which run');
    return c.json({ items: await d.log.forRun(run) });
  });

  /** B19: does the thread carry the mark, and what the person cleared before. (Reading is open to the key.) */
  r.get('/safety/threads/:id/taint', async (c) => {
    const id = c.req.param('id');
    const taint = await d.taint.state({ runId: null, threadId: id });
    const view: ThreadTaintView = {
      thread_id: id,
      tainted: taint !== null,
      taint,
      clears: await d.taint.clears(id),
    };
    return c.json(view);
  });

  /** B19: clear it, with a reason that is kept. The paired window's alone (/safety is a session route). */
  r.post('/safety/threads/:id/taint/clear', async (c) => {
    const owner = ownerOf(c, "A thread's outside-text mark can only be cleared by you.");
    const { reason } = await body(c, ThreadTaintClearRequest);
    const cleared = await d.taint.clearThread(c.req.param('id'), reason, owner);
    return c.json({ thread_id: c.req.param('id'), cleared: cleared !== null });
  });

  return r;
}
