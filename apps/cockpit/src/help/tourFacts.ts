/**
 * ------------------------------------------------------------------
 *  Title    |  What a tour can ask
 *  Ref      |  H4 (spec W1-H4) sections 2 and 3
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The one table of conditions a tour step may name
 *           |  (`when`, `until`, `done`): who the person is
 *           |  (beginner or experienced, Pro or Free, desktop or
 *           |  browser, a private notebook or not) and what is true
 *           |  now (a model exists, the picker is open).
 *  How      |  Pure functions over a plain `TourFacts` snapshot, so
 *           |  the rules are tested without a screen. The snapshot is
 *           |  gathered by useTourFacts.ts. A condition that depends
 *           |  on a list still loading is false both ways, and
 *           |  `ready` says whether the lists have come.
 * ------------------------------------------------------------------
 */

import type { Cond, TourStep } from './tourTypes';

export interface TourFacts {
  /** Models, notebooks and threads have loaded, so "no model yet" is known rather than guessed. */
  ready: boolean;
  /** Asked once; null until asked, which reads as a beginner. */
  experience: 'beginner' | 'experienced' | null;
  pro: boolean;
  desktop: boolean;
  /** The notebook or thread open now is private. */
  privateOpen: boolean;
  models: number;
  /** Decisions waiting at the gate: the tour pauses and the gate wins. */
  approvals: number;
  notebooks: number;
  threads: number;
  paletteOpen: boolean;
  paletteScope: string;
}

export const NO_FACTS: TourFacts = {
  ready: false,
  experience: null,
  pro: false,
  desktop: false,
  privateOpen: false,
  models: 0,
  approvals: 0,
  notebooks: 0,
  threads: 0,
  paletteOpen: false,
  paletteScope: 'all',
};

const TABLE: Record<Cond, (f: TourFacts) => boolean> = {
  beginner: (f) => f.experience !== 'experienced',
  experienced: (f) => f.experience === 'experienced',
  pro: (f) => f.pro,
  free: (f) => !f.pro,
  'no-model': (f) => f.ready && f.models === 0,
  'has-model': (f) => f.ready && f.models > 0,
  private: (f) => f.privateOpen,
  'not-private': (f) => !f.privateOpen,
  desktop: (f) => f.desktop,
  browser: (f) => !f.desktop,
  'palette-open': (f) => f.paletteOpen,
  'model-picker-open': (f) => f.paletteOpen && f.paletteScope === 'models',
  'has-thread': (f) => f.threads > 0,
  'two-notebooks': (f) => f.notebooks >= 2,
};

export const holds = (c: Cond, f: TourFacts): boolean => TABLE[c](f);

/** Why a step is not shown now, or null when it is. `skip`: pass over it. `done`: its state is already true. */
export function passOver(step: TourStep, f: TourFacts): 'skip' | 'done' | null {
  if (step.when?.some((c) => !holds(c, f))) return 'skip';
  if (step.done && holds(step.done, f)) return 'done';
  return null;
}

/** The next step that is to be shown, from `from` on; the length of the list when there is none. */
export function nextShown(steps: readonly TourStep[], from: number, f: TourFacts): number {
  let i = from;
  while (i < steps.length && passOver(steps[i] as TourStep, f)) i++;
  return i;
}
