/**
 * ------------------------------------------------------------------
 *  Title    |  Rail
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Everything you have, in the order you reach for it:
 *           |  what needs you, pinned, then Claude Code and lab threads
 *           |  by status (Failed, Working, Ready to review, Done), then
 *           |  notebooks and chat threads by when you last worked in
 *           |  them. Filter as you type, rename in place, pin,
 *           |  archive, move or delete from a right-click. The Display
 *           |  menu chooses the grouping and what a row's one quiet
 *           |  line says (railStatus.ts, RailDisplay.tsx).
 *  How      |  One flat cursor across the visible rows so j/k never
 *           |  sticks at a heading, live only while focus is in the
 *           |  rail (Enter elsewhere is not "open the first thread").
 *           |  The active row's plate slides between rows on a spring.
 *           |  More threads load as the list nears its end.
 *  Note     |  Under 820 px the rail is an overlay: it closes itself
 *           |  once you pick something.
 *           |  Shift+click (or Shift+Enter) on a thread or notebook
 *           |  opens it in a new window (lib/newWindow.ts); while
 *           |  Shift is held a row shows the window mark. Once threads
 *           |  are selected, Shift+click takes the range instead.
 *           |  Threads can be selected (Ctrl or Shift click; Space,
 *           |  Shift+arrows, Ctrl+A on the keyboard). The selection
 *           |  lives in the rail, not in its rows, so a range runs
 *           |  across rows the window has not drawn. Selected threads
 *           |  drag onto a notebook together, and a bar offers move,
 *           |  archive, export and delete with one Undo. Threads that
 *           |  need you float to the top; answering ones pulse; an
 *           |  unread answer leaves a solid dot until you open it.
 *           |  Pro's saved smart sections draw between Pinned and
 *           |  the status groups (pro/SmartSectionsHost.tsx), and are
 *           |  told what is typed in the filter, so their offer to
 *           |  save it shows only then.
 * ------------------------------------------------------------------
 */

import { Button, buttonClass, IconButton } from '@nvx/aperture';
import { Link, useNavigate, useParams, useRouterState } from '@tanstack/react-router';
import {
  type CSSProperties,
  type DragEvent,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { groupTogether, useNotebookLinks } from '../claudecode/SameRepo';
import { PAGE, useBoard } from '../fleet/api';
import { useBinding } from '../keys/dispatch';
import { useArchivedThreads, useNotebooks, useThreads } from '../lib/data';
import { flashLaunch, openInNewWindow } from '../lib/newWindow';
import { settingsAt } from '../lib/settingsAt';
import { markSeen, moveThreads, setArchived } from '../lib/threads';
import type { ThreadSummary } from '../lib/types';
import { useLightTarget } from '../light/targets';
import { SmartSectionsHost } from '../pro/SmartSectionsHost';
import { SHELL_BREAKS, useWindowBelow } from '../runtime/sizeClass';
import { usePrefs } from '../state/prefs';
import { useUi } from '../state/ui';
import { Icon } from '../ui/Icon';
import { RAIL_ICONS } from '../ui/icons/surfaces';
import { loadError } from '../ui/LoadFailed';
import { lazyChunk } from '../ui/lazyHost';
import { Skeleton, Tip } from '../ui/primitives';
import { NewNotebook } from './NewNotebook';
import { RailDisplay } from './RailDisplay';
import { NotebookRow, type RowKind, ThreadRow } from './RailRows';
import { Section } from './RailSection';
import {
  factsByThread,
  groupByState,
  isEngineThread,
  RAIL_STATE_TITLE,
  type RailState,
  rowFacts,
  since,
} from './railStatus';
import {
  attentionOf,
  dragIds,
  EMPTY,
  extendTo,
  nextNeeding,
  prune,
  type RollUp,
  rollUp,
  type Selection,
  selectAll,
  selectionSaid,
  toggle as toggleSel,
  topOf,
} from './selection';
import { WindowedList } from './WindowedList';

export { AttentionMark, NotebookRow } from './RailRows';

// Loaded when first needed: the empty shell draws neither.
const BulkBar = lazyChunk(() => import('./BulkBar'), 'BulkBar');

/** What a dragged thread carries: the ids of every thread moving with it. */
export const DRAG_TYPE = 'application/x-ancile-threads';

/** A read that failed, sized for the rail: its own words and Try again, never "Nothing here yet". */
function RailFailed({ error, what, onRetry }: { error: unknown; what: string; onRetry: () => unknown }) {
  const e = loadError(error, what).error;
  return (
    <div className="rail__empty" role="alert">
      <p>{e.title}</p>
      <p>{e.hint}</p>
      <Button type="button" variant="link" onClick={() => void onRetry()}>
        Try again
      </Button>
    </div>
  );
}

type Row = { kind: RowKind; id: string };

/** More rows than this in the rail and its long lists are windowed (ROADMAP P7). */
export const RAIL_WINDOW_AT = 300;
/** ...each list that has at least this many rows. */
export const WINDOW_LIST_MIN = 60;
/** Done is every engine thread that is over: it shows the newest of them and opens on a press (CC1). */
export const DONE_SHOWN = 8;
const threadId = (t: ThreadSummary) => t.id;

const DAY = 86_400_000;
function bucket(iso: string, now: number): string {
  const d = new Date(iso);
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  const t = d.getTime();
  if (t >= start.getTime()) return 'Today';
  if (t >= start.getTime() - DAY) return 'Yesterday';
  if (t >= start.getTime() - 6 * DAY) return 'Previous 7 days';
  if (t >= start.getTime() - 29 * DAY) return 'Previous 30 days';
  return d.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
}

/** Threads with an unsent draft, read once per render of the list. */
function useDraftIds(threads: ThreadSummary[] | undefined): Set<string> {
  // biome-ignore lint/correctness/useExhaustiveDependencies: re-read storage whenever the list changes
  return useMemo(() => {
    const ids = new Set<string>();
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k?.startsWith('nvx.ancile.draft:') && localStorage.getItem(k)) ids.add(k.split(':')[1] ?? '');
      }
    } catch {
      /* storage blocked */
    }
    return ids;
  }, [threads]);
}

