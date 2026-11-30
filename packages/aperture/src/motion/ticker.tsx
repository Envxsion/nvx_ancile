/**
 * ------------------------------------------------------------------
 *  Title    |  Number ticker
 *  Ref      |  D11 (smooth number tickers) · docs/motion.md
 *  ID       |  aperture
 * ------------------------------------------------------------------
 *  Purpose  |  The one way a number changes on screen: tokens, cost,
 *           |  counts and meters. It rolls to its new value instead
 *           |  of jumping, in tabular figures so it never wobbles.
 *  How      |  <NumberTicker> moves on the Transform intent (the same
 *           |  thing changing shape): a spring that settles in the
 *           |  intent's time, so a new value mid-roll carries on from
 *           |  where the digits are (interruptible). Each frame writes
 *           |  the text of one span directly; React renders only when
 *           |  the value changes. The frame loop runs only while it
 *           |  rolls. Reduced motion and Still: it jumps.
 *  Note     |  It is not a live region: a screen reader reads it when
 *           |  it reaches it, by which time it has landed.
 * ------------------------------------------------------------------
 */

import { type CSSProperties, useLayoutEffect, useRef } from 'react';
import { readMotionContext } from './context';
import { resolveIntent } from './resolve';
import { SpringValue } from './spring';

export interface NumberTickerProps {
  value: number;
  format?: (v: number) => string;
  className?: string;
  style?: CSSProperties;
}

const defaultFormat = (v: number) => Math.round(v).toLocaleString('en-GB');

export function NumberTicker({ value, format = defaultFormat, className, style }: NumberTickerProps) {
  const span = useRef<HTMLSpanElement>(null);
  const fmt = useRef(format);
  fmt.current = format;
  const sv = useRef<SpringValue | null>(null);
  const shown = useRef(value);
  const frame = useRef(0);

  // Layout effects, so the first paint already shows the number and a change never shows a stale frame. The
  // span has no React children: only this effect writes its text, so React never holds a node it replaced.
  useLayoutEffect(() => {
    const el = span.current;
    if (!el) return;
    const draw = (v: number) => {
      shown.current = v;
      el.textContent = fmt.current(v);
    };
    const raf = typeof requestAnimationFrame === 'function';
    const r = resolveIntent('transform', readMotionContext(el.ownerDocument.documentElement));
    if (raf) cancelAnimationFrame(frame.current);
    if (
      !raf ||
      !r.spring ||
      el.textContent === '' ||
      value === shown.current ||
      !Number.isFinite(value) ||
      !Number.isFinite(shown.current)
    ) {
      sv.current = null;
      draw(value);
      return;
    }
    const now = performance.now();
    if (!sv.current) sv.current = new SpringValue(shown.current, r.spring);
    sv.current.set(value, now, r.spring);
    // One clock for the start and every frame (a frame's own timestamp may come from another origin).
    const tick = () => {
      const t = performance.now();
      const s = sv.current;
      if (!s) return;
      if (s.settled(t, Math.max(1e-6, Math.abs(value) * 1e-4))) {
        sv.current = null;
        draw(value);
        return;
      }
      draw(s.at(t).value);
      frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame.current);
  }, [value]);

  return (
    <span
      ref={span}
      className={className}
      data-num=""
      style={{ fontVariantNumeric: 'tabular-nums', ...style }}
    />
  );
}
