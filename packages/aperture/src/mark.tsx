/**
 * ------------------------------------------------------------------
 *  Title    |  The Ancile mark, alive
 *  Ref      |  LG1 (option C "Pearled") · ancile.css (states,
 *           |  Pro heart) · icons/*.svg (same geometry) · motion/mark.ts
 *  ID       |  aperture
 * ------------------------------------------------------------------
 *  Purpose  |  One mark for every surface: the notched shield of the
 *           |  ancile, two open halves of equal weight around an open
 *           |  ring and a core. The ring rests at 240 degrees with two
 *           |  pearls in its opening. While work runs it grows and
 *           |  takes up a pearl at each step, and it never closes.
 *           |  On Pro the heart (the ring, the pearls and the core)
 *           |  turns gold to saffron, and the end of the ring, where
 *           |  the newest pearl was taken up, catches a glint while it
 *           |  grows. The halves stay violet.
 *  How      |  One <svg> per moving part (the two halves, the ring,
 *           |  the pearls, the core), stacked in a span and animated
 *           |  in CSS. Each part is a box of its own, so its breath or
 *           |  pulse runs on the compositor: a transform on a path
 *           |  inside one SVG is redrawn on the main thread every
 *           |  frame, and froze whenever the app was busy. The ring's
 *           |  growth is a registered number (--ring-sweep, in
 *           |  degrees) that a dash reads, so it is a trace, and it
 *           |  moves on D11's Think intent (motion/mark.ts says which
 *           |  state moves on which intent; this file draws it and
 *           |  picks no timing of its own).
 *           |  Three cuts of one drawing, chosen by the size shown:
 *           |  favicon (20 px and under: heavier halves, a wider gap,
 *           |  no ring), small (21 to 40: heavier strokes, no pearls)
 *           |  and master (over 40). The ring never gets nearer to
 *           |  closing than 1.5 px of clear gap between its round
 *           |  caps at the size drawn (ringReach).
 *  Note     |  Geometry is exported so icon generation and the app
 *           |  never drift: the mark in the titlebar is the logo.
 *           |  The app icon and the favicon stay violet on every
 *           |  edition; gold lives only in this in-app mark.
 *           |  TODO(phase-5): pass `steps` from the run's own step
 *           |  count where a surface knows it; until then working
 *           |  repeats its three-rest cycle.
 * ------------------------------------------------------------------
 */

import { type CSSProperties, type ReactNode, useEffect, useId, useMemo, useRef, useState } from 'react';
import { markMotion, PEARL_RING } from './motion/mark';
import { useMotionContext } from './motion/react';

export type MarkState = 'idle' | 'thinking' | 'streaming' | 'ask' | 'offline' | 'alarm';
export type MarkCutName = 'master' | 'small' | 'favicon';

/** One cut of the drawing on the 34×34 grid: round caps and joins. */
export interface MarkCut {
  /** The stroke of the two halves. */
  stroke: number;
  left: string;
  right: string;
  /** The ring (a full circle from the top, drawn as far round as its sweep); the favicon cut has none. */
  inner: string | null;
  ringStroke: number;
  core: { cx: number; cy: number; r: number };
  /** The pearls in the ring's opening (master only). */
  pearls: readonly { cx: number; cy: number; r: number }[];
  opacity: { left: number; right: number; inner: number; core: number };
}

const LEFT =
  'M14.4,3.4 C8.6,3.6 4.8,6.8 4.8,10.8 C4.8,14 9.8,14.4 9.8,17 C9.8,19.6 4.8,20 4.8,23.2 C4.8,27.2 8.6,30.4 14.4,30.6';
const RIGHT =
  'M19.6,3.4 C25.4,3.6 29.2,6.8 29.2,10.8 C29.2,14 24.2,14.4 24.2,17 C24.2,19.6 29.2,20 29.2,23.2 C29.2,27.2 25.4,30.4 19.6,30.6';
// The favicon halves part a little wider and are drawn at 3.4, so no stroke is thinner than 1.5 px at 16 px.
const LEFT_F =
  'M13.2,3.8 C8.1,4.1 4.5,7 4.5,10.8 C4.5,14 9.7,14.4 9.7,17 C9.7,19.6 4.5,20 4.5,23.2 C4.5,27 8.1,29.9 13.2,30.2';
const RIGHT_F =
  'M20.8,3.8 C25.9,4.1 29.5,7 29.5,10.8 C29.5,14 24.3,14.4 24.3,17 C24.3,19.6 29.5,20 29.5,23.2 C29.5,27 25.9,29.9 20.8,30.2';

/**
 * The ring: one full circle of radius 4.4 from the top, clockwise, so a dash of `sweep` degrees (pathLength 360) is
 * the ring grown that far. The pearls sit on it at 280 and 320 degrees.
 */
