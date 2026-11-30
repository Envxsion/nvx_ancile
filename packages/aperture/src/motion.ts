/**
 * ------------------------------------------------------------------
 *  Title    |  Springs (deprecated: use motion intents)
 *  Ref      |  D11, DX4 · docs/motion.md · motion/intents.ts
 *  ID       |  aperture
 * ------------------------------------------------------------------
 *  Purpose  |  The five presets the interface moved on before motion
 *           |  was named by intent. They stay so nothing breaks, each
 *           |  as an alias of the intent it always meant, resolved in
 *           |  the world, motion form and fidelity of the moment it is
 *           |  read. New code picks an intent: useIntentTransition(),
 *           |  useIntent() or playIntent().
 *  How      |  snappy is Transform (a tab line, a toggle: the same
 *           |  thing moving), smooth and gentle are Arrive (popovers,
 *           |  drawers, dialogs), playful is Acknowledge (the seal, a
 *           |  pin, a milestone), ticker is Transform (NumberTicker).
 *           |  exit is Withdraw's Day form; fade is the Reduced motion
 *           |  fade every intent falls back to.
 * ------------------------------------------------------------------
 */

import { readMotionContext } from './motion/context';
import type { IntentName } from './motion/intents';
import { type MotionTransition, resolveIntent, toMotionTransition } from './motion/resolve';

export type SpringPreset = 'snappy' | 'smooth' | 'gentle' | 'playful' | 'ticker';

/** The intent each old preset stands for. */
export const PRESET_INTENT: Readonly<Record<SpringPreset, IntentName>> = {
  snappy: 'transform',
  smooth: 'arrive',
  gentle: 'arrive',
  playful: 'acknowledge',
  ticker: 'transform',
};

const alias = (p: SpringPreset): MotionTransition =>
  toMotionTransition(resolveIntent(PRESET_INTENT[p], readMotionContext()));

/** @deprecated Pick an intent: useIntentTransition('transform' | 'arrive' | 'acknowledge'). */
export const spring: Readonly<Record<SpringPreset, MotionTransition>> = {
  /** @deprecated useIntentTransition('transform') */
  get snappy() {
    return alias('snappy');
  },
  /** @deprecated useIntentTransition('arrive') */
  get smooth() {
    return alias('smooth');
  },
  /** @deprecated useIntentTransition('arrive', { layer: 5 }) for dialogs */
  get gentle() {
    return alias('gentle');
  },
  /** @deprecated useIntentTransition('acknowledge') */
  get playful() {
    return alias('playful');
  },
  /** @deprecated <NumberTicker> */
  get ticker() {
    return alias('ticker');
  },
};

/** @deprecated Withdraw: playIntent(el, 'withdraw') or useIntentTransition('withdraw'). */
export const exit = { duration: 0.14, ease: [0.4, 0, 1, 1] } as const;

/**
 * Reduced motion's fade: opacity only, 120 ms, the same cap prefs.css puts on every CSS duration. Every intent's
 * Reduced form is this fade or shorter (QUIET_MAX_MS).
 */
export const fade = { duration: 0.12, ease: [0.23, 1, 0.32, 1] } as const;

export const ease = {
  out: [0.23, 1, 0.32, 1],
  inOut: [0.77, 0, 0.175, 1],
  sheet: [0.32, 0.72, 0, 1],
  family: [0.19, 1, 0.22, 1],
} as const;
