/**
 * ------------------------------------------------------------------
 *  Title    |  The agents board
 *  Ref      |  roadmap AB1 · packages/contracts/src/fleet.ts · spec AB1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One tile that lists what the agents are doing across
 *           |  every notebook in four columns: Needs you, Working, Ended
 *           |  and Idle. Search and four filters narrow it. A click
 *           |  opens the run; what needs you can be answered where it
 *           |  is. Ended is yours alone (Dismiss, with Undo).
 *  How      |  `BoardView` is pure (props only) so the gallery draws
 *           |  each state. Working, Ended and Idle are windowed: a fixed
 *           |  row height, a scroll box, and only the rows in view (plus
 *           |  a few) are in the page, so hundreds of runs stay light.
 *           |  Needs you is not windowed (its cards hold answers), but
 *           |  Core keeps it short. Runs from one request are folded
 *           |  into one row that opens to each. Wide, the four columns
 *           |  sit side by side; narrow, they become tabs. Nothing
 *           |  polls: `useBoard` asks again when a run moves or an
 *           |  approval is asked or answered (lib/events.ts), and not at
 *           |  all while the tile is not on screen.
 *  Note     |  Presentation mode names no notebook. Reduced motion draws
 *           |  the working ring still (fleet.css).
 * ------------------------------------------------------------------
 */

import { Button, SearchField, Select } from '@nvx/aperture';
import type { FleetBoard, FleetCard, FleetColumn, FleetColumnId, FleetItem } from '@nvx/contracts';
import { useNavigate } from '@tanstack/react-router';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { notify } from '../state/notify';
import { usePrefs } from '../state/prefs';
import { LoadFailed } from '../ui/LoadFailed';
import { Skeleton } from '../ui/primitives';
import '../styles/fleet.css';
import { type BoardFilters, dismissRuns, MOST, PAGE, refreshBoard, restoreRuns, useBoard } from './api';
import { BurstRow, canOpen, NeedsYouCard, ROW_H, RunRow } from './Card';
import { COLUMN_WORDS, EMPTY_WORDS, itemKey } from './words';

const OVERSCAN = 6;
const DEFAULT_VIEW_H = 420;

/** The slice of rows to draw for a scroll position. */
export function windowOf(total: number, scrollTop: number, viewH: number): { from: number; to: number } {
  const from = Math.max(0, Math.floor(scrollTop / ROW_H) - OVERSCAN);
  const to = Math.min(total, Math.ceil((scrollTop + viewH) / ROW_H) + OVERSCAN);
  return { from, to };
}

const ORDER: FleetColumnId[] = ['needs_you', 'working', 'done', 'idle'];

export interface BoardViewProps {
  /** loading: nothing yet; error: nothing to show; ready: columns (maybe all empty). */
  phase: 'loading' | 'error' | 'ready';
  error?: unknown;
  /** Core stopped answering after the board was loaded: it stays, marked. */
  away?: boolean;
  board?: FleetBoard | undefined;
  filters: BoardFilters;
  onFilters: (next: BoardFilters) => void;
  presenting: boolean;
  now: number;
  /** The shown count per column asks for more up to this many. */
  canMore: boolean;
  onMore: () => void;
  onOpen: (c: FleetCard) => void;
  onDismiss: (cards: FleetCard[]) => void;
  onRetry: () => void;
  /** Height of a column's scroll box, when the container knows better than the default. */
  viewHeight?: number;
}

const cardsIn = (items: readonly FleetItem[]): FleetCard[] =>
  items.flatMap((i) => (i.type === 'run' ? [i.card] : i.cards));

