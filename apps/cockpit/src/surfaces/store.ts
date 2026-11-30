/**
 * ------------------------------------------------------------------
 *  Title    |  Surfaces: what is in flight
 *  Ref      |  roadmap DI1, GU1 · spec DI3 §2.7
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Remember, for each surface on screen, whether an answer
 *           |  is on its way and what went wrong with the last one, so
 *           |  a second press does nothing and a failure says what to
 *           |  do. Nothing about the person's answer is kept here once
 *           |  it is sent: the surface itself holds it (on Core).
 *  How      |  A small Zustand store keyed by surface id. It is read by
 *           |  the host only; the typed values live in the processor.
 * ------------------------------------------------------------------
 */

import { create } from 'zustand';

export interface Flight {
  sending: boolean;
  /** One plain sentence, or null. */
  error: string | null;
}

interface State {
  flights: Record<string, Flight>;
  begin(id: string): boolean;
  fail(id: string, message: string): void;
  done(id: string): void;
}

export const useSurfaceStore = create<State>((set, get) => ({
  flights: {},
  /** False when an answer is already on its way: the second press is ignored. */
  begin: (id) => {
    if (get().flights[id]?.sending) return false;
    set((s) => ({ flights: { ...s.flights, [id]: { sending: true, error: null } } }));
    return true;
  },
  fail: (id, message) =>
    set((s) => ({ flights: { ...s.flights, [id]: { sending: false, error: message } } })),
  done: (id) =>
    set((s) => {
      const { [id]: _gone, ...rest } = s.flights;
      return { flights: rest };
    }),
}));

export const NO_FLIGHT: Flight = { sending: false, error: null };
