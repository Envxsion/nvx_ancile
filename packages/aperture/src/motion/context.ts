/**
 * ------------------------------------------------------------------
 *  Title    |  Where motion is being drawn
 *  Ref      |  D11, DX4 · docs/motion.md · DX1 §04, §09, §10
 *  ID       |  aperture
 * ------------------------------------------------------------------
 *  Purpose  |  The few facts that turn an intent into a movement: the
 *           |  world (Day or Night), how much motion the person wants
 *           |  (full, Reduced or Still), the fidelity mode, whether the
 *           |  frame governor has turned effects down, and the look.
 *  How      |  readMotionContext() reads them from <html>, the same
 *           |  attributes the CSS keys on: data-theme, data-motion,
 *           |  data-fid, data-fx and data-look. Before the Cockpit has
 *           |  written data-motion, the OS setting stands in, as it
 *           |  does in prefs.css. subscribeMotionContext() tells its
 *           |  listeners when any of them changes, with one shared
 *           |  observer that exists only while someone listens.
 *  Note     |  Read at the start of each move. A move already in flight
 *           |  keeps its timing when the fidelity changes (fidelity
 *           |  never changes meaning); effects it paused come back from
 *           |  the CSS of the mode in force when it lands.
 * ------------------------------------------------------------------
 */

import type { Fidelity } from '../theme';

export type MotionWorld = 'day' | 'night';
/** full: everything; reduced: no movement, short fades; still: only what carries meaning, nothing moves. */
export type MotionForm = 'full' | 'reduced' | 'still';

export interface MotionContext {
  world: MotionWorld;
  motion: MotionForm;
  fidelity: Fidelity;
  /** The frame governor's step within a mode: lite drops the light effects, never the timing. */
  effects: 'full' | 'lite';
  /** The look (theme id): some looks settle a little longer or shorter (DESIGN, the eight themes). */
  look: string;
}

export const DEFAULT_MOTION_CONTEXT: MotionContext = {
  world: 'night',
  motion: 'full',
  fidelity: 'balanced',
  effects: 'full',
  look: 'basalt',
};

const FIDELITIES: readonly Fidelity[] = ['performance', 'balanced', 'beautiful'];

function osReduces(): boolean {
  try {
    return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

/** The context from an element's attributes (normally <html>). Anything missing takes its default. */
export function readMotionContext(root?: Element | null): MotionContext {
  const el = root ?? (typeof document !== 'undefined' ? document.documentElement : null);
  if (!el) return DEFAULT_MOTION_CONTEXT;
  const d = (el as HTMLElement).dataset ?? {};
  const motion: MotionForm =
    d.motion === 'reduced' || d.motion === 'still' || d.motion === 'full'
      ? d.motion
      : osReduces()
        ? 'reduced'
        : 'full';
  const fid = (FIDELITIES as readonly string[]).includes(d.fid ?? '') ? (d.fid as Fidelity) : 'balanced';
  return {
    world: d.theme === 'light' ? 'day' : 'night',
    motion,
    fidelity: fid,
    effects: d.fx === 'lite' ? 'lite' : 'full',
    look: d.look || (d.theme === 'light' ? 'lime' : 'basalt'),
  };
}

/** A stable key for a context, so a cached snapshot can be reused while nothing has changed. */
export const contextKey = (c: MotionContext): string =>
  `${c.world}|${c.motion}|${c.fidelity}|${c.effects}|${c.look}`;

const WATCHED = ['data-theme', 'data-motion', 'data-fid', 'data-fx', 'data-look'];
const listeners = new Set<() => void>();
let observer: MutationObserver | null = null;
let media: MediaQueryList | null = null;
const onChange = () => {
  for (const l of [...listeners]) l();
};

/**
 * Be told when the motion context of the document changes. Returns the way to stop. Nothing watches while
 * nobody listens, so it costs nothing at rest.
 */
export function subscribeMotionContext(listener: () => void): () => void {
  listeners.add(listener);
  if (listeners.size === 1 && typeof document !== 'undefined') {
    if (typeof MutationObserver === 'function') {
      observer = new MutationObserver(onChange);
      observer.observe(document.documentElement, { attributes: true, attributeFilter: WATCHED });
    }
    try {
      media = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
      media?.addEventListener?.('change', onChange);
    } catch {
      media = null;
    }
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      observer?.disconnect();
      observer = null;
      media?.removeEventListener?.('change', onChange);
      media = null;
    }
  };
}
