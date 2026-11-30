/**
 * ------------------------------------------------------------------
 *  Title    |  The branch tree node's menu
 *  Ref      |  CX1 §2 (Branch tree node)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Hand the menu what a point in the branch tree can do:
 *           |  jump to it, branch from it, compare it with where you
 *           |  are, rename the branches that end there, delete from
 *           |  it. Today's five items, in the shape every menu has.
 *  How      |  The tree owns the handlers (they need its layout and
 *           |  its compare state); this file only names them. A
 *           |  branch that is still answering cannot be branched from
 *           |  or deleted, and says so.
 * ------------------------------------------------------------------
 */

import type { Bindings, MenuTarget } from '../model';

export interface BranchNodeMenuCtx {
  id: string;
  /** The model is still writing at this point. */
  answering: boolean;
  /** You are already looking at this point. */
  here: boolean;
  /** The branches that end at this point, by name. */
  branches: readonly { id: string; name: string }[];
  jump: () => void;
  branch: () => void;
  compare: () => void;
  rename: (branchId: string) => void;
  remove: () => void;
}

export function branchNodeTarget(c: BranchNodeMenuCtx): MenuTarget {
  const bindings: Bindings = {
    'jump-here': c.jump,
    'branch-here': c.branch,
    'compare-with-here': {
      run: c.compare,
      ...(c.here ? { disabled: 'You are already here.' } : {}),
    },
    'rename-branch': c.branches.map((b) => ({ label: b.name, run: () => c.rename(b.id) })),
    'delete-from-here': c.remove,
  };
  return {
    kind: 'branchNode',
    id: c.id,
    facts: [c.answering ? 'answering' : 'idle'],
    bindings,
  };
}