export const RING = {
  r: 4.4,
  d: 'M17,12.6 A4.4,4.4 0 1 1 17,21.4 A4.4,4.4 0 1 1 17,12.6',
  /** Degrees round from the top where each pearl is taken up. */
  pearlAt: [PEARL_RING.rest + PEARL_RING.step, PEARL_RING.rest + 2 * PEARL_RING.step],
  /** The clear gap between the round caps never drops under this at any size drawn, in px. */
  minGapPx: 1.5,
} as const;

const PEARLS = [
  { cx: 12.67, cy: 16.24, r: 0.85 },
  { cx: 14.17, cy: 13.63, r: 0.85 },
] as const;

/** Shared geometry. The top level is the master cut (over 40 px); `small` and `favicon` are the others. */
export const MARK = {
  viewBox: '0 0 34 34',
  stroke: 2,
  left: LEFT,
  right: RIGHT,
  inner: RING.d,
  ringStroke: 2,
  core: { cx: 17, cy: 17, r: 1.8 },
  pearls: PEARLS,
  opacity: { left: 1, right: 1, inner: 0.62, core: 1 },
  /** 21 to 40 px: the strokes step up a little, the ring is stronger, and the pearls are too small to draw. */
  small: {
    stroke: 2.3,
    left: LEFT,
    right: RIGHT,
    inner: RING.d,
    ringStroke: 2.1,
    core: { cx: 17, cy: 17, r: 2.1 },
    pearls: [],
    opacity: { left: 1, right: 1, inner: 0.7, core: 1 },
  },
  /** 20 px and below: no ring (it would clog), heavier halves, a wider gap. */
  favicon: {
    stroke: 3.4,
    left: LEFT_F,
    right: RIGHT_F,
    inner: null,
    ringStroke: 0,
    core: { cx: 17, cy: 17, r: 2.8 },
    pearls: [],
    opacity: { left: 1, right: 1, inner: 0, core: 1 },
  },
  /** The Pro heart: the ring's opacity rises by `lift` (to at most 1); the gradient runs along this line. */
  glint: { lift: 0.3, x1: 12, y1: 11.5, x2: 22, y2: 22.5 },
} as const;

/** The cut drawn at a rendered size in px: 20 and below favicon, 21 to 40 small, over 40 master. */
export function markCutFor(size: number): MarkCutName {
  return size <= 20 ? 'favicon' : size <= 40 ? 'small' : 'master';
}

const cutOf = (name: MarkCutName): MarkCut =>
  name === 'favicon' ? MARK.favicon : name === 'small' ? MARK.small : MARK;

/** The ring's opacity on Pro: the plain value plus the lift, never above 1. */
export const proRingOpacity = (inner: number) => Math.min(1, +(inner + MARK.glint.lift).toFixed(2));

/**
 * The clear gap between the ring's round caps when it is drawn `sweep` degrees round, in px at `px` shown size: the
 * chord between the two cap centres, less one stroke (each cap reaches half a stroke towards the other).
 */
export function ringGapPx(sweep: number, ringStroke: number, px: number): number {
  const open = ((360 - sweep) * Math.PI) / 180;
  return ((2 * RING.r * Math.sin(open / 2) - ringStroke) * px) / 34;
}

/** How far each cut may grow, before the gap rule: the small cut stops at 280, the master at 320. */
export const REACH_CAP: Readonly<Record<MarkCutName, number>> = { favicon: 0, small: 280, master: 320 };

/**
 * The furthest the ring may be drawn at this size, in degrees: the highest of 320, 300 and 280 that the cut allows and
 * that keeps 1.5 px clear between the caps, else the rest length (240). The favicon cut has no ring (0).
 */
export function ringReach(cut: MarkCutName, px: number): number {
  if (cut === 'favicon') return 0;
  const c = cutOf(cut);
  for (const sweep of [320, 300, 280]) {
    if (sweep <= REACH_CAP[cut] && ringGapPx(sweep, c.ringStroke, px) >= RING.minGapPx) return sweep;
  }
  return PEARL_RING.rest;
}

export interface AncileMarkProps {
  size?: number;
  state?: MarkState;
  /** Override the tone, e.g. a model's identity hue. Defaults to signal. A custom tone is never gold. */
  tone?: string;
  /** Accessible name. Omit when the mark sits next to the wordmark. */
  label?: string;
  /** Force a cut instead of choosing one by `size`. */
  cut?: MarkCutName;
  /** Steps of work completed, when the surface knows them: the ring holds the length they have reached. */
  steps?: number;
  className?: string;
}

/** One moving part: the same 34×34 grid as the whole, laid over the others. */
function Part({ className, stroke, children }: { className: string; stroke: number; children: ReactNode }) {
  return (
    <svg
      className={`ancile-mark__part ${className}`}
      viewBox={MARK.viewBox}
      fill="none"
      strokeWidth={stroke}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {children}
    </svg>
  );
}

/** Gold to saffron along the heart's diagonal, in the part's own user space. The colours are tokens. */
function Glint({ id }: { id: string }) {
  const { x1, y1, x2, y2 } = MARK.glint;
  return (
    <defs>
      <linearGradient id={id} gradientUnits="userSpaceOnUse" x1={x1} y1={y1} x2={x2} y2={y2}>
        <stop offset="0" style={{ stopColor: 'var(--glint-1)' }} />
        <stop offset="1" style={{ stopColor: 'var(--glint-2)' }} />
      </linearGradient>
    </defs>
  );
}

