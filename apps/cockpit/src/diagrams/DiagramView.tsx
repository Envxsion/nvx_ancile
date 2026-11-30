/**
 * ------------------------------------------------------------------
 *  Title    |  Diagram viewer
 *  Ref      |  roadmap DI1 · DESIGN.md §13 (depth and motion rules)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Draw one checked diagram, wherever it comes from (an
 *           |  answer, a note, a flow, a run's model chain): the same
 *           |  boxes, the same glyphs, the same controls.
 *  How      |  layout.ts places the boxes; this draws them as SVG.
 *           |  A kind is a glyph and a line weight, never a hue;
 *           |  violet marks only the node you picked. Drag a node (or
 *           |  Alt+arrow) to nudge it: the offset is handed to
 *           |  onNudges and kept. A group has a chevron that
 *           |  collapses it to one box; a large diagram starts that
 *           |  way and draws only what is on screen. Pan by dragging
 *           |  the background, zoom with the buttons, + and -, or
 *           |  Ctrl and the wheel. Export saves SVG, PNG or one page.
 *           |  Links move only when the run behind them is live
 *           |  (`live`), and not at all in Still or Reduced motion.
 *  Note     |  Quiet by default: the title and the picture are there;
 *           |  the controls wait for hover or focus (always on touch).
 *           |  Node text is drawn as text, never as markup, and is
 *           |  never read as an instruction. Arrow keys move between
 *           |  nodes; Enter opens the detail card; Escape closes it.
 * ------------------------------------------------------------------
 */

