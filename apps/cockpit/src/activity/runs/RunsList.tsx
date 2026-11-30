/**
 * ------------------------------------------------------------------
 *  Title    |  Runs: the ledger list
 *  Ref      |  ROADMAP.md RL1 section 6
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every run, newest first: its status, kind, model, when
 *           |  and what it cost, with filters for notebook, model, kind
 *           |  and status and a totals line. Older runs show as daily
 *           |  totals under it.
 *  How      |  `RunsView` is pure (props only) so the gallery draws
 *           |  each state. The list is windowed: a fixed row height, a
 *           |  scroll box, and only the rows in view (plus a few) are
 *           |  in the page, so hundreds of runs stay light. Arrow keys,
 *           |  Home and End move between rows; each row announces its
 *           |  status and cost. Estimated and plan costs are marked; a
 *           |  plan run is never shown as dollars.
 *  Note     |  Presentation mode names no notebook. Reduced motion turns
 *           |  the live pulse into a static mark (activity.css).
 * ------------------------------------------------------------------
 */

import { Button, ListRow, Select } from '@nvx/aperture';
import type { LedgerKind, RunLedgerDay, RunLedgerRow, RunLedgerTotals, RunStatus } from '@nvx/contracts';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { modelName, relative } from '../../lib/format';
import { Icon } from '../../ui/Icon';
import '../../styles/activity.css';
import { LoadFailed } from '../../ui/LoadFailed';
import { EmptyState, Skeleton } from '../../ui/primitives';
import type { RunsFilters } from './runsApi';
import {
  costWords,
  isLive,
  KIND_OPTIONS,
  kindWords,
  modelsWords,
  money,
  rowLabel,
  STATUS_OPTIONS,
  statusWords,
  tokensWords,
  toneOf,
  totalsLine,
} from './wording';

/** One row's height in px. Fixed so the window can be worked out without measuring each row. */
export const ROW_H = 52;
const OVERSCAN = 6;
const DEFAULT_VIEW_H = 416;

export interface NotebookChoice {
  id: string;
  title: string;
}

export interface RunsViewProps {
  /** loading: nothing yet; error: nothing to show; ready: rows (maybe none). */
  phase: 'loading' | 'error' | 'ready';
  error?: unknown;
  /** Core stopped answering after rows were loaded: they stay, marked. */
  away?: boolean;
  rows: readonly RunLedgerRow[];
  totals?: RunLedgerTotals | undefined;
  days?: readonly RunLedgerDay[] | undefined;
  hasOlder: boolean;
  keptDays: number;
  filters: RunsFilters;
  onFilters: (next: RunsFilters) => void;
  notebooks: readonly NotebookChoice[];
  models: readonly string[];
  presenting: boolean;
  more: boolean;
  loadingMore: boolean;
  onMore: () => void;
  onOpen: (row: RunLedgerRow) => void;
  onRetry: () => void;
  now: number;
  /** Height of the scroll box, when the container knows better than the default. */
  viewHeight?: number;
}

const nameOf = (id: string) => modelName(id);

function notebookName(
  id: string | null,
  notebooks: readonly NotebookChoice[],
  presenting: boolean,
): string | null {
  if (!id) return null;
  if (presenting) return 'A notebook';
  return notebooks.find((n) => n.id === id)?.title ?? 'A notebook';
}

/** The slice of rows to draw for a scroll position. */
export function windowOf(total: number, scrollTop: number, viewH: number): { from: number; to: number } {
  const from = Math.max(0, Math.floor(scrollTop / ROW_H) - OVERSCAN);
  const to = Math.min(total, Math.ceil((scrollTop + viewH) / ROW_H) + OVERSCAN);
  return { from, to };
}

function Row({
  row,
  index,
  total,
  top,
  notebooks,
  presenting,
  now,
  onOpen,
  tabbable,
  onFocusRow,
}: {
  row: RunLedgerRow;
  index: number;
  total: number;
  top: number;
  /** Roving tab stop: one row is in the Tab order, the arrow keys move between the rest. */
  tabbable: boolean;
  onFocusRow: (i: number) => void;
  notebooks: readonly NotebookChoice[];
  presenting: boolean;
  now: number;
  onOpen: (r: RunLedgerRow) => void;
}) {
  const tone = toneOf(row);
  const cost = costWords(row);
  const model = modelsWords(row.models, nameOf);
  const nb = notebookName(row.notebook_id, notebooks, presenting);
  const when = relative(row.queued_at, now);
  const tokens = tokensWords(row);
  return (
    <ListRow
      className="rl-item"
      style={{ top, height: ROW_H }}
      aria-setsize={total}
      aria-posinset={index + 1}
      data-kind={row.kind}
      data-state={tone}
      lead={
        <span
          className="act__state"
          data-text="badge"
          data-state={tone}
          data-attention={statusWords(row) === 'Needs you' || undefined}
        >
          {isLive(row) ? <span className="act__pulse" aria-hidden="true" /> : null}
          {statusWords(row)}
        </span>
      }
      title={model ? `${kindWords(row.kind)} · ${model}` : kindWords(row.kind)}
      meta={[nb, tokens, row.children ? `${row.children} ${row.children === 1 ? 'answer' : 'answers'}` : null]
        .filter(Boolean)
        .join(' · ')}
      trail={
        <span className="rl-row__side">
          <span className="rl-row__cost" data-num title={cost.title} data-mark={cost.mark ?? undefined}>
            {cost.text}
            {cost.mark === 'estimated' ? (
              <span className="rl-mark" data-text="badge">
                est.
              </span>
            ) : null}
          </span>
          <span className="act__when">{when}</span>
        </span>
      }
      renderMain={({ className, children, 'data-row-main': rowMain }) => (
        <button
          type="button"
          className={`${className} rl-row`}
          data-row-main={rowMain}
          data-i={index}
          tabIndex={tabbable ? 0 : -1}
          onFocus={() => onFocusRow(index)}
          aria-label={rowLabel(row, { model, when, notebook: nb })}
          onClick={() => onOpen(row)}
        >
          {children}
        </button>
      )}
    />
  );
}

