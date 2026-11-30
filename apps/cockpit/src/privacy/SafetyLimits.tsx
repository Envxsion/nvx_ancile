/**
 * ------------------------------------------------------------------
 *  Title    |  Settings → Privacy and permissions → Safety limits
 *  Ref      |  docs/permissions.md (Harm floors) · SC3 item 5
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The numbers behind NVX Ancile's fixed safety rules: how
 *           |  fast a run may call one site, how many recipients one
 *           |  send may have, how many failed sign-ins in a minute.
 *           |  Raise one when you are testing your own login endpoint
 *           |  or sending a real newsletter; no model, preset, Auto mode
 *           |  or saved permission can.
 *  How      |  Reads GET /permissions/safety-caps and saves with PUT
 *           |  (the paired browser only; Core logs each change). A
 *           |  value is saved when you leave the field. "Back to the
 *           |  default" per row appears only when the value was moved.
 *           |  The last few changes sit behind a disclosure.
 *  Note     |  QU1: one line per cap and its unit; the why is behind
 *           |  the help mark. Loaded as its own chunk with the panel.
 * ------------------------------------------------------------------
 */

import { Button, Input } from '@nvx/aperture';
import type { SafetyCapsView } from '@nvx/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Hint } from '../help/Hint';
import { api } from '../lib/api';
import { queryClient } from '../lib/query';
import { Block } from '../routes/settings/rows';
import { notify } from '../state/notify';
import { LoadFailed } from '../ui/LoadFailed';
import { Skeleton } from '../ui/primitives';

const KEY = ['permissions', 'safety-caps'] as const;

export type CapId = keyof SafetyCapsView['caps'];

const ROWS: {
  id: CapId;
  label: string;
  line: string;
  unit: string;
  detail: string;
  min: number;
  max: number;
  /** Dollars: kept to the cent, and shown with a $. */
  money?: boolean;
}[] = [
  {
    id: 'rate_per_host_per_min',
    label: 'Requests to one site',
    line: 'The most one run may send to one site in a minute.',
    unit: 'a minute',
    detail:
      'Past this the call is refused and the model is told why. Raise it when you are testing your own server or crawling a site you run.',
    min: 10,
    max: 10_000,
  },
  {
    id: 'recipients_ask',
    label: 'Recipients before it asks',
    line: 'One message to more people than this asks you first, with the count.',
    unit: 'people',
    detail: 'Asking is never remembered. It is a check that you meant to write to this many people.',
    min: 1,
    max: 1_000,
  },
  {
    id: 'recipients_max',
    label: 'Most recipients in one send',
    line: 'One message to more people than this is refused.',
    unit: 'people',
    detail:
      'Split a larger send into smaller ones, or raise this. It cannot be lower than the number that asks.',
    min: 1,
    max: 5_000,
  },
  {
    id: 'auth_failures_per_min',
    label: 'Failed sign-ins to one site',
    line: 'This many failed sign-ins in a minute stops further calls to that site.',
    unit: 'a minute',
    detail:
      'It looks like password guessing. Raise it only when you are testing a login you own and expect it to fail.',
    min: 3,
    max: 100,
  },
  {
    id: 'compute_usd_per_day',
    label: 'GPU spend a day',
    line: 'The most agents may add to a day of GPU time. Past half of it, each create or start asks you.',
    unit: 'dollars a day',
    detail:
      'It counts what the Controller billed today and what agents started since. Past the cap a create or start is refused. It cannot be raised by an agent, a saved permission or Auto mode.',
    min: 0.5,
    max: 500,
    money: true,
  },
  {
    id: 'compute_nodes_max',
    label: 'GPU nodes at once',
    line: 'The most nodes an agent may have running or starting together.',
    unit: 'nodes',
    detail:
      'At the limit an agent is told to use or stop a node it already has. Nodes you start yourself count too.',
    min: 1,
    max: 8,
  },
];

const show = (row: (typeof ROWS)[number], n: number) => (row.money ? `$${n}` : String(n));

const shortDate = (iso: string) =>
  new Date(iso).toLocaleString('en-GB', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });

function useView() {
  return useQuery({
    queryKey: KEY,
    queryFn: () => api.get<SafetyCapsView>('/permissions/safety-caps'),
    staleTime: 30_000,
  });
}

