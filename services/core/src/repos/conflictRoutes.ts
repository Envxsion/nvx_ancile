/**
 * ------------------------------------------------------------------
 *  Title    |  Conflict resolution routes
 *  Ref      |  DESIGN.md §17 · RP1bc items 3 and 4 · docs/api.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  What the resolver reads: the files a stopped merge (or
 *           |  rebase) is in conflict on, one file's parts side by
 *           |  side, and, on request, a model's advice part by part.
 *           |  Choosing Continue is the `merge_continue` operation of
 *           |  `POST /repos/:id/actions`.
 *  How      |  Reading writes nothing. The advice is the paired
 *           |  browser's alone (it sends file text to a model), and
 *           |  never a file: only a choice and a reason per part.
 * ------------------------------------------------------------------
 */

import { AncileError, SuggestConflictRequest } from '@nvx/contracts';
import { Hono } from 'hono';
import type { AppEnv } from '../app';
import { body } from '../http/body';
import { listConflicts, readConflict } from './conflicts';
import type { RepoService } from './service';
import { suggestResolution } from './suggest';

export function conflictRoutes(repos: RepoService) {
  const r = new Hono<AppEnv>();

  /** RP1bc: the files in conflict, what each side is called, and what is half done. */
  r.get('/repos/:id/conflicts', async (c) => {
    const repo = await repos.get(c.req.param('id'));
    return c.json(await listConflicts(repo.root, await repos.status(repo.id)));
  });

  /** RP1bc: one file's text and conflicting parts, with a fingerprint to send back with the choices. */
  r.get('/repos/:id/conflicts/file', async (c) => {
    const path = c.req.query('path');
    if (!path)
      throw new AncileError({
        code: 'repo.bad_path',
        title: 'Which file?',
        hint: 'Give the path relative to the repository root, like ?path=src/app.ts.',
        status: 400,
        errorClass: 'permanent',
      });
    const repo = await repos.get(c.req.param('id'));
    return c.json(await readConflict(repo.root, await repos.status(repo.id), path));
  });

  /**
   * RP1bc: advice for each part of one file, on request. It sends file text to a model, so it is the paired
   * browser's alone (localAuth SESSION_WRITES); it answers choices and reasons only and never writes the file.
   */
  r.post('/repos/:id/conflicts/suggest', async (c) => {
    const req = await body(c, SuggestConflictRequest);
    const repo = await repos.get(c.req.param('id'));
    return c.json(
      await suggestResolution(
        repo.root,
        await repos.status(repo.id),
        repo.id,
        req.path,
        req.digest,
        repos.extras,
      ),
    );
  });

  return r;
}
