/**
 * ------------------------------------------------------------------
 *  Title    |  Frame budgets for PX1's details
 *  Ref      |  PX1 · DX4 (frame budgets, packages/aperture motion/intents.ts) · EF1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Each detail names the motion intent whose frame budget
 *           |  it is held to, and how the gallery plays it to measure
 *           |  it (tests/gallery/specs/px-frames.spec.ts).
 *  How      |  The budget itself is the intent's (slow frames as a
 *           |  share of its frames, main-thread ms per frame), so
 *           |  there is one list of numbers. A detail never carries a
 *           |  number of its own: it points at an intent. The gallery
 *           |  counts frames over this many ms after the action.
 *  Note     |  Plain data, no imports: the Playwright spec reads it.
 * ------------------------------------------------------------------
 */

export const PX_DETAILS = {
  /** The corner turning over: clip-path and one ring's transform. */
  back: { intent: 'lift', story: 'workspace.back', state: 'rest', playMs: 700 },
  /** A held gutter: content stays at its size; only the pane's edge moves. */
  resize: { intent: 'transform', story: 'workspace.tiler', state: 'rest', playMs: 700 },
  /** A pane folding into its card: one element's translate, scale and opacity. */
  fold: { intent: 'transform', story: 'workspace.tiler', state: 'rest', playMs: 700 },
  /** The needle turning: one transform. */
  needle: { intent: 'respond', story: 'fabric.instrument', state: 'approaching', playMs: 600 },
  /** A lamp swelling into place: one transform and opacity. */
  lamps: { intent: 'respond', story: 'shell.lamps', state: 'several', playMs: 400 },
  /** A service lighting: a lamp's swell and glow. */
  start: { intent: 'arrive', story: 'app.starting', state: 'rest', playMs: 600 },
} as const;

export type PxDetail = keyof typeof PX_DETAILS;
