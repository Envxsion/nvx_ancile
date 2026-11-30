/**
 * ------------------------------------------------------------------
 *  Title    |  A half-done operation
 *  Ref      |  DESIGN.md §17 · RP1a item 2 · RP1bc item 3 · docs/repos.md
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  When a merge, rebase, cherry-pick or revert stopped (or
 *           |  a stash left conflicts), say so once, with the two ways
 *           |  on: Resolve conflicts (side by side) and Abort.
 *  How      |  Moved out of RepoPanel.tsx, which still exports it. With
 *           |  a `repoId` the Resolve button opens the resolver; without
 *           |  one (a screen that has no repository id to hand) only
 *           |  Abort is offered, as in RP1a. Abort goes through the same
 *           |  operation for every half-done kind.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import type { RepoStatus } from '@nvx/contracts';
import { useState } from 'react';
import { Icon } from '../ui/Icon';
import { ConflictDialog } from './ConflictResolver';
import type { Run } from './run';

const WORDS = {
  merge: { noun: 'merge', done: 'Merge aborted', doing: 'Aborting the merge' },
  rebase: { noun: 'rebase', done: 'Rebase aborted', doing: 'Aborting the rebase' },
  'cherry-pick': { noun: 'cherry-pick', done: 'Cherry-pick aborted', doing: 'Aborting the cherry-pick' },
  revert: { noun: 'revert', done: 'Revert aborted', doing: 'Aborting the revert' },
} as const;

/** A merge (or rebase, cherry-pick, revert) that stopped: resolve it, or abort it. */
export function OperationNote({
  status,
  busy,
  run,
  repoId,
}: {
  status: RepoStatus;
  busy: string | null;
  run: Run;
  repoId?: string;
}) {
  const [resolving, setResolving] = useState(false);
  const op = status.operation;
  const clashing = status.files.filter((f) => f.staged === 'U');
  if (!op) {
    // Changes brought back from a stash that clash have no operation of their own, but they are in conflict.
    if (!repoId || clashing.length === 0) return null;
    return (
      <div className="repo__warn repo__merging" role="status">
        <Icon name="warn" size={13} />
        <span>
          {clashing.length} {clashing.length === 1 ? 'file clashes' : 'files clash'} with your changes.
        </span>
        <Button
          type="button"
          size="sm"
          variant="primary"
          disabled={!!busy}
          onClick={() => setResolving(true)}
        >
          Resolve conflicts
        </Button>
        <ConflictDialog
          repoId={repoId}
          open={resolving}
          busy={busy}
          run={run}
          onClose={() => setResolving(false)}
        />
      </div>
    );
  }
  const w = WORDS[op];
  return (
    <div className="repo__warn repo__merging" role="status">
      <Icon name="warn" size={13} />
      <span>
        {clashing.length > 0
          ? `${op === 'merge' ? 'Merge' : `A ${w.noun}`} stopped: ${clashing.length} ${clashing.length === 1 ? 'file has' : 'files have'} conflicts. Resolve them, or abort.`
          : op === 'merge'
            ? 'A merge is waiting for its commit. Finish it, or abort.'
            : `A ${w.noun} is waiting. Continue it, or abort.`}
      </span>
      {repoId ? (
        <Button
          type="button"
          size="sm"
          variant="primary"
          disabled={!!busy}
          onClick={() => setResolving(true)}
        >
          {clashing.length > 0 ? 'Resolve conflicts' : op === 'merge' ? 'Finish merge' : 'Continue'}
        </Button>
      ) : null}
      <Button
        type="button"
        size="sm"
        disabled={!!busy}
        onClick={() => void run(w.doing, { op: 'merge_abort' }, w.done)}
      >
        {op === 'merge' ? 'Abort merge' : `Abort ${w.noun}`}
      </Button>
      {repoId ? (
        <ConflictDialog
          repoId={repoId}
          open={resolving}
          busy={busy}
          run={run}
          onClose={() => setResolving(false)}
        />
      ) : null}
    </div>
  );
}
