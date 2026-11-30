/**
 * ------------------------------------------------------------------
 *  Title    |  Memory backup
 *  Ref      |  ST1 §3 (spec ST1) · docs/memory.md
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Memory is a git repository. This is where it is copied
 *           |  to: the remote and the key it uses (stored encrypted
 *           |  on this computer, by name, never shown), whether it is
 *           |  pushed every hour, and a way to push now or test the
 *           |  remote without pushing anything.
 *  How      |  The remote is the credential it always was
 *           |  (memory_remote), drawn here with the backup instead of
 *           |  among the model keys; the job is the built-in
 *           |  memory_backup automation, which no longer shows in the
 *           |  list of automations: its switch is here.
 *  Note     |  A remote must be set before the backup can be on. The
 *           |  switch says so in words instead of doing nothing.
 * ------------------------------------------------------------------
 */

import { Button, Switch } from '@nvx/aperture';
import type { AutomationView } from '@nvx/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { CREDENTIAL_META, CredentialRow, useCredentials } from '../credentials/ApiKeys';
import { api } from '../lib/api';
import { relative } from '../lib/format';
import { queryClient } from '../lib/query';
import { AUTOMATIONS_KEY } from '../ops/builtins';
import { reportFailure } from '../ops/common';
import { notify } from '../state/notify';
import { Skeleton } from '../ui/primitives';

/** What Test push answers: whether the remote took a dry run, and in words what happened. */
export interface TestResult {
  ok: boolean;
  detail: string;
}

const META = CREDENTIAL_META.find((m) => m.id === 'memory_remote');

export function MemoryBackupCard() {
  const creds = useCredentials();
  const jobs = useQuery({
    queryKey: AUTOMATIONS_KEY,
    queryFn: () => api.get<{ items: AutomationView[] }>('/automations').then((r) => r.items),
    staleTime: 60_000,
  });
  const job = jobs.data?.find((a) => a.id === 'memory_backup');
  const [test, setTest] = useState<TestResult | null>(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: AUTOMATIONS_KEY });
  const toggle = useMutation({
    mutationFn: (enabled: boolean) => api.patch<AutomationView>('/automations/memory_backup', { enabled }),
    onSuccess: refresh,
    onError: (e) => reportFailure(e, 'Changing the backup'),
  });
  const now = useMutation({
    mutationFn: () => api.post<AutomationView>('/automations/memory_backup/run', {}),
    onSuccess: (a) => {
      notify({
        level: a.last_status === 'failed' ? 'error' : 'success',
        title: a.last_status === 'failed' ? 'The backup failed' : 'Memory is backed up',
        ...((a.last_error ?? a.last_detail) && { body: a.last_error ?? a.last_detail ?? '' }),
      });
      return refresh();
    },
    onError: (e) => reportFailure(e, 'Backing up'),
  });
  const probe = useMutation({
    mutationFn: () => api.post<TestResult>('/automations/memory_backup/test', {}),
    onSuccess: setTest,
    onError: (e) => reportFailure(e, 'Testing the push'),
  });
  if (!META) return null;
  const remote = creds.data?.find((c) => c.id === 'memory_remote');
  const ready = !!remote?.set && !job?.setup;
  return (
    <div className="mem-backup">
      <CredentialRow meta={META} status={remote} />
      <div className="setting">
        <div className="setting__words">
          <div className="setting__label">
            <span>Back up every hour</span>
          </div>
          <p className="setting__desc">
            {!remote?.set
              ? 'Add a remote above first.'
              : job?.last_run_at
                ? `Last ${job.last_status === 'failed' ? 'attempt failed' : 'pushed'} ${relative(job.last_run_at)}.`
                : 'Not pushed yet.'}
          </p>
        </div>
        <div className="setting__control">
          {jobs.isPending ? (
            <Skeleton lines={1} label="Reading the backup" />
          ) : (
            <Switch
              label="Back up every hour"
              checked={job?.enabled === true && ready}
              disabled={!ready || toggle.isPending}
              onChange={(on) => toggle.mutate(on)}
            />
          )}
        </div>
      </div>
      <div className="setting">
        <div className="setting__words">
          <p className="setting__desc" role="status">
            {test ? test.detail : 'Test push asks the remote to take a dry run. Nothing changes there.'}
          </p>
        </div>
        <div className="setting__control">
          <Button type="button" size="sm" disabled={!ready || probe.isPending} onClick={() => probe.mutate()}>
            Test push
          </Button>
          <Button
            type="button"
            variant="quiet"
            size="sm"
            disabled={!ready || now.isPending}
            data-busy={now.isPending || undefined}
            onClick={() => now.mutate()}
          >
            Back up now
          </Button>
        </div>
      </div>
    </div>
  );
}
