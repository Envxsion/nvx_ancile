/**
 * ------------------------------------------------------------------
 *  Title    |  The start card
 *  Ref      |  design note: calm chrome · docs/ux.md (One home per fact)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One card on Home that teaches the next step or two, in
 *           |  place of a "Getting started 3/8" row in the sidebar and
 *           |  three Learn tiles. It ticks a step off when you do it,
 *           |  and goes for good when the list is done or you hide it.
 *           |  The full list stays in the guide (Getting started), and
 *           |  Settings can bring the card back.
 *  How      |  Reads useFirstSteps (steps.ts), the same facts as ever:
 *           |  a step is done when you did it here or the workspace
 *           |  already shows it. A step that turns done while the card
 *           |  is on screen stays a moment with its tick, then gives
 *           |  its place to the next one. Hiding is one press with an
 *           |  Undo that lasts ten seconds; the choice is kept with the
 *           |  rest of the help progress (store.ts).
 *  Note     |  StartCelebration is mounted by the shell, not by Home:
 *           |  finishing the list anywhere earns the one quiet notice.
 *           |  Also here: StartList (the guide's full list) and
 *           |  StartCardControl (the Settings row).
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import { useEffect, useRef, useState } from 'react';
import { notify } from '../state/notify';
import { Icon } from '../ui/Icon';
import { useRunStep } from './runStep';
import { type FirstStep, STEPS, useFirstSteps } from './steps';
import { type ChecklistStep, useHelp } from './store';

/** How long a step stays, ticked, before the next takes its place. */
export const TICK_MS = 2_400;
/** Unfinished steps the card shows at once: the next, and the one after. */
export const SHOWN = 2;
/** An Undo that lasts as long as every other Undo in the app. */
const UNDO_MS = 10_000;

/**
 * Steps that turned done while the caller was on screen, until `TICK_MS` has passed. Never on first draw, and
 * never while the workspace is still being read: a thread that only now arrives from Core is not a step you just did.
 */
