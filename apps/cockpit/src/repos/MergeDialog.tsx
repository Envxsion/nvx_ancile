/**
 * ------------------------------------------------------------------
 *  Title    |  Merge a branch in
 *  Ref      |  DESIGN.md §17 · RP1a item 2 · docs/repos.md
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Choose a branch to merge into the current one and see,
 *           |  before anything is touched, which files would conflict.
 *  How      |  The preview is Core's (`git merge-tree`, Git 2.38 or
 *           |  newer), read when a branch is chosen. With an older Git
 *           |  it says "Update Git to preview conflicts" and the merge
 *           |  still works. A merge that stops on conflicts leaves the
 *           |  repository mid-merge: the panel then shows Abort.
 * ------------------------------------------------------------------
 */

import { Button, Dialog, Select } from '@nvx/aperture';
import type { MergePreview } from '@nvx/contracts';
import { useEffect, useState } from 'react';
import { useLayer } from '../keys/dispatch';
import { ApiCallError } from '../lib/api';
import { useMergePreview, useRepoBranches } from './data';
import type { Run } from './run';

const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

/** What the preview says, in a sentence; the conflicting files are listed beneath it. */
export function previewWords(p: MergePreview): string {
  switch (p.state) {
    case 'conflicts':
      return `${plural(p.conflicts.length, 'file')} would conflict. ${plural(p.commits, 'commit')} would come in.`;
    case 'clean':
      return `No conflicts. ${plural(p.commits, 'commit')} would come in.`;
    case 'fast_forward':
      return `No conflicts. ${p.into ?? 'This branch'} would move forward by ${plural(p.commits, 'commit')}.`;
    case 'up_to_date':
    case 'unrelated':
      return p.message ?? '';
    default:
      return p.message ?? 'Git could not preview this merge.';
  }
}

export function MergeDialog({
  repoId,
  current,
  open,
  busy,
  run,
  onClose,
}: {
  repoId: string;
  current: string | null;
  open: boolean;
  busy: string | null;
  run: Run;
  onClose: () => void;
}) {
  useLayer(open);
  const [branch, setBranch] = useState('');
  const branches = useRepoBranches(repoId, open);
  const preview = useMergePreview(repoId, open && branch ? branch : null);
  useEffect(() => {
    if (!open) setBranch('');
  }, [open]);

  const options = (branches.data ?? []).filter((b) => !b.current);
  const p = preview.data;
  const blocked = !p || p.state === 'up_to_date' || p.state === 'unrelated';
  const failed = preview.error instanceof ApiCallError ? preview.error.body.error : null;

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={`Merge a branch into ${current ?? 'this branch'}`}
      description="Pick the branch to bring in. You see which files would conflict before anything changes."
      footer={
        <>
          <Button type="button" variant="quiet" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="primary"
            disabled={!branch || blocked || !!busy || preview.isPending}
            onClick={() => {
              onClose();
              void run('Merging', { op: 'merge', branch }, `Merged ${branch}`);
            }}
          >
            {branch ? `Merge ${branch}` : 'Merge'}
          </Button>
        </>
      }
    >
      <div className="repo__merge">
        <Select
          size="sm"
          value={branch}
          aria-label="Branch to merge in"
          onChange={(e) => setBranch(e.target.value)}
        >
          <option value="">Choose a branch</option>
          {options.map((b) => (
            <option key={`${b.remote}:${b.name}`} value={b.name}>
              {b.name}
            </option>
          ))}
        </Select>
        {branch && preview.isPending ? <p className="mute">Checking for conflicts…</p> : null}
        {failed ? (
          <p className="repo__warn">
            {failed.title}. {failed.hint}
          </p>
        ) : null}
        {p ? (
          <>
            <p className={p.state === 'conflicts' ? 'repo__warn' : 'mute'} role="status">
              {previewWords(p)}
            </p>
            {!p.supported && p.state !== 'up_to_date' ? (
              <p className="mute">The merge itself still works: if it conflicts, you can abort it.</p>
            ) : null}
            {p.state === 'conflicts' ? (
              <ul className="repo__conflicts">
                {p.conflicts.slice(0, 50).map((f) => (
                  <li key={f}>
                    <code title={f}>{f}</code>
                  </li>
                ))}
              </ul>
            ) : null}
          </>
        ) : null}
      </div>
    </Dialog>
  );
}