/**
 * The places that are not a notebook or a thread: one row each, lit while
 * you are on them, with the shortcut in the tooltip.
 */
export const RAIL_PLACES = [
  { id: 'flows', label: 'Flows', icon: RAIL_ICONS.flows, binding: 'go.flows' },
  { id: 'automations', label: 'Automations', icon: RAIL_ICONS.automations, binding: 'go.automations' },
] as const;

/** The rows of Settings → Extensions and automations that are the Automations place (#automations and its neighbours). */
const AUTOMATIONS_HASH = /^#?(automations|yourJobs|flowLab)$/i;

export function railPlaceActive(
  id: (typeof RAIL_PLACES)[number]['id'],
  pathname: string,
  hash = '',
): boolean {
  if (id === 'flows')
    return pathname === '/flows' || pathname.startsWith('/flows/') || pathname.endsWith('/flow');
  return pathname === '/settings/extensions' && AUTOMATIONS_HASH.test(hash);
}

export function RailPlaces({ pathname, hash = '' }: { pathname: string; hash?: string }) {
  return (
    <ul className="rail__places" aria-label="Places">
      {RAIL_PLACES.map((p) => {
        const active = railPlaceActive(p.id, pathname, hash);
        return (
          <li key={p.id}>
            <Tip label={p.label} binding={p.binding} side="right">
              {p.id === 'flows' ? (
                <Link
                  to="/flows"
                  className="rail__item rail__place"
                  data-active={active || undefined}
                  aria-current={active ? 'page' : undefined}
                >
                  <Icon name={p.icon} size={14} />
                  <span className="rail__label">{p.label}</span>
                </Link>
              ) : (
                <Link
                  {...settingsAt('extensions', 'automations')}
                  className="rail__item rail__place"
                  data-active={active || undefined}
                  aria-current={active ? 'page' : undefined}
                >
                  <Icon name={p.icon} size={14} />
                  <span className="rail__label">{p.label}</span>
                </Link>
              )}
            </Tip>
          </li>
        );
      })}
    </ul>
  );
}

