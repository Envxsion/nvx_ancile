// biome-ignore-all lint/a11y: rows and marks that can be pointed at are reachable by keyboard on purpose (each reads itself aloud); none is a widget
// biome-ignore-all lint/suspicious/noArrayIndexKey: the position on an axis, or in a window of rows, is the identity
/**
 * ------------------------------------------------------------------
 *  Title    |  Surface kind: table
 *  Ref      |  roadmap DI1, GU3 · spec DI3 §3.3, §9.2
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Many rows the person will scan, sort or filter, drawn
 *           |  from a view: recent runs, failed ones, whatever the
 *           |  view holds. The model named the view and the columns;
 *           |  it never saw a row.
 *  How      |  A real table. A header is a button that sorts (and says
 *           |  so with aria-sort); a filter box appears once there is
 *           |  something to filter; sorting and filtering are the
 *           |  Cockpit's own, so nothing goes back to Core. Past 60
 *           |  rows only those in view and a screen either side are
 *           |  drawn, by plain arithmetic on a fixed row height, with
 *           |  spacer rows for the rest, so ten thousand rows are a
 *           |  few dozen nodes. Every cell is a text node: a title that
 *           |  came from outside is never read as Markdown or a link.
 *  Note     |  Formats come from the view's own columns (closed list);
 *           |  numbers sort as numbers and times as times.
 * ------------------------------------------------------------------
 */

import { Table as ApTable, Tbody, Td, Th, Thead, Tr } from '@nvx/aperture';
import {
  drawableViews,
  formatValue,
  type RowsData,
  type ViewCell,
  type ViewColumn,
  type ViewResult,
} from '@nvx/contracts';
import { useMemo, useState } from 'react';
import { useSurfaceValue } from '../processor';
import { windowRange } from '../scale';
import { ViewFoot } from './Chart';
import type { KindProps } from './types';
import { ViewWait } from './ViewWait';

/** A row is this tall (px), so a row's place is arithmetic. */
export const ROW_HEIGHT = 36;
const WINDOW_FROM = 60;
const VIEWPORT = 360;

interface Root {
  columns?: string[];
  sort?: { by: string; dir?: 'asc' | 'desc' };
  note?: string;
}

const text = (c: ViewColumn, v: ViewCell | undefined): string => formatValue(c.format, v);

/** Rows sorted by a column: numbers as numbers, everything else (ISO times included) as words. */
export function sortRows(rows: RowsData['rows'], by: string | null, dir: 'asc' | 'desc'): RowsData['rows'] {
  if (!by) return rows;
  const sign = dir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const x = a[by];
    const y = b[by];
    if (x === y) return 0;
    if (x === null || x === undefined || x === '') return 1;
    if (y === null || y === undefined || y === '') return -1;
    if (typeof x === 'number' && typeof y === 'number') return (x - y) * sign;
    return String(x).localeCompare(String(y), 'en-GB', { numeric: true }) * sign;
  });
}

/** Rows whose shown words hold what was typed (every column, any case). */
export function filterRows(rows: RowsData['rows'], cols: ViewColumn[], q: string): RowsData['rows'] {
  const needle = q.trim().toLowerCase();
  if (!needle) return rows;
  return rows.filter((r) => cols.some((c) => text(c, r[c.id]).toLowerCase().includes(needle)));
}

