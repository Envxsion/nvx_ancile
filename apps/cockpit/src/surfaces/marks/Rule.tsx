/**
 * ------------------------------------------------------------------
 *  Title    |  Mark: rule
 *  Ref      |  roadmap DI1, GU3 · spec DI3 §3.4
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A reference line over a chart: a target, a limit, the
 *           |  line a number should be read against.
 *  How      |  A dashed hairline across the plot with its name and
 *           |  value at the right end. It is data from the view
 *           |  (`rules`), never drawn because a model asked for one.
 * ------------------------------------------------------------------
 */

import { formatValue, type SeriesData } from '@nvx/contracts';
import type { Box } from './frame';

export function Rules({
  rules,
  y,
  box,
  format,
}: {
  rules: NonNullable<SeriesData['rules']>;
  y: (v: number) => number;
  box: Box;
  format: SeriesData['y']['format'];
}) {
  return (
    <g>
      {rules.map((r) => (
        <g key={`${r.label}-${r.y}`}>
          <line className="sf-rule" x1={box.x0} x2={box.x1} y1={y(r.y)} y2={y(r.y)} />
          <text className="sf-plot__tick" x={box.x1} y={y(r.y) - 4} textAnchor="end">
            {`${r.label} ${formatValue(format, r.y)}`}
          </text>
        </g>
      ))}
    </g>
  );
}
