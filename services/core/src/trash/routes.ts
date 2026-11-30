/**
 * ------------------------------------------------------------------
 *  Title    |  Recently deleted and storage routes
 *  Ref      |  docs/api.md (Recently deleted, Storage) · DESIGN.md §4.1
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The Cockpit's one list of what was deleted lately, with
 *           |  Restore and Delete now, and the Storage view's report
 *           |  and limits.
 *  How      |  GET /trash and the restore of a note, source or thread
 *           |  are open to the install key. Restoring a notebook
 *           |  re-applies its limits and permissions, and removing for
 *           |  good cannot be taken back, so those need the paired
 *           |  browser (http/localAuth.ts). Removing needs a confirm
 *           |  in the body. The thread-only routes (GET /threads/trash,
 *           |  POST /threads/trash/empty) are threads/routes.ts and
 *           |  stay as they were.
 * ------------------------------------------------------------------
 */

import {
  DeleteNowRequest,
  EmptyRecentlyDeletedRequest,
  SetStorageLimitsRequest,
  type SetStorageLimitsResult,
  TrashKind,
} from '@nvx/contracts';
import { Hono } from 'hono';
import type { AppEnv } from '../app';
import { body } from '../http/body';
import { badRequest } from '../obs/errors';
import { trashConfirmNeeded } from '../threads/bulk';
import type { RecentlyDeleted } from './service';
import type { StoragePolicy } from './storage';

export interface TrashRouteDeps {
  trash: RecentlyDeleted;
  storage: StoragePolicy;
}

function kindOf(raw: string) {
  const k = TrashKind.safeParse(raw);
  if (!k.success) throw badRequest('kind: notebook, note, source or thread');
  return k.data;
}

export function trashRoutes(deps: TrashRouteDeps) {
  const r = new Hono<AppEnv>();

  r.get('/trash', async (c) => {
    const list = await deps.trash.list();
    const kind = c.req.query('kind');
    return c.json(kind ? { ...list, items: list.items.filter((i) => i.kind === kindOf(kind)) } : list);
  });

  r.post('/trash/:kind/:id/restore', async (c) =>
    c.json(await deps.trash.restore(kindOf(c.req.param('kind')), c.req.param('id'))),
  );

  r.post('/trash/:kind/:id/delete', async (c) => {
    const req = await body(c, DeleteNowRequest);
    if (!req.confirm) throw trashConfirmNeeded();
    return c.json(await deps.trash.deleteNow(kindOf(c.req.param('kind')), c.req.param('id')));
  });

  r.post('/trash/empty', async (c) => {
    const req = await body(c, EmptyRecentlyDeletedRequest);
    if (!req.confirm) throw trashConfirmNeeded();
    return c.json(await deps.trash.emptyKinds(req.kinds));
  });

  /* ---- Storage ---------------------------------------------------------------- */

  r.get('/storage', async (c) => c.json(await deps.storage.report()));

  r.put('/storage/limits', async (c) => {
    const req = await body(c, SetStorageLimitsRequest);
    const preview = await deps.storage.preview(req.limits);
    if (!req.dry_run) await deps.storage.setLimits(req.limits);
    const out: SetStorageLimitsResult = { saved: !req.dry_run, limits: req.limits, preview };
    return c.json(out);
  });

  return r;
}
