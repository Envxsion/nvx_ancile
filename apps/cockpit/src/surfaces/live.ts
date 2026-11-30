/**
 * ------------------------------------------------------------------
 *  Title    |  Surfaces that live with a run: reading them as they are now
 *  Ref      |  roadmap DI1, GU1 (DI3e) · spec DI3 §9.2
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Keep a drawn plan or changes surface true: read what
 *           |  Core says it is now, hand it to the surface's processor
 *           |  as the `updateDataModel` message Core sent with it, and
 *           |  stop reading when nothing is moving.
 *  How      |  GET /surfaces/:id/live answers `{ live, messages }`; the
 *           |  hook applies the messages at `/live`. It reads again
 *           |  every 2.5 s only while the surface says `working`, only
 *           |  while the page is in front, and never at rest (a
 *           |  finished plan, a merged run, a failed read: one more
 *           |  read after eight seconds, then the next press). A press
 *           |  asks for a read at once (`refresh`). A story or a test
 *           |  seeds the state through `LiveSeed` and nothing is read.
 *  Note     |  TODO(phase-5): a bus topic for a surface changing, in
 *           |  place of the read while working (the same TODO as
 *           |  DI3a's, for a waiting question).
 * ------------------------------------------------------------------
 */

import {
  type A2uiMessage,
  type ChangesDiff,
  type ChangesLive,
  type PlanLive,
  updateDataModel,
} from '@nvx/contracts';
import { createContext, useCallback, useContext, useEffect, useRef } from 'react';
import { api } from '../lib/api';
import type { SurfaceProcessor } from './processor';

export type LiveState = PlanLive | ChangesLive;

export interface LiveRead<T extends LiveState = LiveState> {
  live: T;
  messages: A2uiMessage[];
}

export const getLive = <T extends LiveState>(id: string) => api.get<LiveRead<T>>(`/surfaces/${id}/live`);
export const getDiff = (id: string, path: string) =>
  api.get<ChangesDiff>(`/surfaces/${id}/diff?path=${encodeURIComponent(path)}`);
export const skipStep = (id: string, step: string) =>
  api.post<LiveRead<PlanLive>>(`/surfaces/${id}/plan/skip`, { step });
export const stopAtStep = (id: string, step: string) =>
  api.post<LiveRead<PlanLive>>(`/surfaces/${id}/plan/stop`, { step });

/** A state to draw with nothing read: a gallery story or a test. */
export const LiveSeed = createContext<LiveState | null>(null);

const WORKING_MS = 2500;
const FAILED_MS = 8000;

/**
 * Keep the processor's `/live` true. `refresh()` reads now (after a press). Returns nothing to draw: the kind reads
 * `/live` through `useSurfaceValue`.
 */
export function useLive(p: SurfaceProcessor): { refresh: () => void } {
  const seed = useContext(LiveSeed);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const again = useRef<() => void>(() => undefined);

  useEffect(() => {
    if (seed) {
      p.apply(updateDataModel(p.surfaceId, '/live', seed));
      return;
    }
    let dead = false;
    let last = '';
    let fails = 0;
    const read = async () => {
      clearTimeout(timer.current);
      if (dead) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return; // resumes on visibilitychange
      try {
        const r = await getLive(p.surfaceId);
        if (dead) return;
        fails = 0;
        const key = JSON.stringify(r.live);
        if (key !== last) {
          last = key;
          for (const m of r.messages) p.apply(m);
        }
        if (r.live.state === 'working') timer.current = setTimeout(() => void read(), WORKING_MS);
      } catch {
        // One more look after a while, then rest until a press or the page coming back.
        fails += 1;
        if (!dead && fails < 2) timer.current = setTimeout(() => void read(), FAILED_MS);
      }
    };
    again.current = () => void read();
    const onVisible = () => {
      if (document.visibilityState === 'visible') void read();
    };
    document.addEventListener('visibilitychange', onVisible);
    void read();
    return () => {
      dead = true;
      clearTimeout(timer.current);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [p, seed]);

  return { refresh: useCallback(() => again.current(), []) };
}
