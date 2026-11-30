// biome-ignore-all lint/a11y: rows and marks that can be pointed at are reachable by keyboard on purpose (each reads itself aloud); none is a widget
// biome-ignore-all lint/suspicious/noArrayIndexKey: the position on an axis, or in a window of rows, is the identity
/**
 * ------------------------------------------------------------------
 *  Title    |  Surface kind: figures
 *  Ref      |  roadmap DI1, GU3 · spec DI3 §3.3
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Two to four numbers that mean something only beside a
 *           |  comparison: this week against last, the hit rate against
 *           |  the week before.
 *  How      |  A tile each: the label, the number in its format, and
 *           |  the change in words against what it is compared with
 *           |  ("up 25% on last week"), with a short trend when the
 *           |  view has one. The change is never colour-coded good or
 *           |  bad: a rise in spend is not good news and a rise in the
 *           |  hit rate is, and only the person knows which matters.
 *           |  Tiles wrap by the width of the surface, not the window.
 *  Note     |  Each tile reads as one sentence to a screen reader.
 * ------------------------------------------------------------------
 */

import { changeWords, compact, type FiguresData, formatValue, type ViewResult } from '@nvx/contracts';
import { useSurfaceValue } from '../processor';
import { ViewFoot } from './Chart';
import type { KindProps } from './types';
import { ViewWait } from './ViewWait';

/** A short trend as points on a 60 by 16 box: the minimum and maximum fill it, a flat one sits in the middle. */
export function sparkPoints(trend: number[], w = 60, h = 16): string {
  if (trend.length < 2) return '';
  const lo = Math.min(...trend);
  const hi = Math.max(...trend);
  return trend
    .map((v, i) => {
      const x = (i / (trend.length - 1)) * w;
      const y = hi === lo ? h / 2 : h - 2 - ((v - lo) / (hi - lo)) * (h - 4);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');
}

export const figureSentence = (i: FiguresData['items'][number]): string => {
  const v = formatValue(i.format, i.value);
  if (!i.against) return `${i.label} ${v}`;
  const c = changeWords(i.value, i.against.value);
  return `${i.label} ${v}, ${c === 'no change' ? `the same as ${i.against.label}` : `${c} on ${i.against.label}`}`;
};

export function Figures({ p, view }: KindProps) {
  const root = (p.root ?? {}) as unknown as { note?: string };
  const result = useSurfaceValue<ViewResult | null>(p, '/data');
  if (result?.data.shape !== 'figures') return <ViewWait view={view} height={92} kind="figures" />;
  if (result.data.items.length === 0)
    return (
      <div className="sf-figs">
        <p className="sf__ask">{result.headline}</p>
        <p className="sf__state">No figures for this range yet.</p>
      </div>
    );
  return (
    <div className="sf-figs">
      <p className="sf__ask">{result.headline}</p>
      <ul className="sf-figs__grid">
        {result.data.items.map((i) => {
          const c = i.against ? changeWords(i.value, i.against.value) : null;
          return (
            <li key={i.id} className="sf-fig" data-row tabIndex={0} aria-label={figureSentence(i)}>
              <span className="sf-fig__label">{i.label}</span>
              <span className="sf-fig__value" data-num>
                {i.format === 'tokens' ? compact(i.value) : formatValue(i.format, i.value)}
              </span>
              {i.against ? (
                <span
                  className="sf-fig__against"
                  data-dir={c === 'no change' ? 'same' : i.value > i.against.value ? 'up' : 'down'}
                >
                  {/* A shape for the direction (a triangle up, down or a bar), so it never rests on colour alone. */}
                  <svg className="sf-fig__dir" viewBox="0 0 8 8" aria-hidden="true">
                    {c === 'no change' ? (
                      <rect x="1" y="3" width="6" height="2" />
                    ) : i.value > i.against.value ? (
                      <polygon points="4,1 7.5,7 0.5,7" />
                    ) : (
                      <polygon points="4,7 7.5,1 0.5,1" />
                    )}
                  </svg>
                  {c === 'no change' ? `the same as ${i.against.label}` : `${c} on ${i.against.label}`}
                </span>
              ) : null}
              {i.trend && i.trend.length > 2 ? (
                <svg
                  className="sf-fig__spark"
                  viewBox="0 0 60 16"
                  preserveAspectRatio="none"
                  aria-hidden="true"
                >
                  <polyline points={sparkPoints(i.trend)} />
                </svg>
              ) : null}
            </li>
          );
        })}
      </ul>
      {root.note ? (
        <p className="sf__note">
          <span className="sf-by">The model adds: </span>
          {root.note}
        </p>
      ) : null}
      <ViewFoot view={view} result={result} />
    </div>
  );
}