export function Table({ p, view }: KindProps) {
  const root = (p.root ?? {}) as unknown as Root;
  const result = useSurfaceValue<ViewResult | null>(p, '/data');
  const [sort, setSort] = useState<{ by: string | null; dir: 'asc' | 'desc' }>({
    by: root.sort?.by ?? null,
    dir: root.sort?.dir ?? 'desc',
  });
  const [filter, setFilter] = useState('');
  const [top, setTop] = useState(0);

  const data = result?.data.shape === 'rows' ? result.data : null;
  const cols = useMemo(() => {
    if (!data) return [];
    const own = drawableViews.get(result?.view ?? '')?.defaultColumns;
    const wanted = root.columns?.length
      ? root.columns
      : own?.length
        ? [...own]
        : data.columns.map((c) => c.id);
    return wanted.map((id) => data.columns.find((c) => c.id === id)).filter((c): c is ViewColumn => !!c);
  }, [data, root.columns, result?.view]);
  const rows = useMemo(
    () => (data ? sortRows(filterRows(data.rows, cols, filter), sort.by, sort.dir) : []),
    [data, cols, filter, sort],
  );

  if (!result || !data) return <ViewWait view={view} height={160} kind="table" />;
  if (data.rows.length === 0)
    return (
      <div className="sf-data">
        <p className="sf__ask">{result.headline}</p>
        <p className="sf__state">No rows for this range yet.</p>
      </div>
    );
  const windowed = rows.length > WINDOW_FROM;
  const { from, to } = windowed
    ? windowRange(top, VIEWPORT, ROW_HEIGHT, rows.length)
    : { from: 0, to: rows.length };
  const shown = rows.slice(from, to);

  const press = (id: string) =>
    setSort((s) =>
      s.by === id ? { by: id, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { by: id, dir: 'asc' },
    );

  return (
    <div className="sf-data">
      <p className="sf__ask">{result.headline}</p>
      {data.rows.length > 8 ? (
        <input
          className="sf-input sf-data__filter"
          type="search"
          aria-label="Filter rows"
          placeholder="Filter rows"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      ) : null}
      {/* A scroll in the Aperture table's own container is caught here; windowing reads its place. */}
      <div
        className="sf-data__window"
        onScrollCapture={windowed ? (e) => setTop((e.target as HTMLElement).scrollTop) : undefined}
      >
        <ApTable
          label="Table rows"
          className="sf-table sf-table--data"
          wrapClassName="sf-data__scroll"
          maxHeight={windowed ? `${VIEWPORT}px` : undefined}
          columns={cols.length}
          aria-rowcount={rows.length + 1}
        >
          <Thead>
            <Tr>
              {cols.map((c) => (
                <Th key={c.id} data-align={c.align} sort={sort.by === c.id ? sort.dir : 'none'}>
                  <button type="button" className="sf-sort" onClick={() => press(c.id)}>
                    {c.label}
                    <span className="sf-sort__mark" aria-hidden="true">
                      {sort.by === c.id ? (sort.dir === 'asc' ? ' ↑' : ' ↓') : ''}
                    </span>
                  </button>
                </Th>
              ))}
            </Tr>
          </Thead>
          <Tbody>
            {windowed && from > 0 ? (
              <Tr aria-hidden="true" style={{ height: from * ROW_HEIGHT }}>
                <Td colSpan={cols.length} className="sf-table__spacer" />
              </Tr>
            ) : null}
            {shown.map((r, i) => (
              <Tr
                key={from + i}
                aria-rowindex={from + i + 2}
                style={windowed ? { height: ROW_HEIGHT } : undefined}
              >
                {cols.map((c) => (
                  <Td
                    key={c.id}
                    data-align={c.align}
                    data-num={c.format !== 'text' && c.format !== 'date' ? '' : undefined}
                    data-wrap={c.taint ? '' : undefined}
                  >
                    {text(c, r[c.id])}
                  </Td>
                ))}
              </Tr>
            ))}
            {windowed && to < rows.length ? (
              <Tr aria-hidden="true" style={{ height: (rows.length - to) * ROW_HEIGHT }}>
                <Td colSpan={cols.length} className="sf-table__spacer" />
              </Tr>
            ) : null}
          </Tbody>
        </ApTable>
      </div>
      {filter && rows.length !== data.rows.length ? (
        <p className="sf__state" data-text="meta" role="status">
          {rows.length === 0 ? 'No rows match.' : `${rows.length} of ${data.rows.length} rows.`}
        </p>
      ) : null}
      {data.total > data.rows.length ? (
        <p className="sf__state" data-text="meta">{`Showing ${data.rows.length} of ${data.total} rows.`}</p>
      ) : null}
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
