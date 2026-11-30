/**
 * ------------------------------------------------------------------
 *  Title    |  Wiring: the folders a notebook can reach (RP2b)
 *  Ref      |  RP2b · wiring/w22.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Kept separate so main.ts stays small: reach/ is put together
 *           |  here and main.ts calls `w22.wireReach(...)` once.
 *  How      |  Builds the store and service, then plugs them in where
 *           |  they take effect: the project folder every consumer
 *           |  asks for (linked folders become roots, read only ones
 *           |  are marked for the gate), the folder-set hook (what a
 *           |  folder's own files point at is offered), the undo
 *           |  wrapper (a write in a linked folder or scratch gets its
 *           |  own checkpoint), the tool registry (a tool that could
 *           |  not reach a folder says "Link it?" with a card), the
 *           |  daily scratch clean-up, and the routes.
 *  Note     |  Reads the autonomy tier and the taint ledger at the
 *           |  moment of each offer. The Downloads folder is the
 *           |  person's own (home/Downloads). Nothing is created at
 *           |  start but the router and one hourly timer.
 * ------------------------------------------------------------------
 */

import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Sql } from 'postgres';
import type { ProjectFolders } from '../notebooks/folder';
import { logFor } from '../obs/logger';
import { posixOf } from '../permissions/project';
import type { TaintLedger } from '../permissions/taint';
import type { Autonomy } from '../permissions/tiers';
import { explainBlocked } from '../reach/explain';
import { personMessage } from '../reach/hooks';
import { reachRoutes } from '../reach/routes';
import { tidyScratch } from '../reach/scratch';
import { ReachService } from '../reach/service';
import { PgReachStore } from '../reach/store';
import { getEffectiveScope, type PgScopeStore } from '../scopes';
import type { Undo } from '../undo/wire';

const log = logFor('reach');

export interface ReachWireDeps {
  sql: Sql;
  projectFolders: ProjectFolders;
  undo: Undo;
  autonomy: Autonomy;
  scopeStore: PgScopeStore;
  taintLedger: Pick<TaintLedger, 'state' | 'files'>;
}

/**
 * The autonomy tier a notebook or thread runs under for the reach checks. A notebook whose privacy cannot be
 * read counts as private (the stricter tier), never as open.
 */
export function reachTier(d: {
  autonomy: Pick<Autonomy, 'for'>;
  scopeStore: Pick<PgScopeStore, 'isPrivate'>;
}) {
  return async (a: { notebookId?: string | null; threadId?: string | null }) =>
    d.autonomy.for({
      notebookId: a.notebookId ?? null,
      threadId: a.threadId ?? null,
      private: a.notebookId ? await d.scopeStore.isPrivate(a.notebookId).catch(() => true) : false,
    }).tier;
}

export function wireReach(d: ReachWireDeps) {
  const { undo } = d;
  const store = new PgReachStore(d.sql);
  const downloadsDir = () => join(homedir(), 'Downloads');
  const tierFor = reachTier(d);

  const reach = new ReachService({
    store,
    home: homedir,
    dataDir: undo.dataDir,
    downloadsDir,
    workspaceDir: undo.workspace.dir,
    isPrivate: (nb) => d.scopeStore.isPrivate(nb),
    scopeFolders: async (nb) => (await getEffectiveScope(d.scopeStore, { notebookId: nb })).scope.folders,
    excluded: (p) => d.projectFolders.keptOutOf(p).catch(() => false),
    tierOf: tierFor,
    tainted: async (a) =>
      !!(await d.taintLedger.state({ runId: a.runId ?? null, threadId: a.threadId ?? null })),
    mainFolders: () => d.projectFolders.mainFolders(),
    recent: async (nb) => (await d.projectFolders.recent(nb)).filter((r) => r.exists).map((r) => r.path),
    snapshot: (a) => undo.service.begin({ runId: a.runId, folder: a.folder, engine: 'reach' }),
    step: async (a) => void (await undo.service.step({ ...a, engine: 'reach', effects: [] })),
  });

  // The project folder every consumer asks for now includes the folders linked beside it.
  d.projectFolders.linkedFor = (nb) => reach.linkedFor(nb);
  // A folder was set: what its own files point at is offered (the tier decides what happens to each).
  d.projectFolders.afterSet = (nb) => void reach.fromCode(nb).catch(() => undefined);
  // A file written in a linked folder or in scratch gets its own baseline and checkpoint (one click undoes it).
  undo.setLinked({
    before: (a) => reach.beforeWrite(a),
    after: (a) => reach.afterWrite(a),
  });
  // A tool that could not reach a folder the person already has says so in one line, with a card to link it.
  undo.tools.addFailure(explainBlocked(reach));
  // The person's own words name folders and repositories; what they name is offered once the answer is saved.
  personMessage.set((m) => void reach.fromMessage(m).catch(() => undefined));

  // Scratch folders are tidied by tier, with a checkpoint first, once an hour.
  const tidy = () =>
    void tidyScratch({
      workspaceDir: undo.workspace.dir,
      tierOf: async (threadId) =>
        tierFor({ notebookId: (await d.scopeStore.threadNotebook(threadId)) ?? null, threadId }),
      snapshot: (a) => undo.service.begin({ runId: a.runId, folder: a.folder, engine: 'reach' }),
    }).catch((err) => log.warn({ err }, 'scratch folders could not be tidied'));
  setTimeout(tidy, 60_000).unref();
  setInterval(tidy, 60 * 60_000).unref();

  const routes = reachRoutes({
    reach,
    downloads: {
      dir: downloadsDir,
      markOutside: (p) => d.taintLedger.files.add([{ path: posixOf(p), tree: false }], 'download'),
    },
    notebooks: { get: async (id) => ((await d.scopeStore.notebookExists(id)) ? { id } : undefined) },
    workspaceDir: undo.workspace.dir,
    projectDir: async (nb) => {
      const f = await d.projectFolders.resolveProjectFolder({ notebookId: nb }).catch(() => null);
      return f?.state === 'ready' ? f.path : null;
    },
  });
  return { reach, routes };
}
