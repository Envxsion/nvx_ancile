// biome-ignore-all lint/a11y: cells are read through the hidden table; none is a widget
/**
 * ------------------------------------------------------------------
 *  Title    |  Mark: rect
 *  Ref      |  roadmap DI1, GU3 · spec DI3 §3.4
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Show when and where things cluster: a heatmap, one row
 *           |  a series (a weekday) and one cell a point (an hour).
 *  How      |  A grid of cells whose weight (opacity of one colour)
 *           |  follows the value over the largest; an empty cell is
 *           |  empty, never a faint colour. The hours are labelled
 *           |  every sixth cell. Colour is one hue, not a ramp that
 *           |  could read as good and bad. The numbers are the hidden
 *           |  table's (Chart.tsx), and each cell names itself.
 * ------------------------------------------------------------------
 */

import { formatValue } from '@nvx/contracts';
import { labelIndices } from '../scale';
import type { MarkProps } from './Bar';
import { seriesColour } from './frame';

/** A cell's weight, 0.18 to 1 for a value over the largest; 0 for nothing. */
export const weight = (y: number, max: number): number => (y > 0 && max > 0 ? 0.18 + 0.82 * (y / max) : 0);

export function RectGrid({ data, active, onActive }: MarkProps) {
  const max = Math.max(0, ...data.series.flatMap((s) => s.points.map((p) => p.y)));
  const cols = data.series[0]?.points ?? [];
  const marks = new Set(labelIndices(cols.length, 5));
  return (
    <div className="sf-rect" style={{ ['--cols' as string]: cols.length }}>
      {data.series.map((s) => (
        <div key={s.id} className="sf-rect__row">
          <span className="sf-rect__name" data-text="meta">
            {s.label}
          </span>
          <span className="sf-rect__cells">
            {s.points.map((p) => {
              const w = weight(p.y, max);
              const name = `${s.label} ${p.x}`;
              return (
                <span
                  key={String(p.x)}
                  className="sf-rect__cell"
                  data-empty={w === 0 ? '' : undefined}
                  data-active={active === name ? '' : undefined}
                  title={`${name}: ${formatValue(data.y.format, p.y)}`}
                  onMouseEnter={() => onActive(name)}
                  onMouseLeave={() => onActive(null)}
                  style={w ? { background: seriesColour(1), opacity: w } : undefined}
                />
              );
            })}
          </span>
        </div>
      ))}
      <div className="sf-rect__row" aria-hidden="true">
        <span className="sf-rect__name" />
        <span className="sf-rect__axis" data-text="meta">
          {/* A tick owns the columns up to the next tick, so its text has the room it needs. */}
          {cols.flatMap((p, i) => {
            if (!marks.has(i)) return [];
            let end = i + 1;
            while (end < cols.length && !marks.has(end)) end++;
            return [
              <span key={String(p.x)} title={String(p.x)} style={{ gridColumn: `${i + 1} / ${end + 1}` }}>
                {String(p.x)}
              </span>,
            ];
          })}
        </span>
      </div>
    </div>
  );
}
