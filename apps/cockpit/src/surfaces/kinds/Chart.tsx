/**
 * ------------------------------------------------------------------
 *  Title    |  Surface kind: chart
 *  Ref      |  roadmap DI1, GU3 · spec DI3 §3.4, §4
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Draw a shape in data: a ranking, a trend, a share. The
 *           |  model named a view and (maybe) a question; NVX Ancile
 *           |  picks the picture, writes the headline from the data
 *           |  and draws it on its own scales with no library.
 *  How      |  The data arrives at /data (useViewData). The sentence
 *           |  Core wrote leads. The mark follows the question and the
 *           |  axis: sorted bars over things, a bar, line or area over
 *           |  time, a dot plot where bars would shout; a share over
 *           |  time is a 100% stacked bar, never a pie. A mark the axis
 *           |  does not suit (a line over categories) is drawn as the
 *           |  bars that fit. Bars start at zero. Colour marks series
 *           |  only, from the data ramp, with a legend past one. A
 *           |  screen reader gets the sentence, each point, and the
 *           |  same numbers as a table. The box is reserved before the
 *           |  data arrives so nothing moves.
 *  Note     |  The model's note is drawn as its own words, marked.
 *           |  TODO(phase-5): strip and rect marks, a scatter over a
 *           |  number axis, facets (small multiples), Sankey, treemap.
 * ------------------------------------------------------------------
 */

import {
  type ChartMark,
  type ChartQuestion,
  drawableViews,
  formatValue,
  type SeriesData,
  type ViewResult,
} from '@nvx/contracts';
import { type RefObject, useEffect, useRef, useState } from 'react';
import { HBars, VBars } from '../marks/Bar';
import { DotRows } from '../marks/Dot';
import { seriesColour } from '../marks/frame';
import { Areas, Lines } from '../marks/Line';
import { RectGrid } from '../marks/Rect';
import { useSurfaceValue } from '../processor';
import type { KindProps } from './types';
import { ViewWait } from './ViewWait';

export const CHART_HEIGHT = 190;

interface Root {
  view?: string;
  params?: Record<string, unknown>;
  question?: ChartQuestion;
  mark?: ChartMark;
  note?: string;
}

/** A share over time is a 100% bar: each point as its part of the whole at that point. */
export function normalise(d: SeriesData): SeriesData {
  const n = d.series[0]?.points.length ?? 0;
  const totals = Array.from({ length: n }, (_, i) =>
    d.series.reduce((s, ser) => s + (ser.points[i]?.y ?? 0), 0),
  );
  return {
    ...d,
    y: { label: `Share of ${d.y.label.toLowerCase()}`, format: 'percent' },
    series: d.series.map((s) => ({
      ...s,
      points: s.points.map((p, i) => ({ ...p, y: (totals[i] ?? 0) > 0 ? p.y / (totals[i] as number) : 0 })),
    })),
  };
}

/**
 * The picture for a question and a view. The model may name the question or (rarely) override the mark; the
 * axis has the last word: a line or an area over categories reads as a trend that is not there, so it is drawn
 * as the bars that fit.
 */
export function pickMark(
  data: SeriesData,
  o: { mark?: ChartMark | undefined; question?: ChartQuestion | undefined; fallback?: ChartMark | undefined },
): 'bar' | 'line' | 'area' | 'dot' | 'rect' {
  const stacked = data.stack === 'stack' && data.series.length > 1;
  const q = o.question;
  const wanted: ChartMark | undefined =
    o.mark ??
    (q === 'trend'
      ? stacked
        ? 'area'
        : 'line'
      : q === 'density'
        ? 'rect'
        : q === 'compare' || q === 'share'
          ? 'bar'
          : q === 'relation'
            ? 'dot'
            : o.fallback);
  const time = data.x.kind !== 'category';
  const m = wanted ?? (time ? 'line' : 'bar');
  if (m === 'dot') return 'dot';
  // A grid of rows and columns (a heatmap) is only drawn for a view that is one: anything else is bars.
  if (m === 'rect') return data.series.length > 1 && !time ? 'rect' : 'bar';
  if (!time) return 'bar';
  if (m === 'area') return 'area';
  if (m === 'line') return 'line';
  return 'bar';
}

/** The measured width of an element, or a sensible one before it is measured (and where nothing can measure). */
export function useWidth(ref: RefObject<HTMLElement | null>, initial = 480): number {
  const [w, setW] = useState(initial);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    setW(Math.max(200, Math.floor(el.getBoundingClientRect().width) || initial));
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver((entries) => {
      const next = Math.floor(entries[0]?.contentRect.width ?? 0);
      if (next > 0) setW(Math.max(200, next));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref, initial]);
  return w;
}

