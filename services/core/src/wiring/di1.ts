/**
 * ------------------------------------------------------------------
 *  Title    |  Wiring: what an answer shows (artifacts and diagrams)
 *  Ref      |  DI1 · kept separate so main.ts stays small
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Hold the one call main.ts makes for the routes of what
 *           |  an answer carries: its artifacts (moved here unchanged
 *           |  so main.ts stays small) and its checked diagrams, and
 *           |  register diagram_emit in the tool registry.
 *  How      |  answerRoutes() builds the diagram store over the
 *           |  database, registers the tool behind the same override
 *           |  config/tools.yaml gives every tool, and returns the
 *           |  route modules for the app to mount. A thread that keeps
 *           |  its data on this computer marks its diagrams private
 *           |  (scopes: keepsLocal).
 * ------------------------------------------------------------------
 */

import type { Sql } from 'postgres';
import { artifactRoutes } from '../artifacts/routes';
import { PgArtifactStore } from '../artifacts/store';
import { diagramRoutes } from '../diagrams/routes';
import { PgDiagramStore } from '../diagrams/store';
import { diagramTool } from '../diagrams/tool';
import { keepsLocal, type ScopeResolver } from '../scopes';
import type { ThreadRepo } from '../threads/repo';
import { overrideFor, type ToolOverride, type ToolRegistry } from '../tools/registry';

export function answerRoutes(d: {
  sql: Sql;
  threads: ThreadRepo;
  tools: ToolRegistry;
  scopes: ScopeResolver;
  owner: { workspaceId: string };
  /** config/tools.yaml: `tools.diagram.emit` may change the tier. */
  overrides: Record<string, Record<string, ToolOverride>> | undefined;
}) {
  const workspaceId = d.owner.workspaceId;
  const store = new PgDiagramStore(d.sql);
  d.tools.register(
    diagramTool({
      store,
      workspaceId,
      keepsLocal: async (s) =>
        keepsLocal(await d.scopes.effective({ threadId: s.threadId, notebookId: s.notebookId })),
    }),
    overrideFor(d.overrides, 'diagram.emit'),
  );
  return [
    artifactRoutes({ store: new PgArtifactStore(d.sql), threads: d.threads, workspaceId }),
    diagramRoutes({ store, workspaceId }),
  ];
}
