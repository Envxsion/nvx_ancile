/**
 * ------------------------------------------------------------------
 *  Title    |  Undo's checkpoints in the storage list
 *  Ref      |  spec LB5 (item 7) · HI1 (one
 *           |  storage control in This computer)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Say how much disk Undo's checkpoints use (copies of the
 *           |  files an agent changed, per folder, kept for 30 days),
 *           |  and tidy them now.
 *  How      |  GET /undo/status reads the size of each folder's store;
 *           |  Tidy up packs them and forgets checkpoints older than 30
 *           |  days (POST /undo/tidy). With git missing the row says
 *           |  Undo is off. Nothing here deletes a checkpoint newer
 *           |  than 30 days, and a nearly full disk stops new ones
 *           |  without deleting any.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import type { UndoStatus } from '@nvx/contracts';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import { bytesLabel } from '../lib/format';
import { notify } from '../state/notify';

export function UndoStorageRow() {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ['undo-status'],
    queryFn: () => api.get<UndoStatus>('/undo/status'),
    staleTime: 30_000,
    retry: false,
  });
  const tidy = useMutation({
    mutationFn: () => api.post<{ packed: number; forgotten: number }>('/undo/tidy', {}),
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['undo-status'] });
      notify({
        level: 'success',
        title: 'Undo checkpoints tidied',
        body: r.forgotten
          ? `${r.forgotten} older ${r.forgotten === 1 ? 'checkpoint' : 'checkpoints'} forgotten. Nothing from the last 30 days was touched.`
          : 'Nothing was older than 30 days. The checkpoints were packed to use less room.',
      });
    },
  });
  const d = q.data;
  if (!d) return null;
  const count = d.folders.reduce((n, f) => n + f.checkpoints, 0);
  return (
    <div className="setting" data-undo-storage>
      <div className="setting__words">
        <div className="setting__label">
          <span>Undo checkpoints</span>
        </div>
        <p className="setting__desc">
          {d.enabled
            ? 'Copies of the files an agent changed, so a step or a run can be undone. Kept for 30 days.'
            : 'Undo is off because git is not installed. Nothing else is affected.'}
        </p>
      </div>
      <div className="setting__control">
        <span className="mute" data-mono>
          {d.enabled
            ? `${bytesLabel(d.total_bytes)}, ${count} ${count === 1 ? 'checkpoint' : 'checkpoints'}, ${d.folders.length} ${d.folders.length === 1 ? 'folder' : 'folders'}`
            : 'Off'}
        </span>
        {d.enabled && d.folders.length ? (
          <Button type="button" size="sm" busy={tidy.isPending} onClick={() => tidy.mutate()}>
            Tidy up
          </Button>
        ) : null}
      </div>
    </div>
  );
}
