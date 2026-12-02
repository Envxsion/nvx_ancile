/**
 * ------------------------------------------------------------------
 *  Title    |  Compute: this computer
 *  Ref      |  DESIGN.md §7.4 · 0.2.0 row C2
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The first section of the Compute screen: how much
 *           |  memory, disk and processor this computer has left
 *           |  against the lines NVX Ancile holds work back at, what
 *           |  is waiting because of them, and the processes it
 *           |  started and lost track of.
 *  How      |  Three readings, each beside its line. A reading that
 *           |  cannot be taken says "Unknown" and blocks nothing.
 *           |  Strays are listed only when there are some, by program
 *           |  name, each with Stop. The lines are set in Settings ›
 *           |  This computer › Memory and disk, not here.
 *  Note     |  Engine hosts (Kite) are nodes of their own; their card
 *           |  gets the same three readings. TODO(phase-5): Kite.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import { GuardEvent, type GuardState } from '@nvx/contracts';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useState } from 'react';
import { z } from 'zod';
import { api } from '../lib/api';
import { bytesLabel } from '../lib/format';
import { settingsAt } from '../lib/settingsAt';
import { notify } from '../state/notify';
import { Skeleton } from '../ui/primitives';
import { Meter } from '../usage/Meter';
import { guardKeys, startAnyway, stopStrays, useGuard } from './guard';
import '../styles/guard.css';

const when = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true });

const LEVEL_WORD: Record<string, string> = {
  ok: 'is back to normal',
  low: 'is low',
  critical: 'is very low',
  warn: 'is almost full',
  paused: 'is very low on space',
};

/** One line of the guard's ledger, in words. */
export function eventLine(e: GuardEvent): string {
  const thing =
    e.resource === 'memory'
      ? 'Memory'
      : e.resource === 'disk'
        ? 'Disk space'
        : e.resource === 'lab'
          ? 'The lab'
          : e.resource === 'session'
            ? 'Sign-in'
            : 'Processes';
  switch (e.kind) {
    case 'level':
      return `${thing} ${LEVEL_WORD[e.level ?? ''] ?? 'changed'}`;
    case 'wait':
      return `${e.label ?? 'Some work'} waited`;
    case 'resume':
      return e.count && e.count > 1 ? `${e.count} items went on` : `${e.label ?? 'Work'} went on`;
    case 'closed_early':
      return `Closed ${e.label ?? 'an idle session'} early`;
    case 'stray_stopped':
      return `Stopped ${e.label ?? 'a stray process'}`;
    case 'started_anyway':
      return 'You allowed starting anyway';
    case 'foreign_answer':
      return `The lab was answered by something else (${e.label ?? 'a request'}) and was stopped`;
    case 'unmatched_call':
      return 'Refused a model call that matched no lab run';
    case 'paired':
      return `${e.label ?? 'A browser'} was paired`;
    case 'unpaired':
      return `${e.label ?? 'A browser'} was removed`;
    case 'old_cookie':
      return e.count && e.count > 1
        ? `Refused ${e.count} sign-ins of the old kind`
        : 'Refused a sign-in of the old kind';
  }
}

export const useGuardEvents = (enabled = true) =>
  useQuery({
    enabled,
    queryKey: [...guardKeys.all, 'events'],
    queryFn: () =>
      api.get('/guard/events?limit=5', z.object({ items: z.array(GuardEvent) })).then((r) => r.items),
    retry: false,
  });

const toneOfLevel = (l: string): 'calm' | 'high' | 'over' =>
  l === 'critical' || l === 'paused' ? 'over' : l === 'low' || l === 'warn' ? 'high' : 'calm';