export function Chart({ p, view }: KindProps) {
  const root = (p.root ?? {}) as unknown as Root;
  const result = useSurfaceValue<ViewResult | null>(p, '/data');
  const [active, setActive] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const width = useWidth(box);

  if (result?.data.shape !== 'series')
    return <ViewWait view={view} height={CHART_HEIGHT + 56} kind="chart" />;
  const raw = result.data;
  const def = drawableViews.get(root.view ?? '');
  const share = root.question === 'share' && raw.stack === 'stack' && raw.series.length > 1;
  const data = share ? normalise(raw) : raw;
  const mark = pickMark(data, {
    mark: root.mark,
    question: root.question,
    fallback: def?.defaultMark?.(root.params ?? {}),
  });
  const multi = data.series.length > 1;
  const pts = data.series[0]?.points ?? [];
  if (pts.length === 0)
    return (
      <div className="sf-chart">
        <p className="sf__ask">{result.headline}</p>
        <p className="sf__state">Nothing to draw for this range yet.</p>
      </div>
    );
  const cell =
    mark === 'rect' && active ? data.series.find((s) => active.startsWith(`${s.label} `)) : undefined;
  const read = active
    ? mark === 'rect'
      ? `${active}: ${formatValue(data.y.format, cell?.points.find((q) => active.endsWith(` ${String(q.x)}`))?.y ?? 0)}`
      : multi
        ? `${active}: ${data.series.map((s) => `${s.label} ${formatValue(data.y.format, s.points.find((q) => labelOf(data, q.x) === active)?.y ?? 0)}`).join(' · ')}`
        : `${active}: ${formatValue(data.y.format, pts.find((q) => labelOf(data, q.x) === active)?.y ?? 0)}`
    : ' ';

  return (
    <div className="sf-chart" data-mark={mark}>
      <p className="sf__ask">{result.headline}</p>
      <div
        className="sf-chart__plot"
        ref={box}
        style={mark === 'bar' && data.x.kind === 'category' ? undefined : { minHeight: CHART_HEIGHT }}
      >
        {mark === 'bar' && data.x.kind === 'category' ? (
          <HBars data={data} active={active} onActive={setActive} />
        ) : null}
        {mark === 'dot' ? <DotRows data={data} active={active} onActive={setActive} /> : null}
        {mark === 'rect' ? <RectGrid data={data} active={active} onActive={setActive} /> : null}
        {mark === 'bar' && data.x.kind !== 'category' ? (
          <VBars data={data} width={width} height={CHART_HEIGHT} active={active} onActive={setActive} />
        ) : null}
        {mark === 'line' ? (
          <Lines data={data} width={width} height={CHART_HEIGHT} active={active} onActive={setActive} />
        ) : null}
        {mark === 'area' ? (
          <Areas data={data} width={width} height={CHART_HEIGHT} active={active} onActive={setActive} />
        ) : null}
      </div>
      {multi && mark !== 'rect' ? (
        <ul className="sf-legend">
          {data.series.map((s, i) => (
            <li key={s.id}>
              <span
                className="sf-legend__swatch"
                style={{ background: seriesColour(i) }}
                aria-hidden="true"
              />
              {s.label}
            </li>
          ))}
        </ul>
      ) : null}
      <p className="sf-chart__read" data-num aria-hidden="true">
        {read}
      </p>
      <DataTable data={data} />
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

const labelOf = (data: SeriesData, x: string | number) =>
  data.x.kind === 'time' ? formatValue('date', String(x)) : String(x);

/** The same numbers as a table, for a screen reader (and for anyone who prefers to read them). */
function DataTable({ data }: { data: SeriesData }) {
  const n = data.series[0]?.points.length ?? 0;
  if (n > 60) return null;
  // The table sits in a box that is the 1px sr-only box: a table's cells keep their own size inside a clipped
  // table, so the box (not the table) is what hides them, for the layout rules as for the eye.
  return (
    <div className="sr-only">
      <table className="sr-only">
        <caption>{`${data.y.label} by ${data.x.label.toLowerCase()}`}</caption>
        <thead>
          <tr>
            <th scope="col">{data.x.label}</th>
            {data.series.map((s) => (
              <th key={s.id} scope="col">
                {s.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {(data.series[0]?.points ?? []).map((pt, i) => (
            <tr key={String(pt.x)}>
              <th scope="row">{labelOf(data, pt.x)}</th>
              {data.series.map((s) => (
                <td key={s.id}>{formatValue(data.y.format, s.points[i]?.y ?? 0)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** When the data is as of (only when it is old or could not be refreshed), and that it was cut. */
export function ViewFoot({ view, result }: { view: KindProps['view']; result: ViewResult }) {
  const age = Date.now() - Date.parse(result.as_of);
  const stale = view?.status === 'error' || age > 60_000;
  const time = new Date(result.as_of).toLocaleTimeString('en-GB', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
  if (!stale && !result.truncated) return null;
  return (
    <p className="sf__state" data-text="meta">
      {view?.status === 'error' ? `Could not refresh. As of ${time}. ` : stale ? `As of ${time}. ` : ''}
      {result.truncated ? 'Cut to what fits. ' : ''}
      {view?.status === 'error' ? (
        <button type="button" className="sf__link" onClick={view.refresh}>
          Try again
        </button>
      ) : null}
    </p>
  );
}
