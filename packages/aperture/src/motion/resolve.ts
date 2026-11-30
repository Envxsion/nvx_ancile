/**
 * ------------------------------------------------------------------
 *  Title    |  An intent, resolved
 *  Ref      |  D11, DX4 · docs/motion.md
 *  ID       |  aperture
 * ------------------------------------------------------------------
 *  Purpose  |  Turn an intent and where it is drawn (world, motion
 *           |  form, fidelity, the governor, the look, the depth
 *           |  layer) into the numbers a move needs, and hand them to
 *           |  Motion, to WAAPI or to CSS in the shape each wants.
 *  How      |  resolveIntent() is pure. Full: the world's time, longer
 *           |  or shorter for the look, shorter in Performance, a
 *           |  spring that settles in that time. Reduced: no movement,
 *           |  a fade of 120 ms or less. Still: only what carries
 *           |  meaning, an instant change or a fade under 120 ms. The
 *           |  fidelity mode decides which channels are drawn (light,
 *           |  loops), never the timing of what carries meaning.
 * ------------------------------------------------------------------
 */

import type { Fidelity } from '../theme';
import type { MotionContext, MotionForm, MotionWorld } from './context';
import { DEFAULT_MOTION_CONTEXT } from './context';
import {
  type Bezier,
  type Channel,
  INTENTS,
  type IntentName,
  LOOK_FEEL,
  PERFORMANCE_PACE,
  QUIET_MAX_MS,
  type Travel,
  type WorldMotion,
} from './intents';
import { type Spring, springFor, springLinear } from './spring';

export interface ResolveOptions {
  /** The depth layer the moving thing lives on (DX1 §05): nearer moves faster. Default 2, the work layer. */
  layer?: number;
}

export interface ResolvedIntent {
  name: IntentName;
  form: MotionForm;
  world: MotionWorld;
  fidelity: Fidelity;
  /** How long the whole move takes, in ms. 0 is an instant change. */
  ms: number;
  /** Transforms move at all in this form. */
  moves: boolean;
  /** The spring transforms move on (it settles in `ms`), or null for a tween on `ease`. */
  spring: Spring | null;
  /** How long opacity and light take, in ms. */
  fadeMs: number;
  ease: Bezier;
  /** How far it travels; x 0, y 0, scale 1 whenever it does not move. */
  travel: Required<Travel>;
  /** The channels drawn here: the fidelity mode's list, less what the form or the governor removes. */
  channels: readonly Channel[];
  /** How much light to draw: none, soft (Balanced) or full (Beautiful). */
  light: 'none' | 'soft' | 'full';
  /** One beat of a loop while work runs, or null. */
  loopMs: number | null;
  /** In words, what the person sees. */
  look: string;
}

const STILL_MAX_MS = QUIET_MAX_MS - 1;
const RESPOND_MAX_MS = 48;
const NO_TRAVEL: Required<Travel> = { x: 0, y: 0, scale: 1 };

/** The full form's time at a layer: layered intents run from the work layer's time (2) to the nearest (4+). */
export function layerMs(w: WorldMotion, layer = 2): number {
  if (typeof w.ms === 'number') return w.ms;
  const [near, work] = w.ms;
  const k = Math.min(1, Math.max(0, (layer - 2) / 2));
  return Math.round(work - (work - near) * k);
}

const feelOf = (look: string): number => Math.min(1.2, Math.max(0.85, LOOK_FEEL[look] ?? 1));

