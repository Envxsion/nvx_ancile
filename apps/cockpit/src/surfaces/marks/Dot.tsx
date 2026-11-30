// biome-ignore-all lint/a11y: rows and marks that can be pointed at are reachable by keyboard on purpose (each reads itself aloud); none is a widget
// biome-ignore-all lint/suspicious/noArrayIndexKey: the position on an axis, or in a window of rows, is the identity
/**
 * ------------------------------------------------------------------
 *  Title    |  Mark: dot
 *  Ref      |  roadmap DI1, GU3 · spec DI3 §3.4
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Compare amounts across things with a dot on a shared
 *           |  scale (a dot plot): where bars would shout, a dot says
 *           |  the value and no more. Also the dot of a relation.
 *  How      |  One row a thing, as the sorted bars: the name, a track
 *           |  with the dot and the value. The scale starts at zero
 *           |  and ends at a nice tick over the largest value, so rows
 *           |  can be read against each other.
 * ------------------------------------------------------------------
 */

import { formatValue } from '@nvx/contracts';
import { barDomain } from '../scale';
import type { MarkProps } from './Bar';
import { seriesColour } from './frame';

export function DotRows({ data, active, onActive }: MarkProps) {
  const pts = data.series[0]?.points ?? [];
  const [, top] = barDomain(pts.map((p) => p.y));
  return (
    <ol className="sf-hbars sf-hbars--dots">
      {pts.map((p) => {
        const name = String(p.x);
        const pct = top > 0 ? Math.max(0, Math.min(100, (p.y / top) * 100)) : 0;
        return (
          <li
            key={name}
            className="sf-hbars__row"
            tabIndex={0}
            aria-label={`${name}, ${formatValue(data.y.format, p.y)}`}
            data-active={active === name ? '' : undefined}
            onMouseEnter={() => onActive(name)}
            onMouseLeave={() => onActive(null)}
            onFocus={() => onActive(name)}
            onBlur={() => onActive(null)}
          >
            <span className="sf-hbars__name" title={name}>
              {name}
            </span>
            <span className="sf-hbars__lane">
              <svg
                className="sf-hbars__track"
                viewBox="0 0 100 10"
                preserveAspectRatio="none"
                aria-hidden="true"
              >
                <line className="sf-hbars__rail" x1="0" x2="100" y1="5" y2="5" />
                <line className="sf-hbars__stem" x1="0" x2={pct} y1="5" y2="5" />
              </svg>
              <span
                className="sf-hbars__dot"
                style={{ insetInlineStart: `calc(${pct}% - ${pct / 10}px)`, background: seriesColour(1) }}
                aria-hidden="true"
              />
            </span>
            <span className="sf-hbars__value" data-num>
              {formatValue(data.y.format, p.y)}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