export function Rail() {
  const barRef = useLightTarget('bar');
  const open = useUi((s) => s.railOpen);
  const toggle = useUi((s) => s.toggleRail);
  const width = usePrefs((s) => s.prefs.layout.railWidth);
  const setPref = usePrefs((s) => s.set);
  const narrow = useWindowBelow(SHELL_BREAKS.railOverlay);
  const notebooks = useNotebooks();
  const links = useNotebookLinks(!useUi((s) => s.demo));
  const threads = useThreads();
  const [showArchive, setShowArchive] = useState(false);
  const archived = useArchivedThreads(showArchive);
  const params = useParams({ strict: false });
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const hash = useRouterState({ select: (s) => s.location.hash });
  const navigate = useNavigate();
  const [cursor, setCursor] = useState(0);
  const [focused, setFocused] = useState(false);
  const [filter, setFilter] = useState('');
  const [renaming, setRenaming] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [sel, setSel] = useState<Selection>(EMPTY);
  const [dropOn, setDropOn] = useState<string | null>(null);
  const [said, setSaid] = useState('');
  const listRef = useRef<HTMLDivElement>(null);
  const filterRef = useRef<HTMLInputElement>(null);
  const sentinel = useRef<HTMLDivElement>(null);
  const drafts = useDraftIds(threads.data);
  const demo = useUi((s) => s.demo);
  const grouping = usePrefs((s) => s.prefs.layout.railGroup);
  const meta = usePrefs((s) => s.prefs.layout.railMeta);
  const [allDone, setAllDone] = useState(false);
  const openId = params.threadId;

  // CC1: the agents board's ledger, read for the states of engine threads. Asked for only while some thread
  // could be grouped by status; a board nobody is looking at has no observer, so a chat-only sidebar asks nothing.
  const anyEngine = useMemo(() => (threads.data ?? []).some((t) => t.engine), [threads.data]);
  const wantBoard = !demo && grouping !== 'notebook' && (grouping === 'status' || anyEngine);
  const board = useBoard({}, PAGE, wantBoard);
  const facts = useMemo(() => factsByThread(wantBoard ? board.data : undefined), [wantBoard, board.data]);

  // On a phone the rail is an overlay: picking something closes it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs on navigation only
  useEffect(() => {
    if (narrow && useUi.getState().railOpen) useUi.getState().toggleRail();
  }, [pathname]);

  const q = filter.trim().toLowerCase();
  const match = (title: string) => !q || title.toLowerCase().includes(q);

  // biome-ignore lint/correctness/useExhaustiveDependencies: match() is derived from q
  const groups = useMemo(() => {
    const nbs = (notebooks.data ?? []).filter((n) => !n.archived);
    const ts = (threads.data ?? []).filter((t) => match(t.title));
    // A thread's group: by status when the grouping says so (every thread, or the engine ones), else by notebook and date.
    const byStatus = (t: ThreadSummary) =>
      grouping === 'status' || (grouping === 'auto' && isEngineThread(t, facts.get(t.id)));
    const sorted = groupByState(ts.filter(byStatus), facts, openId);
    // Something that waits on you floats to the top and appears only there, whichever way the rest is grouped.
    const plainNeeds = ts.filter((t) => !byStatus(t) && attentionOf(t) === 'needs_you');
    const needsYou = [...plainNeeds, ...sorted.groups.needs_you].sort(
      (a, b) =>
        Date.parse(sorted.at.get(b.id) ?? b.updatedAt) - Date.parse(sorted.at.get(a.id) ?? a.updatedAt),
    );
    const isNeeds = new Set(needsYou.map((t) => t.id));
    const calm = ts.filter((t) => !isNeeds.has(t.id));
    const pinned = calm.filter((t) => t.pinned);
    const unpinned = (list: ThreadSummary[]) => list.filter((t) => !t.pinned);
    const status: Record<Exclude<RailState, 'needs_you'>, ThreadSummary[]> = {
      failed: unpinned(sorted.groups.failed),
      working: unpinned(sorted.groups.working),
      review: unpinned(sorted.groups.review),
      done: unpinned(sorted.groups.done),
    };
    const plain = calm.filter((t) => !byStatus(t));
    const rest = plain.filter((t) => !t.pinned && !t.notebookId);
    const now = Date.now();
    const byDate: { label: string; items: ThreadSummary[] }[] = [];
    for (const t of rest) {
      const label = bucket(t.updatedAt, now);
      const last = byDate[byDate.length - 1];
      if (last?.label === label) last.items.push(t);
      else byDate.push({ label, items: [t] });
    }
    return {
      needsYou,
      pinned,
      status,
      at: sorted.at,
      // Notebooks of one repository the person chose to show together stay side by side.
      notebooks: groupTogether(
        nbs
          .filter((n) => match(n.title) || ts.some((t) => t.notebookId === n.id))
          .sort((a, b) => Number(!!b.pinned) - Number(!!a.pinned)),
        links.data?.groups ?? [],
      ).items.map((n) => ({ ...n, threads: plain.filter((t) => t.notebookId === n.id && !t.pinned) })),
      byDate,
    };
  }, [notebooks.data, threads.data, q, links.data, grouping, facts, openId]);
  const joined = useMemo(
    () => groupTogether(groups.notebooks, links.data?.groups ?? []).joined,
    [groups.notebooks, links.data],
  );
  const doneShown = allDone ? groups.status.done : groups.status.done.slice(0, DONE_SHOWN);

  const rows: Row[] = useMemo(() => {
    const thread = (t: ThreadSummary) => ({ kind: 'thread' as const, id: t.id });
    return [
      ...groups.needsYou.map(thread),
      ...groups.pinned.map(thread),
      ...groups.status.failed.map(thread),
      ...groups.status.working.map(thread),
      ...groups.status.review.map(thread),
      ...doneShown.map(thread),
      ...groups.notebooks.flatMap((n) => [{ kind: 'notebook' as const, id: n.id }, ...n.threads.map(thread)]),
      ...groups.byDate.flatMap((g) => g.items.map(thread)),
    ];
  }, [groups, doneShown]);

  // Every selectable thread in the rail's order, drawn or not: a Shift range runs along this. The Done
  // group's older threads are in it too, so Ctrl+A takes them whether or not "Show all" was pressed.
  const order = useMemo(() => {
    const ids = (list: ThreadSummary[]) => list.map((t) => t.id);
    return [
      ...ids(groups.needsYou),
      ...ids(groups.pinned),
      ...ids(groups.status.failed),
      ...ids(groups.status.working),
      ...ids(groups.status.review),
      ...ids(groups.status.done),
      ...groups.notebooks.flatMap((n) => ids(n.threads)),
      ...groups.byDate.flatMap((g) => ids(g.items)),
    ];
  }, [groups]);
  const selectedIds = useMemo(() => order.filter((id) => sel.ids.has(id)), [order, sel]);
  // Read when a menu opens, so choosing threads does not redraw every row.
  const selectedRef = useRef<readonly string[]>(selectedIds);
  selectedRef.current = selectedIds;
  const getSelection = useCallback(() => selectedRef.current, []);
  const allIds = useMemo(() => new Set((threads.data ?? []).map((t) => t.id)), [threads.data]);
  const byId = useMemo(() => new Map((threads.data ?? []).map((t) => [t.id, t] as const)), [threads.data]);
  const rolled = useMemo(() => {
    const m = new Map<string, RollUp>();
    const by = new Map<string, ThreadSummary[]>();
    for (const t of threads.data ?? [])
      if (t.notebookId) by.set(t.notebookId, [...(by.get(t.notebookId) ?? []), t]);
    for (const [id, list] of by) m.set(id, rollUp(list, openId));
    return m;
  }, [threads.data, openId]);

  // Threads that are gone leave the selection; the count is said once it changes.
  useEffect(() => setSel((s) => prune(s, [...allIds])), [allIds]);
  const lastCount = useRef(0);
  useEffect(() => {
    if (sel.ids.size !== lastCount.current) setSaid(selectionSaid(sel.ids.size));
    lastCount.current = sel.ids.size;
  }, [sel]);

  // Opening a thread reads it: the unread dot goes, here and in Core.
  const openThread = openId ? byId.get(openId) : undefined;
  const openUnread = openThread?.unread === true && !openThread.live;
  useEffect(() => {
    if (openId && openUnread) void markSeen(openId);
  }, [openId, openUnread]);

  // Alt+Down: the next thread that needs you.
  useBinding('rail.nextAttention', () => {
    const next = nextNeeding(
      groups.needsYou.map((t) => t.id),
      openId,
    );
    if (!next) {
      setSaid('No thread needs you.');
      return;
    }
    const at = rows.findIndex((r) => r.kind === 'thread' && r.id === next);
    if (at >= 0) setCursor(at);
    void navigate({ to: '/t/$threadId', params: { threadId: next } });
  });

  const openRow = (row: Row | undefined) => {
    if (!row) return;
    if (row.kind === 'thread') void navigate({ to: '/t/$threadId', params: { threadId: row.id } });
    else void navigate({ to: '/n/$notebookId', params: { notebookId: row.id } });
  };

  const focusList = (index: number) => {
    if (!open) toggle();
    setCursor(index);
    requestAnimationFrame(() => listRef.current?.focus());
  };

  useBinding('rail.toggle', toggle);
  useBinding('list.down', () => setCursor((c) => Math.min(rows.length - 1, c + 1)), open && focused);
  useBinding('list.up', () => setCursor((c) => Math.max(0, c - 1)), open && focused);
  useBinding('list.open', () => openRow(rows[cursor]), open && focused);
  useBinding('go.threads', () =>
    focusList(
      Math.max(
        0,
        rows.findIndex((r) => r.kind === 'thread'),
      ),
    ),
  );
  useBinding('go.notebooks', () =>
    focusList(
      Math.max(
        0,
        rows.findIndex((r) => r.kind === 'notebook'),
      ),
    ),
  );
  useBinding('rail.filter', () => {
    if (!open) toggle();
    requestAnimationFrame(() => filterRef.current?.focus());
  });

  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the cursor moves; the DOM holds the target
  useEffect(() => {
    if (!focused) return;
    const row = listRef.current?.querySelector<HTMLElement>('[data-cursor]');
    row?.scrollIntoView({ block: 'nearest' });
    // Focus follows the cursor, so Enter and screen readers act on the row it is on.
    const at = document.activeElement;
    if (row && at && listRef.current?.contains(at) && at.tagName !== 'INPUT' && !at.closest('[data-cursor]'))
      row.querySelector<HTMLElement>('a')?.focus({ preventScroll: true });
  }, [cursor]);

  // "New notebook" from the palette or a tour.
  useEffect(() => {
    const on = () => {
      if (!useUi.getState().railOpen) useUi.getState().toggleRail();
      setCreating(true);
    };
    window.addEventListener('ancile:new-notebook', on);
    return () => window.removeEventListener('ancile:new-notebook', on);
  }, []);

  // Load the next page as the end of the list comes into view.
  const { more, hasMore } = threads;
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !hasMore) return;
    const io = new IntersectionObserver((e) => e[0]?.isIntersecting && more(), { rootMargin: '240px' });
    io.observe(el);
    return () => io.disconnect();
  }, [hasMore, more]);

  // Tab reaches the cursor's row only; the arrow keys, Home, End, j and k move it (and focus follows).
  const isRoving = (kind: Row['kind'], id: string) => rows[cursor]?.kind === kind && rows[cursor]?.id === id;
  const onFocusRow = useCallback(
    (kind: Row['kind'], id: string) => {
      const at = rows.findIndex((r) => r.kind === kind && r.id === id);
      if (at >= 0) setCursor(at);
    },
    [rows],
  );
  const onListKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const t = e.target as HTMLElement;
    if (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA') return;
    // Selecting: Ctrl+A all, Space one, Shift with an arrow a range, Escape none.
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      setSel(selectAll(order));
      return;
    }
    if (e.key === 'Escape' && sel.ids.size > 0) {
      e.preventDefault();
      setSel(EMPTY);
      return;
    }
    const onThreadLink = t.closest('a[data-thread]');
    if (e.key === ' ' && !e.altKey && !e.ctrlKey && !e.metaKey && onThreadLink) {
      e.preventDefault();
      const id = onThreadLink.getAttribute('data-thread');
      if (id) setSel((s) => (e.shiftKey ? extendTo(s, order, id) : toggleSel(s, id)));
      return;
    }
    if (
      e.shiftKey &&
      !e.altKey &&
      !e.ctrlKey &&
      !e.metaKey &&
      (e.key === 'ArrowDown' || e.key === 'ArrowUp')
    ) {
      const step = e.key === 'ArrowDown' ? 1 : -1;
      let at = cursor + step;
      while (rows[at] && rows[at]?.kind !== 'thread') at += step;
      const row = rows[at];
      if (!row) return;
      e.preventDefault();
      const from = rows[cursor];
      // Start the range on the row you were on, so the first Shift+arrow takes both.
      setSel((s) =>
        extendTo(
          s.ids.size === 0 && from?.kind === 'thread' ? { ids: new Set([from.id]), anchor: from.id } : s,
          order,
          row.id,
        ),
      );
      setCursor(at);
      return;
    }
    // Shift+Enter: the row under the cursor, in a new window (the keyboard's Shift+click).
    if (e.key === 'Enter' && e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
      const row = rows[cursor];
      if (!row) return;
      e.preventDefault();
      const link = listRef.current?.querySelector('[data-cursor] a') ?? null;
      if (openInNewWindow(row.kind === 'thread' ? `/t/${row.id}` : `/n/${row.id}`)) flashLaunch(link);
      return;
    }
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const to =
      e.key === 'ArrowDown'
        ? cursor + 1
        : e.key === 'ArrowUp'
          ? cursor - 1
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? rows.length - 1
              : null;
    if (to === null || rows.length === 0) return;
    e.preventDefault();
    setCursor(Math.max(0, Math.min(rows.length - 1, to)));
  };
  const isCursor = (kind: Row['kind'], id: string) =>
    focused && rows[cursor]?.kind === kind && rows[cursor]?.id === id;
  const nbs = useMemo(() => notebooks.data ?? [], [notebooks.data]);
  // Past a few hundred rows, long lists draw only what is near (WindowedList.tsx), keeping the
  // keyboard cursor's row drawn so j and k still walk through the hidden ones.
  const windowAt = rows.length > RAIL_WINDOW_AT ? WINDOW_LIST_MIN : Number.POSITIVE_INFINITY;
  const cursorThread = focused && rows[cursor]?.kind === 'thread' ? (rows[cursor]?.id ?? null) : null;
  // Notebooks that did not load are not "Start a notebook": a refresh that failed keeps the list.
  const notebooksFailed = notebooks.isError && !notebooks.data;

  const onFilterKey = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      setFilter('');
      e.currentTarget.blur();
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      focusList(0);
    }
    if (e.key === 'Enter') openRow(rows[0]);
  };

  // Shift+click opens a thread or notebook in a new window. Ctrl or Cmd click toggles, Shift click with
  // threads already selected takes the range (across rows the window has not drawn), and a plain
  // click opens the thread and drops the selection.
  const onListClickCapture = (e: MouseEvent<HTMLDivElement>) => {
    const link = (e.target as HTMLElement).closest('a[data-thread], a[data-notebook]');
    const plainShift = e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey;
    const notebookId = link?.getAttribute('data-notebook');
    if (notebookId) {
      if (plainShift) {
        e.preventDefault();
        if (openInNewWindow(`/n/${notebookId}`)) flashLaunch(link);
      }
      return;
    }
    const id = link?.getAttribute('data-thread');
    if (!id) return;
    if (plainShift && sel.ids.size === 0) {
      e.preventDefault();
      if (openInNewWindow(`/t/${id}`)) flashLaunch(link);
    } else if (e.shiftKey) {
      e.preventDefault();
      setSel((s) => extendTo(s, order, id, e.ctrlKey || e.metaKey));
    } else if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      setSel((s) => toggleSel(s, id));
    } else if (sel.ids.size > 0) setSel(EMPTY);
  };

  // Dragging a selected thread takes the whole selection; any other takes just itself.
  const onListDragStart = (e: DragEvent<HTMLDivElement>) => {
    const id = (e.target as HTMLElement).closest('a[data-thread]')?.getAttribute('data-thread');
    if (!id) return;
    const ids = dragIds(sel, id, order);
    e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(ids));
    e.dataTransfer.setData(
      'text/plain',
      ids.length === 1 ? (byId.get(id)?.title ?? '') : `${ids.length} threads`,
    );
    e.dataTransfer.effectAllowed = 'move';
  };
  const dragging = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes(DRAG_TYPE);
  const dropOnNotebook = (e: DragEvent, nb: { id: string; title: string }) => {
    setDropOn(null);
    if (!dragging(e)) return;
    e.preventDefault();
    let ids: string[] = [];
    try {
      const raw = JSON.parse(e.dataTransfer.getData(DRAG_TYPE)) as unknown;
      ids = Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : [];
    } catch {
      ids = [];
    }
    // A thread dropped on the notebook it is already in stays put.
    const moving = ids.filter((id) => byId.get(id)?.notebookId !== nb.id);
    if (moving.length === 0) {
      setSaid(`Already in ${nb.title}.`);
      return;
    }
    void moveThreads(moving, nb.id, nb.title);
  };

  // Drag the edge to resize; double-click it to reset.
  const onResize = (e: ReactPointerEvent<HTMLDivElement>) => {
    const startX = e.clientX;
    const startW = width;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    document.documentElement.dataset.resizing = '';
    const move = (ev: PointerEvent) => {
      const w = Math.round(Math.min(360, Math.max(200, startW + ev.clientX - startX)));
      document.querySelector<HTMLElement>('.shell')?.style.setProperty('--rail-w', `${w}px`);
    };
    const up = (ev: PointerEvent) => {
      el.removeEventListener('pointermove', move);
      delete document.documentElement.dataset.resizing;
      const w = Math.round(Math.min(360, Math.max(200, startW + ev.clientX - startX)));
      setPref('layout', { railWidth: w });
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up, { once: true });
  };

  const rowProps = {
    notebooks: nbs,
    setRenaming,
    onFocusRow,
  };
  const markOf = (t: ThreadSummary) => attentionOf(t, openId);
  const nbTitle = useMemo(() => new Map(nbs.map((n) => [n.id, n.title] as const)), [nbs]);

  /**
   * One thread row, with what it says besides its title (railStatus.ts rowFacts). `away` is a row listed outside
   * its notebook, which then names it; `time` is the time a plain row ends with; `list` is how many rows the list
   * it is in has: a list long enough to be windowed has one row height, so its rows carry no second line.
   */
  const threadRow = (
    t: ThreadSummary,
    o: { icon?: boolean; grouped?: boolean; away?: boolean; time?: boolean; list: number },
  ) => {
    const f = facts.get(t.id);
    const engine = isEngineThread(t, f);
    const entered = groups.at.get(t.id);
    const when = engine || o.grouped ? since(entered ?? t.updatedAt) : o.time ? since(t.updatedAt) : '';
    const say = rowFacts({
      thread: t,
      engine,
      facts: f,
      prefs: meta,
      notebook: o.away && t.notebookId ? (nbTitle.get(t.notebookId) ?? null) : null,
      time: when,
      second: o.list < windowAt,
    });
    return (
      <ThreadRow
        t={t}
        {...rowProps}
        icon={o.icon}
        grouped={o.grouped}
        active={params.threadId === t.id}
        cursor={isCursor('thread', t.id)}
        roving={isRoving('thread', t.id)}
        draft={drafts.has(t.id)}
        renaming={renaming === t.id}
        selected={sel.ids.has(t.id)}
        getSelection={getSelection}
        attention={markOf(t)}
        note={say.note}
        stat={say.stat}
        runId={say.runId}
      />
    );
  };

  /** A list of thread rows, windowed when the sidebar is long. */
  const threadList = (
    items: ThreadSummary[],
    o: { icon?: boolean; grouped?: boolean; away?: boolean; time?: boolean; className?: string },
  ) => (
    <WindowedList
      className={o.className}
      items={items}
      keyOf={threadId}
      scroller={listRef}
      from={windowAt}
      cursorKey={cursorThread}
    >
      {(t) => threadRow(t, { ...o, list: items.length })}
    </WindowedList>
  );

  /** The status groups below Needs you, in their order, each only when it has a thread in it. */
  const statusGroups: { state: Exclude<RailState, 'needs_you'>; items: ThreadSummary[]; total: number }[] = [
    { state: 'failed', items: groups.status.failed, total: groups.status.failed.length },
    { state: 'working', items: groups.status.working, total: groups.status.working.length },
    { state: 'review', items: groups.status.review, total: groups.status.review.length },
    { state: 'done', items: doneShown, total: groups.status.done.length },
  ];

  return (
    <nav
      ref={barRef}
      className="rail"
      data-tour="rail"
      data-open={open}
      aria-label="Notebooks and threads"
      style={{ '--rail-w-pref': `${width}px` } as CSSProperties}
      onFocus={() => setFocused(true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setFocused(false);
      }}
    >
      <div className="rail__head">
        <Tip label="New thread" binding="thread.quick" side="right">
          <Link to="/" className="rail__new">
            <Icon name={RAIL_ICONS.newThread} size={14} />
            <span>New thread</span>
          </Link>
        </Tip>
        <RailDisplay />
        <Tip label="Hide sidebar" binding="rail.toggle" side="right">
          <IconButton type="button" size="md" onClick={toggle} label="Hide sidebar" tip={false}>
            <Icon name={RAIL_ICONS.hide} size={15} />
          </IconButton>
        </Tip>
      </div>

      <RailPlaces pathname={pathname} hash={hash} />

      {/* One field: the glyph is only its mark; the tooltip sits on the input, which names itself. */}
      <label className="rail__filter">
        <Icon name={RAIL_ICONS.filter} size={14} />
        <Tip label="Filter threads and notebooks" binding="rail.filter" side="right">
          <input
            ref={filterRef}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            onKeyDown={onFilterKey}
            placeholder="Filter threads"
            aria-label="Filter notebooks and threads"
          />
        </Tip>
        {filter ? (
          <IconButton type="button" size="sm" onClick={() => setFilter('')} label="Clear filter">
            <Icon name="close" size={12} />
          </IconButton>
        ) : null}
      </label>

      <div
        className="rail__scroll"
        data-scrollable
        ref={listRef}
        tabIndex={-1}
        onKeyDown={onListKey}
        onClickCapture={onListClickCapture}
        onDragStart={onListDragStart}
        role="region"
        aria-label="Notebooks and threads list"
      >
        <p className="sr-only">{`${(threads.data ?? []).length} threads loaded. Arrow keys, Home and End move between them. Space selects a thread, Shift with an arrow selects a range, Control A selects all.`}</p>
        <p className="sr-only" role="status" aria-live="polite">
          {said}
        </p>
        {showArchive ? (
          <Section id="archive" title="Archive">
            <div className="rail__tabs" role="group" aria-label="Archived or Recently deleted">
              <span className="rail__tab" aria-current="true">
                Archived
              </span>
              {/* The list of what was deleted lives in Settings → This computer; this opens it. */}
              <Link {...settingsAt('computer', 'trash')} className="rail__tab">
                Recently deleted
              </Link>
            </div>
            {archived.isPending ? (
              <Skeleton lines={5} label="Loading the archive" />
            ) : archived.isError && !archived.data ? (
              <RailFailed error={archived.error} what="The archive" onRetry={() => archived.refetch()} />
            ) : (archived.data ?? []).length === 0 ? (
              <p className="rail__empty">
                Nothing archived. Archive a thread to tidy it away without deleting it.
              </p>
            ) : (
              <ul className="rail__list">
                {(archived.data ?? []).map((t) => (
                  <li key={t.id} className="rail__row">
                    <Link to="/t/$threadId" params={{ threadId: t.id }} className="rail__item" dir="auto">
                      <Icon name="archive" size={14} />
                      <span className="rail__label">{t.title}</span>
                    </Link>
                    <Tip label="Restore">
                      <IconButton
                        type="button"
                        size="xs"
                        className="rail__more"
                        label={`Restore ${t.title}`}
                        tip={false}
                        onClick={() => void setArchived(t.id, false, t.title)}
                      >
                        <Icon name="undo" size={13} />
                      </IconButton>
                    </Tip>
                  </li>
                ))}
              </ul>
            )}
          </Section>
        ) : notebooks.isPending || threads.isPending ? (
          <Skeleton lines={9} label="Loading notebooks and threads" />
        ) : threads.isError ? (
          <RailFailed error={threads.error} what="Threads" onRetry={() => threads.refetch()} />
        ) : (
          <>
            {groups.needsYou.length > 0 ? (
              <Section
                id="needs"
                title={RAIL_STATE_TITLE.needs_you}
                count={groups.needsYou.length}
                state="needs_you"
              >
                <ul className="rail__list">
                  {groups.needsYou.map((t) => (
                    <li key={t.id}>
                      {threadRow(t, { icon: true, grouped: true, away: true, list: groups.needsYou.length })}
                    </li>
                  ))}
                </ul>
              </Section>
            ) : null}

            {groups.pinned.length > 0 ? (
              <Section id="pinned" title="Pinned" count={groups.pinned.length}>
                <ul className="rail__list">
                  {groups.pinned.map((t) => (
                    <li key={t.id}>{threadRow(t, { icon: true, away: true, list: groups.pinned.length })}</li>
                  ))}
                </ul>
              </Section>
            ) : null}

            {/* TC4: saved smart sections (Pro; the free build shows nothing). They are told what is typed in the
                filter, so their offer to save it as a section shows only once something is. */}
            <SmartSectionsHost
              activeId={params.threadId ?? null}
              notebooks={nbs.map((n) => ({ id: n.id, title: n.title }))}
              filter={filter.trim()}
            />

            {/* CC1: the sidebar as a status board. A group with no thread in it is not drawn. */}
            {statusGroups.map((g) =>
              g.total > 0 ? (
                <Section
                  key={g.state}
                  id={`status-${g.state}`}
                  title={RAIL_STATE_TITLE[g.state]}
                  count={g.total}
                  state={g.state}
                >
                  {threadList(g.items, { icon: true, grouped: true, away: true })}
                  {g.state === 'done' && g.total > g.items.length ? (
                    <Button
                      type="button"
                      variant="link-quiet"
                      className="rail__more-done"
                      onClick={() => setAllDone(true)}
                    >
                      {`Show all ${g.total}`}
                    </Button>
                  ) : null}
                  {g.state === 'done' && allDone && g.total > DONE_SHOWN ? (
                    <Button
                      type="button"
                      variant="link-quiet"
                      className="rail__more-done"
                      onClick={() => setAllDone(false)}
                    >
                      Show fewer
                    </Button>
                  ) : null}
                </Section>
              ) : null,
            )}

            <Section
              id="notebooks"
              title="Notebooks"
              count={groups.notebooks.length > 0 ? groups.notebooks.length : undefined}
              action={
                <Tip label="New notebook">
                  <IconButton
                    type="button"
                    size="sm"
                    label="New notebook"
                    tip={false}
                    data-tour="new-notebook"
                    onClick={() => setCreating(true)}
                  >
                    <Icon name="plus" size={13} />
                  </IconButton>
                </Tip>
              }
            >
              {creating ? <NewNotebook onDone={() => setCreating(false)} /> : null}
              {notebooksFailed ? (
                <RailFailed error={notebooks.error} what="Notebooks" onRetry={() => notebooks.refetch()} />
              ) : groups.notebooks.length === 0 && !creating ? (
                <button type="button" className="rail__ghost" onClick={() => setCreating(true)}>
                  <Icon name="plus" size={13} />
                  Start a notebook for a project's sources
                </button>
              ) : null}
              <ul className="rail__list">
                {groups.notebooks.map((n) => (
                  <li
                    key={n.id}
                    data-drop={dropOn === n.id || undefined}
                    onDragEnter={(e) => dragging(e) && setDropOn(n.id)}
                    onDragOver={(e) => {
                      if (!dragging(e)) return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'move';
                      if (dropOn !== n.id) setDropOn(n.id);
                    }}
                    onDragLeave={(e) => {
                      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropOn(null);
                    }}
                    onDrop={(e) => dropOnNotebook(e, n)}
                  >
                    <NotebookRow
                      n={n}
                      active={params.notebookId === n.id}
                      cursor={isCursor('notebook', n.id)}
                      roving={isRoving('notebook', n.id)}
                      onFocusRow={onFocusRow}
                      joined={joined.has(n.id)}
                      top={topOf(rolled.get(n.id) ?? { needs_you: 0, working: 0, unread: 0 })}
                    />
                    {n.threads.length > 0 ? threadList(n.threads, { className: 'rail__sub' }) : null}
                  </li>
                ))}
              </ul>
            </Section>

            {groups.byDate.map((g) => (
              <Section key={g.label} id={`d-${g.label}`} title={g.label}>
                {threadList(g.items, { time: g.label === 'Today' || g.label === 'Yesterday' })}
              </Section>
            ))}

            {q && rows.length === 0 ? (
              <div className="rail__empty">
                <p>Nothing called “{filter}”.</p>
                <Button
                  type="button"
                  variant="link"
                  onClick={() => useUi.getState().openPalette('all', filter)}
                >
                  Search inside messages
                </Button>
              </div>
            ) : null}
            {!q && (threads.data ?? []).length === 0 && nbs.length === 0 && !notebooksFailed ? (
              <p className="rail__empty">Your threads will gather here. Start one with New thread.</p>
            ) : null}
            <div ref={sentinel} aria-hidden="true" />
            {threads.loadingMore ? <Skeleton lines={3} label="Loading more threads" /> : null}
          </>
        )}
      </div>

      {selectedIds.length > 0 ? (
        <Suspense fallback={null}>
          <BulkBar ids={selectedIds} notebooks={nbs} onClear={() => setSel(EMPTY)} />
        </Suspense>
      ) : null}

      <div className="rail__foot">
        <div className="rail__foot-row">
          <button
            type="button"
            className="rail__item rail__foot-item"
            data-active={showArchive || undefined}
            onClick={() => setShowArchive((s) => !s)}
            aria-pressed={showArchive}
          >
            <Icon name={showArchive ? 'chevronLeft' : RAIL_ICONS.archive} size={14} />
            <span className="rail__label">{showArchive ? 'Back to threads' : 'Archive'}</span>
          </button>
          <Tip label="Settings" binding="settings.open" side="top">
            <Link
              to="/settings/$group"
              params={{ group: 'look' }}
              className={buttonClass({ variant: 'bar', size: 'md', icon: true })}
              aria-label="Settings"
            >
              <Icon name={RAIL_ICONS.settings} size={15} />
            </Link>
          </Tip>
        </div>
      </div>

      <div
        className="rail__resize"
        aria-hidden="true"
        onPointerDown={onResize}
        onDoubleClick={() => setPref('layout', { railWidth: 248 })}
      />
    </nav>
  );
}
