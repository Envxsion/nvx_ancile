/**
 * ------------------------------------------------------------------
 *  Title    |  /keystone: answers in the bar
 *  Ref      |  K4a · item 1 · docs/api.md (Keystone)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  POST /keystone/answer streams one answer, a line of
 *           |  JSON per event. POST /keystone/answer/thread keeps a
 *           |  finished answer as a thread.
 *  How      |  Thin routes over keystoneAnswers(). Everything that can
 *           |  be refused (a private notebook with no model of its
 *           |  own, a chip with nothing behind it) is refused before
 *           |  the first line, as a plain error, so the bar can say
 *           |  what to do.
 *  Note     |  A question spends tokens and may read a notebook, so
 *           |  both routes are the paired browser's alone
 *           |  (http/localAuth.ts SESSION_WRITES): a script with the
 *           |  install key cannot ask them.
 * ------------------------------------------------------------------
 */

import { KeystoneAnswerRequest, KeystoneGuidePush, KeystoneToThreadRequest } from '@nvx/contracts';
import { Hono } from 'hono';
import { stream } from 'hono/streaming';
import type { AppEnv } from '../app';
import { body } from '../http/body';
import type { KeystoneAnswers } from './answer';
import type { GuideStore } from './guide';
import type { KeystoneViews } from './views';

export function keystoneRoutes(deps: {
  answers: KeystoneAnswers;
  views?: Pick<KeystoneViews, 'list'>;
  guide?: Pick<GuideStore, 'replace' | 'size' | 'version'>;
}) {
  const r = new Hono<AppEnv>();

  r.get('/keystone/guide', (c) =>
    c.json({ version: deps.guide?.version ?? '', passages: deps.guide?.size ?? 0 }),
  );

  // The guide lives in the app; it pushes the whole of it once, so the model of the bar and of a thread can search it.
  r.put('/keystone/guide', async (c) => {
    const push = await body(c, KeystoneGuidePush);
    const changed = deps.guide?.replace(push.version, push.passages) ?? false;
    return c.json({ changed, passages: deps.guide?.size ?? 0 });
  });

  // DI3c: the phrases the bar may answer from Ancile's own data, so its rows and Core's answer use the same list.
  r.get('/keystone/views', (c) => c.json({ views: deps.views?.list() ?? [] }));

  r.post('/keystone/answer', async (c) => {
    const req = await body(c, KeystoneAnswerRequest);
    const signal = c.req.raw.signal;
    // Refusals throw here, before a byte is streamed.
    const prepared = await deps.answers.prepare(req, signal);
    c.header('content-type', 'application/x-ndjson');
    c.header('cache-control', 'no-store');
    return stream(c, async (out) => {
      for await (const ev of deps.answers.run(prepared, signal)) await out.write(`${JSON.stringify(ev)}\n`);
    });
  });

  r.post('/keystone/answer/thread', async (c) => {
    const req = await body(c, KeystoneToThreadRequest);
    return c.json(await deps.answers.toThread(req), 201);
  });

  return r;
}
