/**
 * ------------------------------------------------------------------
 *  Title    |  Resume, hand over, hand to an engine, ask: routes
 *  Ref      |  ROADMAP.md HO2 · docs/api.md (Task state) · spec RL1 (4)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The Task tab's actions, over HTTP.
 *  How      |  POST /runs/:id/resume-check runs the checklist and writes
 *           |  it to the record. POST /runs/:id/resume does the same and,
 *           |  when nothing blocks and the person has read what asks
 *           |  (`acknowledged`), puts an interrupted run back in the
 *           |  queue. POST /runs/:id/hand-to gives the record to an
 *           |  engine. POST /runs/:id/ask opens a thread about the run.
 *           |  GET and POST /threads/:id/handover, and POST
 *           |  /threads/:id/handover/confirm, move the thread to another
 *           |  model with optional critical handover.
 *  Note     |  Resume, hand-to and the handover are the paired
 *           |  browser's alone (http/localAuth.ts): a script must not
 *           |  resume a run that already caused something, or send a
 *           |  record to another model or engine. The check and ask are
 *           |  open to the key, like reading a run.
 * ------------------------------------------------------------------
 */

import { HandoverRequest, HandToRequest, ResumeRequest } from '@nvx/contracts';
import { Hono } from 'hono';
import type { AppEnv } from '../app';
import { body } from '../http/body';
import { notFound } from '../obs/errors';
import type { AskDeps, HandoverService } from './handover';
import { askAgent } from './handover';
import type { ResumeService } from './resume';

export interface HandoverRouteDeps {
  resume: Pick<ResumeService, 'check' | 'resume'>;
  handover: HandoverService;
  ask: AskDeps;
  /** Does this run exist in this workspace, and which thread is it on? */
  runThread(runId: string): Promise<{ threadId: string | null } | null>;
  /** The run's thread is a thread of this workspace. */
  threadOk(threadId: string): Promise<boolean>;
  /** Can the thread's data go to a cloud engine? (A private notebook, or a scope that keeps data here: no.) */
  cloudOk(threadId: string): Promise<boolean>;
}

export function handoverRoutes(deps: HandoverRouteDeps) {
  const r = new Hono<AppEnv>();

  const run = async (id: string) => {
    const x = await deps.runThread(id);
    if (!x) throw notFound('That run');
    return x;
  };
  const thread = async (id: string) => {
    if (!(await deps.threadOk(id))) throw notFound('That thread');
    return id;
  };

  r.post('/runs/:id/resume-check', async (c) => {
    const id = c.req.param('id');
    await run(id);
    return c.json(await deps.resume.check(id));
  });

  r.post('/runs/:id/resume', async (c) => {
    const id = c.req.param('id');
    await run(id);
    const req = await body(c, ResumeRequest);
    return c.json(await deps.resume.resume(id, { acknowledged: req.acknowledged }));
  });

  r.post('/runs/:id/hand-to', async (c) => {
    const id = c.req.param('id');
    const x = await run(id);
    const req = await body(c, HandToRequest);
    const cloudOk = x.threadId ? await deps.cloudOk(x.threadId) : true;
    return c.json(
      await deps.handover.handTo(id, req.harness, {
        cloud: req.harness === 'claude_code',
        cloudOk,
        ...(req.preview && { preview: true }),
        ...(req.send_anyway && { sendAnyway: true }),
      }),
    );
  });

  r.post('/runs/:id/ask', async (c) => {
    const id = c.req.param('id');
    await run(id);
    return c.json(await askAgent(deps.ask, id));
  });

  r.get('/threads/:id/handover', async (c) =>
    c.json(await deps.handover.view(await thread(c.req.param('id')))),
  );

  r.post('/threads/:id/handover', async (c) => {
    const id = await thread(c.req.param('id'));
    return c.json(await deps.handover.handover(id, await body(c, HandoverRequest)));
  });

  r.post('/threads/:id/handover/confirm', async (c) =>
    c.json(await deps.handover.confirm(await thread(c.req.param('id')))),
  );

  return r;
}
