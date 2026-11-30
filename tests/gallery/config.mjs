/**
 * ------------------------------------------------------------------
 *  Title    |  Gallery check settings
 *  Ref      |  LI1 · docs/testing.md (States gallery)
 *  ID       |  tests/gallery
 * ------------------------------------------------------------------
 *  Purpose  |  The knobs of the layout check in one place.
 *  How      |  ADVISORY lists the variants that are reported but do
 *           |  not block (none now: forced colours blocked from AC1,
 *           |  SB17). INHERITS_BASELINE lists the variants that repeat
 *           |  the base layout, so a fault the base baseline already
 *           |  lists counts as known in them too: forced colours shows
 *           |  every layout fault of the base look again, and a baseline
 *           |  that listed each twice would be twice as long. A fault
 *           |  only that variant shows is new, and fails the run.
 * ------------------------------------------------------------------
 */

/** Variants whose faults are reported and never fail the run. */
export const ADVISORY = new Set();

/**
 * Rules that are reported and never fail the run (DX5): the browser cannot measure them reliably, or they judge
 * words by a heuristic. `shift` (which state is "loaded" is the story's word), `theme-flash` (frame timing differs
 * by engine) and `voice-case` (title case is a word-list guess; proper names look like it).
 */
export const ADVISORY_RULES = new Set(['shift', 'theme-flash', 'voice-case']);

/** Variants whose faults are known when the base variant's baseline lists the same fault. */
export const INHERITS_BASELINE = new Set(['forced-colours', 'neighbours']);

/**
 * The ceiling for a whole run, in minutes: past it the run fails so growth is noticed. DX5 moved it from 20 to 30
 * and the target from 12 to 15: the checklist and neighbours passes add about four minutes of worker time.
 */
export const RUN_FAILS_AFTER_MINUTES = 30;
export const RUN_TARGET_MINUTES = 15;

/** Most Tab stops walked in one cell. */
export const MAX_TAB_STOPS = 80;

/** The row that owns a baseline entry unless owners.json names another. */
export const DEFAULT_OWNER = 'UO1';
