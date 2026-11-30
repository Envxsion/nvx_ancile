/**
 * ------------------------------------------------------------------
 *  Title    |  A run that stalled or was interrupted
 *  Ref      |  0.2.0 rows RL7, RL8 · lib/runs.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Say so, above the composer, when a run in this thread
 *           |  has made no progress for a while (Stop or Wait), or was
 *           |  cut off part-way and waits for you (Retry after review
 *           |  or Stop), with what it had already done.
 *  How      |  Reads the thread's `attention` (Core works it out). The
 *           |  buttons are the registry's actions (stop-run,
 *           |  wait-on-run, retry-after-review): their words come from
 *           |  there and they call lib/runs.ts. Nothing shows when
 *           |  there is nothing to say.
 *  Note     |  The list of what it had already done is behind a
 *           |  disclosure: quiet by default.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import type { ResumeCheck } from '@nvx/contracts';
import { actionById } from '@nvx/contracts/actions';
import { useState } from 'react';
import { ResumeLines } from '../drawer/ResumeLines';
import { retryAfterReview, stopRun, waitOnRun } from '../lib/runs';
import type { ThreadView } from '../lib/types';
import { useClaim } from '../runtime/attention';
import { Icon } from '../ui/Icon';
import { RANK } from './track';
import { TrackItem } from './trackStore';
import '../styles/cclive.css';

const words = (id: string) => actionById(id)?.label ?? id;

function quiet(seconds: number | undefined): string {
  if (!seconds || seconds < 90) return 'a minute';
  return `${Math.round(seconds / 60)} minutes`;
}

export function RunAttentionNotice({
  attention,
  check: first = null,
}: {
  attention: ThreadView['attention'];
  /** The check already made, when the notice opens with its lines showing (a story seeds this). */
  check?: ResumeCheck | null;
}) {
  // HO2d: Retry after review is the resume check. Its lines show here, and a line that asks needs a second press.
  const [check, setCheck] = useState<ResumeCheck | null>(first);
  const [busy, setBusy] = useState(false);
  // UR2: it claims "waiting on you". A badge takes no bold move, so it is always shown as it was.
  const grant = useClaim(
    attention
      ? {
          id: `run-attention:${attention.run_id}`,
          class: 'waiting',
          kind: 'badge',
          text: attention.state === 'interrupted' ? 'An answer was cut off' : 'An answer has gone quiet',
          how: 'amber notch',
        }
      : null,
  );
  if (!attention) return <TrackItem id="run-attention" n={null} />;
  const { run_id: runId } = attention;
  const interrupted = attention.state === 'interrupted';
  const effects = attention.effects ?? [];
  const total = attention.effects_total ?? effects.length;
  const asks = check?.lines.some((l) => l.severity === 'asks') ?? false;
  const retry = async (acknowledged: boolean) => {
    setBusy(true);
    const r = await retryAfterReview(runId, acknowledged);
    setBusy(false);
    setCheck(r && !r.resumed ? r.check : null);
  };
  const body = (
    <div
      className="cc-notice"
      data-kind={`run_${attention.state}`}
      data-attention={grant?.state}
      role="alert"
    >
      <Icon name={interrupted ? 'warn' : 'clock'} size={14} className="cc-notice__icon" />
      <div className="cc-notice__text">
        {interrupted ? (
          <>
            <p>
              <strong>This answer was cut off.</strong>{' '}
              {attention.held
                ? 'Something changed while it was stopped, so it waits for you before going on.'
                : total === 0
                  ? 'Nothing had been done yet, so it is safe to try again.'
                  : 'It had already done some things, so it waits for you before going on.'}
            </p>
            {total > 0 ? (
              <details>
                <summary>What it had done ({total})</summary>
                <ul>
                  {effects.map((e) => (
                    <li key={`${e.step}-${e.tool}-${e.label}`}>
                      {e.label}
                      {e.state === 'started' ? ' (it may not have finished)' : ''}
                    </li>
                  ))}
                  {total > effects.length ? <li>and {total - effects.length} more</li> : null}
                </ul>
              </details>
            ) : null}
            {check ? <ResumeLines check={check} /> : null}
          </>
        ) : (
          <p>
            <strong>This answer has been quiet for {quiet(attention.idle_s)}.</strong> It may still be
            working.
          </p>
        )}
      </div>
      <div className="cc-notice__acts">
        {interrupted ? (
          <Button
            type="button"
            variant="quiet"
            size="sm"
            disabled={busy}
            onClick={() => void retry(check?.can_resume === true)}
          >
            {!check
              ? words('retry-after-review')
              : check.can_resume
                ? asks
                  ? 'Retry anyway'
                  : words('retry-after-review')
                : 'Check again'}
          </Button>
        ) : (
          <Button type="button" size="sm" onClick={() => void waitOnRun(runId)}>
            {words('wait-on-run')}
          </Button>
        )}
        <Button type="button" size="sm" onClick={() => void stopRun(runId)}>
          {words('stop-run')}
        </Button>
      </div>
    </div>
  );
  // A cut-off answer waits for your decision (it claims "waiting on you"): a blocker. One gone quiet may still
  // be working: a pill, with Wait and Stop inside.
  return (
    <TrackItem
      id="run-attention"
      n={{
        tier: interrupted ? 'blocker' : 'pill',
        rank: interrupted ? RANK.interrupted : RANK.stalled,
        icon: interrupted ? 'warn' : 'clock',
        label: interrupted ? 'An answer was cut off' : 'An answer has gone quiet',
        tone: 'warn',
        body,
      }}
    />
  );
}