function WindowedList({
  col,
  now,
  presenting,
  onOpen,
  onDismiss,
  viewHeight,
}: {
  col: FleetColumn;
  now: number;
  presenting: boolean;
  onOpen: (c: FleetCard) => void;
  onDismiss: (cards: FleetCard[]) => void;
  viewHeight: number;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(0);
  const [h, setH] = useState(viewHeight);
  const [stop, setStop] = useState(0);
  useLayoutEffect(() => {
    const el = box.current;
    if (el && el.clientHeight > 0) setH(el.clientHeight);
  }, []);
  const { from, to } = windowOf(col.items.length, top, h);
  const onKey = useCallback(
    (e: React.KeyboardEvent) => {
      const keys: Record<string, (i: number) => number> = {
        ArrowDown: (i) => Math.min(col.items.length - 1, i + 1),
        ArrowUp: (i) => Math.max(0, i - 1),
        Home: () => 0,
        End: () => col.items.length - 1,
      };
      const move = keys[e.key];
      if (!move) return;
      e.preventDefault();
      const next = move(stop);
      setStop(next);
      const el = box.current;
      if (el) {
        if (next * ROW_H < el.scrollTop) el.scrollTop = next * ROW_H;
        else if ((next + 1) * ROW_H > el.scrollTop + el.clientHeight)
          el.scrollTop = (next + 1) * ROW_H - el.clientHeight;
      }
      requestAnimationFrame(() =>
        box.current?.querySelector<HTMLButtonElement>(`[data-i="${next}"]`)?.focus(),
      );
    },
    [col.items.length, stop],
  );
  useEffect(() => {
    if (stop >= col.items.length) setStop(Math.max(0, col.items.length - 1));
  }, [col.items.length, stop]);
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: arrow keys move between the row buttons inside, as in the runs list
    <div
      className="fl-scroll"
      ref={box}
      style={{ maxHeight: viewHeight }}
      onScroll={(e) => setTop((e.currentTarget as HTMLDivElement).scrollTop)}
      onKeyDown={onKey}
      data-windowed=""
    >
      <ul className="fl-list" style={{ height: col.items.length * ROW_H }} aria-label={COLUMN_WORDS[col.id]}>
        {col.items.slice(from, to).map((item, k) => {
          const i = from + k;
          const style = { top: i * ROW_H, height: ROW_H };
          return item.type === 'run' ? (
            <RunRow
              key={item.card.run_id}
              card={item.card}
              now={now}
              presenting={presenting}
              onOpen={onOpen}
              {...(col.id === 'done' ? { onDismiss: (c: FleetCard) => onDismiss([c]) } : {})}
              style={style}
              index={i}
              total={col.items.length}
              tabbable={i === stop}
              onFocusRow={setStop}
            />
          ) : (
            <BurstRow
              key={itemKey(item)}
              burst={item}
              now={now}
              presenting={presenting}
              onOpen={onOpen}
              {...(col.id === 'done' ? { onDismiss: (c: FleetCard) => onDismiss([c]) } : {})}
              style={style}
            />
          );
        })}
      </ul>
    </div>
  );
}

function Column({
  col,
  active,
  p,
}: {
  col: FleetColumn;
  active: boolean;
  p: Pick<BoardViewProps, 'now' | 'presenting' | 'onOpen' | 'onDismiss' | 'viewHeight'>;
}) {
  const doneCards = col.id === 'done' ? cardsIn(col.items) : [];
  return (
    <section
      className="fl-col"
      data-col={col.id}
      data-active={active || undefined}
      id={`fl-col-${col.id}`}
      role="tabpanel"
      aria-labelledby={`fl-tab-${col.id}`}
    >
      <header className="fl-col__head">
        <h3 className="fl-col__title">
          {COLUMN_WORDS[col.id]} <span data-num>{col.total}</span>
        </h3>
        {col.id === 'done' && doneCards.length ? (
          <Button type="button" variant="link" size="sm" onClick={() => p.onDismiss(doneCards)}>
            Clear ended
          </Button>
        ) : null}
      </header>
      {col.items.length === 0 ? (
        <p className="fl-col__empty">{EMPTY_WORDS[col.id]}</p>
      ) : col.id === 'needs_you' ? (
        <ul className="fl-needs" aria-label="Needs you">
          {cardsIn(col.items).map((c) => (
            <NeedsYouCard key={c.run_id} card={c} now={p.now} presenting={p.presenting} onOpen={p.onOpen} />
          ))}
        </ul>
      ) : (
        <WindowedList
          col={col}
          now={p.now}
          presenting={p.presenting}
          onOpen={p.onOpen}
          onDismiss={p.onDismiss}
          viewHeight={p.viewHeight ?? DEFAULT_VIEW_H}
        />
      )}
    </section>
  );
}

