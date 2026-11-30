/**
 * ------------------------------------------------------------------
 *  Title    |  Status bar: this computer's guards
 *  Ref      |  DESIGN.md §7.4 · 0.2.0 row C2 · QU1 · UR2
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Say, only while something is wrong, that this computer
 *           |  is short of memory or disk, or has stray processes:
 *           |  "Low memory: 2 background jobs waiting", "Disk almost
 *           |  full (C:)", "3 stray processes".
 *  How      |  A segment that is not drawn while all is well. It
 *           |  opens a popover with the reason, what waits, and the
 *           |  actions: Stop strays, Allow starting anyway (very low
 *           |  memory only) and Open Compute. It claims the arbiter's
 *           |  "other" class as a bar instrument, never a bold kind.
 *  Note     |  Words are counts and program names, never a path or a
 *           |  command line. A guard Core cannot read draws nothing.
 * ------------------------------------------------------------------
 */

import { Button, buttonClass, Popover, segmentClass } from '@nvx/aperture';
import { type GuardState, guardLine } from '@nvx/contracts';
import { Link } from '@tanstack/react-router';
import { useState } from 'react';
import { startAnyway, stopStrays, useGuard } from '../compute/guard';
import { useConnection } from '../lib/connection';
import { bytesLabel } from '../lib/format';
import { settingsAt } from '../lib/settingsAt';
import { useClaim } from '../runtime/attention';
import { notify } from '../state/notify';
import { Icon } from '../ui/Icon';
import '../styles/guard.css';

/** The popover's reason, in plain words and in the same order the bar's line reads. */
export function guardReason(s: GuardState): string[] {
  const out: string[] = [];
  const m = s.memory;
  const mem =
    m.free_bytes !== null && m.total_bytes !== null
      ? ` (${bytesLabel(m.free_bytes)} free of ${bytesLabel(m.total_bytes)})`
      : '';
  if (m.level === 'critical')
    out.push(
      `Memory is very low${mem}. Nothing new starts except a turn you start yourself, which asks first. Idle engine sessions are closed. A turn you are watching is never stopped.`,
    );
  else if (m.level === 'low')
    out.push(
      `Memory is low${mem}. Background work and engine sessions NVX Ancile starts itself wait, and idle engine sessions close early. A turn you are watching is never stopped. It all goes on by itself when memory is free.`,
    );
  if (s.disk_level === 'warn' || s.disk_level === 'paused') {
    const low = s.disks.filter((d) => d.level === 'warn' || d.level === 'paused');
    for (const d of low)
      out.push(
        `${d.drive} holds ${d.holds.toLowerCase()} and has ${d.free_bytes === null ? 'little' : bytesLabel(d.free_bytes)} free.${
          s.disk_level === 'paused'
            ? ' Backups, downloads and new sources wait, and engine turns pause between steps.'
            : ` Below ${bytesLabel(s.disk_lines.pause_bytes)}, backups, downloads and new sources wait.`
        }`,
      );
  }
  if (s.strays.length)
    out.push(
      `${s.strays.length === 1 ? 'A process' : 'Processes'} NVX Ancile started ${
        s.strays.length === 1 ? 'is' : 'are'
      } still running after what started ${s.strays.length === 1 ? 'it' : 'them'} ended, or ${
        s.strays.length === 1 ? 'is' : 'are'
      } using a lot of processor with nothing working.`,
    );
  return out;
}

export function GuardSegmentView({
  state,
  defaultOpen = false,
  onStopStrays,
  onStartAnyway,
  busy = false,
}: {
  state: GuardState | undefined;
  defaultOpen?: boolean;
  onStopStrays?: () => void;
  onStartAnyway?: () => void;
  busy?: boolean;
}) {
  const line = state ? guardLine(state) : null;
  // A bar instrument of the "other" class: it never moves, glows or toasts, so it can never outrank live work.
  useClaim(
    line
      ? {
          id: 'guard.host',
          class: 'other',
          kind: 'badge',
          text: line.text,
          how: 'a quiet segment in the bar',
        }
      : null,
  );
  if (!state || !line) return null;
  const reasons = guardReason(state);
  const critical = state.memory.level === 'critical';
  const waiting = state.waiting.slice(0, 5);
  return (
    <Popover.Root defaultOpen={defaultOpen}>
      <Popover.Trigger asChild>
        <button
          type="button"
          className={segmentClass({}, 'guard-seg')}
          data-seg="guard"
          data-kind={line.kind}
          data-level={state.memory.level}
          title={line.text}
          aria-label={`${line.text}. Show why`}
        >
          <Icon name="alert" size={13} />
          <span>{line.text}</span>
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className="guard-pop" side="top" align="end" sideOffset={8} collisionPadding={12}>
          <div className="guard-pop__body">
            <p className="guard-pop__title">{line.text}</p>
            {reasons.map((r) => (
              <p key={r}>{r}</p>
            ))}
            {waiting.length ? (
              <ul className="guard-pop__list" aria-label="Waiting">
                {waiting.map((w) => (
                  <li key={`${w.kind}:${w.label}`}>{w.label}</li>
                ))}
                {state.waiting.length > waiting.length ? (
                  <li>and {state.waiting.length - waiting.length} more</li>
                ) : null}
              </ul>
            ) : null}
            {state.strays.length ? (
              <ul className="guard-pop__list" aria-label="Stray processes">
                {state.strays.slice(0, 5).map((p) => (
                  <li key={p.id}>
                    {p.name}, from {p.owner.toLowerCase()}
                  </li>
                ))}
              </ul>
            ) : null}
            <div className="guard-pop__actions">
              {state.strays.length ? (
                <Button type="button" variant="secondary" size="sm" onClick={onStopStrays} busy={busy}>
                  Stop strays
                </Button>
              ) : null}
              {critical ? (
                <Button type="button" variant="secondary" size="sm" onClick={onStartAnyway} busy={busy}>
                  {state.start_anyway_until ? 'Starting anyway for now' : 'Allow starting anyway'}
                </Button>
              ) : null}
              <Link {...settingsAt('models', 'nodes')} className={buttonClass({ size: 'sm' })}>
                Open Compute
              </Link>
            </div>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** The bar's segment: reads the guard, and does what its buttons say. */
export function GuardSegment() {
  const offline = useConnection((s) => s.status === 'offline');
  const state = useGuard(!offline).data;
  const [busy, setBusy] = useState(false);
  const run = async (what: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await what();
      notify({ level: 'success', title: done });
    } catch {
      notify({
        level: 'warn',
        title: 'That did not work',
        body: 'Core did not answer. Try again, or open Compute.',
      });
    } finally {
      setBusy(false);
    }
  };
  return (
    <GuardSegmentView
      state={state}
      busy={busy}
      onStopStrays={() =>
        void run(async () => {
          const r = await stopStrays();
          if (r.refused.length) throw new Error('refused');
        }, 'Stray processes stopped')
      }
      onStartAnyway={() => void run(startAnyway, 'A turn you start will go ahead for two minutes')}
    />
  );
}