function useSave() {
  return useMutation({
    mutationFn: (patch: Partial<Record<CapId, number>>) =>
      api.put<SafetyCapsView>('/permissions/safety-caps', patch),
    onSuccess: (v) => queryClient.setQueryData(KEY, v),
    onError: () =>
      notify({
        level: 'error',
        title: 'Not saved',
        body: 'The limit was not changed. Check the value is in range, and that the most recipients is at least the number that asks.',
      }),
  });
}

function CapField({
  row,
  value,
  initial,
  disabled,
  onSave,
}: {
  row: (typeof ROWS)[number];
  value: number;
  initial: number;
  disabled?: boolean;
  onSave: (v: number) => void;
}) {
  const [draft, setDraft] = useState(String(value));
  const commit = () => {
    const n = row.money ? Math.round(Number(draft) * 100) / 100 : Math.round(Number(draft));
    if (!Number.isFinite(n) || n < row.min || n > row.max) {
      setDraft(String(value));
      notify({
        level: 'error',
        title: 'Out of range',
        body: `Use a number from ${show(row, row.min)} to ${show(row, row.max)}.`,
      });
      return;
    }
    if (n !== value) onSave(n);
  };
  return (
    <div className="setting">
      <div className="setting__words">
        <div className="setting__label">
          <label htmlFor={`cap-${row.id}`}>{row.label}</label>
          <Hint id={`safety-${row.id}`} title={row.label} article="permissions">
            {row.detail}
          </Hint>
        </div>
        <p className="setting__desc">{row.line}</p>
      </div>
      <div className="setting__control">
        <Input
          id={`cap-${row.id}`}
          size="sm"
          mono
          type="number"
          inputMode={row.money ? 'decimal' : 'numeric'}
          step={row.money ? 0.5 : 1}
          min={row.min}
          max={row.max}
          value={draft}
          disabled={disabled}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur();
          }}
          aria-describedby={`cap-${row.id}-unit`}
        />
        <span id={`cap-${row.id}-unit`} className="mute">
          {row.unit}
        </span>
        {value !== initial ? (
          <Button
            type="button"
            size="sm"
            disabled={disabled}
            onClick={() => {
              setDraft(String(initial));
              onSave(initial);
            }}
          >
            Back to {show(row, initial)}
          </Button>
        ) : null}
      </div>
    </div>
  );
}

export interface SafetyLimitsViewProps {
  status: 'pending' | 'error' | 'ready';
  data?: SafetyCapsView | undefined;
  error?: unknown;
  /** A save is under way: the fields wait for it. */
  saving?: boolean;
  onSave: (patch: Partial<Record<CapId, number>>) => void;
  onRetry: () => void;
}

/** The panel's contents, from what was read (the stories draw this on its own). */
export function SafetyLimitsView({ status, data, error, saving, onSave, onRetry }: SafetyLimitsViewProps) {
  return (
    <div className="st-caps">
      <Block
        title="Safety limits"
        lede="Fixed rules that stop a run being used against other people or sites. Only you can raise a number, here."
      >
        {status === 'pending' ? (
          <div className="setting" data-stack>
            <Skeleton lines={4} label="Loading safety limits" />
          </div>
        ) : status === 'error' || !data ? (
          <div className="setting" data-stack>
            <LoadFailed compact error={error} what="Safety limits" onRetry={onRetry} />
          </div>
        ) : (
          <>
            {ROWS.map((row) => (
              <CapField
                // The key carries the saved value, so the field shows what Core kept.
                key={`${row.id}-${data.caps[row.id]}`}
                row={row}
                value={data.caps[row.id]}
                initial={data.defaults[row.id]}
                disabled={saving === true}
                onSave={(v) => onSave({ [row.id]: v })}
              />
            ))}
            {data.changes.length ? (
              <details className="setting" data-stack>
                <summary>Recent changes</summary>
                <ul className="mute">
                  {data.changes.slice(0, 8).map((c) => (
                    <li key={`${c.at}-${c.cap}`}>
                      {shortDate(c.at)}: {ROWS.find((r) => r.id === c.cap)?.label ?? c.cap}, {c.from} to{' '}
                      {c.to}
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
          </>
        )}
      </Block>
    </div>
  );
}

/** Settings → Privacy and permissions → Safety limits. */
export function SafetyLimits() {
  const view = useView();
  const save = useSave();
  return (
    <SafetyLimitsView
      status={view.isPending ? 'pending' : view.isError || !view.data ? 'error' : 'ready'}
      data={view.data}
      error={view.error}
      saving={save.isPending}
      onSave={(patch) => save.mutate(patch)}
      onRetry={() => view.refetch()}
    />
  );
}
