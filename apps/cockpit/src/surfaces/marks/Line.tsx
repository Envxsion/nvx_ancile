// biome-ignore-all lint/a11y: rows and marks that can be pointed at are reachable by keyboard on purpose (each reads itself aloud); none is a widget
// biome-ignore-all lint/suspicious/noArrayIndexKey: the position on an axis, or in a window of rows, is the identity
/**
 * ------------------------------------------------------------------
 *  Title    |  Marks: line and area
 *  Ref      |  roadmap DI1, GU3 · spec DI3 §3.4, §4
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Show how something changed over time: one line a
 *           |  series, or an area that stacks series so they add up to
 *           |  the whole.
 *  How      |  The same frame as the bars. A line fits its data (and
 *           |  holds zero when the data is near it); an area is a
 *           |  quantity and starts at zero. A reference rule is drawn
 *           |  over either. Each point on the axis can be reached by
 *           |  the keyboard and reads every series at that point.
 *  Note     |  No curve smoothing: a smoothed line invents values that
 *           |  were never measured.
 * ------------------------------------------------------------------
 */

import { dateWords, formatValue, type SeriesData } from '@nvx/contracts';
import { barDomain, linear, lineDomain, niceTicks } from '../scale';
import { colourOf, Frame, layout, xLabels } from './frame';
import { Rules } from './Rule';

interface Props {
  data: SeriesData;
  width: number;
  height: number;
  active: string | null;
  onActive(label: string | null): void;
}

const xName = (data: SeriesData, i: number) => {
  const x = data.series[0]?.points[i]?.x ?? i;
  return data.x.kind === 'time' ? dateWords(x) : String(x);
};

/** The point's words for a screen reader: every series at that place on the axis. */
const readAt = (data: SeriesData, i: number) =>
  `${xName(data, i)}: ${data.series.map((s) => `${s.label} ${formatValue(data.y.format, s.points[i]?.y ?? 0)}`).join(', ')}`;

export function Lines({ data, width, height, active, onActive }: Props) {
  const b = layout(width, height);
  const n = data.series[0]?.points.length ?? 0;
  const all = [
    ...data.series.flatMap((s) => s.points.map((p) => p.y)),
    ...(data.rules ?? []).map((r) => r.y),
  ];
  const domain = lineDomain(all);
  const y = linear(domain, [b.y0, b.y1]);
  const at = (i: number) => (n <= 1 ? (b.x0 + b.x1) / 2 : b.x0 + (i / (n - 1)) * b.w);
  return (
    <Frame
      width={width}
      height={height}
      domain={domain}
      ticks={niceTicks(domain[0], domain[1])}
      yFormat={data.y.format}
      xs={xLabels(data, at)}
      label={`${data.y.label} over ${data.x.label.toLowerCase()}`}
    >
      <Rules rules={data.rules ?? []} y={y} box={b} format={data.y.format} />
      {data.series.map((s, si) => (
        <g key={s.id}>
          <path
            className="sf-line"
            data-draw="trace"
            d={s.points.map((p, i) => `${i ? 'L' : 'M'}${at(i).toFixed(1)} ${y(p.y).toFixed(1)}`).join('')}
            style={{ stroke: colourOf(data.series.length, si) }}
          />
          {n <= 31
            ? s.points.map((p, i) => (
                <circle
                  key={String(p.x)}
                  className="sf-line__dot"
                  cx={at(i)}
                  cy={y(p.y)}
                  r={2.5}
                  style={{ fill: colourOf(data.series.length, si) }}
                />
              ))
            : null}
        </g>
      ))}
      <Reads data={data} at={at} b={b} active={active} onActive={onActive} />
    </Frame>
  );
}

export function Areas({ data, width, height, active, onActive }: Props) {
  const b = layout(width, height);
  const n = data.series[0]?.points.length ?? 0;
  const stacked = data.stack === 'stack';
  const totals = Array.from({ length: n }, (_, i) =>
    data.series.reduce((s, ser) => s + (ser.points[i]?.y ?? 0), 0),
  );
  const domain = barDomain(
    stacked
      ? [...totals, ...(data.rules ?? []).map((r) => r.y)]
      : data.series.flatMap((s) => s.points.map((p) => p.y)),
  );
  const y = linear(domain, [b.y0, b.y1]);
  const at = (i: number) => (n <= 1 ? (b.x0 + b.x1) / 2 : b.x0 + (i / (n - 1)) * b.w);
  const lower = new Array<number>(n).fill(0);
  return (
    <Frame
      width={width}
      height={height}
      domain={domain}
      ticks={niceTicks(domain[0], domain[1])}
      yFormat={data.y.format}
      xs={xLabels(data, at)}
      label={`${data.y.label} over ${data.x.label.toLowerCase()}`}
    >
      {data.series.map((s, si) => {
        const top = s.points.map((p, i) => (stacked ? (lower[i] ?? 0) + p.y : p.y));
        const edge = top.map((v, i) => `${i ? 'L' : 'M'}${at(i).toFixed(1)} ${y(v).toFixed(1)}`).join('');
        const back = s.points
          .map(
            (_, i) => `L${at(n - 1 - i).toFixed(1)} ${y(stacked ? (lower[n - 1 - i] ?? 0) : 0).toFixed(1)}`,
          )
          .join('');
        if (stacked) for (let i = 0; i < n; i++) lower[i] = top[i] ?? 0;
        return (
          <path
            key={s.id}
            className="sf-area"
            data-draw="fade"
            d={`${edge}${back}Z`}
            style={{ fill: colourOf(data.series.length, si) }}
          />
        );
      })}
      <Rules rules={data.rules ?? []} y={y} box={b} format={data.y.format} />
      <Reads data={data} at={at} b={b} active={active} onActive={onActive} />
    </Frame>
  );
}

/** One focusable strip a point on the axis: reached by a pointer or the keyboard, and says every series there. */
function Reads({
  data,
  at,
  b,
  active,
  onActive,
}: {
  data: SeriesData;
  at: (i: number) => number;
  b: ReturnType<typeof layout>;
  active: string | null;
  onActive(label: string | null): void;
}) {
  const n = data.series[0]?.points.length ?? 0;
  const w = n > 1 ? b.w / (n - 1) : b.w;
  return (
    <g>
      {Array.from({ length: n }, (_, i) => {
        const name = xName(data, i);
        return (
          <g
            key={i}
            tabIndex={n <= 31 ? 0 : undefined}
            role="img"
            aria-label={readAt(data, i)}
            onMouseEnter={() => onActive(name)}
            onMouseLeave={() => onActive(null)}
            onFocus={() => onActive(name)}
            onBlur={() => onActive(null)}
          >
            <rect className="sf-plot__hit" x={at(i) - w / 2} y={b.y1} width={w} height={b.h} />
            {active === name ? (
              <line className="sf-plot__cursor" x1={at(i)} x2={at(i)} y1={b.y1} y2={b.y0} />
            ) : null}
          </g>
        );
      })}
    </g>
  );
}
