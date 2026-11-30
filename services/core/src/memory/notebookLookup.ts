/**
 * ------------------------------------------------------------------
 *  Title    |  Notebooks, with whether each is private
 *  Ref      |  M6 · EF1 §1 (Reads and writes)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Memory tells whose a PROJECTS file is (and so whether
 *           |  it is private) from the notebook it belongs to. The
 *           |  Memory list and a transfer between notebooks both ask
 *           |  for every notebook with that flag.
 *  How      |  One question for the notebooks and one for which of
 *           |  them are private, however many there are.
 * ------------------------------------------------------------------
 */

import type { NotebookRepo } from '../notebooks/repo';
import type { ScopeStore } from '../scopes';

export interface NotebookWithPrivacy {
  id: string;
  slug: string;
  title: string;
  private: boolean;
}

export function notebookLookup(deps: {
  workspaceId: string;
  notebooks: Pick<NotebookRepo, 'list'>;
  scopes: Pick<ScopeStore, 'privateAmong'>;
}): () => Promise<NotebookWithPrivacy[]> {
  return async () => {
    const list = await deps.notebooks.list(deps.workspaceId);
    const priv = await deps.scopes.privateAmong(list.map((n) => n.id));
    return list.map((n) => ({ id: n.id, slug: n.slug, title: n.title, private: priv.has(n.id) }));
  };
}