export function ThisComputerView({
  state,
  loading = false,
  events = [],
  busy = false,
  onStopStrays,
  onStartAnyway,
  onOpenSettings,
}: {
  state: GuardState | undefined;
  loading?: boolean;
  events?: GuardEvent[];
  busy?: boolean;
  onStopStrays?: (ids?: string[]) => void;
  onStartAnyway?: () => void;
  onOpenSettings?: () => void;
}) {
  if (loading && !state) return <Skeleton lines={2} label="Reading this computer" />;
  const m = state?.memory;
  const known = !!m && m.free_bytes !== null && m.total_bytes !== null;
  const usedPct = known ? Math.round((1 - (m.free_bytes as number) / (m.total_bytes as number)) * 100) : null;
  const memLevel = state?.enabled === false ? 'ok' : (m?.level ?? 'unknown');
  const state_sentence = !state
    ? 'NVX Ancile could not read this computer. Nothing is held back.'
    : !state.enabled
      ? 'Protection is off, so nothing is held back. Strays are still listed.'
      : m?.level === 'critical'
        ? 'Memory is very low. Nothing new starts except a turn you start yourself, which asks first.'
        : m?.level === 'low'
          ? 'Memory is low. Background work waits and idle engine sessions close early.'
          : state.disk_level === 'paused'
            ? 'Disk space is very low. Backups, downloads and new sources wait.'
            : state.disk_level === 'warn'
              ? 'Disk space is getting low. Nothing is held back yet.'
              : 'Nothing is held back.';
  return (
    <div className="this-computer">
      <p className="this-computer__state" role="status">
        {state_sentence}{' '}
        {onOpenSettings ? (
          <Button type="button" variant="link" onClick={onOpenSettings}>
            Change the lines
          </Button>
        ) : null}
      </p>
      <div className="this-computer__grid">
        <div className="this-computer__tile" data-level={memLevel}>
          <span className="this-computer__label">Memory</span>
          <span className="this-computer__value" data-num>
            {known
              ? `${bytesLabel(m.free_bytes as number)} free of ${bytesLabel(m.total_bytes as number)}`
              : 'Unknown'}
          </span>
          <Meter
            percent={usedPct}
            tone={toneOfLevel(memLevel)}
            label={known ? `Memory used: ${usedPct}%` : 'Memory use'}
          />
          <span className="this-computer__note">
            {m
              ? `Low below ${bytesLabel(m.low_line_bytes)}, very low below ${bytesLabel(m.critical_line_bytes)}`
              : ' '}
          </span>
        </div>
        {(state?.disks.length ? state.disks : [null]).map((d) => (
          <div key={d?.drive ?? 'none'} className="this-computer__tile" data-level={d?.level ?? 'unknown'}>
            <span className="this-computer__label">{d ? `Disk ${d.drive}` : 'Disk'}</span>
            <span className="this-computer__value" data-num>
              {d && d.free_bytes !== null ? `${bytesLabel(d.free_bytes)} free` : 'Unknown'}
            </span>
            <span className="this-computer__note">
              {d ? `${d.holds}. ` : ''}
              {state
                ? `Warns below ${bytesLabel(state.disk_lines.warn_bytes)}, holds writes below ${bytesLabel(state.disk_lines.pause_bytes)}`
                : ''}
            </span>
          </div>
        ))}
        <div className="this-computer__tile">
          <span className="this-computer__label">Processor</span>
          <span className="this-computer__value" data-num>
            {state?.cpu_percent != null ? `${state.cpu_percent}% in use` : 'Unknown'}
          </span>
          <Meter
            percent={state?.cpu_percent ?? null}
            tone={state?.cpu_percent != null && state.cpu_percent > 90 ? 'over' : 'calm'}
            label="Processor use"
          />
        </div>
      </div>

      {state?.waiting.length ? (
        <ul className="this-computer__recent" aria-label="Waiting">
          {state.waiting.map((w) => (
            <li key={`${w.kind}:${w.label}`}>{w.label} is waiting</li>
          ))}
        </ul>
      ) : null}

      {m?.level === 'critical' && state?.enabled ? (
        <div>
          <Button type="button" size="sm" onClick={onStartAnyway} busy={busy}>
            {state.start_anyway_until ? 'Starting anyway for now' : 'Allow starting anyway'}
          </Button>
        </div>
      ) : null}

      {state?.strays.length ? (
        <ul className="this-computer__strays" aria-label="Stray processes">
          {state.strays.map((s) => (
            <li key={s.id} className="this-computer__stray">
              <span>
                {s.name}, from {s.owner.toLowerCase()}
                {s.reason === 'idle_burn' && s.cpu_percent !== null
                  ? `, using ${s.cpu_percent}% of a processor with nothing working`
                  : ', still running after it ended'}
              </span>
              <Button type="button" size="sm" onClick={() => onStopStrays?.([s.id])} busy={busy}>
                Stop
              </Button>
            </li>
          ))}
        </ul>
      ) : null}

      {events.length ? (
        <ul className="this-computer__recent" aria-label="Recently">
          {events.map((e) => (
            <li key={e.id}>
              {when(e.at)}: {eventLine(e)}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

/** The section as the Compute screen draws it. */
export function ThisComputer() {
  // Open on screen: the readings are asked for again every 15 s (the bar's segment polls nothing).
  const guard = useGuard(true, true);
  const events = useGuardEvents();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const run = async (what: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await what();
      notify({ level: 'success', title: done });
    } catch {
      notify({ level: 'warn', title: 'That did not work', body: 'Core did not answer. Try again.' });
    } finally {
      setBusy(false);
    }
  };
  return (
    <ThisComputerView
      state={guard.data}
      loading={guard.isPending}
      events={events.data ?? []}
      busy={busy}
      onStopStrays={(ids) => void run(() => stopStrays(ids), 'Stray process stopped')}
      onStartAnyway={() => void run(startAnyway, 'A turn you start will go ahead for two minutes')}
      onOpenSettings={() => void navigate(settingsAt('computer', 'memory-and-disk'))}
    />
  );
}
