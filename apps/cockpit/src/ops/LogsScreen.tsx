/**
 * ------------------------------------------------------------------
 *  Title    |  Logs
 *  Ref      |  DESIGN.md §11.5 · ROADMAP Phase 5
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every service's log in one list. Narrow it by level,
 *           |  service, component, words and time; follow it live; open
 *           |  a line to see everything it carried; jump to its trace;
 *           |  take the view away as JSON or CSV.
 *  How      |  A page from GET /logs, then (when Live is on) new lines
 *           |  from /logs/stream with the same filters, newest at the
 *           |  top. Scrolled away from the top, new lines wait behind a
 *           |  "N new lines" button instead of moving what you read.
 *           |  `/` searches, `l` toggles Live. "Load older lines" pages
 *           |  back; up to 50,000 lines are held and LogWindow draws
 *           |  only the blocks near the viewport.
 *           |  The filters live in the address (?level=error&since=24h
 *           |  &service=core&q=words&trace=<id>&follow=0), so a reload,
 *           |  Back and a copied link keep the view; a filter at its
 *           |  default (Info, an hour, live) leaves the address.
 * ------------------------------------------------------------------
 */

import { Button, buttonClass, IconButton, Segmented, Select, Switch } from '@nvx/aperture';
import type { LogLevel, LogLine, LogPage } from '@nvx/contracts';
import { LogLine as LogLineSchema } from '@nvx/contracts/ops';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { z } from 'zod';
import { API_BASE, api } from '../lib/api';
import { scrollBehavior } from '../lib/motion';
import { settingsAt } from '../lib/settingsAt';
import { openStream } from '../lib/sse';
import { useFilters, useTextFilter } from '../lib/useFilters';
import { oneOf } from '../lib/viewState';
import { Icon } from '../ui/Icon';
import { EmptyState, Kbd, Skeleton } from '../ui/primitives';
import { clock, LoadFailed } from './common';
import { LogWindow } from './LogWindow';

const LEVELS: { value: LogLevel; label: string }[] = [
  { value: 'debug', label: 'All' },
  { value: 'info', label: 'Info' },
  { value: 'warn', label: 'Warnings' },
  { value: 'error', label: 'Errors' },
];

const RANGES = [
  { value: '15m', label: '15 min', ms: 15 * 60_000 },
  { value: '1h', label: 'Hour', ms: 3_600_000 },
  { value: '24h', label: 'Day', ms: 86_400_000 },
  { value: '7d', label: 'Week', ms: 7 * 86_400_000 },
] as const;
type Range = (typeof RANGES)[number]['value'];

/** At most this many lines are held; LogWindow draws only those near the viewport. */
export const MAX_LINES = 50_000;
/** Lines per "Load older lines" (the API's largest page). */
const OLDER_PAGE = 1_000;

/** An HTTP access line says what was asked and how it went. */
function messageOf(l: LogLine): string {
  const d = l.data as { method?: unknown; path?: unknown; status?: unknown; ms?: unknown };
  if (l.msg === 'request' && typeof d.method === 'string' && typeof d.path === 'string')
    return `${d.method} ${d.path} → ${String(d.status ?? '')}${typeof d.ms === 'number' ? ` in ${d.ms} ms` : ''}`;
  return l.msg;
}

const StreamEvent = z.object({ seq: z.number(), type: z.literal('log'), line: LogLineSchema });

function params(f: {
  level: LogLevel;
  service: string;
  component: string;
  q: string;
  trace: string;
  range: Range;
}) {
  const p = new URLSearchParams();
  if (f.level !== 'debug') p.set('level', f.level);
  if (f.service) p.set('service', f.service);
  if (f.component) p.set('component', f.component);
  if (f.q.trim()) p.set('q', f.q.trim());
  if (f.trace) p.set('trace', f.trace);
  const r = RANGES.find((x) => x.value === f.range);
  if (r) p.set('since', new Date(Date.now() - r.ms).toISOString());
  return p;
}

const LEVEL_VALUES = LEVELS.map((l) => l.value);
const RANGE_VALUES = RANGES.map((r) => r.value);

