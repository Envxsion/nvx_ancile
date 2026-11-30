/**
 * ------------------------------------------------------------------
 *  Title    |  Tour types
 *  Ref      |  H4 (spec W1-H4) section 2
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The shape of a tour, kept apart from the tours so a
 *           |  tour file, the engine and the tests can all name it
 *           |  without pulling in any other tour.
 *  How      |  A tour is data: steps, where they happen, what each
 *           |  waits for. A step may wait for a window event
 *           |  (`waitFor`) or for a named condition to become true
 *           |  (`until`); it is skipped unless every `when` holds,
 *           |  and is marked done at once when `done` is already
 *           |  true. Conditions are tourFacts.ts's table, so a tour
 *           |  can only ask what the engine can answer; a test checks
 *           |  every name. Anchors are `[data-tour]` names or
 *           |  `setting:<row id>`; `doIt` names an action of the CX1
 *           |  registry (contracts/actions.ts).
 * ------------------------------------------------------------------
 */

import type { DrawerTab } from '../state/ui';
import type { TourEvent } from './tourEvent';

export type { TourEvent };

/** What a route's one parameter is filled with when the tour has to pick. */
export type TourNeed = 'notebook' | 'thread' | 'flow';

/** A screen: a route pattern from router.tsx, and what fills its parameter. */
export interface TourPlace {
  route: string;
  needs?: TourNeed;
  /** A fixed address on a route with a parameter, such as a group of Settings (`/settings/models`). */
  exact?: string;
  /**
   * With `exact`, the row of that Settings group to open at (its address, `helperRoutes`): the page opens the
   * section that holds it, so a row in a folded section is open when the step lights it.
   */
  hash?: string;
}

/**
 * Who the person is, or what is true now. Branches are pairs (`pro` and `free`); the rest are states a step can
 * wait for or find already true. The answer for each is in tourFacts.ts.
 */
export const CONDITIONS = [
  'beginner',
  'experienced',
  'pro',
  'free',
  'no-model',
  'has-model',
  'private',
  'not-private',
  'desktop',
  'browser',
  'palette-open',
  'model-picker-open',
  'has-thread',
  'two-notebooks',
] as const;
export type Cond = (typeof CONDITIONS)[number];

/** A short muted clip with a caption (3 to 6 s). Without `src` the slot shows its still, or a placeholder. */
export interface TourClip {
  /** A video file; absent until the clips are made (TODO(phase-6): H4 clips). */
  src?: string;
  /** The frame shown under Reduced motion, and while there is no video. */
  still?: string;
  /** Always shown: the clip is never the only way to learn it. */
  caption: string;
}

export interface TourStep {
  /**
   * The [data-tour] it lights, or `setting:<row id>` for a row of Settings (`setting:knowledge.passive`).
   * None: a card in the middle, on purpose.
   */
  target?: string;
  /** More places to light at once (the chip and the setting it opens). Same kinds of anchor as `target`. */
  also?: string[];
  title: string;
  body: string;
  waitFor?: TourEvent;
  /** Waits until this is true (checked against the app's state); `waitFor` and `until` may both be set. */
  until?: Cond;
  /** Shown only while every one of these is true; otherwise the step is passed over. */
  when?: Cond[];
  /** Already true: the step is marked done and the tour moves on without showing it. */
  done?: Cond;
  /** The target is gone (a feature off, Free versus Pro): pass over the step, or carry on in another tour. */
  gone?: 'skip' | { tour: string };
  /** Moves to another screen from this step on. */
  at?: TourPlace;
  /** Open the sidebar or the side panel first: its target lives there. */
  reveal?: 'rail' | 'drawer';
  /** Open the side panel on this tab first (H5a): the target lives in it. Implies `reveal: 'drawer'`. */
  tab?: DrawerTab;
  /** Said when the target is not there, instead of the general line. */
  absent?: string;
  placement?: 'top' | 'bottom' | 'left' | 'right';
  clip?: TourClip;
  /** "Do it for me": an action of the registry, run as a click on it would. `to` is where it goes, when it goes. */
  doIt?: { action: string; to?: string };
}

export interface Tour {
  id: string;
  title: string;
  minutes: number;
  /** Where step 1 happens; null when every step is in the frame around every screen. */
  start: TourPlace | null;
  steps: TourStep[];
}
