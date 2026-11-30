/**
 * ------------------------------------------------------------------
 *  Title    |  History routes
 *  Ref      |  HI1 · docs/api.md (History) · packages/contracts/src/history.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The one History view and the one storage control talk
 *           |  to these, whatever the kind of object.
 *  How      |  Reads are open to the install key. Every change (restore,
 *           |  keep, repair, delete a version, the limits, the tidy-up)
 *           |  is the paired browser's alone (http/localAuth.ts): a
 *           |  restore moves data, a delete and a limit remove it, and
 *           |  a settings restore may touch privacy rows. Ids that hold
 *           |  slashes (a memory path) travel URL-encoded.
 * ------------------------------------------------------------------
 */

import {
  AncileError,
  HistoryDeleteRequest,
  HistoryKeepRequest,
  HistoryKind,
  HistoryRestoreRequest,
  HistoryTidyRunRequest,
  SetHistoryLimitsRequest,
} from '@nvx/contracts';
import { Hono } from 'hono';
import type { AppEnv } from '../app';
import { body } from '../http/body';
import { badRequest } from '../obs/errors';
import type { HistoryService } from './service';
import type { HistoryStorage } from './storage';

export interface HistoryRouteDeps {
  history: HistoryService;
  storage: HistoryStorage;
}

function kindOf(raw: string): HistoryKind {
  const k = HistoryKind.safeParse(raw);
  if (!k.success)
    throw badRequest('kind: deleted, source, memory, flow, settings, thread, note, checkpoint or repo_file');
  return k.data;
}

const confirmNeeded = (what: string) =>
  new AncileError({
    code: 'history.confirm_needed',
    title: `${what} needs your confirmation`,
    hint: 'Confirm in History, or send confirm: true.',
    status: 400,
    errorClass: 'permanent',
  });

export function historyRoutes(deps: HistoryRouteDeps) {
  const r = new Hono<AppEnv>();
  const { history, storage } = deps;

  /* ---- Storage first: fixed paths before /history/:kind/:id ---------------------------- */

  r.get('/history/storage', async (c) => c.json(await storage.report()));
  r.get('/history/tidy', async (c) => c.json(await storage.plan()));

  r.put('/history/limits', async (c) => {
    const req = await body(c, SetHistoryLimitsRequest);
    return c.json({ limits: await storage.setLimits(req.limits) });
  });

  r.post('/history/tidy/run', async (c) => {
    const req = await body(c, HistoryTidyRunRequest);
    if (!req.confirm) throw confirmNeeded('Tidying history');
    return c.json(await storage.run());
  });

  /* ---- One object's history ---------------------------------------------------------------- */

  r.get('/history/:kind/:id', async (c) =>
    c.json(await history.list(kindOf(c.req.param('kind')), c.req.param('id'))),
  );

  r.get('/history/:kind/:id/:version/diff', async (c) =>
    c.json(await history.diff(kindOf(c.req.param('kind')), c.req.param('id'), c.req.param('version'))),
  );

  r.post('/history/:kind/:id/:version/restore', async (c) => {
    const req = await body(c, HistoryRestoreRequest);
    return c.json(
      await history.restore(kindOf(c.req.param('kind')), c.req.param('id'), c.req.param('version'), {
        against: req.against,
        // The settings kind needs to know it was asked for by the paired browser.
        ctx: {
          cookie: c.get('presented')?.cookie === true,
          device: c.req.query('device'),
          owner: c.get('owner'),
        },
      }),
    );
  });

  r.post('/history/:kind/:id/:version/keep', async (c) => {
    const req = await body(c, HistoryKeepRequest);
    return c.json(
      await history.keep(kindOf(c.req.param('kind')), c.req.param('id'), c.req.param('version'), req.keep),
    );
  });

  r.post('/history/:kind/:id/:version/repair', async (c) =>
    c.json(await history.repair(kindOf(c.req.param('kind')), c.req.param('id'), c.req.param('version'))),
  );

  r.post('/history/:kind/:id/:version/delete', async (c) => {
    const req = await body(c, HistoryDeleteRequest);
    if (!req.confirm) throw confirmNeeded('Deleting a version');
    return c.json(
      await history.remove(kindOf(c.req.param('kind')), c.req.param('id'), c.req.param('version')),
    );
  });

  return r;
}
