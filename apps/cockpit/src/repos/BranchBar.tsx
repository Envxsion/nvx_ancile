/**
 * ------------------------------------------------------------------
 *  Title    |  Branch bar and Sync
 *  Ref      |  DESIGN.md §17 · RP1a items 1, 2, 4, 5 · docs/repos.md
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The top of the Repo panel: which branch you are on,
 *           |  how far ahead or behind it is, and one Sync button that
 *           |  always shows the single next step (Fetch, Pull, Push or
 *           |  Publish branch). Beside it, a quiet menu for merging a
 *           |  branch in, comparing two, and, only when NVX Ancile
 *           |  rewrote the branch, a force push.
 *  How      |  The step comes from Core (GET /repos/:id/sync); this
 *           |  draws it. A diverged branch reads Pull; after the pull
 *           |  the button reads Push. Switching branch with changes in
 *           |  the folder asks first: bring them, or leave them here
 *           |  (a stash that is offered back when you return).
 *  Note     |  QU1: no new always-visible words beyond the one button
 *           |  label. The reason a button is off shows only then.
 * ------------------------------------------------------------------
 */

import { Button, Dialog, IconButton, Input } from '@nvx/aperture';
import type { RepoStatus, RepoSync } from '@nvx/contracts';
import { useState } from 'react';
import { useLayer } from '../keys/dispatch';
import { ConfirmDialog } from '../ui/Confirm';
import { Icon, type IconName } from '../ui/Icon';
import { DropMenu } from '../ui/Menu';
import { Skeleton } from '../ui/primitives';
import { CompareDialog } from './CompareDialog';
import { useRepoBranches, useStashes, useSync } from './data';
import { MergeDialog } from './MergeDialog';
import type { Run } from './run';

const STEP_ICON: Record<RepoSync['action'], IconName> = {
  fetch: 'refetch',
  pull: 'arrowDown',
  push: 'arrowUp',
  publish: 'arrowUp',
  none: 'refetch',
};

/** What a step says it did, once it has. */
function doneWords(sync: RepoSync, status: RepoStatus): string | undefined {
  switch (sync.action) {
    case 'pull':
      return 'Pulled';
    case 'push':
      return `Pushed ${status.branch ?? ''}`.trim();
    case 'publish':
      return `Published ${status.branch ?? 'the branch'}`;
    case 'fetch':
      return 'Fetched';
    default:
      return undefined;
  }
}

export function BranchBar({
  repoId,
  status,
  busy,
  run,
}: {
  repoId: string;
  status: RepoStatus;
  busy: string | null;
  run: Run;
}) {
  const [picking, setPicking] = useState(false);
  const [name, setName] = useState('');
  const [switchTo, setSwitchTo] = useState<string | null>(null);
  const branches = useRepoBranches(repoId, picking);
  const locals = (branches.data ?? []).filter((b) => !b.remote);

  const go = (branch: string, changes?: 'bring' | 'leave') =>
    run('Switching', { op: 'switch', branch, ...(changes && { changes }) }, `On ${branch}`).then(() =>
      setPicking(false),
    );

  return (
    <section className="repo__section repo__branchbar" data-tour="repo-branch">
      <div className="repo__branch">
        <Icon name="branch" size={14} />
        <button
          type="button"
          className="repo__branch-name"
          aria-expanded={picking}
          onClick={() => setPicking((v) => !v)}
          title="Switch branch"
        >
          {status.branch ?? `detached at ${status.head?.slice(0, 7) ?? '?'}`}
          <Icon name="chevronDown" size={11} />
        </button>
        <span className="repo__ab mute" data-num>
          {status.upstream ? (
            <>
              <span title="Commits to push">↑{status.ahead}</span>{' '}
              <span title="Commits to pull">↓{status.behind}</span>
            </>
          ) : (
            'not pushed yet'
          )}
        </span>
      </div>
      <SyncControl repoId={repoId} status={status} busy={busy} run={run} />
      {picking ? (
        <div className="repo__picker">
          {branches.isPending ? (
            <Skeleton lines={2} label="Loading branches" />
          ) : (
            <ul className="repo__branches">
              {locals.map((b) => (
                <li key={b.name}>
                  <button
                    type="button"
                    className="repo__branch-opt"
                    data-current={b.current || undefined}
                    disabled={b.current || !!busy}
                    onClick={() => (status.files.length > 0 ? setSwitchTo(b.name) : void go(b.name))}
                  >
                    {b.current ? <Icon name="check" size={12} /> : <span className="repo__spacer" />}
                    {b.name}
                  </button>
                </li>
              ))}
            </ul>
          )}
          <form
            className="repo__add"
            onSubmit={(e) => {
              e.preventDefault();
              if (!name.trim()) return;
              // A new branch starts from here, with what you have changed: nothing to ask.
              void run(
                'Creating the branch',
                { op: 'switch', branch: name.trim(), create: true },
                `On ${name.trim()}`,
              ).then(() => {
                setName('');
                setPicking(false);
              });
            }}
          >
            <Input
              size="sm"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="new-branch-name"
              aria-label="New branch name"
              spellCheck={false}
            />
            <Button type="submit" size="sm" disabled={!name.trim() || !!busy}>
              Create and switch
            </Button>
          </form>
        </div>
      ) : null}
      <StashBack repoId={repoId} branch={status.branch} busy={busy} run={run} />
      <SwitchChoice
        to={switchTo}
        from={status.branch}
        files={status.files.length}
        onChoose={(changes) => {
          const to = switchTo;
          setSwitchTo(null);
          if (to) void go(to, changes);
        }}
        onClose={() => setSwitchTo(null)}
      />
    </section>
  );
}

