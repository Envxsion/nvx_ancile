/**
 * ------------------------------------------------------------------
 *  Title    |  Wiring: one project folder per notebook (WS3)
 *  Ref      |  WS3 · kept separate so main.ts stays small
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Hold the construction of ProjectFolders that main.ts
 *           |  used to carry inline, so main.ts stays
 *           |  small. Behaviour is unchanged.
 *  How      |  wireProjectFolders() builds the folder store and the
 *           |  service over the things it needs from the rest of Core:
 *           |  Claude Code's exclusions and projects, the registered
 *           |  repositories as suggestions, and the import binder that
 *           |  routes a folder's Claude Code sessions to its notebook.
 *  Note     |  Every consumer asks the service for a notebook's folder
 *           |  at the moment it needs it; nothing is cached here.
 * ------------------------------------------------------------------
 */

import type { Sql } from 'postgres';
import type { ClaudeCodeStore } from '../claudecode/store';
import { importBinder, PgFolderStore, ProjectFolders } from '../notebooks/folder';

type FolderDeps = ConstructorParameters<typeof ProjectFolders>[0];

interface FolderWiring {
  sql: Sql;
  owner: { workspaceId: string };
  scopeStore: FolderDeps['scopes'];
  notebooks: FolderDeps['notebooks'];
  stateStore: FolderDeps['state'];
  events: NonNullable<FolderDeps['bus']>;
  dataDir: string;
  claudeCode: { service: { folderExcluded?: (path: string) => Promise<boolean> } };
  claudeCodeStore: ClaudeCodeStore;
  repos: { list(): Promise<{ root: string }[]> };
}

/** What main.ts calls: the one project folder per notebook, with Claude Code's exclusions applied. */
export function wireProjectFolders(d: FolderWiring): ProjectFolders {
  const excluded = async (p: string) => (await d.claudeCode.service.folderExcluded?.(p)) ?? false;
  return new ProjectFolders({
    store: new PgFolderStore(d.sql),
    scopes: d.scopeStore,
    notebooks: d.notebooks,
    state: d.stateStore,
    bus: d.events,
    dataDir: () => d.dataDir,
    excluded,
    suggestions: async () => [
      ...(await d.claudeCodeStore.projects(d.owner.workspaceId)).map((p) => ({
        path: p.cwd,
        source: 'claude_code' as const,
      })),
      ...(await d.repos.list()).map((r) => ({ path: r.root, source: 'repo' as const })),
    ],
    bind: importBinder({ workspaceId: d.owner.workspaceId, store: d.claudeCodeStore, excluded }),
  });
}
