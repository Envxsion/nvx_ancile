/**
 * ------------------------------------------------------------------
 *  Title    |  Motion intents in React
 *  Ref      |  D11, DX4 · docs/motion.md
 *  ID       |  aperture
 * ------------------------------------------------------------------
 *  Purpose  |  What a component calls: useIntent('arrive') for the
 *           |  numbers, useIntentTransition('arrive') for a Motion
 *           |  component's transition, useLiftDrag(ref) to make
 *           |  something you can pick up.
 *  How      |  useMotionContext() reads the document's motion context
 *           |  (world, motion form, fidelity, governor, look) and
 *           |  re-renders only when one of them changes; the hooks
 *           |  resolve the intent from it, memoised, so a render costs
 *           |  nothing new. A move already playing keeps its timing.
 * ------------------------------------------------------------------
 */

import { type RefObject, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import {
  contextKey,
  DEFAULT_MOTION_CONTEXT,
  type MotionContext,
  readMotionContext,
  subscribeMotionContext,
} from './context';
import { type LiftDrag, type LiftDragOptions, liftDrag } from './drag';
import type { IntentName } from './intents';
import { type MotionTransition, type ResolvedIntent, resolveIntent, toMotionTransition } from './resolve';

let cached: MotionContext = DEFAULT_MOTION_CONTEXT;
let cachedKey = contextKey(DEFAULT_MOTION_CONTEXT);
const snapshot = (): MotionContext => {
  const next = readMotionContext();
  const key = contextKey(next);
  if (key !== cachedKey) {
    cached = next;
    cachedKey = key;
  }
  return cached;
};
const serverSnapshot = () => DEFAULT_MOTION_CONTEXT;

/** The document's motion context, live. */
export function useMotionContext(): MotionContext {
  return useSyncExternalStore(subscribeMotionContext, snapshot, serverSnapshot);
}

/** An intent resolved where it is drawn. `layer` is its depth layer (DX1 §05): nearer moves faster. */
export function useIntent(name: IntentName, opts: { layer?: number } = {}): ResolvedIntent {
  const ctx = useMotionContext();
  return useMemo(() => resolveIntent(name, ctx, { layer: opts.layer }), [name, ctx, opts.layer]);
}

/** A Motion (motion/react) transition for an intent: give it to `transition`. */
export function useIntentTransition(name: IntentName, opts: { layer?: number } = {}): MotionTransition {
  const r = useIntent(name, opts);
  return useMemo(() => toMotionTransition(r), [r]);
}

/**
 * Make an element something you can pick up and move (liftDrag). The options are read at each event, so they
 * may change between renders without re-binding.
 */
export function useLiftDrag(
  ref: RefObject<HTMLElement | null>,
  opts: LiftDragOptions & { enabled?: boolean } = {},
): RefObject<LiftDrag | null> {
  const latest = useRef(opts);
  latest.current = opts;
  const drag = useRef<LiftDrag | null>(null);
  const enabled = opts.enabled !== false;
  const handle = opts.handle;
  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    const o = latest;
    drag.current = liftDrag(el, {
      handle,
      get holdMs() {
        return o.current.holdMs;
      },
      get slop() {
        return o.current.slop;
      },
      get placeholder() {
        return o.current.placeholder;
      },
      ctx: () => (o.current.ctx ? o.current.ctx() : readMotionContext()),
      host: o.current.host,
      onLift: (e) => o.current.onLift?.(e),
      onMove: (e) => o.current.onMove?.(e),
      onDrop: (e) => o.current.onDrop?.(e),
      onSettle: (e) => o.current.onSettle?.(e),
    });
    return () => {
      drag.current?.destroy();
      drag.current = null;
    };
  }, [ref, enabled, handle]);
  return drag;
}
