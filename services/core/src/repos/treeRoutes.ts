/**
 * ------------------------------------------------------------------
 *  Title    |  Branch tree routes
 *  Ref      |  DESIGN.md §17 · RP1bc items 1 and 2 · docs/api.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  What the branch tree tile reads: ranges of the history
 *           |  with parents and ref names, one commit's files, and the
 *           |  ghost commits above HEAD.
 *  How      |  Read only. A range is `?skip=&limit=` (at most 500 a
 *           |  range) and a later range carries `tip`, the fingerprint
 *           |  the first one answered with.
 * ------------------------------------------------------------------
 */

import { Hono } from 'hono';
import type { AppEnv } from '../app';
import { readGhosts } from './ghosts';
import { graphLimit, graphSkip, readCommit, readGraph } from './graph';
import type { RepoService } from './service';

export function treeRoutes(repos: RepoService) {
  const r = new Hono<AppEnv>();

  /** RP1bc: one range of the tree, children before parents, with the names that point at each commit. */
  r.get('/repos/:id/graph', async (c) => {
    const repo = await repos.get(c.req.param('id'));
    return c.json(
      await readGraph(repo.root, {
        skip: graphSkip(c.req.query('skip')),
        limit: graphLimit(c.req.query('limit')),
        tip: c.req.query('tip') ?? null,
      }),
    );
  });

  /** RP1bc: one commit opened from the tree: its message and the files it changed. */
  r.get('/repos/:id/commits/:sha', async (c) => {
    const repo = await repos.get(c.req.param('id'));
    return c.json(await readCommit(repo.root, c.req.param('sha')));
  });

  /** RP1bc: work above HEAD that is not a commit yet: an agent's checkpoints, and other changes in the folder. */
  r.get('/repos/:id/ghosts', async (c) => {
    const repo = await repos.get(c.req.param('id'));
    return c.json(await readGhosts(repo.root, await repos.status(repo.id), repos.extras.ghosts));
  });

  return r;
}
