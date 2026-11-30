/**
 * ------------------------------------------------------------------
 *  Title    |  Context receipt routes
 *  Ref      |  M11 · docs/api.md (Context receipts)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  GET /messages/:id/context  what went into this answer:
 *           |       the mode, the room, each section's share, and a
 *           |       line for every note or passage looked at, kept
 *           |       or left out, with its score, source, state and
 *           |       the reason.
 *  How      |  A read, open to the paired browser and to a script
 *           |  with the install key like /explain. 404 (not found)
 *           |  for a message that is not an answer in this workspace,
 *           |  and for an answer with no receipt (written before the
 *           |  compiler, by Claude Code, or from a flow's step that
 *           |  packed nothing).
 * ------------------------------------------------------------------
 */

import { Hono } from 'hono';
import type { AppEnv } from '../app';
import { notFound } from '../obs/errors';
import type { ThreadRepo } from '../threads/repo';
import type { ContextCompiler } from './service';

export interface ContextRouteDeps {
  workspaceId: string;
  repo: Pick<ThreadRepo, 'getMessage' | 'getThread'>;
  compiler: Pick<ContextCompiler, 'receipt'>;
}

export function contextRoutes(deps: ContextRouteDeps) {
  const r = new Hono<AppEnv>();

  r.get('/messages/:id/context', async (c) => {
    const m = await deps.repo.getMessage(c.req.param('id'));
    if (!m || m.deleted_at || m.role !== 'assistant') throw notFound('That answer');
    const t = await deps.repo.getThread(m.thread_id);
    if (!t || t.workspace_id !== deps.workspaceId) throw notFound('That answer');
    const receipt = await deps.compiler.receipt(m.id);
    if (!receipt) throw notFound('The record of what went into that answer');
    return c.json(receipt);
  });

  return r;
}