export function useJustDone(isDone: (id: ChecklistStep) => boolean, ready: boolean): FirstStep[] {
  const known = useRef<Set<ChecklistStep> | null>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const [ticked, setTicked] = useState<ChecklistStep[]>([]);
  const doneNow = STEPS.filter((s) => isDone(s.id)).map((s) => s.id);
  const key = `${ready}:${doneNow.join(',')}`;

  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` stands for the set of done steps
  useEffect(() => {
    if (!ready) return;
    if (known.current === null) {
      known.current = new Set(doneNow);
      return;
    }
    const seen = known.current;
    const fresh = doneNow.filter((id) => !seen.has(id));
    if (fresh.length === 0) return;
    for (const id of fresh) seen.add(id);
    setTicked((t) => [...t, ...fresh]);
    timers.current.push(setTimeout(() => setTicked((t) => t.filter((id) => !fresh.includes(id))), TICK_MS));
  }, [key]);

  useEffect(
    () => () => {
      for (const t of timers.current) clearTimeout(t);
    },
    [],
  );
  return STEPS.filter((s) => ticked.includes(s.id));
}

function Tick({ done }: { done: boolean }) {
  return (
    <span className="start-card__tick" data-done={done || undefined} aria-hidden="true">
      {done ? <Icon name="check" size={11} /> : null}
    </span>
  );
}

/** Hide the card, and say how to get it back. */
function hideCard() {
  useHelp.getState().dismissChecklist();
  notify({
    level: 'info',
    title: 'Start card hidden',
    body: 'Bring it back from the guide, under Getting started, or in Settings.',
    undo: () => useHelp.getState().restoreChecklist(),
    ttlMs: UNDO_MS,
  });
}

export function StartCard() {
  const steps = useFirstSteps();
  const run = useRunStep();
  const justDone = useJustDone(steps.isDone, steps.ready);
  if (steps.complete || steps.dismissed) return null;

  const next = steps.next.slice(0, SHOWN);
  const rows = [...justDone.filter((s) => !next.some((n) => n.id === s.id)), ...next];
  return (
    <section className="start-card" aria-labelledby="start-card-title">
      <header className="start-card__head">
        <h2 id="start-card-title" className="start-card__title">
          Getting started
        </h2>
        <span className="start-card__count">
          {steps.done} of {steps.total}
        </span>
        <Button type="button" variant="link-quiet" onClick={hideCard}>
          Hide card
        </Button>
      </header>
      <ul className="start-card__list">
        {rows.map((s) => {
          const done = steps.isDone(s.id);
          const lead = !done && s.id === next[0]?.id;
          return (
            <li
              key={s.id}
              className="start-card__row"
              data-done={done || undefined}
              data-lead={lead || undefined}
            >
              <Tick done={done} />
              <span className="start-card__text">
                <span className="start-card__label">{s.label}</span>
                {lead ? <span className="start-card__why">{s.why}</span> : null}
              </span>
              {done ? null : (
                <Button
                  type="button"
                  size="sm"
                  variant={lead ? 'secondary' : 'quiet'}
                  onClick={() => void run(s)}
                >
                  {s.action}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * The one quiet notice for finishing the list, wherever it is finished. Draws nothing. A list that was already
 * complete when the app opened says nothing.
 */
export function StartCelebration() {
  const steps = useFirstSteps();
  // null until the workspace has been read: a list that was already complete when the app opened says nothing.
  const celebrated = useRef<boolean | null>(null);
  useEffect(() => {
    if (!steps.ready) return;
    if (celebrated.current === null) {
      celebrated.current = steps.complete;
      return;
    }
    if (steps.complete && !celebrated.current) {
      celebrated.current = true;
      notify({
        level: 'success',
        title: 'You know your way around',
        body: 'Every first step done. The guide is always one key away: G H.',
      });
    }
  }, [steps.complete, steps.ready]);
  return null;
}

/** The whole list, as the guide shows it: every step with its tick, each one doing the step when pressed. */
export function StartList({ onRun }: { onRun?: () => void }) {
  const steps = useFirstSteps();
  const run = useRunStep();
  const restore = useHelp((s) => s.restoreChecklist);
  return (
    <section className="start-list" aria-labelledby="help-start">
      <h3 id="help-start" className="help__h">
        Getting started
        <span className="start-list__count">
          {steps.done} of {steps.total}
        </span>
      </h3>
      <ul>
        {STEPS.map((s) => {
          const done = steps.isDone(s.id);
          return (
            <li key={s.id} className="start-list__row" data-done={done || undefined}>
              <button
                type="button"
                className="start-list__step"
                title={s.why}
                onClick={() => {
                  onRun?.();
                  void run(s);
                }}
              >
                <Tick done={done} />
                <span>{s.label}</span>
              </button>
            </li>
          );
        })}
      </ul>
      {steps.dismissed && !steps.complete ? (
        <Button type="button" variant="link" onClick={restore}>
          Show the start card on Home again
        </Button>
      ) : null}
    </section>
  );
}

/** Settings → Hints and tips → Start card on Home: where it stands, and the way to hide or bring it back. */
export function StartCardControl() {
  const steps = useFirstSteps();
  const restore = useHelp((s) => s.restoreChecklist);
  const hide = useHelp((s) => s.dismissChecklist);
  const where = steps.complete
    ? `All ${steps.total} steps are done, so the card has gone.`
    : steps.dismissed
      ? `Hidden. ${steps.done} of ${steps.total} steps done.`
      : `Showing on Home. ${steps.done} of ${steps.total} steps done.`;
  return (
    <div className="start-control">
      <span className="start-control__where">{where}</span>
      {steps.complete ? null : steps.dismissed ? (
        <Button type="button" size="sm" onClick={restore}>
          Show the start card
        </Button>
      ) : (
        <Button type="button" size="sm" onClick={hide}>
          Hide the start card
        </Button>
      )}
    </div>
  );
}
