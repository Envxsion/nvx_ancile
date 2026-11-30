/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone: a chain, step by step
 *  Ref      |  K4a · items 2 to 4 · DESIGN §13.11
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Show a chain (or one command you marked) while it
 *           |  runs: each step and where it is, and, when a step
 *           |  asks, the one question it is asking and how to answer
 *           |  it: a second Enter, a hold, or a typed name.
 *  How      |  Drawn from a ChainRun's state. The question on screen
 *           |  is the newest one; drawing it tells the run it has been
 *           |  seen, so a yes answers it and never one that has not
 *           |  been drawn yet. A hold is a button held for a moment
 *           |  (Enter held, or a press held); letting go early starts
 *           |  again. Each step has its shape as well as its colour.
 *  Note     |  Quiet (QU1): the rung that decides a step is one line
 *           |  under it, not a badge. A step marked running is the
 *           |  one live thing here, so it takes the signal.
 * ------------------------------------------------------------------
 */

import { Button } from '@nvx/aperture';
import { useEffect, useRef, useState } from 'react';
import { Icon } from '../ui/Icon';
import type { ChainRun, Question, StepState } from './chain';
import { HOLD_MS } from './friction';

const MARK: Record<StepState, string> = { waiting: '○', running: '●', done: '✓', stopped: '✕' };
const STATE_WORDS: Record<StepState, string> = {
  waiting: 'Waiting',
  running: 'Running',
  done: 'Done',
  stopped: 'Stopped',
};

/** A button that answers only once it has been held for HOLD_MS (Enter held, or a press held). */
export function HoldButton({ onHeld, children }: { onHeld: () => void; children: string }) {
  const [holding, setHolding] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const end = () => {
    if (timer.current !== undefined) window.clearTimeout(timer.current);
    timer.current = undefined;
    setHolding(false);
  };
  const begin = () => {
    if (timer.current !== undefined) return;
    setHolding(true);
    timer.current = window.setTimeout(() => {
      timer.current = undefined;
      setHolding(false);
      onHeld();
    }, HOLD_MS);
  };
  useEffect(
    () => () => {
      if (timer.current !== undefined) window.clearTimeout(timer.current);
    },
    [],
  );
  return (
    <button
      type="button"
      className="keystone__hold"
      data-holding={holding || undefined}
      style={{ '--hold-ms': `${HOLD_MS}ms` } as React.CSSProperties}
      // biome-ignore lint/a11y/noAutofocus: the question is the only thing to do here
      autoFocus
      onKeyDown={(e) => {
        if (e.key !== 'Enter') return;
        e.preventDefault();
        if (!e.repeat) begin();
      }}
      onKeyUp={(e) => e.key === 'Enter' && end()}
      onBlur={end}
      onPointerDown={begin}
      onPointerUp={end}
      onPointerLeave={end}
      onPointerCancel={end}
    >
      <span className="keystone__hold-fill" aria-hidden="true" />
      <span className="keystone__hold-text">{holding ? 'Keep holding…' : children}</span>
    </button>
  );
}

function Ask({ run, q }: { run: ChainRun; q: Question }) {
  const [typed, setTyped] = useState('');
  const [why, setWhy] = useState('');
  // The screen has drawn this question: a yes may now answer it.
  useEffect(() => run.seen(q.id), [run, q.id]);
  const answer = async (yes: boolean, proof: { heldMs?: number; typed?: string } = {}) => {
    const r = await run.answer(yes, proof);
    setWhy(r.ok ? '' : r.why);
  };
  return (
    <div className="keystone__run-ask" role="group" aria-label="Question">
      <p className="keystone__run-q" role="status">
        {q.words}
      </p>
      {q.needs === 'type' ? (
        <form
          className="keystone__run-type"
          onSubmit={(e) => {
            e.preventDefault();
            void answer(true, { typed });
          }}
        >
          <input
            // biome-ignore lint/a11y/noAutofocus: the question is the only thing to do here
            autoFocus
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            aria-label={`Type ${q.word} to run it`}
            placeholder={q.word}
            spellCheck={false}
            autoComplete="off"
          />
          <Button type="submit" variant="primary">
            Run this step
          </Button>
        </form>
      ) : q.needs === 'hold' ? (
        <HoldButton onHeld={() => void answer(true, { heldMs: HOLD_MS })}>
          Hold Enter to run this step
        </HoldButton>
      ) : (
        <Button variant="primary" autoFocus onClick={() => void answer(true)}>
          Run this step
        </Button>
      )}
      {why ? (
        <p className="keystone__run-why" role="alert">
          {why}
        </p>
      ) : null}
      <Button variant="quiet" onClick={() => void answer(false)}>
        Stop here
      </Button>
    </div>
  );
}

export function RunView({ run, title, onClose }: { run: ChainRun; title: string; onClose: () => void }) {
  const s = run.state;
  const q = s.phase === 'asking' ? s.pending.at(-1) : undefined;
  const many = run.steps.length > 1;
  // The list's box is gone: keep the focus in the bar (a question's own control, if it has one, already has it).
  const root = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!root.current?.contains(document.activeElement)) root.current?.focus({ preventScroll: true });
  }, []);
  return (
    <section
      ref={root}
      tabIndex={-1}
      className="keystone__ask keystone__run"
      aria-label="Chain"
      data-phase={s.phase}
    >
      <header className="keystone__ask-head">
        <button type="button" className="keystone__back" aria-label="Back to search" onClick={onClose}>
          <Icon name="chevronLeft" size={14} />
        </button>
        <span className="keystone__ask-q" dir="auto" title={title}>
          {title}
        </span>
      </header>

      {many ? (
        <ol className="keystone__run-steps" aria-label="Steps">
          {s.views.map((v, i) => (
            <li key={`${v.index}-${v.words}`} className="keystone__run-step" data-state={s.states[i]}>
              <span className="keystone__run-mark" aria-hidden="true" data-text="badge">
                {MARK[s.states[i] ?? 'waiting']}
              </span>
              <span className="ap-cmd__stack">
                <span className="ap-cmd__label" dir="auto">
                  {v.words}
                </span>
                <span className="mute keystone__answer-detail">
                  {STATE_WORDS[s.states[i] ?? 'waiting']}. Decided by {v.rungWords}
                  {s.said[i] ? `. ${s.said[i]}` : ''}
                </span>
              </span>
            </li>
          ))}
        </ol>
      ) : null}

      {q ? <Ask key={q.id} run={run} q={q} /> : null}

      {s.phase === 'stopped' ? (
        <p className="keystone__ask-note" role="status">
          {s.stoppedBecause}
        </p>
      ) : null}
      {s.phase === 'done' ? (
        <p className="mute keystone__ask-note" role="status">
          {s.undone ? 'Put back.' : many ? 'All steps ran.' : (s.said[0] ?? 'Done.')}
        </p>
      ) : null}

      <footer className="keystone__ask-actions">
        {s.phase === 'done' && run.canUndo ? <Button onClick={() => run.undo()}>Undo</Button> : null}
        {s.phase === 'done' || s.phase === 'stopped' ? (
          <Button variant="quiet" onClick={onClose}>
            Close
          </Button>
        ) : null}
      </footer>
    </section>
  );
}
