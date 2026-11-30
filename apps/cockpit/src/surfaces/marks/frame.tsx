/**
 * ------------------------------------------------------------------
 *  Title    |  The frame every drawn mark sits in
 *  Ref      |  roadmap DI1, GU3 · spec DI3 §3.4
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Gridlines, the y ticks, the x labels and the plot box,
 *           |  so bar, line and area share one axis and cannot
 *           |  disagree about where zero is.
 *  How      |  `layout(width, height)` gives the plot box; Frame draws
 *           |  hairline gridlines at each tick, the tick words at the
 *           |  left, and up to six labels along the bottom. Colour is
 *           |  only for series (the data ramp), never for the frame.
 *  Note     |  Everything is a token through the CSS classes; nothing
 *           |  here names a colour.
 * ------------------------------------------------------------------
 */

import { dateWords, type SeriesData } from '@nvx/contracts';
import type { ReactNode } from 'react';
import { type Domain, labelIndices, linear, tickWords } from '../scale';

export const MARGIN = { top: 8, right: 10, bottom: 26, left: 46 } as const;

/** The data ramp: series 1 to 7. Never violet (violet is focus, the primary action and live state). */
export const seriesColour = (i: number) => `var(--series-${(i % 7) + 1})`;

/** One series draws in the ramp's second colour (as the sorted bars do); several start at its first. */
export const colourOf = (count: number, i: number) => seriesColour(count === 1 ? 1 : i);

export interface Box {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  w: number;
  h: number;
}

export const layout = (width: number, height: number): Box => ({
  x0: MARGIN.left,
  x1: Math.max(MARGIN.left + 10, width - MARGIN.right),
  y0: height - MARGIN.bottom,
  y1: MARGIN.top,
  w: Math.max(10, width - MARGIN.left - MARGIN.right),
  h: height - MARGIN.top - MARGIN.bottom,
});

export interface FrameProps {
  width: number;
  height: number;
  domain: Domain;
  ticks: number[];
  yFormat: SeriesData['y']['format'];
  /** The x positions' words and where they sit (already in pixels). */
  xs: { at: number; text: string }[];
  children: ReactNode;
  label: string;
}

export function Frame({ width, height, domain, ticks, yFormat, xs, children, label }: FrameProps) {
  const b = layout(width, height);
  const y = linear(domain, [b.y0, b.y1]);
  return (
    <svg
      className="sf-plot"
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      role="group"
      aria-label={label}
    >
      {ticks.map((t) => (
        <g key={t}>
          <line
            className="sf-plot__grid"
            x1={b.x0}
            x2={b.x1}
            y1={y(t)}
            y2={y(t)}
            data-zero={t === 0 ? '' : undefined}
          />
          <text className="sf-plot__tick" x={b.x0 - 6} y={y(t)} textAnchor="end" dominantBaseline="middle">
            {tickWords(yFormat, t)}
          </text>
        </g>
      ))}
      {xs.map((x) => (
        <text key={`${x.at}-${x.text}`} className="sf-plot__tick" x={x.at} y={height - 6} textAnchor="middle">
          {x.text}
        </text>
      ))}
      {children}
    </svg>
  );
}

/** The labels along a time or category axis: at most `max`, first and last always. */
export function xLabels(
  data: SeriesData,
  at: (i: number) => number,
  max = 6,
): { at: number; text: string }[] {
  const pts = data.series[0]?.points ?? [];
  return labelIndices(pts.length, max).map((i) => ({
    at: at(i),
    text: data.x.kind === 'time' ? dateWords(pts[i]?.x ?? '') : String(pts[i]?.x ?? ''),
  }));
}
