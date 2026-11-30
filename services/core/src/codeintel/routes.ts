/**
 * ------------------------------------------------------------------
 *  Title    |  Code intelligence routes
 *  Ref      |  CD1a · docs/api.md (Code intelligence)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The Cockpit's API for Settings, Code intelligence: each
 *           |  language server's state, and Turn on, Turn off and
 *           |  Remove.
 *  How      |  GET /code/servers lists the four. POST
 *           |  /code/servers/:id/enable starts turning one on and
 *           |  answers 202 at once (a fetch can take minutes; the card
 *           |  shows the bytes so far and how it ended); `?wait=1`
 *           |  answers when it is over, with the error if it failed.
 *           |  POST .../disable turns it off and stops it. DELETE
 *           |  removes the fetched copy.
 *  Note     |  Everything but the list is a session write
 *           |  (http/localAuth.ts): a script with the install key
 *           |  cannot make NVX Ancile download and run a program.
 * ------------------------------------------------------------------
 */

import {
  type CodeServerChange,
  CodeServerEnableRequest,
  CodeServerId,
  type CodeServersView,
} from '@nvx/contracts';
import { Hono } from 'hono';
import type { AppEnv } from '../app';
import { body } from '../http/body';
import { codeErrors } from './errors';
import type { CodeServers } from './servers';

const idOf = (raw: string): CodeServerId => {
  const parsed = CodeServerId.safeParse(raw);
  if (!parsed.success) throw codeErrors.unknownServer(raw);
  return parsed.data;
};

export function codeRoutes(deps: { servers: CodeServers }) {
  const r = new Hono<AppEnv>();

  r.get('/code/servers', async (c) =>
    c.json({ servers: await deps.servers.views() } satisfies CodeServersView),
  );

  r.post('/code/servers/:id/enable', async (c) => {
    const id = idOf(c.req.param('id'));
    const req = await body(c, CodeServerEnableRequest);
    await deps.servers.views();
    const done = deps.servers.turnOn(id, req.source);
    if (c.req.query('wait') === '1') await done;
    else done.catch(() => undefined);
    return c.json({ server: await deps.servers.view(id) } satisfies CodeServerChange, 202);
  });

  r.post('/code/servers/:id/disable', async (c) => {
    const id = idOf(c.req.param('id'));
    await deps.servers.views();
    await deps.servers.turnOff(id);
    return c.json({ server: await deps.servers.view(id) } satisfies CodeServerChange);
  });

  r.delete('/code/servers/:id', async (c) => {
    const id = idOf(c.req.param('id'));
    await deps.servers.views();
    await deps.servers.remove(id);
    return c.json({ server: await deps.servers.view(id) } satisfies CodeServerChange);
  });

  return r;
}