import {
  checkLayout,
  type DiagramNudges,
  type DiagramSpec,
  DIAGRAM_GEOMETRY as G,
  textWidth,
  wrapLabel,
} from '@nvx/contracts';
import {
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import { notify } from '../state/notify';
import { Icon } from '../ui/Icon';
import { DropMenu } from '../ui/Menu';
import { download, exportPage, exportPng, exportSvg, fileStem, isRtl, readPalette } from './export';
import { LINK_KINDS, NODE_KINDS } from './kinds';
import {
  applyNudges,
  initialCollapsed,
  layoutDiagram,
  type Placed,
  type PlacedGroup,
  type PlacedNode,
  routeLink,
} from './layout';

const MIN_H = 220;
const MAX_H = 460;
const MIN_K = 0.05;
const MAX_K = 3;
const CULL_ABOVE = 150;
/** Narrower than this, a diagram with no stated direction reads downward. */
const NARROW = 420;

export interface DiagramViewProps {
  spec: DiagramSpec;
  /** Where the person moved nodes. */
  nudges?: DiagramNudges | undefined;
  /** Called with the whole set when a nudge ends. Absent: nudges last as long as the view. */
  onNudges?: ((n: DiagramNudges) => void) | undefined;
  /** Links whose run is live right now, as `from>to`: the only ones that move. */
  live?: ReadonlySet<string> | undefined;
  className?: string | undefined;
}

const depthOf = (g: PlacedGroup, all: readonly PlacedGroup[]): number => {
  let n = 0;
  for (let p = g.parent; p !== undefined && n < 8; n++) p = all.find((x) => x.id === p)?.parent;
  return n;
};

export function DiagramView({ spec, nudges, onNudges, live, className }: DiagramViewProps) {
  const uid = useId().replace(/[^a-z0-9]/gi, '');
  const host = useRef<HTMLDivElement>(null);
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => initialCollapsed(spec));
  const [base, setBase] = useState<Placed | null>(null);
  const [failed, setFailed] = useState(false);
  const [mine, setMine] = useState<DiagramNudges>(nudges ?? {});
  const mineRef = useRef(mine);
  mineRef.current = mine;
  const [view, setView] = useState({ x: 0, y: 0, k: 1 });
  const [width, setWidth] = useState(640);
  const [selected, setSelected] = useState<string | null>(null);
  const [focusId, setFocusId] = useState<string | null>(null);
  const refit = useRef(true);
  const drag = useRef<
    | { mode: 'pan'; sx: number; sy: number; x: number; y: number }
    | { mode: 'node'; id: string; sx: number; sy: number; dx: number; dy: number; moved: boolean }
    | null
  >(null);

  // A different diagram: start again.
  useEffect(() => {
    setCollapsed(initialCollapsed(spec));
    setSelected(null);
    refit.current = true;
  }, [spec]);
  useEffect(() => setMine(nudges ?? {}), [nudges]);

  // In a narrow space a diagram that does not say which way it reads goes down the page: a long row would be tiny.
  const narrow = width < NARROW;
  useEffect(() => {
    let gone = false;
    setFailed(false);
    refit.current = true;
    layoutDiagram(spec, { collapsed, direction: narrow ? 'down' : 'right' })
      .then((p) => !gone && setBase(p))
      .catch(() => !gone && setFailed(true));
    return () => {
      gone = true;
    };
  }, [spec, collapsed, narrow]);

  useEffect(() => {
    const el = host.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(([e]) => e && setWidth(Math.max(240, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const placed = useMemo(() => (base ? applyNudges(base, mine) : null), [base, mine]);
  const layoutProblems = useMemo(
    () =>
      base
        ? checkLayout({ nodes: base.nodes, groups: base.groups, width: base.width, height: base.height })
        : [],
    [base],
  );
  const height = base
    ? Math.min(
        MAX_H,
        Math.max(MIN_H, Math.round(((width - 24) * base.height) / Math.max(1, base.width)) + 24),
      )
    : MIN_H;

  const fitToView = useCallback(
    (p: Placed | null = placed) => {
      if (!p) return;
      const k = Math.min(1.25, Math.max(MIN_K, Math.min((width - 24) / p.width, (height - 24) / p.height)));
      setView({ k, x: (width - p.width * k) / 2, y: (height - p.height * k) / 2 });
    },
    [placed, width, height],
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: fit once per new layout, not on every nudge
  useEffect(() => {
    if (base && refit.current) {
      refit.current = false;
      fitToView(base);
    }
  }, [base]);

  const zoomAt = useCallback(
    (factor: number, cx = width / 2, cy = height / 2) => {
      setView((v) => {
        const k = Math.min(MAX_K, Math.max(MIN_K, v.k * factor));
        return { k, x: cx - ((cx - v.x) * k) / v.k, y: cy - ((cy - v.y) * k) / v.k };
      });
    },
    [width, height],
  );

  // Ctrl or Cmd and the wheel zoom; a plain wheel still scrolls the page the diagram sits in.
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoomAt(e.deltaY < 0 ? 1.12 : 1 / 1.12, e.clientX - r.left, e.clientY - r.top);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, [zoomAt]);

  const toggle = (gid: string) => {
    refit.current = true;
    setCollapsed((c) => {
      const next = new Set(c);
      if (next.has(gid)) next.delete(gid);
      else next.add(gid);
      return next;
    });
  };
  const toggleAll = () => {
    refit.current = true;
    setCollapsed((c) =>
      c.size ? new Set() : new Set(spec.groups.filter((g) => g.parent === undefined).map((g) => g.id)),
    );
  };

  /* ---- pointer: pan the background, drag a node ----------------------------------------- */

  const onBackDown = (e: ReactPointerEvent<SVGSVGElement>) => {
    if (e.button > 0 || e.target !== e.currentTarget) return;
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    drag.current = { mode: 'pan', sx: e.clientX, sy: e.clientY, x: view.x, y: view.y };
    setSelected(null);
  };
  const onMove = (e: ReactPointerEvent<SVGElement>) => {
    const d = drag.current;
    if (!d) return;
    if (d.mode === 'pan') setView((v) => ({ ...v, x: d.x + e.clientX - d.sx, y: d.y + e.clientY - d.sy }));
    else {
      const ddx = (e.clientX - d.sx) / view.k;
      const ddy = (e.clientY - d.sy) / view.k;
      if (!d.moved && Math.hypot(ddx, ddy) * view.k < 4) return;
      d.moved = true;
      // The ref takes it at once: the next event may come before the next render.
      const next = { ...mineRef.current, [d.id]: { dx: d.dx + ddx, dy: d.dy + ddy } };
      mineRef.current = next;
      setMine(next);
    }
  };
  const onUp = () => {
    const d = drag.current;
    drag.current = null;
    if (d?.mode === 'node' && d.moved) onNudges?.(mineRef.current);
    else if (d?.mode === 'node') setSelected((s) => (s === d.id ? null : d.id));
  };
  const onNodeDown = (e: ReactPointerEvent<SVGGElement>, id: string) => {
    if (e.button > 0) return;
    e.stopPropagation();
    (e.currentTarget as Element).setPointerCapture?.(e.pointerId);
    const was = mineRef.current[id];
    drag.current = {
      mode: 'node',
      id,
      sx: e.clientX,
      sy: e.clientY,
      dx: was?.dx ?? 0,
      dy: was?.dy ?? 0,
      moved: false,
    };
    setFocusId(id);
  };

  /* ---- keyboard ------------------------------------------------------------------------- */

  const step = (id: string, dx: number, dy: number) => {
    const was = mineRef.current[id];
    const next = { ...mineRef.current, [id]: { dx: (was?.dx ?? 0) + dx, dy: (was?.dy ?? 0) + dy } };
    mineRef.current = next;
    setMine(next);
    onNudges?.(next);
  };
  const onNodeKey = (e: KeyboardEvent<SVGGElement>, n: PlacedNode) => {
    const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key] as
      | [number, number]
      | undefined;
    if (arrow) {
      e.preventDefault();
      if (e.altKey) return step(n.id, arrow[0] * (e.shiftKey ? 32 : 8), arrow[1] * (e.shiftKey ? 32 : 8));
      // The nearest box in that direction.
      const cx = n.x + n.w / 2;
      const cy = n.y + n.h / 2;
      const best = (placed?.nodes ?? [])
        .filter((o) => o.id !== n.id)
        .map((o) => ({ o, dx: o.x + o.w / 2 - cx, dy: o.y + o.h / 2 - cy }))
        .filter((c) => (arrow[0] ? c.dx * arrow[0] > 4 : c.dy * arrow[1] > 4))
        .sort((a, b) => Math.hypot(a.dx, a.dy) - Math.hypot(b.dx, b.dy))[0];
      if (best) {
        setFocusId(best.o.id);
        queueMicrotask(() =>
          host.current?.querySelector<SVGGElement>(`[data-node="${CSS.escape(best.o.id)}"]`)?.focus(),
        );
      }
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      setSelected((s) => (s === n.id ? null : n.id));
    } else if (e.key === 'Escape') setSelected(null);
  };
  const onHostKey = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.target instanceof Element && e.target.closest('button, [role=menu]')) return;
    if (e.key === '+' || e.key === '=') zoomAt(1.2);
    else if (e.key === '-') zoomAt(1 / 1.2);
    else if (e.key === '0') fitToView();
    else if (e.key === 'Escape') setSelected(null);
  };

  /* ---- export --------------------------------------------------------------------------- */

  const save = async (kind: 'svg' | 'png' | 'page') => {
    if (!placed) return;
    const palette = readPalette(host.current ?? undefined);
    const stem = fileStem(spec.title);
    try {
      if (kind === 'page') {
        download(
          `${stem}.html`,
          new Blob([exportPage(placed, spec, palette)], { type: 'text/html;charset=utf-8' }),
        );
        return;
      }
      const svg = exportSvg(placed, spec, palette);
      if (kind === 'svg') download(`${stem}.svg`, new Blob([svg], { type: 'image/svg+xml' }));
      else download(`${stem}.png`, await exportPng(svg, placed.width, placed.height));
    } catch (e) {
      notify({
        level: 'error',
        title: 'Could not save the diagram',
        body: `${e instanceof Error ? e.message : 'The browser refused.'} Save it as SVG or as a page instead.`,
      });
    }
  };

  /* ---- what is drawn -------------------------------------------------------------------- */

  const pick = placed?.nodes.find((n) => n.id === selected) ?? null;
  const specNode = spec.nodes.find((n) => n.id === selected);
  const rect = {
    x0: -view.x / view.k - 120,
    y0: -view.y / view.k - 120,
    x1: (width - view.x) / view.k + 120,
    y1: (height - view.y) / view.k + 120,
  };
  const cull = (placed?.nodes.length ?? 0) > CULL_ABOVE;
  const seen = (r: { x: number; y: number; w: number; h: number }) =>
    !cull || (r.x + r.w >= rect.x0 && r.x <= rect.x1 && r.y + r.h >= rect.y0 && r.y <= rect.y1);
  const byId = useMemo(() => new Map((placed?.nodes ?? []).map((n) => [n.id, n])), [placed]);
  const groups = useMemo(
    () =>
      [...(placed?.groups ?? [])].sort(
        (a, b) => depthOf(a, placed?.groups ?? []) - depthOf(b, placed?.groups ?? []),
      ),
    [placed],
  );
  // A link's label sits on the middle of its line. Two that would land on each other (two links between the same
  // boxes, or lines that cross) are moved apart, one at a time, so no label is drawn over another.
  const labelLift = useMemo(() => {
    const lift = new Map<string, number>();
    if (!placed || placed.links.length > 300) return lift;
    const taken: { x: number; y: number; w: number }[] = [];
    for (const l of placed.links) {
      const a = byId.get(l.from);
      const b = byId.get(l.to);
      const text = l.label
        ? `${l.label}${l.count > 1 ? ` ×${l.count}` : ''}`
        : l.count > 1
          ? `×${l.count}`
          : '';
      if (!a || !b || !text) continue;
      const mid = routeLink(a, b, a === b).mid;
      const w = textWidth(text, G.linkFont) + 10;
      let y = mid.y;
      for (let i = 0; i < 12; i++) {
        const hit = taken.find((t) => Math.abs(t.x - mid.x) < (t.w + w) / 2 + 2 && Math.abs(t.y - y) < 22);
        if (!hit) break;
        y = hit.y + 22;
      }
      taken.push({ x: mid.x, y, w });
      lift.set(l.key, y - mid.y);
    }
    return lift;
  }, [placed, byId]);
  const firstId = placed?.nodes[0]?.id ?? null;
  const tabId = focusId && byId.has(focusId) ? focusId : firstId;
  const inOut = (id: string) => ({
    in: spec.links.filter((l) => l.to === id).length,
    out: spec.links.filter((l) => l.from === id).length,
  });
  const arrow = `dgm-arrow-${uid}`;
  const labelOf = (id: string) => byId.get(id)?.label ?? spec.nodes.find((n) => n.id === id)?.label ?? id;

  return (
    <figure
      ref={host}
      className={`dgm${className ? ` ${className}` : ''}`}
      data-tour="diagram"
      data-state={failed ? 'failed' : placed ? 'ready' : 'loading'}
      data-direction={placed?.direction}
      onKeyDown={onHostKey}
    >
      <figcaption className="dgm__title" title={spec.title}>
        {spec.title}
      </figcaption>
      <div className="dgm__bar" role="toolbar" aria-label="Diagram controls" data-tour="diagram-controls">
        <button
          type="button"
          className="dgm__btn"
          aria-label="Zoom in"
          title="Zoom in"
          onClick={() => zoomAt(1.2)}
        >
          <Icon name="plus" size={12} />
        </button>
        <button
          type="button"
          className="dgm__btn"
          aria-label="Zoom out"
          title="Zoom out"
          onClick={() => zoomAt(1 / 1.2)}
        >
          <Icon name="minus" size={12} />
        </button>
        <button
          type="button"
          className="dgm__btn"
          aria-label="Fit to the window"
          title="Fit to the window"
          onClick={() => fitToView()}
        >
          <Icon name="expand" size={12} />
        </button>
        {spec.groups.length ? (
          <button
            type="button"
            className="dgm__btn dgm__btn--word"
            aria-pressed={collapsed.size > 0}
            title={collapsed.size ? 'Open every group' : 'Fold the groups into single boxes'}
            onClick={toggleAll}
          >
            {collapsed.size ? 'Open groups' : 'Fold groups'}
          </button>
        ) : null}
        <DropMenu
          trigger={
            <button type="button" className="dgm__btn" aria-label="Save the diagram" title="Save the diagram">
              <Icon name="download" size={12} />
            </button>
          }
          items={[
            { label: 'Save as SVG', onSelect: () => void save('svg') },
            { label: 'Save as PNG', onSelect: () => void save('png') },
            { label: 'Save as one page', onSelect: () => void save('page') },
          ]}
        />
      </div>

      {failed ? (
        <p className="dgm__note" role="alert">
          This diagram could not be laid out. Ask for it again, or ask for the same thing in words.
        </p>
      ) : (
        <svg
          className="dgm__svg"
          width="100%"
          height={height}
          viewBox={`0 0 ${width} ${height}`}
          role="group"
          aria-label={`Diagram: ${spec.title}. ${spec.nodes.length} nodes. Arrow keys move between them.`}
          onPointerDown={onBackDown}
          onPointerMove={onMove}
          onPointerUp={onUp}
          onPointerCancel={onUp}
        >
          <defs>
            <marker
              id={arrow}
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="9"
              markerHeight="9"
              markerUnits="userSpaceOnUse"
              orient="auto-start-reverse"
            >
              <path className="dgm__head" d="M1 1.5L9 5L1 8.5z" />
            </marker>
          </defs>
          {placed ? (
            <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
              {groups.filter(seen).map((g) => (
                <g key={g.id} className="dgm__group" data-group={g.id}>
                  <rect x={g.x} y={g.y} width={g.w} height={g.h} rx={10} />
                  <text
                    x={g.x + 14}
                    y={g.y + 22}
                    className="dgm__group-label"
                    {...(isRtl(g.label) && { textAnchor: 'end', x: g.x + g.w - 40 })}
                  >
                    {wrapLabel(g.label, g.w - 60, G.font, 1).lines[0]}
                  </text>
                  <g
                    className="dgm__chev"
                    role="button"
                    tabIndex={-1}
                    aria-label={`Fold ${g.label}`}
                    aria-expanded
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={() => toggle(g.id)}
                  >
                    <rect x={g.x + g.w - 34} y={g.y + 6} width={24} height={24} rx={6} />
                    <path d={`M${g.x + g.w - 27} ${g.y + 15}l5 5 5-5`} />
                  </g>
                </g>
              ))}
              {placed.links.map((l) => {
                const a = byId.get(l.from);
                const b = byId.get(l.to);
                if (!a || !b || (!seen(a) && !seen(b))) return null;
                const style = LINK_KINDS[l.kind];
                const r = routeLink(a, b, a === b);
                const isLive = live?.has(`${l.from}>${l.to}`);
                const hot = selected === l.from || selected === l.to;
                const text = l.label
                  ? `${l.label}${l.count > 1 ? ` ×${l.count}` : ''}`
                  : l.count > 1
                    ? `×${l.count}`
                    : '';
                const w = text ? textWidth(text, G.linkFont) + 10 : 0;
                const lift = labelLift.get(l.key) ?? 0;
                return (
                  <g
                    key={l.key}
                    className="dgm__link"
                    data-kind={l.kind}
                    data-live={isLive || undefined}
                    data-hot={hot || undefined}
                  >
                    <title>{`${labelOf(l.from)} ${style.word} ${labelOf(l.to)}`}</title>
                    <path
                      d={r.d}
                      strokeWidth={style.weight}
                      {...(style.dash && { strokeDasharray: style.dash })}
                      markerEnd={`url(#${arrow})`}
                    />
                    {text ? (
                      <g className="dgm__link-label">
                        <rect x={r.mid.x - w / 2} y={r.mid.y + lift - 9} width={w} height={18} rx={4} />
                        <text x={r.mid.x} y={r.mid.y + lift + 4} textAnchor="middle">
                          {text}
                        </text>
                      </g>
                    ) : null}
                  </g>
                );
              })}
              {placed.nodes.filter(seen).map((n) => {
                const k = NODE_KINDS[n.kind];
                const top = n.y + (n.h - n.lines.length * G.lineHeight) / 2;
                const counts = inOut(n.id);
                return (
                  <g
                    key={n.id}
                    className="dgm__node"
                    data-node={n.id}
                    data-kind={n.kind}
                    data-selected={selected === n.id || undefined}
                    data-fold={n.holds !== undefined || undefined}
                    role="button"
                    tabIndex={tabId === n.id ? 0 : -1}
                    aria-pressed={selected === n.id}
                    aria-label={`${n.label}, ${n.holds !== undefined ? `group of ${n.holds} nodes` : k.word}, ${counts.in} in, ${counts.out} out`}
                    onPointerDown={(e) => onNodeDown(e, n.id)}
                    onFocus={() => setFocusId(n.id)}
                    onKeyDown={(e) => onNodeKey(e, n)}
                  >
                    {n.holds !== undefined ? (
                      <rect className="dgm__stack" x={n.x + 4} y={n.y + 4} width={n.w} height={n.h} rx={6} />
                    ) : null}
                    <rect
                      className="dgm__box"
                      x={n.x}
                      y={n.y}
                      width={n.w}
                      height={n.h}
                      rx={6}
                      strokeWidth={k.weight}
                    />
                    <g
                      className="dgm__glyph"
                      transform={`translate(${n.x + G.padX} ${n.y + (n.h - 16) / 2})`}
                    >
                      {k.glyph.map((d) => (
                        <path key={d} d={d} />
                      ))}
                    </g>
                    {n.lines.map((line, i) => {
                      const rtl = isRtl(line);
                      return (
                        <text
                          // biome-ignore lint/suspicious/noArrayIndexKey: lines are positional
                          key={i}
                          x={rtl ? n.x + n.w - G.padX : n.x + G.padX + G.glyphW}
                          y={top + i * G.lineHeight + G.lineHeight * 0.76}
                          {...(rtl && { textAnchor: 'start' as const, direction: 'rtl' as const })}
                        >
                          {line}
                        </text>
                      );
                    })}
                  </g>
                );
              })}
            </g>
          ) : null}
        </svg>
      )}

      {pick ? (
        <aside className="dgm__card" aria-label={`${pick.label}`}>
          <header>
            <span className="dgm__card-kind">
              {pick.holds !== undefined ? `Group of ${pick.holds}` : NODE_KINDS[pick.kind].word}
            </span>
            <button type="button" className="dgm__btn" aria-label="Close" onClick={() => setSelected(null)}>
              <Icon name="close" size={12} />
            </button>
          </header>
          <p className="dgm__card-name" dir="auto">
            {pick.label}
          </p>
          {specNode?.detail ? (
            <p className="dgm__card-detail" dir="auto">
              {specNode.detail}
            </p>
          ) : null}
          {specNode?.evidence ? (
            <p className="dgm__card-evidence">
              <code>
                {specNode.evidence.file}:{specNode.evidence.line}
                {specNode.evidence.end_line ? `-${specNode.evidence.end_line}` : ''}
              </code>
              {(specNode.evidence.commit ?? spec.commit) ? (
                <span className="mute">
                  {' '}
                  at {(specNode.evidence.commit ?? spec.commit ?? '').slice(0, 9)}
                </span>
              ) : null}
            </p>
          ) : null}
          <p className="dgm__card-meta mute">
            {pick.holds !== undefined ? null : `${inOut(pick.id).in} in, ${inOut(pick.id).out} out`}
            {pick.holds !== undefined ? (
              <button
                type="button"
                className="dgm__btn dgm__btn--word"
                onClick={() => {
                  setSelected(null);
                  toggle(pick.id);
                }}
              >
                Open this group
              </button>
            ) : null}
          </p>
        </aside>
      ) : null}

      {layoutProblems.length ? (
        <p className="dgm__note mute" role="note" title={layoutProblems.map((p) => p.message).join('\n')}>
          {layoutProblems.length === 1
            ? 'One thing in this layout is off.'
            : `${layoutProblems.length} things in this layout are off.`}{' '}
          Hover for what.
        </p>
      ) : null}

      <ul className="dgm__sr" aria-label="Links in this diagram">
        {spec.links.slice(0, 100).map((l) => (
          <li
            key={`${l.from}>${l.to}>${l.kind}`}
            className="sr-only"
          >{`${labelOf(l.from)} ${LINK_KINDS[l.kind].word} ${labelOf(l.to)}${l.label ? `, ${l.label}` : ''}`}</li>
        ))}
        {spec.links.length > 100 ? (
          <li className="sr-only">{`and ${spec.links.length - 100} more links`}</li>
        ) : null}
      </ul>
    </figure>
  );
}
