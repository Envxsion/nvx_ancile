/**
 * ------------------------------------------------------------------
 *  Title    |  SurfaceBuilding: a surface being built, drawn as a wireframe
 *  Ref      |  GEN1 · D11 · spec DI3 §9.2
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Show, while a surface is being made or its data is on
 *           |  its way, a small satisfying loop: a few soft shapes roll
 *           |  in and settle snugly into a tight frame, then the
 *           |  wireframe of the thing being made draws itself a piece
 *           |  at a time (borders, text as bars, boxes, a box opening
 *           |  into a dropdown, a toggle, bars growing). Once the
 *           |  call's kind is known it is that kind's skeleton.
 *  How      |  One component for every host: <SurfaceBuilding kind
 *           |  size />. The drawing is hand-made (skeletons.ts) and
 *           |  plays through the Web Animations API (motion.ts), so it
 *           |  follows the motion setting: full in Beautiful, lighter
 *           |  in Balanced, a still wireframe with a slow pulse in
 *           |  Performance, a fade in Reduced motion and nothing in
 *           |  Still. It takes its width from its container and scales
 *           |  with it (a pane of 160 px to a wide window). `delayMs`
 *           |  holds the plain well back so a read that takes a blink
 *           |  never flashes. SurfaceReveal hands over to the real
 *           |  surface in the same box.
 *  Note     |  Never generated, so it costs no tokens and no time. The
 *           |  one polite line for a screen reader ("Building a
 *           |  chart") is said once. Violet is the live accent only.
 * ------------------------------------------------------------------
 */

import { playIntent, readMotionContext, subscribeMotionContext } from '@nvx/aperture';
import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { type BuildLevel, buildLevel, loopSeconds, playLoop } from './motion';
import { HEAD_FRAME, type Part, skeletonFor } from './skeletons';
import './building.css';

export type BuildSize = 'compact' | 'regular' | 'tall';

/** What a screen reader hears, for each kind. */
const WORDS: Record<string, string> = {
  form: 'a form',
  choices: 'a question',
  chart: 'a chart',
  table: 'a table',
  timeline: 'a timeline',
  figures: 'some figures',
  compare: 'a comparison',
  diagram: 'a diagram',
  action: 'an action card',
  plan: 'a plan',
  changes: 'a list of changes',
  schedule: 'a schedule',
  memory: 'a note to remember',
  compose: 'a card',
  canvas: 'a live picture',
};
export const buildingWords = (kind?: string | null): string =>
  `Building ${(kind && WORDS[kind]) || 'a card'}…`;

/** The level now, and again whenever the page's motion setting changes. */
export function useBuildLevel(): BuildLevel {
  const [level, setLevel] = useState<BuildLevel>(() => buildLevel(readMotionContext()));
  useEffect(() => {
    const read = () => setLevel(buildLevel(readMotionContext()));
    read();
    return subscribeMotionContext(read);
  }, []);
  return level;
}

function PartShape({ p }: { p: Part }) {
  const common = { 'data-part': '', 'data-t': p.t, 'data-at': p.at } as const;
  switch (p.t) {
    case 'path':
      return <path {...common} d={p.d} pathLength={1} />;
    case 'ring':
      return <circle {...common} cx={p.x + p.w / 2} cy={p.y + p.h / 2} r={p.w / 2} pathLength={1} />;
    case 'knob':
      return <circle {...common} cx={p.x + p.w / 2} cy={p.y + p.h / 2} r={p.w / 2} />;
    case 'box':
      return <rect {...common} x={p.x} y={p.y} width={p.w} height={p.h} rx={4} pathLength={1} />;
    case 'line':
      return <rect {...common} x={p.x} y={p.y} width={p.w} height={p.h} rx={2.5} />;
    case 'bar':
      return <rect {...common} x={p.x} y={p.y} width={p.w} height={p.h} rx={2} />;
    default:
      return <rect {...common} x={p.x} y={p.y} width={p.w} height={p.h} rx={4} />;
  }
}

