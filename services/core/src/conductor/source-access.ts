/**
 * ------------------------------------------------------------------
 *  Title    |  What the source tools may reach
 *  Ref      |  ROADMAP.md S1 · docs/scopes.md · docs/notebooks.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Decide, at the moment a source tool runs, which
 *           |  notebooks it may touch: the thread's own and the ones
 *           |  context links lend, and which of their sources.
 *  How      |  The same rules retrieval uses before every turn
 *           |  (conductor/pipeline.ts retrieve): the scope's source
 *           |  list, links checked against both scopes now (a link
 *           |  to a private notebook is refused unless the reader
 *           |  keeps its data on this computer), and "keeps local"
 *           |  so a query is embedded here. Read again for every
 *           |  call, because a scope can change while a turn runs.
 *  Note     |  A scope or a link that cannot be read gives no access
 *           |  to the linked notebooks; the thread's own sources
 *           |  follow its scope as far as it could be read.
 * ------------------------------------------------------------------
 */

import type { SourceAccess } from '../knowledge/source-tools';
import type { TurnLinks } from '../links/service';
import { logFor } from '../obs/logger';
import { allowedSources, keepsLocal, type ScopeResolver } from '../scopes';
import type { ToolScope } from '../tools/registry';

const log = logFor('source-access');

export interface SourceAccessDeps {
  scopes?: ScopeResolver | undefined;
  links?: { forTurn(threadId: string): Promise<TurnLinks> } | undefined;
  notebookTitle?: ((id: string) => Promise<string | null>) | undefined;
}

export function sourceAccess(
  deps: SourceAccessDeps,
): (scope: ToolScope | undefined) => Promise<SourceAccess> {
  return async (scope) => {
    const notebookId = scope?.notebookId ?? null;
    const threadId = scope?.threadId ?? null;
    const linked =
      threadId && deps.links
        ? ((
            await deps.links.forTurn(threadId).catch((err: unknown) => {
              log.warn({ err }, 'context links could not be read; the tool reads without them');
              return null;
            })
          )?.notebooks ?? [])
        : [];
    const effective =
      notebookId && threadId
        ? await deps.scopes?.effective({ notebookId, threadId }).catch(() => undefined)
        : undefined;
    const sourceIds = effective ? allowedSources(effective, undefined) : undefined;
    const readerScope =
      effective ??
      (threadId && deps.scopes
        ? await deps.scopes.effective({ threadId }).catch(() => undefined)
        : undefined);
    // A scope that was asked for and could not be read keeps its data here.
    const localOnly = readerScope ? keepsLocal(readerScope) : !!(threadId && deps.scopes);
    // A scope that limits sources to none leaves the notebook's own unreadable.
    const ownAllowed = !!notebookId && !(effective?.scope.sources && !sourceIds?.length);
    const title = notebookId ? ((await deps.notebookTitle?.(notebookId).catch(() => null)) ?? null) : null;
    return {
      own: ownAllowed && notebookId ? { notebookId, title, sourceIds } : null,
      linked,
      localOnly,
    };
  };
}
