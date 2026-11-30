/**
 * ------------------------------------------------------------------
 *  Title    |  Building blocks: a small chart from inline data
 *  Ref      |  roadmap DI1, GU3 (CMP1)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Bars, a line or a sparkline from a handful of numbers
 *           |  a model wrote itself (a week of sleep, three prices).
 *           |  It is not the data chart: a person's own spend, runs
 *           |  and cache are views, and the checker sends the model
 *           |  there.
 *  How      |  Our own scales (`niceTicks`, `niceMax`), never a
 *           |  library. Bars start at zero; a line may start at its
 *           |  own floor. Series colour is the data ramp's first, never
 *           |  violet. Each point carries its value in a title for a
 *           |  pointer and in a table for a screen reader.
 * ------------------------------------------------------------------
 */

import { useRef } from 'react';
import { barDomain, lineDomain } from '../../scale';
import { useArrive } from './motion';
import type { BlockProps } from './types';
import { list, s } from './types';

const W = 320;
const H = 120;
const PAD = { l: 4, r: 4, t: 8, b: 4 };

export function ChartBlock({ b }: BlockProps) {
  const data = list<{ label: string; value: number }>(b.data);
  const mark = s(b.mark) || 'bar';
  const unit = s(b.unit);
  const ref = useRef<HTMLDivElement>(null);
  useArrive(ref);
  const values = data.map((d) => d.value);
  const [lo, hi] = mark === 'bar' ? barDomain(values) : lineDomain(values);
  const span = hi - lo || 1;
  const iw = W - PAD.l - PAD.r;
  const ih = H - PAD.t - PAD.b;
  const x = (i: number) => PAD.l + (data.length === 1 ? iw / 2 : (i / (data.length - 1)) * iw);
  const y = (v: number) => PAD.t + ih - ((v - lo) / span) * ih;
  const slot = iw / data.length;
  const fmt = (v: number) => `${Number.isInteger(v) ? v : Number(v.toFixed(2))}${unit ? ` ${unit}` : ''}`;
  const path = data.map((d, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(d.value).toFixed(1)}`).join(' ');
  const spark = mark === 'spark';
  return (
    <div ref={ref} className="cb-chart" data-mark={mark}>
      {s(b.title) ? <p className="cb-chart__title">{s(b.title)}</p> : null}
      <svg
        viewBox={`0 0 ${W} ${spark ? 40 : H}`}
        className="cb-chart__svg"
        role="img"
        aria-label={`${s(b.title) || 'Chart'}: ${data.map((d) => `${d.label} ${fmt(d.value)}`).join(', ')}`}
        preserveAspectRatio="none"
      >
        {mark === 'bar' ? (
          <>
            <line
              className="cb-chart__base"
              x1={PAD.l}
              x2={W - PAD.r}
              y1={y(Math.max(0, lo))}
              y2={y(Math.max(0, lo))}
            />
            {data.map((d, i) => {
              const top = y(Math.max(d.value, 0));
              const bottom = y(Math.min(d.value, 0) < 0 ? d.value : Math.max(0, lo));
              return (
                <rect
                  // biome-ignore lint/suspicious/noArrayIndexKey: points never reorder
                  key={i}
                  className="cb-chart__bar"
                  data-draw="y"
                  x={PAD.l + i * slot + slot * 0.18}
                  width={slot * 0.64}
                  y={Math.min(top, bottom)}
                  height={Math.max(1, Math.abs(bottom - top))}
                  rx="2"
                >
                  <title>{`${d.label}: ${fmt(d.value)}`}</title>
                </rect>
              );
            })}
          </>
        ) : (
          <>
            {spark ? null : (
              <line className="cb-chart__base" x1={PAD.l} x2={W - PAD.r} y1={H - PAD.b} y2={H - PAD.b} />
            )}
            <path
              className="cb-chart__line"
              data-draw="trace"
              d={
                spark
                  ? data
                      .map(
                        (d, i) =>
                          `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${(36 - ((d.value - lo) / span) * 32).toFixed(1)}`,
                      )
                      .join(' ')
                  : path
              }
              fill="none"
              vectorEffect="non-scaling-stroke"
            />
            {spark
              ? null
              : data.map((d, i) => (
                  // biome-ignore lint/suspicious/noArrayIndexKey: points never reorder
                  <circle key={i} className="cb-chart__dot" data-draw="fade" cx={x(i)} cy={y(d.value)} r="3">
                    <title>{`${d.label}: ${fmt(d.value)}`}</title>
                  </circle>
                ))}
          </>
        )}
      </svg>
      {spark ? null : (
        <div className="cb-chart__labels" aria-hidden="true">
          {data.map((d, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: points never reorder
            <span key={i}>{d.label}</span>
          ))}
        </div>
      )}
    </div>
  );
}
