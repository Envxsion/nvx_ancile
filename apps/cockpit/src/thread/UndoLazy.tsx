/**
 * ------------------------------------------------------------------
 *  Title    |  Undo controls, loaded when first drawn
 *  Ref      |  spec LB5 (UI) · the entry-size rule
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The run's "What Undo covers" line and a step's Undo
 *           |  control are in their own chunk, so the first screen
 *           |  does not carry them.
 * ------------------------------------------------------------------
 */

import { lazy, Suspense } from 'react';

const Run = lazy(() => import('../undo/RunUndo').then((m) => ({ default: m.RunUndo })));
const Step = lazy(() => import('../undo/RunUndo').then((m) => ({ default: m.StepUndo })));
// RP2a: a run that worked in its own folder shows its card here; any other run draws nothing.
const Folder = lazy(() => import('../worktrees/WorktreeCard').then((m) => ({ default: m.WorktreeRunCard })));

export const RunUndoLazy = (p: { runId: string; threadId: string; button?: boolean }) => (
  <Suspense fallback={null}>
    <Run {...p} />
    <Folder runId={p.runId} />
  </Suspense>
);

export const StepUndoLazy = (p: { threadId: string; callId: string }) => (
  <Suspense fallback={null}>
    <Step {...p} />
  </Suspense>
);
