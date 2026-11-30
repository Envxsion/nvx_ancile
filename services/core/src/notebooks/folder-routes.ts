/**
 * ------------------------------------------------------------------
 *  Title    |  Project folder routes
 *  Ref      |  docs/notebooks.md (Project folder) · DESIGN.md §4.1 ·
 *           |  0.2.0 row WS3
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Read, set and clear a notebook's project folder.
 *  How      |  GET /notebooks/:id/folder: the folder (or null) and the
 *           |  recent folders to pick from. POST .../folder/check: the
 *           |  verdict for a typed path, nothing saved. PUT and DELETE
 *           |  are the paired browser's alone (http/localAuth.ts),
 *           |  because they widen where agents write.
 *  Note     |  The path never goes into a log line.
 * ------------------------------------------------------------------
 */

import { SetProjectFolderRequest } from '@nvx/contracts';
import { Hono } from 'hono';
import type { AppEnv } from '../app';
import { body } from '../http/body';
import { notFound } from '../obs/errors';
import type { ProjectFolders } from './folder';

export interface FolderRouteDeps {
  folders: ProjectFolders;
  notebooks: { get(id: string): Promise<{ id: string } | undefined> };
}

export function folderRoutes(deps: FolderRouteDeps) {
  const r = new Hono<AppEnv>();
  const known = async (id: string) => {
    if (!(await deps.notebooks.get(id))) throw notFound('That notebook');
    return id;
  };

  r.get('/notebooks/:id/folder', async (c) =>
    c.json(await deps.folders.view(await known(c.req.param('id')))),
  );

  r.post('/notebooks/:id/folder/check', async (c) => {
    const id = await known(c.req.param('id'));
    return c.json(await deps.folders.verdict(id, await body(c, SetProjectFolderRequest)));
  });

  r.put('/notebooks/:id/folder', async (c) => {
    const id = await known(c.req.param('id'));
    return c.json(await deps.folders.set(id, await body(c, SetProjectFolderRequest)));
  });

  r.delete('/notebooks/:id/folder', async (c) => {
    const id = await known(c.req.param('id'));
    await deps.folders.clear(id);
    return c.body(null, 204);
  });

  return r;
}
