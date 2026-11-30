/**
 * ------------------------------------------------------------------
 *  Title    |  The branch tree
 *  Ref      |  DESIGN.md §17 · RP1bc items 1 and 2 · docs/repos.md
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The repository's history as lanes: each branch in its
 *           |  identity hue, merges as joins, tags and remote heads
 *           |  named on the commit they point at, and, above HEAD,
 *           |  ghost commits for work that is not a commit yet (an
 *           |  agent's unfinished work, the lab's checkpoints).
 *  How      |  Core answers ranges of 200 commits (data.ts useGraph);
 *           |  graphLayout.ts lays the lanes out; only the rows on
 *           |  screen are in the page. Zoom has three steps: overview
 *           |  (dots), the tree, and a tall row with who and when;
 *           |  Enter opens one commit. Keys: arrows, Home, End, Page
 *           |  Up and Down, Enter, plus and minus. Touch: a tap
 *           |  selects, a second tap opens, two fingers zoom, and
 *           |  every row is at least 44 tall.
 *  Note     |  QU1: nothing is written on a row that the line itself
 *           |  does not need; the rest is on hover or in the opened
 *           |  commit. Motion is a fade only, and none under Still.
 * ------------------------------------------------------------------
 */

import { Button, Dialog, IconButton } from '@nvx/aperture';
import type { CommitDetail, GhostCommit, GraphCommit } from '@nvx/contracts';
import { type KeyboardEvent, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLayer } from '../keys/dispatch';
import { hueVar, relative } from '../lib/format';
import { useInputMode } from '../runtime';
import { Icon } from '../ui/Icon';
import { EmptyState, Skeleton } from '../ui/primitives';
import { madeBy } from './CommitLog';
import { useCommitDetail, useGhosts, useGraph, useLinkedRepo, useRepoScope } from './data';
import {
  type HueBox,
  type Layout,
  layoutGraph,
  type Row,
  rowHeightOf,
  visibleRows,
  type Zoom,
  zoomStep,
} from './graphLayout';

const OVERSCAN = 8;
const MAX_LANES = 12;
const ZOOM_WORDS: Record<Zoom, string> = {
  overview: 'Overview',
  tree: 'The tree',
  detail: 'Commit by commit',
};

type Item =
  | { type: 'commit'; id: string; row: Row }
  | { type: 'ghost'; id: string; ghost: GhostCommit; head: Row | null; first: boolean };

/** Everything the tree lists, top to bottom: the commits, with ghost commits just above HEAD. */
export function treeItems(layout: Layout, ghosts: readonly GhostCommit[], head: string | null): Item[] {
  const headRow = head ? (layout.rows.find((r) => r.commit.sha === head) ?? null) : null;
  const ghostItems = (): Item[] =>
    ghosts.map((g, i) => ({ type: 'ghost', id: `ghost:${g.id}`, ghost: g, head: headRow, first: i === 0 }));
  const out: Item[] = [];
  if (!headRow) out.push(...ghostItems());
  for (const row of layout.rows) {
    if (row === headRow) out.push(...ghostItems());
    out.push({ type: 'commit', id: row.commit.sha, row });
  }
  return out;
}

const laneWidth = (zoom: Zoom, touch: boolean) => (zoom === 'overview' ? 10 : touch ? 20 : 16);

