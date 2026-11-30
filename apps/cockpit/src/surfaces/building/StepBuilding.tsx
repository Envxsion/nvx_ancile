/**
 * ------------------------------------------------------------------
 *  Title    |  The wireframe under a surface_emit step in a thread
 *  Ref      |  GEN1 · apps/cockpit/src/thread/surfaceStep.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  From the moment the thread's step for a surface_emit
 *           |  call starts, until the surface's own place is drawn,
 *           |  show SurfaceBuilding under the step; end it with no
 *           |  flash when the call fails, is refused or waits on a
 *           |  person's decision, and never for a plain answer or a
 *           |  message loaded from history.
 *  How      |  The step passes its call id, the arguments it has, its
 *           |  state and whether its message is live. This registers
 *           |  the call in pending.ts (with the kind as soon as the
 *           |  arguments name it, so the skeleton switches) and draws
 *           |  while the entry stands. The surface block ends the
 *           |  entry when its place is drawn (SurfaceBlock), and a
 *           |  message that is no longer live ends it here.
 *  Note     |  Loaded with the thread's tool step only for this tool
 *           |  (a lazy import in the step), so no other step pays for
 *           |  it.
 * ------------------------------------------------------------------
 */

import { useEffect } from 'react';
import {
  beginBuilding,
  endBuilding,
  GIVE_UP_MS,
  isBuildCall,
  kindFromArgs,
  sweepBuilding,
  usePendingCall,
} from './pending';
import { SurfaceBuilding } from './SurfaceBuilding';

type StepState = 'running' | 'waiting' | 'ok' | 'failed' | 'declined';

/** How long the wireframe waits for the block after the call has answered. */
export const AFTER_ANSWER_MS = 8000;

/** A step ends the wireframe at once when its call did not (and will not) make a surface. */
export const endsBuilding = (state: StepState): boolean =>
  state === 'failed' || state === 'declined' || state === 'waiting';

export function StepBuilding({
  callId,
  args,
  state,
  live,
}: {
  callId: string;
  args: unknown;
  state: StepState;
  live: boolean;
}) {
  const kind = kindFromArgs(args);
  const builds = isBuildCall(args);
  const mine = usePendingCall(callId);
  useEffect(() => {
    if (!live || !builds || endsBuilding(state)) {
      endBuilding(callId);
      return;
    }
    // "ok" keeps what is there (the surface's place has not been drawn yet) but never starts a new entry, and
    // gives up soon: a model that answers in words and never writes the block must not leave it turning.
    if (state === 'running') beginBuilding(callId, kind);
    const t = setTimeout(
      () => (state === 'ok' ? endBuilding(callId) : sweepBuilding()),
      state === 'ok' ? AFTER_ANSWER_MS : GIVE_UP_MS + 50,
    );
    return () => clearTimeout(t);
  }, [callId, kind, state, live, builds]);
  // Gone with the step: the call is no longer being built.
  useEffect(() => () => endBuilding(callId), [callId]);

  if (!mine || !live || !builds || endsBuilding(state)) return null;
  return (
    <div className="tool-step__building" data-call-id={callId}>
      <SurfaceBuilding kind={mine.kind ?? kind} />
    </div>
  );
}

/** The step's props as the thread has them: its call, its result (if any), whether it waits on a decision, whether its message is live. */
export function StepBuildingFor({
  call,
  result,
  waiting,
  live,
}: {
  call: { call_id: string; args?: unknown };
  result?: { ok: boolean; declined_reason?: string } | undefined;
  waiting: boolean;
  live?: boolean | undefined;
}) {
  const state: StepState = !result
    ? waiting
      ? 'waiting'
      : 'running'
    : result.declined_reason !== undefined
      ? 'declined'
      : result.ok
        ? 'ok'
        : 'failed';
  return <StepBuilding callId={call.call_id} args={call.args} state={state} live={!!live} />;
}