function Filters({
  filters,
  onFilters,
  notebooks,
  models,
  presenting,
}: Pick<RunsViewProps, 'filters' | 'onFilters' | 'notebooks' | 'models' | 'presenting'>) {
  const set = (patch: Partial<RunsFilters>) => onFilters({ ...filters, ...patch });
  const any = Object.values(filters).some(Boolean);
  return (
    <div className="rl-filters" role="group" aria-label="Filter runs">
      <Select
        aria-label="Notebook"
        value={filters.notebook ?? ''}
        onChange={(e) => set({ notebook: e.target.value || undefined })}
      >
        <option value="">All notebooks</option>
        {notebooks.map((n, i) => (
          <option key={n.id} value={n.id}>
            {presenting ? `Notebook ${i + 1}` : n.title}
          </option>
        ))}
      </Select>
      <Select
        aria-label="Model"
        value={filters.model ?? ''}
        onChange={(e) => set({ model: e.target.value || undefined })}
      >
        <option value="">All models</option>
        {models.map((m) => (
          <option key={m} value={m}>
            {nameOf(m)}
          </option>
        ))}
      </Select>
      <Select
        aria-label="Kind"
        value={filters.kind ?? ''}
        onChange={(e) => set({ kind: (e.target.value || undefined) as LedgerKind | undefined })}
      >
        <option value="">All kinds</option>
        {KIND_OPTIONS.map((k) => (
          <option key={k.value} value={k.value}>
            {k.label}
          </option>
        ))}
      </Select>
      <Select
        aria-label="Status"
        value={filters.status ?? ''}
        onChange={(e) => set({ status: (e.target.value || undefined) as RunStatus | undefined })}
      >
        <option value="">Any status</option>
        {STATUS_OPTIONS.map((s) => (
          <option key={s.value} value={s.value}>
            {s.label}
          </option>
        ))}
      </Select>
      {filters.parent ? (
        <Button type="button" size="sm" onClick={() => set({ parent: undefined })}>
          Started by one automation run
          <Icon name="close" size={11} />
        </Button>
      ) : null}
      {any ? (
        <Button type="button" size="sm" onClick={() => onFilters({})}>
          Clear filters
        </Button>
      ) : null}
    </div>
  );
}

const dayWords = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });

function DayRow({
  d,
  notebooks,
  presenting,
}: {
  d: RunLedgerDay;
  notebooks: readonly NotebookChoice[];
  presenting: boolean;
}) {
  const nb = notebookName(d.notebook_id, notebooks, presenting);
  const cost = d.reported_usd + d.estimated_usd;
  return (
    <li className="rl-day">
      <span className="rl-day__date">{dayWords(d.day)}</span>
      <span className="rl-day__what">
        {kindWords(d.kind)}
        {d.model ? ` · ${nameOf(d.model)}` : ''}
        {nb ? ` · ${nb}` : ''}
      </span>
      <span className="rl-day__n" data-num>
        {d.runs} {d.runs === 1 ? 'run' : 'runs'}
      </span>
      <span className="rl-day__cost" data-num>
        {d.plan_usd > 0 && cost === 0
          ? 'Plan'
          : cost > 0
            ? `${money(cost)}${d.estimated_usd > 0 ? ' est.' : ''}`
            : ''}
      </span>
    </li>
  );
}

