/**
 * ------------------------------------------------------------------
 *  Title    |  Mail routes
 *  Ref      |  AM1 · docs/api.md (Agent mail)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  GET /threads/:id/mail  what this thread received (waiting
 *           |       or read) and sent, for the Cockpit's mail rows and
 *           |       sent notes.
 *           |  GET /mail/waiting      how many messages wait for each
 *           |       thread's next turn, for the sidebar's count.
 *  How      |  Reads, open to the paired browser and to a script with
 *           |  the install key like the thread itself. There is no
 *           |  route that sends: a message is only ever sent by an
 *           |  agent's `thread_message` call, through the gate. 404 for
 *           |  a thread that is not in this workspace.
 * ------------------------------------------------------------------
 */

import { Hono } from 'hono';
import type { AppEnv } from '../app';
import { notFound } from '../obs/errors';
import type { MailService, MailThreads } from './service';

export interface MailRouteDeps {
  workspaceId: string;
  threads: Pick<MailThreads, 'get'>;
  mail: Pick<MailService, 'list' | 'waiting'>;
}

export function mailRoutes(deps: MailRouteDeps) {
  const r = new Hono<AppEnv>();

  r.get('/threads/:id/mail', async (c) => {
    const t = await deps.threads.get(c.req.param('id'));
    if (!t || t.workspace_id !== deps.workspaceId) throw notFound('That thread');
    return c.json(await deps.mail.list(t.id));
  });

  r.get('/mail/waiting', async (c) => c.json(await deps.mail.waiting()));

  return r;
}
