/**
 * ------------------------------------------------------------------
 *  Title    |  Surface kind: plan
 *  Ref      |  roadmap DI1, GU1 (DI3e) · spec DI3 §3
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Show the steps a run said it would take, true as it
 *           |  works: each one waiting, doing, done, skipped or
 *           |  failed, with the files written under the step in
 *           |  progress, and let the person skip a step that has not
 *           |  started or stop the run at a step.
 *  How      |  The steps come from the stored spec (never re-sent);
 *           |  what each is now comes from `/live`, kept by useLive
 *           |  (read every 2.5 s only while the run works). Skip shows
 *           |  on hover and focus (or always on a touch screen); Stop
 *           |  is on the step in progress. A plan that finished folds
 *           |  to one line you can open; one the run left, one you
 *           |  stopped and one a newer plan replaced say so. Plain
 *           |  text nodes only: nothing the model wrote is read as
 *           |  Markdown or a link.
 *  Note     |  A press is Core's route (skip, stop), and the plan is
 *           |  read again at once. A failed press says what to do.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import { type PlanLive, type PlanLiveStep, planSummary } from '@nvx/contracts';
import { useState } from 'react';
import { skipStep, stopAtStep, useLive } from '../live';
import { useSurfaceValue } from '../processor';
import type { KindProps } from './types';

interface Step {
  id: string;
  title: string;
  note?: string;
}

const WORD: Record<PlanLiveStep['state'], string> = {
  waiting: 'Not started',
  doing: 'In progress',
  done: 'Done',
  skipped: 'Skipped',
  failed: 'Failed',
};

const STATE_LINE: Record<PlanLive['state'], (l: PlanLive) => string> = {
  working: (l) => {
    const n = l.steps.filter((s) => s.state === 'done').length;
    return `${n} of ${l.steps.length} steps done`;
  },
  finished: (l) => `Plan done: ${planSummary(l)}`,
  stopped: (l) => `You stopped the run at step ${index(l, l.stopped_at)}. ${planSummary(l)}`,
  abandoned: () => 'The run ended before the rest of this plan.',
  replaced: () => 'A newer plan replaced this one.',
};

const index = (l: PlanLive, id: string | null) => Math.max(1, l.steps.findIndex((s) => s.id === id) + 1);

const ask = (err: unknown) =>
  (err as { body?: { error?: { hint?: string; title?: string } } })?.body?.error?.hint ??
  (err as { body?: { error?: { title?: string } } })?.body?.error?.title ??
  'That did not go through. Look at the plan again.';

export function Plan({ p }: KindProps) {
  const root = p.root ?? { id: 'root', component: 'Plan' };
  const goal = String(p.resolve(root.goal) ?? '');
  const steps = useSurfaceValue<Step[]>(p, '/steps') ?? [];
  const live = useSurfaceValue<PlanLive | null>(p, '/live');
  const { refresh } = useLive(p);
  const [said, setSaid] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const by = new Map((live?.steps ?? []).map((s) => [s.id, s]));
  const folded = live?.state === 'finished' || live?.state === 'replaced';

  const press = (run: () => Promise<unknown>) => {
    setBusy(true);
    setSaid(null);
    run().then(
      () => {
        setBusy(false);
        refresh();
      },
      (err: unknown) => {
        setBusy(false);
        setSaid(ask(err));
        refresh();
      },
    );
  };

  const list = (
    <ol
      className="sf-plan__steps"
      aria-label={goal ? `Plan: ${goal}` : 'Plan'}
      data-long={steps.length > 6 ? '' : undefined}
      tabIndex={steps.length > 6 ? 0 : undefined}
    >
      {steps.map((s, i) => {
        const l = by.get(s.id);
        const st = l?.state ?? 'waiting';
        const canSkip = !!live?.can_skip.includes(s.id);
        return (
          <li key={s.id} className="sf-plan__step" data-row data-state={st} data-by={l?.by}>
            <span className="sf-plan__mark" aria-hidden="true" />
            <div className="sf-plan__body">
              <p className="sf-plan__title">
                <span className="sr-only">{`Step ${i + 1}, ${WORD[st]}: `}</span>
                {s.title}
                {st === 'skipped' || st === 'failed' ? (
                  <span className="sf-plan__word" data-text="meta">
                    {st === 'skipped' && l?.by === 'person' ? 'Skipped by you' : WORD[st]}
                  </span>
                ) : null}
              </p>
              {s.note ? <p className="sf-plan__note">{s.note}</p> : null}
              {l?.note ? <p className="sf-plan__said">{l.note}</p> : null}
              {l?.files.length ? (
                <ul
                  className="sf-plan__files"
                  aria-label={`Files written in step ${i + 1}`}
                  data-long={l.files.length > 6 ? '' : undefined}
                  tabIndex={l.files.length > 6 ? 0 : undefined}
                >
                  {l.files.map((f) => (
                    <li key={f}>{f}</li>
                  ))}
                  {l.files_more ? <li>{`and ${l.files_more} more`}</li> : null}
                </ul>
              ) : null}
            </div>
            <div className="sf-plan__acts">
              {canSkip ? (
                <Button
                  type="button"
                  size="sm"
                  variant="quiet"
                  className="sf-plan__skip"
                  disabled={busy}
                  aria-label={`Skip step ${i + 1}: ${s.title}`}
                  onClick={() => press(() => skipStep(p.surfaceId, s.id))}
                >
                  Skip
                </Button>
              ) : null}
              {st === 'doing' && live?.can_stop ? (
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  aria-label={`Stop the run at step ${i + 1}`}
                  onClick={() => press(() => stopAtStep(p.surfaceId, s.id))}
                >
                  Stop the run
                </Button>
              ) : null}
            </div>
          </li>
        );
      })}
    </ol>
  );

  const line = live ? STATE_LINE[live.state](live) : null;
  // VB1: how far the run has got, as a slim bar that glides when a step is done (it is the same number the line says).
  const total = live?.steps.length ?? 0;
  const doneCount = live ? live.steps.filter((s) => s.state === 'done' || s.state === 'skipped').length : 0;
  const bar =
    live && total > 1 && live.state !== 'replaced' ? (
      <div
        className="sf-plan__bar"
        role="progressbar"
        aria-label="Steps done"
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={doneCount}
        data-complete={doneCount === total ? '' : undefined}
      >
        <span className="sf-plan__fill" style={{ transform: `scaleX(${doneCount / total})` }} />
      </div>
    ) : null;
  return (
    <div className="sf-plan" data-live-state={live?.state ?? 'loading'}>
      {folded ? (
        <details className="sf-plan__fold">
          <summary className="sf-plan__sum">
            <span>{goal}</span>
            <span className="sf-plan__line">{line}</span>
          </summary>
          {list}
        </details>
      ) : (
        <>
          <p className="sf__ask">{goal}</p>
          {bar}
          {list}
          {line ? (
            <p className="sf__state sf-plan__line" role="status" aria-live="polite">
              {line}
            </p>
          ) : null}
        </>
      )}
      {said ? (
        <p className="sf__state sf__state--bad" role="alert">
          {said}
        </p>
      ) : null}
    </div>
  );
}
