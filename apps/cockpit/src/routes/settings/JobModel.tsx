/**
 * ------------------------------------------------------------------
 *  Title    |  A background job's model
 *  Ref      |  SK1 · contracts/src/jobs.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The control for one row of Settings › Models › Background
 *           |  jobs: Automatic (by tier), a tier, or one model (or, for
 *           |  triage and web lookups, one route), with a line saying
 *           |  what the job uses now and why.
 *  How      |  A plain select, so it works by keyboard and touch the
 *           |  way every other choice does. The value is the row's
 *           |  held value (`auto`, `tier:fast`, `model:<id>`,
 *           |  `route:<id>`); what Automatic picks and the signal
 *           |  layer's evidence line come from GET /models/jobs. The
 *           |  lines appear only when Core has answered, so a row
 *           |  never shows a spinner.
 *  Note     |  Text is 13px and up; the evidence line is meta (12px)
 *           |  and quiet. Nothing here is signal violet.
 * ------------------------------------------------------------------
 */

import { Select } from '@nvx/aperture';
import { type JobId, type JobsStatus, jobById, parseJobChoice } from '@nvx/contracts/jobs';
import type { SettingEntry } from '@nvx/contracts/settings-registry';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { useConnection } from '../../lib/connection';
import { queryClient } from '../../lib/query';
import { useSectionSeen } from './context';

/** The query the status is read from; a write to any job refreshes it (held.ts `also`). */
export const JOBS_KEY = ['models', 'jobs'] as const;

export const jobIdOf = (entry: Pick<SettingEntry, 'id'>): JobId =>
  entry.id.slice('models.job.'.length) as JobId;

const TIERS = [
  { value: 'tier:best', label: 'Frontier models' },
  { value: 'tier:balanced', label: 'Standard models' },
  { value: 'tier:fast', label: 'Small models' },
  { value: 'tier:tiny', label: 'Tiny models' },
] as const;

export function JobModelControl({
  entry,
  value,
  onChange,
}: {
  entry: SettingEntry;
  value: unknown;
  onChange: (v: unknown) => void;
}) {
  const id = jobIdOf(entry);
  const def = jobById(id);
  const away = useConnection((s) => s.status === 'offline');
  const seen = useSectionSeen();
  const status = useQuery(
    {
      queryKey: JOBS_KEY,
      queryFn: () => api.get<JobsStatus>('/models/jobs'),
      enabled: !away && seen,
      staleTime: 30_000,
      retry: false,
    },
    queryClient,
  );
  const current = typeof value === 'string' && value ? value : 'auto';
  const row = status.data?.jobs.find((j) => j.id === id);
  const options = status.data?.options[id] ?? [];
  const locked = row?.locked_by ?? null;
  const accepts = def?.accepts ?? ['auto'];
  const listed = options.some((o) => `${o.kind}:${o.id}` === current);
  const kind = parseJobChoice(current);
  return (
    <div className="st-job">
      <Select
        size="sm"
        className="st-select"
        aria-label={entry.label}
        value={current}
        disabled={locked !== null}
        onChange={(e) => onChange(e.target.value)}
      >
        <option value="auto">Automatic (by tier)</option>
        {accepts.includes('tier') ? (
          <optgroup label="Aim at a tier">
            {TIERS.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </optgroup>
        ) : null}
        {options.length > 0 || (kind.kind !== 'auto' && kind.kind !== 'tier' && !listed) ? (
          <optgroup label={accepts.includes('model') ? 'Use this model first' : 'Use this route first'}>
            {kind.kind !== 'auto' && kind.kind !== 'tier' && !listed ? (
              <option value={current}>{kind.id} (not available)</option>
            ) : null}
            {options.map((o) => (
              <option key={`${o.kind}:${o.id}`} value={`${o.kind}:${o.id}`}>
                {o.name}
                {o.tier ? `, ${o.tier}` : ''}
                {o.ready ? '' : ' (not ready)'}
              </option>
            ))}
          </optgroup>
        ) : null}
      </Select>
      {locked ? <p className="st-job__use mute">Set by {locked}. Only they can change it.</p> : null}
      {row ? (
        <>
          <p className="st-job__use" data-fell-back={row.use.fell_back ? 'true' : undefined}>
            {row.use.line}
          </p>
          {row.use.evidence ? (
            <p className="st-job__why mute" data-text="meta">
              {row.use.evidence}
            </p>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