function Toolbar({
  filters,
  onFilters,
  board,
  presenting,
}: Pick<BoardViewProps, 'filters' | 'onFilters' | 'board' | 'presenting'>) {
  const [text, setText] = useState(filters.q ?? '');
  const set = (patch: BoardFilters) => onFilters({ ...filters, ...patch });
  // Words are sent a moment after typing stops; the other filters at once.
  useEffect(() => {
    if ((filters.q ?? '') === text.trim()) return;
    const t = setTimeout(() => onFilters({ ...filters, q: text.trim() || undefined }), 250);
    return () => clearTimeout(t);
  }, [text, filters, onFilters]);
  const f = board?.facets;
  const any = Object.values(filters).some(Boolean);
  return (
    <div className="fl-bar" role="search">
      <SearchField
        className="fl-bar__search"
        placeholder="Search runs"
        aria-label="Search runs"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onClear={() => setText('')}
      />
      <div className="fl-bar__filters" role="group" aria-label="Filter runs">
        {f && f.notebooks.length > 1 && !presenting ? (
          <Select
            aria-label="Notebook"
            value={filters.notebook ?? ''}
            onChange={(e) => set({ notebook: e.target.value || undefined })}
          >
            <option value="">Every notebook</option>
            {f.notebooks.map((n) => (
              <option key={n.id} value={n.id}>
                {n.name}
              </option>
            ))}
          </Select>
        ) : null}
        {f && f.engines.length > 1 ? (
          <Select
            aria-label="Engine"
            value={filters.engine ?? ''}
            onChange={(e) => set({ engine: e.target.value || undefined })}
          >
            <option value="">Every engine</option>
            {f.engines.map((n) => (
              <option key={n.id} value={n.id}>
                {n.name}
              </option>
            ))}
          </Select>
        ) : null}
        {f && f.models.length > 1 ? (
          <Select
            aria-label="Model"
            value={filters.model ?? ''}
            onChange={(e) => set({ model: e.target.value || undefined })}
          >
            <option value="">Every model</option>
            {f.models.map((n) => (
              <option key={n.id} value={n.id}>
                {n.name}
              </option>
            ))}
          </Select>
        ) : null}
        {f && f.kinds.length > 1 ? (
          <Select
            aria-label="Kind"
            value={filters.kind ?? ''}
            onChange={(e) => set({ kind: (e.target.value || undefined) as BoardFilters['kind'] })}
          >
            <option value="">Every kind</option>
            {f.kinds.map((n) => (
              <option key={n.id} value={n.id}>
                {n.name}
              </option>
            ))}
          </Select>
        ) : null}
        {any ? (
          <Button
            type="button"
            variant="link"
            size="sm"
            onClick={() => {
              setText('');
              onFilters({});
            }}
          >
            Clear filters
          </Button>
        ) : null}
      </div>
    </div>
  );
}