/** Resolve an intent where it is drawn. Pure: the same inputs always give the same numbers. */
export function resolveIntent(
  name: IntentName,
  ctx: MotionContext = DEFAULT_MOTION_CONTEXT,
  opts: ResolveOptions = {},
): ResolvedIntent {
  const spec = INTENTS[name];
  if (!spec) throw new Error(`There is no motion intent called "${name}".`);
  const w = ctx.world === 'day' ? spec.day : spec.night;
  const kept = spec.fidelity[ctx.fidelity] ?? spec.fidelity.balanced;
  const governed = ctx.effects === 'lite' ? kept.filter((c) => c !== 'light' && c !== 'loop') : kept;
  const base = {
    name,
    form: ctx.motion,
    world: ctx.world,
    fidelity: ctx.fidelity,
    ease: w.ease,
  };

  if (ctx.motion === 'reduced' || ctx.motion === 'still') {
    const quiet = ctx.motion === 'reduced' ? spec.reduced : spec.still;
    const cap = ctx.motion === 'reduced' ? QUIET_MAX_MS : STILL_MAX_MS;
    const ms = quiet.kind === 'instant' ? 0 : Math.min(quiet.ms, cap);
    // Nothing moves. Reduced keeps the fade and a trace shown in place; Still keeps only a fade.
    const allowed: readonly Channel[] = ctx.motion === 'reduced' ? ['fade', 'trace'] : ['fade'];
    const channels = ms === 0 ? [] : governed.filter((c) => allowed.includes(c));
    return {
      ...base,
      ms,
      moves: false,
      spring: null,
      fadeMs: ms,
      travel: NO_TRAVEL,
      channels: ms === 0 ? [] : channels.includes('fade') ? channels : ['fade', ...channels],
      light: 'none',
      loopMs: null,
      look: quiet.look,
    };
  }

  let ms = layerMs(w, opts.layer) * feelOf(ctx.look);
  if (ctx.fidelity === 'performance') ms *= PERFORMANCE_PACE;
  ms = Math.round(name === 'respond' ? Math.min(ms, RESPOND_MAX_MS) : ms);
  const moves = governed.includes('move') && (!!w.spring || hasTravel(w.travel));
  const spring = moves && w.spring ? springFor(ms, w.spring.ratio) : null;
  const light = governed.includes('light') ? (ctx.fidelity === 'beautiful' ? 'full' : 'soft') : 'none';
  return {
    ...base,
    ms,
    moves,
    spring,
    // On a spring, the fade finishes first, so it never lags the movement it belongs to.
    fadeMs: spring ? Math.round(ms * 0.75) : ms,
    travel: moves ? { ...NO_TRAVEL, ...w.travel } : NO_TRAVEL,
    channels: governed,
    light,
    loopMs: governed.includes('loop') && w.loopMs ? w.loopMs : null,
    look: w.look,
  };
}

const hasTravel = (t: Travel) => !!t.x || !!t.y || (t.scale !== undefined && t.scale !== 1);

/** A cubic-bezier for CSS and WAAPI. */
export const bezierCss = (b: Bezier): string => `cubic-bezier(${b.join(', ')})`;

/** What a WAAPI animation or a CSS rule needs: durations in ms and CSS timing functions. */
export interface IntentTiming {
  duration: number;
  /** The curve for transforms: the spring written as linear(), or the tween's cubic-bezier. */
  easing: string;
  fadeDuration: number;
  fadeEasing: string;
}

export function intentTiming(r: ResolvedIntent): IntentTiming {
  return {
    duration: r.ms,
    easing: r.spring ? springLinear(r.spring) : bezierCss(r.ease),
    fadeDuration: r.fadeMs,
    fadeEasing: bezierCss(r.ease),
  };
}

/** Motion's transition object (motion/react) for a resolved intent: a spring for transforms, a tween for opacity. */
export type MotionTransition =
  | { duration: number }
  | { duration: number; ease: Bezier }
  | {
      type: 'spring';
      stiffness: number;
      damping: number;
      mass: number;
      opacity: { duration: number; ease: Bezier };
    };

export function toMotionTransition(r: ResolvedIntent): MotionTransition {
  if (r.ms === 0) return { duration: 0 };
  if (r.spring)
    return {
      type: 'spring',
      stiffness: r.spring.stiffness,
      damping: r.spring.damping,
      mass: r.spring.mass,
      opacity: { duration: r.fadeMs / 1000, ease: r.ease },
    };
  return { duration: r.ms / 1000, ease: r.ease };
}

/**
 * Every intent as CSS custom properties, for styles that animate in CSS: `--mi-<intent>-ms` and
 * `--mi-<intent>-ease` (transforms: the spring as linear(), or the curve), `--mi-<intent>-fade-ms` and
 * `--mi-<intent>-fade-ease` (opacity and colour). The Cockpit writes them on <html> whenever the context
 * changes, so `animation: x var(--mi-arrive-ms) var(--mi-arrive-ease)` follows the world, the motion form and
 * the fidelity mode with no script of its own.
 */
export function intentCssVars(ctx: MotionContext): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of Object.keys(INTENTS) as IntentName[]) {
    const t = intentTiming(resolveIntent(name, ctx));
    out[`--mi-${name}-ms`] = `${t.duration}ms`;
    out[`--mi-${name}-ease`] = t.easing;
    out[`--mi-${name}-fade-ms`] = `${t.fadeDuration}ms`;
    out[`--mi-${name}-fade-ease`] = t.fadeEasing;
  }
  return out;
}
