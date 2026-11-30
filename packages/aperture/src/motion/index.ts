/**
 * ------------------------------------------------------------------
 *  Title    |  Motion, named by intent
 *  Ref      |  D11, DX4 · docs/motion.md · DX1 §09
 *  ID       |  aperture
 * ------------------------------------------------------------------
 *  Purpose  |  The public face of the motion system. A feature picks
 *           |  an intent (Respond, Arrive, Withdraw, Lift and settle,
 *           |  Acknowledge, Think, Stream, Hand off, Transform, Alert)
 *           |  and never a raw spring; each world, motion form and
 *           |  fidelity mode turns it into its own movement.
 *  How      |  intents.ts holds the table, resolve.ts turns it into
 *           |  numbers, play.ts and react.ts move things by it, and
 *           |  the helpers (morph, stagger, drag, handoff, ink,
 *           |  ticker, mark) are each one movement done one way.
 * ------------------------------------------------------------------
 */

export {
  contextKey,
  DEFAULT_MOTION_CONTEXT,
  type MotionContext,
  type MotionForm,
  type MotionWorld,
  readMotionContext,
  subscribeMotionContext,
} from './context';
export {
  HOLD_MS,
  type LiftDrag,
  type LiftDragHost,
  type LiftDragOptions,
  type LiftEvent,
  type LiftState,
  liftDrag,
  type PointerKind,
  SLOP_PX,
} from './drag';
export {
  facingSide,
  type HandoffOptions,
  type HandoffPath,
  handoffPath,
  type Point,
  type Side,
} from './handoff';
export {
  INK_TIERS,
  type InkHost,
  type InkPlan,
  type InkTier,
  inkPlan,
  inkSupported,
  type RunningInk,
  runningInk,
  tierOf,
} from './ink';
export {
  type Bezier,
  type Channel,
  CURVE,
  type FrameBudget,
  INTENT_NAMES,
  INTENTS,
  type IntentName,
  type IntentSpec,
  LOOK_FEEL,
  PERFORMANCE_PACE,
  QUIET_MAX_MS,
  type QuietForm,
  type Travel,
  type WorldMotion,
} from './intents';
export {
  MARK_INTENT,
  MARK_LIVE,
  MARK_LOOP_MS,
  type MarkLive,
  type MarkMotion,
  markMotion,
  PEARL_RING,
  type PearlRing,
  pearlRing,
} from './mark';
export { type Box, MORPH_MAX_SCALE, type MorphHandle, type MorphPlan, morph, planMorph } from './morph';
export {
  defaultFrames,
  type Frame,
  type Frames,
  interrupt,
  isMoving,
  type MotionHandle,
  type PlayOptions,
  playIntent,
  reverseOf,
  toTransform,
} from './play';
export { useIntent, useIntentTransition, useLiftDrag, useMotionContext } from './react';
export {
  bezierCss,
  type IntentTiming,
  intentCssVars,
  intentTiming,
  layerMs,
  type MotionTransition,
  type ResolvedIntent,
  type ResolveOptions,
  resolveIntent,
  toMotionTransition,
} from './resolve';
export {
  dampingRatio,
  overshootOf,
  SETTLE_EPSILON,
  type Spring,
  SpringValue,
  springAt,
  springFor,
  springLinear,
  springProgress,
} from './spring';
export {
  BEAT_MS,
  LONG_LIST,
  type RowMotion,
  STAGGER_BEATS,
  type StaggerPlan,
  staggerPlan,
} from './stagger';
export { NumberTicker, type NumberTickerProps } from './ticker';
