/**
 * ------------------------------------------------------------------
 *  Title    |  Tool step, loaded on demand
 *  Ref      |  ROADMAP P1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Keep the step cards (ToolStepCards.tsx: a diff view,
 *           |  a terminal, search hits, a Python run) out of the
 *           |  first download.
 *  How      |  Until the cards arrive, a closed row of the same height
 *           |  with the step's own words stands in
 *           |  (ToolStepPlaceholder). Once the module is in, every
 *           |  step draws at once. A chunk that cannot be fetched
 *           |  throws to the message's boundary, which offers
 *           |  "Try again" (never a card that stays a placeholder).
 *  Note     |  Tests load the cards in test/setup.ts so steps draw
 *           |  synchronously there.
 * ------------------------------------------------------------------
 */

import { type ComponentType, lazy, memo, Suspense, useEffect, useState } from 'react';
import { SentNote } from '../mail/MailRows';
import { MAIL_TOOL } from '../mail/mailStep';
import { SURFACE_TOOL } from './surfaceStep';
import type { ToolStepProps } from './ToolStepCards';
import { ToolStepPlaceholder } from './ToolSteps';

// GEN1: the wireframe under a surface_emit step, loaded only when such a step is drawn.
const StepBuilding = lazy(() =>
  import('../surfaces/building/StepBuilding').then((m) => ({ default: m.StepBuildingFor })),
);

let cards: ComponentType<ToolStepProps> | null = null;
let loading: Promise<void> | null = null;

/** Fetch the cards once; a failure is forgotten so the next try asks again. */
export function loadToolStepCards(): Promise<void> {
  loading ??= import('./ToolStepCards').then(
    (m) => {
      cards = m.ToolStep;
    },
    (e) => {
      loading = null;
      throw e;
    },
  );
  return loading;
}

export const ToolStep = memo(function ToolStep(props: ToolStepProps) {
  const [Cards, setCards] = useState<ComponentType<ToolStepProps> | null>(cards);
  const [failure, setFailure] = useState<unknown>(null);
  useEffect(() => {
    if (cards) {
      setCards(() => cards);
      return;
    }
    let live = true;
    loadToolStepCards().then(
      () => live && setCards(() => cards),
      (e) => live && setFailure(e ?? new Error('The step cards did not load')),
    );
    return () => {
      live = false;
    };
  }, []);
  if (failure) throw failure;
  const Ready = cards ?? Cards;
  const step = Ready ? <Ready {...props} /> : <ToolStepPlaceholder {...props} />;
  // AM1: under a sent message, where it is now (waiting, delivered at a time, or not delivered).
  if (props.call.tool === MAIL_TOOL && props.result?.ok)
    return (
      <>
        {step}
        <SentNote threadId={props.threadId} result={props.result.result} />
      </>
    );
  return props.call.tool === SURFACE_TOOL && props.live ? (
    <>
      {step}
      <Suspense fallback={null}>
        <StepBuilding call={props.call} result={props.result} waiting={props.waiting} live={props.live} />
      </Suspense>
    </>
  ) : (
    step
  );
});