export function LogsScreen() {
  const { filters, set } = useFilters();
  const level = oneOf(filters.level, LEVEL_VALUES, 'info');
  const service = filters.service ?? '';
  const component = filters.component ?? '';
  const range = oneOf(filters.since, RANGE_VALUES, '1h');
  const trace = filters.trace ?? '';
  // Live unless the address says follow=0.
  const live = filters.follow !== '0';
  const liveRef = useRef(live);
  liveRef.current = live;
  // The box answers at once; the address and the search follow when typing pauses.
  const [q, setQ] = useTextFilter('find');
  const query = filters.find ?? '';
  const setLevel = (v: LogLevel) => set({ level: v === 'info' ? undefined : v });
  const setService = (v: string) => set({ service: v || undefined });
  const setComponent = (v: string) => set({ component: v || undefined });
  const setRange = (v: Range) => set({ since: v === '1h' ? undefined : v });
  const setLive = (on: boolean) => set({ follow: on ? undefined : '0' });
  const setLiveRef = useRef(setLive);
  setLiveRef.current = setLive;
  const setTrace = (v: string) => set({ trace: v || undefined });
  const [fresh, setFresh] = useState<LogLine[]>([]);
  const [waiting, setWaiting] = useState<LogLine[]>([]);
  const [open, setOpen] = useState<number | null>(null);
  const [atTop, setAtTop] = useState(true);
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();

  // The time window is fixed when a filter changes (not on every render), so
  // the query key and the live stream stay put until you change something.
  const qs = useMemo(
    () => params({ level, service, component, q: query, trace, range }).toString(),
    [level, service, component, query, trace, range],
  );
  const page = useQuery({
    queryKey: ['ops', 'logs', qs],
    queryFn: () => api.get<LogPage>(`/logs?${qs}&limit=300`),
  });

  // A new filter starts a new stream.
  useEffect(() => {
    setFresh([]);
    setWaiting([]);
    if (!live) return;
    const streamQs = new URLSearchParams(qs);
    streamQs.delete('since');
    return openStream({
      url: `${API_BASE}/logs/stream?${streamQs.toString()}`,
      schema: StreamEvent,
      onEvent: (e) => {
        if (list.current && list.current.scrollTop > 40)
          setWaiting((w) => [e.line, ...w].slice(0, MAX_LINES));
        else setFresh((f) => [e.line, ...f].slice(0, MAX_LINES));
      },
    });
  }, [qs, live]);

  // `/` searches, `l` toggles live: only when not typing somewhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
      if (e.key === '/') {
        e.preventDefault();
        search.current?.focus();
      } else if (e.key === 'l' && !e.metaKey && !e.ctrlKey) setLiveRef.current(!liveRef.current);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Older pages, fetched on request, below the first one.
  const [older, setOlder] = useState<{ items: LogLine[]; cursor: string | null; loading: boolean }>({
    items: [],
    cursor: null,
    loading: false,
  });
  useEffect(() => {
    setOlder({ items: [], cursor: page.data?.next_cursor ?? null, loading: false });
  }, [page.data]);
  const loadOlder = async () => {
    if (!older.cursor || older.loading) return;
    setOlder((o) => ({ ...o, loading: true }));
    try {
      const next = await api.get<LogPage>(`/logs?${qs}&limit=${OLDER_PAGE}&before=${older.cursor}`);
      setOlder((o) => ({ items: [...o.items, ...next.items], cursor: next.next_cursor, loading: false }));
    } catch {
      setOlder((o) => ({ ...o, loading: false }));
    }
  };

  const lines = useMemo(() => {
    const seen = new Set<number>();
    return [...fresh, ...(page.data?.items ?? []), ...older.items]
      .filter((l) => !seen.has(l.id) && seen.add(l.id))
      .slice(0, MAX_LINES);
  }, [fresh, page.data, older.items]);
  const toggle = useCallback((id: number) => setOpen((o) => (o === id ? null : id)), []);
  const openTrace = useCallback(
    (trace: string) => void navigate(settingsAt('health', 'traces', { tab: 'traces', trace })),
    [navigate],
  );
  const facets = page.data?.facets ?? { services: [], components: [] };
  const exportHref = (format: 'json' | 'csv') => `${API_BASE}/logs/export?${qs}&format=${format}`;

  const showWaiting = () => {
    setFresh((f) => [...waiting, ...f].slice(0, MAX_LINES));
    setWaiting([]);
    list.current?.scrollTo({ top: 0, behavior: scrollBehavior() });
  };

  return (
    <div className="ops logview">
      <div className="logview__bar m-glass">
        <label className="logview__search">
          <Icon name="search" size={13} />
          <input
            ref={search}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search messages and fields"
            aria-label="Search the logs"
          />
          {q ? (
            <IconButton type="button" size="xs" label="Clear the search" onClick={() => setQ('')}>
              <Icon name="close" size={10} />
            </IconButton>
          ) : (
            <Kbd keys="/" />
          )}
        </label>
        <Segmented label="Level" size="sm" value={level} options={LEVELS} onChange={setLevel} />
        <Select
          size="sm"
          className="logview__select"
          value={service}
          onChange={(e) => setService(e.target.value)}
          aria-label="Service"
        >
          <option value="">Every service</option>
          {facets.services.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </Select>
        <Select
          size="sm"
          className="logview__select"
          value={component}
          onChange={(e) => setComponent(e.target.value)}
          aria-label="Component"
        >
          <option value="">Every component</option>
          {facets.components.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </Select>
        <Segmented
          label="Time"
          size="sm"
          value={range}
          options={RANGES.map(({ value, label }) => ({ value, label }))}
          onChange={setRange}
        />
        <span className="logview__spacer" />
        <span className="logview__live" data-on={live || undefined}>
          <Switch checked={live} onChange={setLive} label="Follow live" />
          <span>Live</span>
          <Kbd keys="l" />
        </span>
        <a className={buttonClass({ size: 'sm' })} href={exportHref('json')} download>
          <Icon name="download" size={13} />
          JSON
        </a>
        <a className={buttonClass({ size: 'sm' })} href={exportHref('csv')} download>
          <Icon name="download" size={13} />
          CSV
        </a>
      </div>

      {trace ? (
        <div className="logview__trace">
          <Icon name="tree" size={13} />
          Lines from trace <code>{trace.slice(0, 12)}</code>
          <Button type="button" size="sm" onClick={() => setTrace('')}>
            Show every trace
          </Button>
          <Button
            type="button"
            variant="quiet"
            size="sm"
            onClick={() => void navigate(settingsAt('health', 'traces', { tab: 'traces', trace }))}
          >
            Open the trace
          </Button>
        </div>
      ) : null}

      {waiting.length ? (
        <button type="button" className="logview__waiting" onClick={showWaiting}>
          <Icon name="arrowUp" size={12} />
          {waiting.length} new {waiting.length === 1 ? 'line' : 'lines'}
        </button>
      ) : null}

      {page.isPending ? (
        <Skeleton lines={10} label="Loading logs" />
      ) : page.isError && !page.data ? (
        <LoadFailed error={page.error} what="The logs" onRetry={() => void page.refetch()} />
      ) : lines.length === 0 ? (
        <EmptyState
          icon="logs"
          title="Nothing matches"
          body={
            live
              ? 'New lines appear here as they are written. Widen the time or level to see more.'
              : 'Widen the time or level to see more.'
          }
        />
      ) : (
        <div
          ref={list}
          className="logview__list"
          role="log"
          aria-live="off"
          onScroll={(e) => setAtTop(e.currentTarget.scrollTop < 40)}
          data-at-top={atTop || undefined}
        >
          <LogWindow
            key={qs}
            items={lines}
            scroller={list}
            keyOf={(l) => l.id}
            render={(l) => (
              <LogRow
                line={l}
                expanded={open === l.id}
                onToggle={toggle}
                onOnlyTrace={setTrace}
                onOpenTrace={openTrace}
              />
            )}
          />
          {older.cursor && lines.length < MAX_LINES ? (
            <div className="logview__more">
              <Button type="button" size="sm" disabled={older.loading} onClick={() => void loadOlder()}>
                {older.loading ? 'Loading older lines' : 'Load older lines'}
              </Button>
              <span className="mute" data-num>
                {lines.length.toLocaleString('en-GB')} lines
              </span>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}

/** One line: a row to open, and its fields and trace links when open. */
const LogRow = memo(function LogRow({
  line: l,
  expanded,
  onToggle,
  onOnlyTrace,
  onOpenTrace,
}: {
  line: LogLine;
  expanded: boolean;
  onToggle: (id: number) => void;
  onOnlyTrace: (trace: string) => void;
  onOpenTrace: (trace: string) => void;
}) {
  const fields = Object.keys(l.data).length;
  return (
    <div className="logline" data-level={l.level} data-open={expanded || undefined}>
      <button type="button" className="logline__row" onClick={() => onToggle(l.id)} aria-expanded={expanded}>
        <span className="logline__time" data-num>
          {clock(l.at)}
        </span>
        <span className="logline__level" data-level={l.level}>
          {l.level}
        </span>
        <span className="logline__svc">{l.service}</span>
        <span className="logline__comp mute">{l.component ?? ''}</span>
        <span className="logline__msg" dir="auto">
          {messageOf(l)}
        </span>
        {fields ? <span className="logline__fields mute">{fields}</span> : null}
      </button>
      {expanded ? (
        <div className="logline__detail">
          <pre className="logline__json">{JSON.stringify(l.data, null, 2)}</pre>
          <div className="logline__meta">
            <span className="mute">{new Date(l.at).toLocaleString('en-GB')}</span>
            {l.trace_id ? (
              <>
                <Button type="button" size="sm" onClick={() => onOnlyTrace(l.trace_id ?? '')}>
                  <Icon name="filter" size={12} />
                  Only this trace
                </Button>
                <Button type="button" variant="quiet" size="sm" onClick={() => onOpenTrace(l.trace_id ?? '')}>
                  <Icon name="tree" size={12} />
                  Open trace
                </Button>
              </>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
});