export function BoardView(p: BoardViewProps) {
  const board = p.board;
  const [picked, setPicked] = useState<FleetColumnId | null>(null);
  const counts = useMemo(
    () =>
      Object.fromEntries((board?.columns ?? []).map((c) => [c.id, c.total])) as Record<FleetColumnId, number>,
    [board],
  );
  // Narrow: the one column shown. By default the first that has something, Needs you first.
  const active = picked ?? ORDER.find((id) => (counts[id] ?? 0) > 0) ?? 'needs_you';

  return (
    <div className="fl" data-phase={p.phase} data-away={p.away || undefined}>
      <Toolbar filters={p.filters} onFilters={p.onFilters} board={board} presenting={p.presenting} />
      {p.away ? (
        <p className="fl__away" role="status">
          NVX Ancile is not answering. This is how the board looked when it last did.
        </p>
      ) : null}
      {p.phase === 'error' && !board ? (
        <LoadFailed error={p.error} what="The agents board" onRetry={p.onRetry} />
      ) : p.phase === 'loading' && !board ? (
        <div className="fl__loading" aria-busy="true" role="status" aria-label="Reading the agents board">
          <Skeleton />
          <Skeleton />
          <Skeleton />
        </div>
      ) : board ? (
        <>
          <div className="fl-tabs" role="tablist" aria-label="Agents board columns">
            {ORDER.map((id) => (
              <button
                key={id}
                type="button"
                role="tab"
                id={`fl-tab-${id}`}
                aria-controls={`fl-col-${id}`}
                aria-selected={active === id}
                className="fl-tabs__tab"
                data-col={id}
                onClick={() => setPicked(id)}
              >
                {COLUMN_WORDS[id]} <span data-num>{counts[id] ?? 0}</span>
              </button>
            ))}
          </div>
          <div className="fl-cols">
            {ORDER.map((id) => {
              const col = board.columns.find((c) => c.id === id);
              return col ? (
                <Column
                  key={id}
                  col={col}
                  active={active === id}
                  p={{
                    now: p.now,
                    presenting: p.presenting,
                    onOpen: p.onOpen,
                    onDismiss: p.onDismiss,
                    ...(p.viewHeight !== undefined ? { viewHeight: p.viewHeight } : {}),
                  }}
                />
              ) : null;
            })}
          </div>
          {board.columns.some((c) => c.more) || board.capped ? (
            <footer className="fl__foot">
              {board.capped ? (
                <p className="fl__note">There are more runs than this shows. The newest are here.</p>
              ) : null}
              {board.columns.some((c) => c.more) && p.canMore ? (
                <Button type="button" variant="link" size="sm" onClick={p.onMore}>
                  Show more
                </Button>
              ) : null}
            </footer>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

/** The board as a tile: reads it, opens a run in its thread, dismisses Done for you and offers Undo. */
export function AgentsBoard() {
  const navigate = useNavigate();
  const presenting = usePrefs((s) => s.prefs.layout.presentation);
  const [filters, setFilters] = useState<BoardFilters>({});
  const [limit, setLimit] = useState(PAGE);
  const q = useBoard(filters, limit);
  const [now, setNow] = useState(() => Date.now());
  // The words ("3 min ago") are as of the last read; a new read refreshes them. No timer.
  // biome-ignore lint/correctness/useExhaustiveDependencies: dataUpdatedAt is the signal
  useEffect(() => setNow(Date.now()), [q.dataUpdatedAt]);

  const onOpen = useCallback(
    (c: FleetCard) => {
      if (!canOpen(c) || !c.thread_id) return;
      void navigate({ to: '/t/$threadId', params: { threadId: c.thread_id } });
    },
    [navigate],
  );
  const onDismiss = useCallback(async (cards: FleetCard[]) => {
    const ids = cards.map((c) => c.run_id);
    try {
      const out = await dismissRuns(ids);
      void refreshBoard();
      if (out.dismissed.length)
        notify({
          level: 'info',
          title: out.dismissed.length === 1 ? 'Dismissed' : `Dismissed ${out.dismissed.length}`,
          body: 'Only you stop seeing it.',
          undo: () => void restoreRuns(out.dismissed).then(() => refreshBoard()),
          ttlMs: 10_000,
        });
    } catch {
      notify({
        level: 'error',
        title: 'That did not go through',
        body: 'Check that NVX Ancile is running, then try again.',
      });
    }
  }, []);

  return (
    <BoardView
      phase={q.isError && !q.data ? 'error' : q.data ? 'ready' : 'loading'}
      error={q.error}
      away={q.isError && !!q.data}
      board={q.data}
      filters={filters}
      onFilters={(f) => {
        setFilters(f);
        setLimit(PAGE);
      }}
      presenting={presenting}
      now={now}
      canMore={limit < MOST}
      onMore={() => setLimit((n) => Math.min(MOST, n + PAGE))}
      onOpen={onOpen}
      onDismiss={(c) => void onDismiss(c)}
      onRetry={() => void q.refetch()}
    />
  );
}