/** The one button, and the menu of what else can be done from here. */
function SyncControl({
  repoId,
  status,
  busy,
  run,
}: {
  repoId: string;
  status: RepoStatus;
  busy: string | null;
  run: Run;
}) {
  const sync = useSync(repoId);
  const s = sync.data;
  const [merging, setMerging] = useState(false);
  const [comparing, setComparing] = useState(false);
  const [forcing, setForcing] = useState(false);
  const off = !s || s.action === 'none';

  return (
    <div className="repo__sync" data-tour="repo-sync">
      <div className="repo__acts">
        <Button
          type="button"
          size="sm"
          variant={off ? 'secondary' : 'primary'}
          disabled={!!busy || off}
          data-busy={busy === 'Syncing' || undefined}
          title={s?.detail}
          onClick={() => s && void run('Syncing', { op: 'sync' }, doneWords(s, status))}
        >
          <Icon name={STEP_ICON[s?.action ?? 'none']} size={12} /> {s?.label ?? 'Sync'}
          {s && s.action === 'pull' && s.behind > 0 ? (
            <span data-num className="repo__count">
              {s.behind}
            </span>
          ) : null}
          {s && s.action === 'push' && s.ahead > 0 ? (
            <span data-num className="repo__count">
              {s.ahead}
            </span>
          ) : null}
        </Button>
        <DropMenu
          items={[
            ...(s && s.action !== 'fetch'
              ? [
                  {
                    label: 'Fetch',
                    icon: 'refetch' as const,
                    onSelect: () => void run('Fetching', { op: 'fetch' }, 'Fetched'),
                  },
                ]
              : []),
            {
              label: `Merge a branch into ${status.branch ?? 'this branch'}…`,
              icon: 'merge',
              disabled: !status.branch || !!status.operation,
              onSelect: () => setMerging(true),
            },
            { label: 'Compare branches…', icon: 'compare', onSelect: () => setComparing(true) },
            ...(s?.force.available
              ? [
                  { kind: 'separator' as const },
                  {
                    label: 'Force push…',
                    icon: 'arrowUp' as const,
                    danger: true,
                    onSelect: () => setForcing(true),
                  },
                ]
              : []),
          ]}
          trigger={
            <IconButton type="button" size="xs" label="More ways to sync" data-tour="repo-more">
              <Icon name="more" size={14} />
            </IconButton>
          }
        />
      </div>
      {s?.disabled_reason ? <p className="repo__hint mute">{s.disabled_reason}</p> : null}
      <MergeDialog
        repoId={repoId}
        current={status.branch}
        open={merging}
        busy={busy}
        run={run}
        onClose={() => setMerging(false)}
      />
      <CompareDialog
        repoId={repoId}
        current={status.branch}
        open={comparing}
        onClose={() => setComparing(false)}
      />
      <ConfirmDialog
        copy={
          forcing
            ? {
                title: `Force push ${status.branch ?? 'this branch'}?`,
                body: (
                  <>
                    NVX Ancile rewrote this branch, so it no longer matches{' '}
                    <span data-num>{status.upstream}</span>. A force push replaces the remote branch with
                    yours, and commits only the remote has are lost. It uses <code>--force-with-lease</code>,
                    so it stops if someone pushed since you last fetched.
                  </>
                ),
                action: 'Force push',
              }
            : null
        }
        onConfirm={() => void run('Force pushing', { op: 'force_push' }, 'Force pushed')}
        onClose={() => setForcing(false)}
      />
    </div>
  );
}

/** Changes left on this branch when you switched away, offered back. */
function StashBack({
  repoId,
  branch,
  busy,
  run,
}: {
  repoId: string;
  branch: string | null;
  busy: string | null;
  run: Run;
}) {
  const stashes = useStashes(repoId, branch);
  const first = stashes.data?.[0];
  if (!first) return null;
  const n = first.files.length;
  return (
    <p className="repo__stash">
      <Icon name="archive" size={13} />
      <span>
        You left changes on {first.branch}
        {n > 0 ? ` (${n} ${n === 1 ? 'file' : 'files'})` : ''}.
      </span>
      <Button
        type="button"
        variant="link"
        disabled={!!busy}
        onClick={() =>
          void run(
            'Bringing your changes back',
            { op: 'stash_apply', sha: first.sha },
            'Your changes are back',
          )
        }
      >
        Bring them back
      </Button>
    </p>
  );
}

/** Switching with changes in the folder: bring them along, or leave them on this branch. */
export function SwitchChoice({
  to,
  from,
  files,
  onChoose,
  onClose,
}: {
  to: string | null;
  from: string | null;
  files: number;
  onChoose: (changes: 'bring' | 'leave') => void;
  onClose: () => void;
}) {
  useLayer(to !== null);
  return (
    <Dialog
      open={to !== null}
      onOpenChange={(o) => !o && onClose()}
      title={`Switch to ${to ?? ''}`}
      description={`You have changes in ${files} ${files === 1 ? 'file' : 'files'}. What should happen to them?`}
      footer={
        <>
          <Button type="button" variant="quiet" onClick={onClose}>
            Cancel
          </Button>
          <Button type="button" onClick={() => onChoose('leave')}>
            Leave them on {from ?? 'this branch'}
          </Button>
          <Button type="button" variant="primary" onClick={() => onChoose('bring')}>
            Bring them to {to}
          </Button>
        </>
      }
    >
      <p className="mute">
        Leaving them keeps the changes in a stash on {from ?? 'this branch'}; it is offered back when you
        return. Bringing them moves them along, and if they clash with {to}, nothing moves.
      </p>
    </Dialog>
  );
}