export function RunsView(p: RunsViewProps) {
  const { rows } = p;
  const boxRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewH, setViewH] = useState(p.viewHeight ?? DEFAULT_VIEW_H);
  const focusAfter = useRef<number | null>(null);
  // The one row in the Tab order. Hundreds of runs are not hundreds of Tab stops: Up, Down, Home and End move.
  const [active, setActive] = useState(0);

  useLayoutEffect(() => {
    const el = boxRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    // Measured only to pick the rows to draw; the box's own height never follows it, so there is no loop.
    const ro = new ResizeObserver(() => setViewH(el.clientHeight || p.viewHeight || DEFAULT_VIEW_H));
    ro.observe(el);
    return () => ro.disconnect();
  }, [p.viewHeight]);

  const { from, to } = useMemo(
    () => windowOf(rows.length, scrollTop, viewH),
    [rows.length, scrollTop, viewH],
  );
  const tabIndex = active >= from && active < to ? active : from;

  // Near the end of what is loaded: ask for the next page.
  const { more, loadingMore, onMore } = p;
  useEffect(() => {
    if (more && !loadingMore && to >= rows.length - 2) onMore();
  }, [more, loadingMore, onMore, to, rows.length]);

  // Keyboard: Up, Down, Home, End move between rows even when the target is outside the window.
  const focusRow = useCallback((i: number) => {
    const el = boxRef.current;
    if (!el) return;
    const top = i * ROW_H;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (top + ROW_H > el.scrollTop + el.clientHeight) el.scrollTop = top + ROW_H - el.clientHeight;
    setScrollTop(el.scrollTop);
    focusAfter.current = i;
    el.querySelector<HTMLButtonElement>(`[data-i="${i}"]`)?.focus();
  }, []);
  useEffect(() => {
    const i = focusAfter.current;
    if (i === null) return;
    focusAfter.current = null;
    boxRef.current?.querySelector<HTMLButtonElement>(`[data-i="${i}"]`)?.focus();
  });
  const onKey = (e: React.KeyboardEvent) => {
    const cur = Number((document.activeElement as HTMLElement | null)?.dataset.i ?? Number.NaN);
    if (Number.isNaN(cur)) return;
    const last = rows.length - 1;
    const next =
      e.key === 'ArrowDown'
        ? Math.min(last, cur + 1)
        : e.key === 'ArrowUp'
          ? Math.max(0, cur - 1)
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? last
              : null;
    if (next === null) return;
    e.preventDefault();
    focusRow(next);
  };

  const filtered = Object.values(p.filters).some(Boolean);
  const line = p.totals ? totalsLine(p.totals) : '';

  if (p.phase === 'error')
    return (
      <div className="rl" data-phase="error">
        <LoadFailed error={p.error} what="Runs" onRetry={p.onRetry} />
      </div>
    );

  return (
    <div className="rl" data-phase={p.phase}>
      <Filters
        filters={p.filters}
        onFilters={p.onFilters}
        notebooks={p.notebooks}
        models={p.models}
        presenting={p.presenting}
      />
      {p.away ? (
        <p className="load-stale" role="status">
          <Icon name="alert" size={13} />
          <span>NVX Ancile is not answering. These runs were loaded earlier.</span>
          <Button type="button" size="sm" onClick={p.onRetry}>
            Try again
          </Button>
        </p>
      ) : null}
      {p.phase === 'loading' ? (
        <Skeleton lines={6} label="Loading runs" />
      ) : rows.length === 0 && !p.days?.length ? (
        filtered ? (
          <EmptyState
            icon="search"
            title="No runs match"
            body="Nothing in the ledger fits these filters."
            action={{ label: 'Clear filters', onClick: () => p.onFilters({}) }}
          />
        ) : (
          <EmptyState
            icon="tree"
            title="No runs yet"
            body="Send a message or start an automation, and every run is listed here with what it cost."
          />
        )
      ) : (
        <>
          <p className="rl-totals" data-num aria-live="polite">
            {line}
          </p>
          {rows.length ? (
            // biome-ignore lint/a11y/noStaticElementInteractions: arrow keys move between the row buttons inside, which are the controls; this box only listens for them (as in the fleet board)
            <div
              className="rl-box"
              ref={boxRef}
              onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
              onKeyDown={onKey}
              style={{ height: Math.min(p.viewHeight ?? DEFAULT_VIEW_H, rows.length * ROW_H + 2) }}
            >
              <ul className="rl-list" style={{ height: rows.length * ROW_H }} aria-label="Runs">
                {rows.slice(from, to).map((r, k) => (
                  <Row
                    key={r.run_id}
                    row={r}
                    index={from + k}
                    total={rows.length}
                    top={(from + k) * ROW_H}
                    notebooks={p.notebooks}
                    presenting={p.presenting}
                    now={p.now}
                    onOpen={p.onOpen}
                    tabbable={from + k === tabIndex}
                    onFocusRow={setActive}
                  />
                ))}
              </ul>
            </div>
          ) : (
            <p className="rl-note mute">No runs in the last {p.keptDays} days match.</p>
          )}
          {p.loadingMore ? <p className="rl-note mute">Loading more runs</p> : null}
          {p.hasOlder ? (
            <section className="rl-older" aria-label="Older runs">
              <p className="rl-note mute">Older runs are kept as daily totals</p>
              {p.days?.length ? (
                <ul className="rl-days">
                  {p.days.map((d) => (
                    <DayRow
                      key={`${d.day}|${d.kind}|${d.model}|${d.notebook_id ?? ''}`}
                      d={d}
                      notebooks={p.notebooks}
                      presenting={p.presenting}
                    />
                  ))}
                </ul>
              ) : null}
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}