/** The three soft shapes that roll into the frame, and the frame they fit. */
function Shapes() {
  const f = HEAD_FRAME;
  return (
    <>
      <rect data-frame="" x={f.x} y={f.y} width={f.w} height={f.h} rx={7} pathLength={1} />
      <g data-roll="" data-i={0}>
        <circle cx={20} cy={20} r={9} />
        <path d="M20 12.5 v4" />
      </g>
      <g data-roll="" data-i={1}>
        <rect x={32} y={11} width={18} height={18} rx={5} />
      </g>
      <g data-roll="" data-i={2}>
        <rect x={53} y={11} width={36} height={18} rx={9} />
      </g>
    </>
  );
}

export function SurfaceBuilding({
  kind,
  size,
  height,
  note,
  delayMs = 0,
  className,
}: {
  /** The kind the call names, once it is known; until then the generic wireframe. */
  kind?: string | null;
  /** The box the real surface will fill, when the host knows it. */
  size?: BuildSize;
  /** Or its height in pixels (a view's own reserved height). */
  height?: number;
  /** What a screen reader hears instead of "Building a <kind>", when the host has its own words. */
  note?: string;
  /** Hold the plain well back for this long before drawing, so a read that takes a blink never flashes. */
  delayMs?: number;
  className?: string;
}) {
  const level = useBuildLevel();
  const sk = skeletonFor(kind);
  const loop = loopSeconds(sk);
  const svg = useRef<SVGSVGElement>(null);
  const [ready, setReady] = useState(delayMs <= 0);
  useEffect(() => {
    if (delayMs <= 0) return;
    const t = setTimeout(() => setReady(true), delayMs);
    return () => clearTimeout(t);
  }, [delayMs]);

  // Starts before the first paint, so the finished drawing never shows for a frame before it begins to build.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the drawing restarts when its skeleton, level or length changes, and `ready` is when it exists
  useLayoutEffect(() => {
    const el = svg.current;
    if (!el) return;
    return playLoop(el, level, loop).stop;
  }, [level, sk.id, loop, ready]);

  // One polite line, said once: after a beat, so a kind that arrives straight after the start is the one named.
  // A host that brings its own words ("Preparing the question") has them heard at once.
  const [said, setSaid] = useState<string | null>(note ?? null);
  const latest = useRef(buildingWords(kind));
  latest.current = buildingWords(kind);
  useEffect(() => {
    if (note) return;
    const t = setTimeout(() => setSaid(latest.current), 350);
    return () => clearTimeout(t);
  }, [note]);

  return (
    <div
      className={className ? `sb ${className}` : 'sb'}
      data-building=""
      data-kind={sk.id}
      data-level={level}
      data-size={size}
      data-ready={ready ? '' : undefined}
      style={height ? { minHeight: height } : undefined}
    >
      {ready ? (
        <svg
          ref={svg}
          key={sk.id}
          className="sb__svg"
          viewBox={`0 0 320 ${sk.height}`}
          preserveAspectRatio="xMidYMin meet"
          aria-hidden="true"
          focusable="false"
        >
          <g data-all="">
            <Shapes />
            {sk.parts.map((p, i) => (
              // The drawing never reorders, so the place in the list is a stable identity.
              // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list
              <PartShape key={i} p={p} />
            ))}
          </g>
        </svg>
      ) : (
        <div className="sb__well" />
      )}
      <span className="sr-only" role="status" aria-live="polite">
        {said}
      </span>
    </div>
  );
}

/**
 * The real surface arriving where the wireframe was: it fades in once, in the same box. Plays only when a wireframe
 * was shown first (`after`), so a surface that was ready at once is not given an arrival it did not need. The
 * intent is Aperture's own `arrive`, so Reduced motion keeps a short fade and Still keeps none.
 */
export function SurfaceReveal({ after, children }: { after: boolean; children: ReactNode }) {
  const el = useRef<HTMLDivElement>(null);
  const first = useRef(after);
  useLayoutEffect(() => {
    if (first.current && el.current) playIntent(el.current, 'arrive');
  }, []);
  return (
    <div ref={el} className="sb-reveal" data-reveal={first.current ? '' : undefined}>
      {children}
    </div>
  );
}