/** The lane lines of one row. */
function Lanes({
  item,
  zoom,
  touch,
  lanes,
  height,
  headSha,
}: {
  item: Item;
  zoom: Zoom;
  touch: boolean;
  lanes: number;
  height: number;
  headSha: string | null;
}) {
  const w = laneWidth(zoom, touch);
  const shown = Math.min(lanes, MAX_LANES);
  const x = (l: number) => 4 + Math.min(l, MAX_LANES - 1) * w + w / 2;
  const mid = height / 2;
  const stroke = (b: HueBox, dashed = false) => ({
    stroke: hueVar(b.hue),
    ...(dashed && { strokeDasharray: '3 3' }),
  });
  const row = item.type === 'commit' ? item.row : item.head;
  const lane = row?.lane ?? 0;
  const lines: ReactNode[] = [];
  row?.through.forEach((l, i) => {
    const hue = row.throughHues[i] as HueBox;
    lines.push(<line key={`t${l}`} x1={x(l)} x2={x(l)} y1={0} y2={height} style={stroke(hue)} />);
  });
  let dot: ReactNode;
  if (item.type === 'commit') {
    const r = item.row;
    if (r.hasTop)
      lines.push(<line key="top" x1={x(lane)} x2={x(lane)} y1={0} y2={mid} style={stroke(r.hue)} />);
    r.ends.forEach((e, i) => {
      lines.push(
        <path
          key={`e${e}`}
          d={`M${x(e)} 0 Q${x(e)} ${mid} ${x(lane)} ${mid}`}
          fill="none"
          style={stroke(r.endHues[i] as HueBox)}
        />,
      );
    });
    r.outs.forEach((o, i) => {
      const key = `o${i}`;
      lines.push(
        o.to === lane ? (
          <line key={key} x1={x(lane)} x2={x(lane)} y1={mid} y2={height} style={stroke(o.hue)} />
        ) : (
          <path
            key={key}
            d={`M${x(lane)} ${mid} Q${x(o.to)} ${mid} ${x(o.to)} ${height}`}
            fill="none"
            style={stroke(o.hue)}
          />
        ),
      );
    });
    const isHead = r.commit.sha === headSha;
    const merge = r.commit.parents.length > 1;
    dot = (
      <>
        {isHead ? (
          <circle cx={x(lane)} cy={mid} r={zoom === 'overview' ? 5.5 : 7} className="rt-head" />
        ) : null}
        <circle
          cx={x(lane)}
          cy={mid}
          r={zoom === 'overview' ? 3 : 4.5}
          className="rt-dot"
          data-merge={merge || undefined}
          style={{ stroke: hueVar(r.hue.hue), fill: merge ? undefined : hueVar(r.hue.hue) }}
        />
      </>
    );
  } else {
    const hue = row?.hue ?? { hue: 'chalk' as const, known: false };
    if (item.first && row?.hasTop)
      lines.push(<line key="top" x1={x(lane)} x2={x(lane)} y1={0} y2={mid} style={stroke(hue)} />);
    else if (!item.first)
      lines.push(<line key="top" x1={x(lane)} x2={x(lane)} y1={0} y2={mid} style={stroke(hue, true)} />);
    lines.push(<line key="down" x1={x(lane)} x2={x(lane)} y1={mid} y2={height} style={stroke(hue, true)} />);
    dot = (
      <circle
        cx={x(lane)}
        cy={mid}
        r={zoom === 'overview' ? 3 : 4.5}
        className="rt-dot rt-dot--ghost"
        style={{ stroke: hueVar(hue.hue) }}
      />
    );
  }
  return (
    <svg
      className="rt-lanes"
      width={Math.max(shown, 1) * w + 8}
      height={height}
      viewBox={`0 0 ${Math.max(shown, 1) * w + 8} ${height}`}
      aria-hidden="true"
      focusable="false"
    >
      {lines}
      {dot}
    </svg>
  );
}

function RefChips({ refs, all }: { refs: GraphCommit['refs']; all: boolean }) {
  const shown = all ? refs : refs.slice(0, 3);
  return (
    <>
      {shown.map((r) => (
        <span
          key={`${r.kind}:${r.name}`}
          className="rt-ref"
          data-kind={r.kind}
          data-current={r.current || undefined}
          title={`${r.name}: ${
            r.kind === 'remote'
              ? 'a branch on the remote'
              : r.kind === 'tag'
                ? 'a tag'
                : r.kind === 'head'
                  ? 'HEAD is on this commit, on no branch'
                  : r.current
                    ? 'the branch you are on'
                    : 'a branch'
          }`}
        >
          {r.kind === 'tag' ? <Icon name="tag" size={11} /> : null}
          {r.name}
        </span>
      ))}
      {refs.length > shown.length ? (
        <span className="rt-ref rt-ref--more">+{refs.length - shown.length}</span>
      ) : null}
    </>
  );
}

const CHANGE_WORDS = { added: 'Added', changed: 'Changed', deleted: 'Deleted' } as const;

/** What a ghost commit holds, as a hover line: the files and what happened to each. */
export function ghostTitle(g: GhostCommit): string {
  const lines = g.files.map((f) => `${CHANGE_WORDS[f.change]} ${f.path}`);
  if (g.files_total > g.files.length) lines.push(`and ${g.files_total - g.files.length} more`);
  const who = g.kind === 'checkpoint' ? [g.engine, g.model].filter(Boolean).join(', ') : '';
  return [g.title, who, ...lines].filter(Boolean).join('\n');
}

