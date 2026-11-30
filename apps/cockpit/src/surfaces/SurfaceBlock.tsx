/**
 * ------------------------------------------------------------------
 *  Title    |  The surface block in an answer
 *  Ref      |  roadmap DI1, GU1 · packages/contracts/src/surface.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Where an answer holds a fenced block called
 *           |  ancile-surface, draw the surface its id names, and
 *           |  keep it up to date while a question waits.
 *  How      |  The block's body is an id (sf_ and sixteen characters).
 *           |  While the id is still being written there is nothing to
 *           |  ask for, so a quiet placeholder holds the place. The
 *           |  surface is read from Core and drawn by the host. While
 *           |  (and only while) it is waiting and on screen it is read
 *           |  again every few seconds, so an answer given in another
 *           |  window or the clock running out reaches this one; once
 *           |  settled nothing polls. The answer the person sends
 *           |  updates the cache at once.
 *  Note     |  Loaded the first time an answer has such a block
 *           |  (thread/Code.tsx). TODO(phase-5): a bus topic for a
 *           |  surface changing, in place of the read while waiting.
 * ------------------------------------------------------------------
 */

import { type Surface, surfaceIdOf } from '@nvx/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { useAnswer, useThreadId } from '../lib/threadContext';
import { answerAsMessage } from './answerText';
import { getSurface, surfaceKeys } from './api';
import { endOldestBuilding, peekBuildingKind } from './building/pending';
import { SurfaceBuilding, SurfaceReveal } from './building/SurfaceBuilding';
import { SurfaceHost } from './SurfaceHost';

const A2uiSurface = lazy(() => import('./a2ui/A2uiSurface').then((m) => ({ default: m.A2uiSurface })));

/** A surface that could not be read: gone with its thread, or Core is not answering. */
export function SurfaceGone({ onRetry }: { onRetry: () => void }) {
  return (
    <figure className="sf" data-state="gone">
      <p className="sf__state" role="alert">
        This is not available. It may have been deleted with its thread, or Core is not answering.{' '}
        <button type="button" className="sf__link" onClick={onRetry}>
          Try again
        </button>
      </p>
    </figure>
  );
}

/** The place a surface will be, so nothing below it jumps when it arrives. */
export function SurfacePlaceholder({ note }: { note: string }) {
  // GEN1: in a live answer the wireframe for the call that is being built (its kind, if known); a block read from
  // history waits a moment before drawing one, so a quick read never flashes.
  const live = Boolean(useAnswer()?.streaming);
  const [kind] = useState(() => (live ? peekBuildingKind() : null));
  useEffect(() => {
    if (live) endOldestBuilding();
  }, [live]);
  return (
    <figure className="sf" data-state="loading" aria-busy="true">
      <SurfaceBuilding kind={kind} note={note} delayMs={live ? 0 : 250} />
    </figure>
  );
}

export function SurfaceBlock({ body }: { body: string }) {
  const id = surfaceIdOf(body);
  const answer = useAnswer();
  const threadId = useThreadId();
  const qc = useQueryClient();
  // GEN1: a wireframe was shown while this waited, so the surface arrives in the same box with one fade.
  const waited = useRef(false);
  const q = useQuery({
    queryKey: surfaceKeys.one(id ?? 'none'),
    enabled: Boolean(id),
    retry: false,
    queryFn: () => getSurface(id as string),
    // Only while a question waits and the window is in front: no poll at rest.
    refetchInterval: (query) => (query.state.data?.status === 'waiting' ? 4000 : false),
  });

  if (!id && answer?.streaming) waited.current = true;
  if (!id)
    return answer?.streaming ? (
      <SurfacePlaceholder note="Preparing the question" />
    ) : (
      <figure className="sf" data-state="failed">
        <p className="sf__state" role="alert">
          This block does not name a surface.
        </p>
      </figure>
    );
  if (q.isPending) {
    waited.current = true;
    return <SurfacePlaceholder note="Preparing the question" />;
  }
  if (q.isError || !q.data) return <SurfaceGone onRetry={() => void q.refetch()} />;
  // XP7a: A2UI from outside (a file, an MCP server, an A2A agent) is drawn by its own small renderer, loaded when first needed.
  if (q.data.kind === 'a2ui')
    return (
      <Suspense fallback={<SurfacePlaceholder note="Opening what came from outside" />}>
        <SurfaceReveal after={waited.current}>
          <A2uiSurface key={q.data.id} surface={q.data} />
        </SurfaceReveal>
      </Suspense>
    );
  return (
    <SurfaceReveal after={waited.current}>
      <SurfaceHost
        key={q.data.id}
        surface={q.data}
        onSettled={(next: Surface) => {
          const was = q.data?.status;
          qc.setQueryData(surfaceKeys.one(id), next);
          // A question the model only showed: its run is over, so the answer is the person's next message.
          const text =
            was === 'shown' && next.status === 'answered' && next.answer
              ? answerAsMessage(next, next.answer)
              : null;
          if (text && threadId)
            void import('../lib/turns').then((m) =>
              m.sendMessage({ threadId, parentId: answer?.messageId ?? null, text }),
            );
        }}
      />
    </SurfaceReveal>
  );
}
