/**
 * ------------------------------------------------------------------
 *  Title    |  Settings: Backups and the tested restore
 *  Ref      |  0.2.0 row DR1 · contracts/recovered.ts (backups.status)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A backup nobody has restored is a hope. Say when the
 *           |  latest one was last restored as a test and whether it
 *           |  passed, or what failed and what to do. One home for
 *           |  backing up now and testing now.
 *  How      |  GET /system/backup-test (polled while a test runs).
 *           |  The sentence is testedLine() in lib/recovery.ts; the
 *           |  checks sit behind a disclosure, quiet by default. The
 *           |  weekly backup and test are fixed safety work; this
 *           |  only shows them and lets you run one now.
 *  Note     |  A test restores into a scratch database and drops it:
 *           |  it never touches your data, and it waits while memory
 *           |  or disk is low.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import type { system } from '@nvx/contracts';
import type { RestoreTestStatus } from '@nvx/contracts/recovery';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../../lib/api';
import { queryClient } from '../../lib/query';
import { cancelRestoreTest, testedLine, testRestoreNow, useRestoreTest } from '../../lib/recovery';
import { reportFailure } from '../../ops/common';
import { notify } from '../../state/notify';
import { LoadFailed } from '../../ui/LoadFailed';
import { Skeleton } from '../../ui/primitives';
import '../../styles/recovered.css';

export interface BackupsViewProps {
  status: RestoreTestStatus;
  count: number;
  folder: string;
  now?: Date;
  busyBackup?: boolean;
  onBackup?: () => void;
  onTest?: () => void;
  onCancel?: () => void;
}

/** The row, drawn from what Core says (the stories draw this). */
export function BackupsView({
  status,
  count,
  folder,
  now,
  busyBackup,
  onBackup,
  onTest,
  onCancel,
}: BackupsViewProps) {
  const failed = status.last?.state === 'failed' && !status.running;
  const [checked, setChecked] = useState(false);
  return (
    <div className="setting backup-row" data-stack>
      <div className="setting__words">
        <div className="setting__label">
          <span>Backups</span>
        </div>
        <p className="setting__desc">
          {count === 0 ? 'No backups yet.' : `${count} ${count === 1 ? 'backup' : 'backups'} in ${folder}.`}
        </p>
        <div className="backup-test" data-state={failed ? 'failed' : (status.last?.state ?? 'untested')}>
          <p className="setting__desc" role="status">
            {testedLine(status, now)}
          </p>
          {failed && status.last?.failure ? (
            <p className="setting__desc">{status.last.failure.title}.</p>
          ) : null}
          {status.last && status.last.checks.length > 0 && !status.running ? (
            <>
              <Button
                type="button"
                variant="quiet"
                size="sm"
                aria-expanded={checked}
                onClick={() => setChecked((v) => !v)}
              >
                {checked ? 'Hide what was checked' : 'What was checked'}
              </Button>
              {checked ? (
                <ul className="backup-test__checks">
                  {status.last.checks.map((c) => (
                    <li key={c.name}>
                      {c.ok ? 'Passed' : 'Failed'}: {c.name}. {c.detail}
                    </li>
                  ))}
                </ul>
              ) : null}
            </>
          ) : null}
        </div>
      </div>
      <div className="setting__control">
        <Button type="button" size="sm" busy={busyBackup} onClick={onBackup}>
          Back up now
        </Button>
        {status.running ? (
          <Button type="button" variant="quiet" size="sm" onClick={onCancel}>
            Cancel the test
          </Button>
        ) : (
          <Button type="button" variant="quiet" size="sm" disabled={!status.newest_backup} onClick={onTest}>
            Test now
          </Button>
        )}
      </div>
    </div>
  );
}

export function BackupsBlock() {
  const test = useRestoreTest();
  const list = useQuery({
    queryKey: ['system', 'backups'],
    queryFn: () => api.get<system.BackupList>('/system/backups'),
    staleTime: 30_000,
  });
  const backup = useMutation({
    mutationFn: () => api.post<system.Backup>('/system/backups', {}),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['system', 'backups'] });
      void queryClient.invalidateQueries({ queryKey: ['system', 'backup-test'] });
      notify({
        level: 'success',
        title: 'Backed up',
        body: 'A copy of the database is in the backups folder.',
      });
    },
    onError: (e) => reportFailure(e, 'Backing up'),
  });
  if (test.isError && !test.data)
    return (
      <div className="setting" data-stack>
        <LoadFailed error={test.error} what="Backups" onRetry={() => test.refetch()} compact />
      </div>
    );
  if (!test.data)
    return (
      <div className="setting" data-stack>
        <Skeleton lines={2} label="Loading backups" />
      </div>
    );
  return (
    <BackupsView
      status={test.data}
      count={list.data?.items.length ?? 0}
      folder={list.data?.folder ?? 'the backups folder'}
      busyBackup={backup.isPending}
      onBackup={() => backup.mutate()}
      onTest={() => void testRestoreNow()}
      onCancel={() => void cancelRestoreTest()}
    />
  );
}
