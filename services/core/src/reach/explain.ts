/**
 * ------------------------------------------------------------------
 *  Title    |  Reach: a blocked reach says what to do
 *  Ref      |  RP2b item 4 · tools/registry.ts `addFailure`
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A file tool that cannot leave the folders its notebook
 *           |  reaches fails with "That path leaves the folder this
 *           |  agent may use". When the path is inside a folder the
 *           |  person already has, that is a bare failure for what is
 *           |  one tap to fix: "I can't reach payments-api yet. Link
 *           |  it?", with the card behind it.
 *  How      |  `explainBlocked` is a registry failure step: for a path
 *           |  escape of a file tool in a notebook, it asks the
 *           |  service for the fix and throws `reach.not_linked` in
 *           |  its place. A path that is not inside one of the
 *           |  person's folders keeps its original words.
 *  Note     |  The offer is always a card (the model's own call is
 *           |  not the person's), and a thread that has read outside
 *           |  text is told it will not be offered one.
 * ------------------------------------------------------------------
 */

import { isAbsolute, resolve } from 'node:path';
import { AncileError } from '@nvx/contracts';
import type { ExecFailed } from '../tools/registry';
import { reachErrors } from './errors';
import type { ReachService } from './service';

const WRITES = /\.(write|delete|move|exec|chmod)$/;

export const explainBlocked =
  (reach: Pick<ReachService, 'blocked'>): ExecFailed =>
  async (spec, args, ctx, err) => {
    if (!(err instanceof AncileError) || err.code !== 'fs.path_escape') return null;
    const raw = (args as { path?: unknown } | null)?.path;
    const notebookId = ctx.scope?.notebookId;
    if (!notebookId || typeof raw !== 'string' || !raw) return null;
    const path = isAbsolute(raw) ? raw : resolve(ctx.scope?.project?.dir ?? '.', raw);
    const fix = await reach.blocked({
      notebookId,
      threadId: ctx.scope?.threadId ?? null,
      runId: ctx.runId ?? null,
      path,
      write: WRITES.test(spec.action),
    });
    if (!fix.known) return null; // not one of the person's folders: the original words stand
    return reachErrors.notLinked(
      fix.text,
      fix.offer
        ? 'Choose “Link it” on the card, or open the notebook’s folders.'
        : 'Open the notebook’s folders to link it.',
      { offer_id: fix.offer?.id ?? null },
    );
  };
