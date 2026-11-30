/**
 * ------------------------------------------------------------------
 *  Title    |  Task state routes
 *  Ref      |  ROADMAP.md HO2 · docs/api.md · spec RL1 (4, HO2b)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Let the Task tab read a thread's task state and let the
 *           |  person edit any line of it.
 *  How      |  GET /threads/:id/task-state[?head=<message id>] gives the
 *           |  state of that branch (the thread's open branch without
 *           |  `head`): the state, the bounded text a model would read,
 *           |  when it was last refreshed, and which applied files no
 *           |  longer match the disk. PATCH /threads/:id/task-state takes
 *           |  the run and revision the person saw and a list of edits;
 *           |  a stale revision is a 409 `task_state.changed_since` with
 *           |  the current state, never an overwrite.
 *  Note     |  A message that is not in this thread is refused (404), so
 *           |  the `head` of another thread cannot be used to read it.
 * ------------------------------------------------------------------
 */

import { PatchTaskStateRequest } from '@nvx/contracts';
import { Hono } from 'hono';
import type { AppEnv } from '../app';
import { body } from '../http/body';
import { notFound } from '../obs/errors';
import type { ThreadRepo } from '../threads/repo';
import type { TaskStateService } from './service';

export interface TaskStateRouteDeps {
  workspaceId: string;
  repo: Pick<ThreadRepo, 'getThread' | 'getMessage'>;
  service: TaskStateService;
}

export function taskStateRoutes(deps: TaskStateRouteDeps) {
  const r = new Hono<AppEnv>();
  const { repo, service, workspaceId } = deps;

  const target = async (c: { req: { param(k: string): string; query(k: string): string | undefined } }) => {
    const t = await repo.getThread(c.req.param('id'));
    if (!t || t.workspace_id !== workspaceId) throw notFound('That thread');
    const head = c.req.query('head');
    if (head) {
      const m = await repo.getMessage(head);
      if (!m || m.deleted_at || m.thread_id !== t.id) throw notFound('That message');
    }
    return { id: t.id, head: head ?? null };
  };

  r.get('/threads/:id/task-state', async (c) => {
    const t = await target(c);
    const view = await service.view(t.id, t.head);
    if (!view) throw notFound('That thread');
    return c.json(view);
  });

  r.patch('/threads/:id/task-state', async (c) => {
    const t = await target(c);
    const req = await body(c, PatchTaskStateRequest);
    return c.json(await service.edit(t.id, req, t.head));
  });

  return r;
}