export function AncileMark({
  size = 22,
  state = 'idle',
  tone,
  label,
  cut,
  steps,
  className,
}: AncileMarkProps) {
  const cutName = cut ?? markCutFor(size);
  const c = cutOf(cutName);
  const ctx = useMotionContext();
  const motion = useMemo(() => markMotion(state, { steps, ctx }), [state, steps, ctx]);
  // The ring's length for this size: what the work has reached, held under the gap rule.
  const reach = ringReach(cutName, size);
  const sweep = Math.min(motion.ring.sweep, reach);
  const taken = RING.pearlAt.filter((a) => a <= sweep).length;
  const style = {
    width: size,
    height: size,
    ...(tone ? { '--mark-tone': tone } : {}),
    '--ring-sweep': sweep,
    '--ring-s1': Math.min(PEARL_RING.rest + PEARL_RING.step, reach),
    '--ring-s2': Math.min(PEARL_RING.rest + 2 * PEARL_RING.step, reach),
    ...(motion.loopMs ? { '--mark-loop': `${motion.loopMs}ms` } : {}),
    ...(motion.pulseMs ? { '--mark-pulse': `${motion.pulseMs}ms` } : {}),
  } as CSSProperties;
  const gid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  // Entering or leaving a live state plays the arrival once; the first paint does not.
  const live = state === 'thinking' || state === 'streaming';
  const was = useRef(live);
  const [arrive, setArrive] = useState(false);
  useEffect(() => {
    if (was.current === live) return;
    was.current = live;
    setArrive(true);
    const t = setTimeout(() => setArrive(false), 560);
    return () => clearTimeout(t);
  }, [live]);
  return (
    <span
      data-arrive={arrive || undefined}
      className={['ancile-mark', className].filter(Boolean).join(' ')}
      data-state={state}
      data-cut={cutName}
      data-tone={tone ? 'custom' : undefined}
      data-strong={motion.strong || undefined}
      data-loop={motion.loopMs ? '' : undefined}
      data-reach={reach || undefined}
      data-taken={taken}
      // The parts are layers of one drawing, stacked on purpose (the gallery counts the first as the box and does not
      // judge the others); the halves move a little past it when they close in.
      data-layered=""
      style={style}
      // An image with a name, or hidden beside the wordmark.
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
    >
      <Part className="half half-l" stroke={c.stroke}>
        <path d={c.left} opacity={c.opacity.left} />
      </Part>
      <Part className="half half-r" stroke={c.stroke}>
        <path d={c.right} opacity={c.opacity.right} />
      </Part>
      {c.inner && (
        <Part className="inner" stroke={c.ringStroke}>
          <Glint id={`${gid}-ring`} />
          <path className="arc" d={c.inner} pathLength={360} opacity={c.opacity.inner} />
          {/* Pro: the same ring in gold to saffron, a little brighter. ancile.css shows it and hides the violet one. */}
          <path
            className="glint arc"
            d={c.inner}
            pathLength={360}
            opacity={proRingOpacity(c.opacity.inner)}
            style={{ stroke: `url(#${gid}-ring)` }}
          />
          {/* Pro, while the ring grows: its end, where the newest pearl was taken up, catches the light. */}
          <path className="tip" d={c.inner} pathLength={360} />
        </Part>
      )}
      {/* A box of its own for each pearl: one is taken up (fades) before the other, and a fade on a shape inside an
          SVG would be redrawn on the main thread. */}
      {c.pearls.map((p, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: two fixed pearls, never reordered
        <Part key={i} className={`pearls pearl pearl-${i + 1}`} stroke={0}>
          <Glint id={`${gid}-pearl${i + 1}`} />
          <circle cx={p.cx} cy={p.cy} r={p.r} />
          <circle
            className="glint"
            cx={p.cx}
            cy={p.cy}
            r={p.r}
            style={{ fill: `url(#${gid}-pearl${i + 1})` }}
          />
        </Part>
      ))}
      <Part className="core" stroke={c.stroke}>
        <Glint id={`${gid}-core`} />
        <circle {...c.core} />
        <circle className="glint" {...c.core} style={{ fill: `url(#${gid}-core)` }} />
      </Part>
    </span>
  );
}

/**
 * The wordmark lockup, family style: "NVX" set heavy, the product name in
 * the regular weight and a quieter tone. Never "nvx_ancile" in UI; that is
 * the repository name.
 */
export function AncileLockup({ size = 22, state = 'idle' }: { size?: number; state?: MarkState }) {
  return (
    <span className="ancile-lockup" role="img" aria-label="NVX Ancile">
      <AncileMark size={size} state={state} />
      <span className="ancile-lockup__word" aria-hidden="true">
        NVX <span>Ancile</span>
      </span>
    </span>
  );
}
