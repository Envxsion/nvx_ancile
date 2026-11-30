// biome-ignore-all lint/a11y: rows and marks that can be pointed at are reachable by keyboard on purpose (each reads itself aloud); none is a widget
// biome-ignore-all lint/suspicious/noArrayIndexKey: the position on an axis, or in a window of rows, is the identity
/**
 * ------------------------------------------------------------------
 *  Title    |  Mark: bar
 *  Ref      |  roadmap DI1, GU3 · spec DI3 §3.4, §4
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Compare amounts across things (sorted bars, one a row)
 *           |  and over time (a bar a day, grouped or stacked).
 *  How      |  Over categories a bar is a row: the name, a track with
 *           |  the bar and the value, so a long model name is never cut
 *           |  by an axis. Over time a bar is a column on the shared
 *           |  frame. Both start at zero and are never cut; a share is
 *           |  a stacked bar, never a pie. Each bar can be reached by
 *           |  the keyboard and says its own name and value.
 *  Note     |  Colour marks series only, from the data ramp.
 * ------------------------------------------------------------------
 */

import { dateWords, formatValue, type SeriesData } from '@nvx/contracts';
import { band, barDomain, linear, niceTicks } from '../scale';
import { colourOf, Frame, layout, seriesColour, xLabels } from './frame';

export interface MarkProps {
  data: SeriesData;
  /** The label of the thing the reader points at (a category, or a day), or null. */
  active: string | null;
  onActive(label: string | null): void;
}

const say = (data: SeriesData, name: string, v: number) => `${name}, ${formatValue(data.y.format, v)}`;

/** Sorted bars over categories, one a row. */
export function HBars({ data, active, onActive }: MarkProps) {
  const pts = data.series[0]?.points ?? [];
  const [, top] = barDomain(pts.map((p) => p.y));
  return (
    <ol className="sf-hbars">
      {pts.map((p) => {
        const name = String(p.x);
        const pct = top > 0 ? Math.max(0, Math.min(100, (p.y / top) * 100)) : 0;
        return (
          <li
            key={name}
            className="sf-hbars__row"
            tabIndex={0}
            aria-label={say(data, name, p.y)}
            data-active={active === name ? '' : undefined}
            onMouseEnter={() => onActive(name)}
            onMouseLeave={() => onActive(null)}
            onFocus={() => onActive(name)}
            onBlur={() => onActive(null)}
          >
            <span className="sf-hbars__name" title={name}>
              {name}
            </span>
            <svg
              className="sf-hbars__track"
              viewBox="0 0 100 10"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              <rect
                className="sf-hbars__bar"
                data-draw="x"
                x="0"
                y="0"
                width={pct}
                height="10"
                style={{ fill: seriesColour(1) }}
              />
            </svg>
            <span className="sf-hbars__value" data-num>
              {formatValue(data.y.format, p.y)}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** A bar a day: grouped when the series sit side by side, stacked when they add up. */
export function VBars({
  data,
  width,
  height,
  active,
  onActive,
}: MarkProps & { width: number; height: number }) {
  const b = layout(width, height);
  const stacked = data.stack === 'stack' && data.series.length > 1;
  const n = data.series[0]?.points.length ?? 0;
  const totals = Array.from({ length: n }, (_, i) =>
    data.series.reduce((s, ser) => s + (ser.points[i]?.y ?? 0), 0),
  );
  const values = stacked ? totals : data.series.flatMap((s) => s.points.map((p) => p.y));
  const domain = barDomain(values);
  const y = linear(domain, [b.y0, b.y1]);
  const slots = band(n, b.w, 0.2);
  const k = stacked ? 1 : Math.max(1, data.series.length);
  const bw = slots.width / k;
  const xs = xLabels(data, (i) => b.x0 + slots.at(i) + slots.width / 2);
  return (
    <Frame
      width={width}
      height={height}
      domain={domain}
      ticks={niceTicks(domain[0], domain[1])}
      yFormat={data.y.format}
      xs={xs}
      label={`${data.y.label} by ${data.x.label.toLowerCase()}`}
    >
      {Array.from({ length: n }, (_, i) => {
        const raw = data.series[0]?.points[i]?.x ?? i;
        const name = data.x.kind === 'time' ? dateWords(raw) : String(raw);
        let base = 0;
        return (
          <g
            key={i}
            tabIndex={n <= 31 ? 0 : undefined}
            role="img"
            aria-label={say(data, name, totals[i] ?? 0)}
            data-active={active === name ? '' : undefined}
            onMouseEnter={() => onActive(name)}
            onMouseLeave={() => onActive(null)}
            onFocus={() => onActive(name)}
            onBlur={() => onActive(null)}
          >
            {data.series.map((s, si) => {
              const v = s.points[i]?.y ?? 0;
              const x = b.x0 + slots.at(i) + (stacked ? 0 : si * bw);
              const y1 = y(stacked ? base + v : v);
              const y0 = y(stacked ? base : 0);
              base += v;
              return (
                <rect
                  key={s.id}
                  className="sf-vbar"
                  data-draw="y"
                  x={x}
                  y={Math.min(y0, y1)}
                  width={Math.max(1, stacked ? slots.width : bw - 1)}
                  height={Math.max(0, Math.abs(y0 - y1))}
                  style={{ fill: colourOf(data.series.length, si) }}
                />
              );
            })}
            <rect className="sf-plot__hit" x={b.x0 + slots.at(i)} y={b.y1} width={slots.width} height={b.h} />
          </g>
        );
      })}
    </Frame>
  );
}