function ItemRow({
  item,
  index,
  total,
  zoom,
  touch,
  lanes,
  height,
  headSha,
  selected,
  onPick,
  onOpen,
}: {
  item: Item;
  index: number;
  total: number;
  zoom: Zoom;
  touch: boolean;
  lanes: number;
  height: number;
  headSha: string | null;
  selected: boolean;
  onPick: () => void;
  onOpen: () => void;
}) {
  const ghost = item.type === 'ghost' ? item.ghost : null;
  const commit = item.type === 'commit' ? item.row.commit : null;
  const by = madeBy(commit?.authorship);
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: the list handles the keys (arrows, Enter) as one listbox
    <div
      role="option"
      // Focus stays on the listbox, which names the active row (aria-activedescendant); a row is never a tab stop.
      tabIndex={-1}
      id={`rt-${item.id}`}
      aria-selected={selected}
      aria-posinset={index + 1}
      aria-setsize={total}
      className="rt-row"
      data-ghost={ghost ? true : undefined}
      data-selected={selected || undefined}
      data-head={commit && commit.sha === headSha ? true : undefined}
      style={{ top: index * height, height }}
      title={
        ghost ? ghostTitle(ghost) : zoom === 'overview' ? `${commit?.subject} (${commit?.short})` : undefined
      }
      onClick={() => (selected ? onOpen() : onPick())}
      onDoubleClick={onOpen}
    >
      <Lanes item={item} zoom={zoom} touch={touch} lanes={lanes} height={height} headSha={headSha} />
      {zoom === 'overview' ? null : ghost ? (
        <span className="rt-text rt-text--ghost">
          <span className="rt-subject rt-subject--ghost" title={ghost.title}>
            {ghost.title}
          </span>
          <span
            className="rt-meta mute"
            data-num
            data-text="meta"
            title={`Not committed · ${ghost.files_total} ${ghost.files_total === 1 ? 'file' : 'files'} · ${relative(ghost.at)}`}
          >
            Not committed · {ghost.files_total} {ghost.files_total === 1 ? 'file' : 'files'} ·{' '}
            {relative(ghost.at)}
          </span>
        </span>
      ) : commit ? (
        <span className="rt-text">
          <span className="rt-line">
            <RefChips refs={commit.refs} all={zoom === 'detail'} />
            <span className="rt-subject" title={commit.subject}>
              {commit.subject}
            </span>
          </span>
          {zoom === 'detail' ? (
            <span
              className="rt-meta mute"
              data-num
              data-text="meta"
              title={`${commit.short} · ${commit.author} · ${relative(commit.at)}`}
            >
              <code>{commit.short}</code> · {commit.author} · {relative(commit.at)}
              {by ? (
                <span className="repo__by" title={by.title} data-text="meta">
                  {by.label}
                </span>
              ) : null}
            </span>
          ) : null}
        </span>
      ) : null}
    </div>
  );
}

/** One commit, opened: its whole message and the files it changed. Or a ghost commit's files. */
function CommitSheet({ repoId, item, onClose }: { repoId: string; item: Item | null; onClose: () => void }) {
  useLayer(item !== null);
  const sha = item?.type === 'commit' ? item.row.commit.sha : null;
  const detail = useCommitDetail(repoId, sha);
  const ghost = item?.type === 'ghost' ? item.ghost : null;
  const row = item?.type === 'commit' ? item.row.commit : null;
  const d: CommitDetail | undefined = detail.data;
  const by = madeBy(d?.authorship ?? row?.authorship);
  return (
    <Dialog
      open={item !== null}
      onOpenChange={(o) => !o && onClose()}
      title={ghost ? ghost.title : (row?.subject ?? '')}
      description={
        ghost
          ? 'Not a commit yet. These changes are in the folder.'
          : row
            ? `${row.short} · ${row.author} · ${relative(row.at)}`
            : ''
      }
      footer={
        <Button type="button" variant="quiet" onClick={onClose}>
          Close
        </Button>
      }
    >
      <div className="rt-sheet">
        {row?.refs.length ? (
          <p className="rt-sheet__refs">
            <RefChips refs={row.refs} all />
          </p>
        ) : null}
        {by ? (
          <p className="mute">
            <span className="repo__by" title={by.title} data-text="meta">
              {by.label}
            </span>{' '}
            {by.title}
          </p>
        ) : null}
        {d?.body ? <p className="rt-body">{d.body}</p> : null}
        {ghost ? (
          <ul className="rt-files">
            {ghost.files.map((f) => (
              <li key={f.path}>
                <span className="mute">{CHANGE_WORDS[f.change]}</span> <code title={f.path}>{f.path}</code>
              </li>
            ))}
            {ghost.files_total > ghost.files.length ? (
              <li className="mute">and {ghost.files_total - ghost.files.length} more</li>
            ) : null}
          </ul>
        ) : detail.isPending ? (
          <Skeleton lines={3} label="Loading the commit" />
        ) : detail.error ? (
          <p className="repo__warn">
            That commit cannot be read now. It may have been rewritten. Reload the tree.
          </p>
        ) : d ? (
          <ul className="rt-files">
            {d.files.map((f) => (
              <li key={`${f.status}:${f.path}`}>
                <span className="mute" data-num>
                  {f.status}
                </span>{' '}
                <code title={f.path}>{f.path}</code>
                <span className="mute" data-num>
                  {f.additions === null ? ' binary' : ` +${f.additions} −${f.deletions}`}
                </span>
              </li>
            ))}
            {d.truncated ? <li className="mute">The list is cut short.</li> : null}
            {d.files.length === 0 ? <li className="mute">No files changed.</li> : null}
          </ul>
        ) : null}
      </div>
    </Dialog>
  );
}

