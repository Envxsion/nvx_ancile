/**
 * ------------------------------------------------------------------
 *  Title    |  Tidy storage on a schedule
 *  Ref      |  ST1 §3 (spec ST1) · ROADMAP MT1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Tidy storage is one thing on one page: Settings › This
 *           |  computer › Storage and history holds the list of
 *           |  Recently deleted, the limits, the tidy-up and when it
 *           |  runs by itself. The job was a card in the list of
 *           |  automations as well; it is the schedule of this page
 *           |  now, and the list of automations no longer shows it.
 *  How      |  The built-in tidy_storage automation, read and
 *           |  switched through the same routes as any automation. The
 *           |  schedule is changed in the automation's own dialog.
 * ------------------------------------------------------------------
 */

import { Button, Switch } from '@nvx/aperture';
import type { AutomationView } from '@nvx/contracts';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../lib/api';
import { relative } from '../lib/format';
import { queryClient } from '../lib/query';
import { AutomationDialog } from './AutomationDialog';
import { AUTOMATIONS_KEY, useAutomations } from './builtins';
import { reportFailure } from './common';

/** Jobs that a page of Settings owns: they are not listed with the other automations (AutomationsScreen). */
export const OWNED_ELSEWHERE: ReadonlySet<string> = new Set([
  'memory_capture',
  'memory_backup',
  'tidy_storage',
]);

export function TidySchedule() {
  const list = useAutomations();
  const job = list.data?.find((a) => a.id === 'tidy_storage');
  const [editing, setEditing] = useState<AutomationView | null>(null);
  const toggle = useMutation({
    mutationFn: (enabled: boolean) => api.patch<AutomationView>('/automations/tidy_storage', { enabled }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: AUTOMATIONS_KEY }),
    onError: (e) => reportFailure(e, 'Changing the schedule'),
  });
  if (!job) return null;
  return (
    <div className="setting tidy-schedule">
      <div className="setting__words">
        <div className="setting__label">
          <span>Tidy up on a schedule</span>
        </div>
        <p className="setting__desc">
          {job.schedule_words ?? 'Not scheduled.'}
          {job.last_run_at ? ` Last run ${relative(job.last_run_at)}.` : ''}
        </p>
      </div>
      <div className="setting__control">
        <Button type="button" size="sm" onClick={() => setEditing(job)}>
          Change when
        </Button>
        <Switch
          label="Tidy up on a schedule"
          checked={job.enabled}
          disabled={toggle.isPending || !!job.setup}
          onChange={(on) => toggle.mutate(on)}
        />
      </div>
      <AutomationDialog open={editing !== null} automation={editing} onOpenChange={() => setEditing(null)} />
    </div>
  );
}