export function BranchTree({ repoId, initialZoom = 'tree' }: { repoId: string; initialZoom?: Zoom }) {
  const graph = useGraph(repoId);
  const ghosts = useGhosts(repoId);
  const touch = useInputMode() === 'touch';
  const [zoom, setZoom] = useState<Zoom>(initialZoom);
  const [picked, setPicked] = useState<string | null>(null);
  const [opened, setOpened] = useState<string | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [viewport, setViewport] = useState(560);
  const box = useRef<HTMLDivElement>(null);
  const anchor = useRef(0);

  const layout = useMemo(() => layoutGraph(graph.commits), [graph.commits]);
  const items = useMemo(
    () => treeItems(layout, ghosts.data?.items ?? [], graph.head),
    [layout, ghosts.data, graph.head],
  );
  // A row is never shorter than a control: --ctl follows large targets, touch and the interface zoom.
  const probeOff = useRef<(() => void) | null>(null);
  const [ctl, setCtl] = useState(0);
  const probe = useCallback((el: HTMLSpanElement | null) => {
    probeOff.current?.();
    probeOff.current = null;
    if (!el) return;
    const read = () => setCtl(Math.ceil(el.offsetHeight));
    read();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    probeOff.current = () => ro.disconnect();
  }, []);
  const height = Math.max(rowHeightOf(zoom, touch), ctl);
  const win = visibleRows({
    total: items.length,
    rowHeight: height,
    scrollTop,
    viewport,
    overscan: OVERSCAN,
  });
  const at = picked ? items.findIndex((i) => i.id === picked) : -1;

  // The size of the window we draw into.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    setViewport(el.clientHeight || 560);
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setViewport(el.clientHeight || 560));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // The next range is asked for before the person reaches the end of this one.
  useEffect(() => {
    if (graph.hasMore && !graph.loading && win.end >= items.length - 40) void graph.loadMore();
  }, [graph.hasMore, graph.loading, graph.loadMore, win.end, items.length]);

  // Zooming keeps the row at the top where it was.
  const setZoomKeep = (next: Zoom) => {
    anchor.current = Math.floor(scrollTop / height);
    setZoom(next);
  };
  useEffect(() => {
    const el = box.current;
    if (el) el.scrollTop = anchor.current * height;
  }, [height]);

  const reveal = (i: number) => {
    const el = box.current;
    if (!el) return;
    const top = i * height;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (top + height > el.scrollTop + viewport) el.scrollTop = top + height - viewport;
  };
  const go = (i: number) => {
    const n = Math.min(items.length - 1, Math.max(0, i));
    const it = items[n];
    if (!it) return;
    setPicked(it.id);
    reveal(n);
  };

  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const page = Math.max(1, Math.floor(viewport / height) - 1);
    switch (e.key) {
      case 'ArrowDown':
        go(at < 0 ? 0 : at + 1);
        break;
      case 'ArrowUp':
        go(at < 0 ? 0 : at - 1);
        break;
      case 'PageDown':
        go(at < 0 ? page : at + page);
        break;
      case 'PageUp':
        go(at < 0 ? 0 : at - page);
        break;
      case 'Home':
        go(0);
        break;
      case 'End':
        go(items.length - 1);
        break;
      case 'Enter':
      case ' ':
        if (at >= 0) setOpened(picked);
        break;
      case '+':
      case '=':
        setZoomKeep(zoomStep(zoom, 1));
        break;
      case '-':
      case '_':
        setZoomKeep(zoomStep(zoom, -1));
        break;
      default:
        return;
    }
    e.preventDefault();
  };

  // Ctrl and the wheel zoom (it must be able to stop the page zooming, so a listener of our own).
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const keepRef = useRef(setZoomKeep);
  keepRef.current = setZoomKeep;
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      keepRef.current(zoomStep(zoomRef.current, e.deltaY < 0 ? 1 : -1));
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);

  // Two fingers apart zoom in, together zoom out.
  const fingers = useRef(new Map<number, { x: number; y: number }>());
  const span = useRef(0);
  const dist = () => {
    const [a, b] = [...fingers.current.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };

  if (graph.pending) return <Skeleton lines={5} label="Loading the branch tree" />;
  if (graph.error)
    return (
      <EmptyState
        icon="alert"
        title="The tree cannot be read now"
        body="The folder may have moved or git may be busy. Try again in a moment."
      />
    );
  if (items.length === 0)
    return (
      <EmptyState
        icon="branch"
        title="No commits yet"
        body="The tree appears once the first commit is made."
      />
    );

  const openItem = items.find((i) => i.id === opened) ?? null;
  return (
    <div className="rt" data-zoom={zoom} data-touch={touch || undefined} data-tour="branch-tree">
      <span className="rt-probe" ref={probe} aria-hidden="true" />
      <div className="rt-bar">
        <span className="mute rt-count" data-num data-text="meta">
          {graph.total !== null ? `${graph.total.toLocaleString()} commits` : ''}
          {graph.detached ? ' · detached HEAD' : ''}
        </span>
        <span className="rt-zoom" role="group" aria-label={`Zoom: ${ZOOM_WORDS[zoom]}`}>
          <IconButton
            type="button"
            size="xs"
            label="Zoom out"
            disabled={zoom === 'overview'}
            onClick={() => setZoomKeep(zoomStep(zoom, -1))}
          >
            <Icon name="minus" size={13} />
          </IconButton>
          <IconButton
            type="button"
            size="xs"
            label="Zoom in"
            disabled={zoom === 'detail'}
            onClick={() => setZoomKeep(zoomStep(zoom, 1))}
          >
            <Icon name="plus" size={13} />
          </IconButton>
        </span>
      </div>
      <div
        ref={box}
        className="rt-scroll"
        role="listbox"
        tabIndex={0}
        aria-label="Commits, newest first. Arrow keys move, Enter opens a commit, plus and minus zoom."
        aria-activedescendant={at >= 0 ? `rt-${picked}` : undefined}
        onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
        onKeyDown={onKey}
        onPointerDown={(e) => {
          if (e.pointerType !== 'touch') return;
          fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
          span.current = dist();
        }}
        onPointerMove={(e) => {
          if (!fingers.current.has(e.pointerId)) return;
          fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
          const d = dist();
          if (fingers.current.size < 2 || !span.current || !d) return;
          if (d / span.current > 1.3) {
            setZoomKeep(zoomStep(zoom, 1));
            span.current = d;
          } else if (d / span.current < 0.77) {
            setZoomKeep(zoomStep(zoom, -1));
            span.current = d;
          }
        }}
        onPointerUp={(e) => fingers.current.delete(e.pointerId)}
        onPointerCancel={(e) => fingers.current.delete(e.pointerId)}
      >
        <div className="rt-spacer" style={{ height: win.height }}>
          {items.slice(win.start, win.end).map((item, k) => (
            <ItemRow
              key={item.id}
              item={item}
              index={win.start + k}
              total={items.length}
              zoom={zoom}
              touch={touch}
              lanes={layout.lanes}
              height={height}
              headSha={graph.head}
              selected={item.id === picked}
              onPick={() => {
                setPicked(item.id);
                box.current?.focus({ preventScroll: true });
              }}
              onOpen={() => setOpened(item.id)}
            />
          ))}
        </div>
      </div>
      {graph.loading ? (
        <p className="mute rt-more" role="status" data-text="meta">
          Loading earlier commits…
        </p>
      ) : graph.failed ? (
        <p className="mute rt-more" role="status" data-text="meta">
          Earlier commits could not be loaded.{' '}
          <Button type="button" size="sm" variant="link-quiet" onClick={graph.retry}>
            Try again
          </Button>
        </p>
      ) : null}
      <CommitSheet repoId={repoId} item={openItem} onClose={() => setOpened(null)} />
    </div>
  );
}

/** The tile: the tree of the repository this thread or notebook works in. */
export function BranchTreePanel() {
  const scope = useRepoScope();
  const linked = useLinkedRepo(scope);
  if (!scope.threadId && !scope.notebookId)
    return (
      <EmptyState
        icon="branch"
        title="Open a thread or notebook"
        body="A repository belongs to a notebook or a thread. Open one to see its tree."
      />
    );
  if (linked.isPending) return <Skeleton lines={4} label="Loading the repository" />;
  if (!linked.data)
    return (
      <EmptyState
        icon="branch"
        title="No repository linked"
        body="Link a repository in the Repo panel and its branches appear here."
      />
    );
  return <BranchTree repoId={linked.data.id} />;
}
