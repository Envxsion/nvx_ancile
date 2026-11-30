/**
 * ------------------------------------------------------------------
 *  Title    |  Building blocks: the flat shapes of a sketch
 *  Ref      |  roadmap DI1, GU3 (CMP1, CMP1c)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Draw one checked flat shape: rect, circle, ellipse,
 *           |  line, poly, path or text, and a `g` that moves and
 *           |  turns the shapes inside it.
 *  How      |  Every element is built here from the checked spec.
 *           |  Colour is a tone class (`sk-t-*`) that CSS maps to an
 *           |  Aperture token. A raised shape (depth 1 or 2) has a
 *           |  token gradient and a soft, offset shadow layer under
 *           |  it; a linear or radial fill is always a gradient. A
 *           |  line may carry an arrowhead at either end, drawn as a
 *           |  small triangle we compute (no marker, no reference).
 *           |  Strokes, fills and words carry `data-draw` and a
 *           |  `data-step` for surfaces/motion.ts.
 * ------------------------------------------------------------------
 */

import type { SketchShape } from '@nvx/contracts';
import type { ReactNode, SVGAttributes } from 'react';
import { type Attrs, type DrawCtx, FONT, f2, HEAD, LIFT, toneOf } from './sketch-ctx';
import { SolidNode } from './sketch-solids';
import { list, n, s } from './types';

/** The geometry of a shape, with the attributes it is given. A line has no inside, so it has no fill. */
function Geo({ sh, ...p }: { sh: SketchShape } & Attrs): ReactNode {
  const a = p as SVGAttributes<SVGElement>;
  switch (sh.type) {
    case 'rect':
      return (
        <rect x={n(sh.x)} y={n(sh.y)} width={n(sh.w)} height={n(sh.h)} rx={n(sh.r) || undefined} {...a} />
      );
    case 'circle':
      return <circle cx={n(sh.cx)} cy={n(sh.cy)} r={n(sh.r)} {...a} />;
    case 'ellipse':
      return <ellipse cx={n(sh.cx)} cy={n(sh.cy)} rx={n(sh.rx)} ry={n(sh.ry)} {...a} />;
    case 'line':
      return <line x1={n(sh.x1)} y1={n(sh.y1)} x2={n(sh.x2)} y2={n(sh.y2)} {...a} />;
    case 'poly': {
      const pts = list<[number, number]>(sh.points)
        .map(([x, y]) => `${x},${y}`)
        .join(' ');
      return sh.closed === true ? <polygon points={pts} {...a} /> : <polyline points={pts} {...a} />;
    }
    case 'path':
      return <path d={s(sh.d)} {...a} />;
    default:
      return null;
  }
}

/** An arrowhead at one end of a line: a small triangle pointing along it. */
function head(sh: SketchShape, at: 'end' | 'start'): string {
  const [x1, y1, x2, y2] = [n(sh.x1), n(sh.y1), n(sh.x2), n(sh.y2)];
  const [tx, ty, fx, fy] = at === 'end' ? [x2, y2, x1, y1] : [x1, y1, x2, y2];
  const d = Math.hypot(tx - fx, ty - fy) || 1;
  const ux = (tx - fx) / d;
  const uy = (ty - fy) / d;
  const bx = tx - ux * HEAD.len;
  const by = ty - uy * HEAD.len;
  return `${f2(tx)},${f2(ty)} ${f2(bx - uy * HEAD.half)},${f2(by + ux * HEAD.half)} ${f2(bx + uy * HEAD.half)},${f2(by - ux * HEAD.half)}`;
}

interface NodeProps {
  sh: SketchShape;
  /** The shape's place among its neighbours; solids and tags find it again by this. */
  index: number;
  step: number;
  ctx: DrawCtx;
  part?: string;
  /** The checked sketch's view, for a solid. */
  view?: Parameters<typeof SolidNode>[0]['view'];
}

/** One shape of a sketch, whatever its kind. */
export function ShapeNode({ sh, index, step, ctx, part, view }: NodeProps): ReactNode {
  if (sh.type === 'box' || sh.type === 'cylinder')
    return view ? <SolidNode sh={sh} step={step} ctx={ctx} part={part} view={view} /> : null;
  if (sh.type === 'g') {
    const [x, y, sc, rot] = [n(sh.x), n(sh.y), n(sh.scale, 1), n(sh.rotate)];
    const transform = `translate(${x} ${y})${rot ? ` rotate(${rot})` : ''}${sc !== 1 ? ` scale(${sc})` : ''}`;
    return (
      <g className="sk-g" transform={transform} data-shape="g">
        {list<SketchShape>(sh.shapes).map((c, k) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: a sketch's shapes never reorder
          <ShapeNode key={k} sh={c} index={k} step={step} ctx={ctx} />
        ))}
      </g>
    );
  }
  const tone = toneOf(sh);
  const depth = typeof sh.depth === 'number' ? sh.depth : 0;
  const fill = typeof sh.fill === 'string' ? sh.fill : '';
  const dash = sh.dash === 'dot' ? 'dot' : sh.dash === true ? '' : undefined;
  const hint = s(sh.label);
  if (sh.type === 'text') {
    return (
      <g className={`sk-s sk-t-${tone}`} data-shape="text" data-part={part}>
        <text
          className="sk-text"
          x={n(sh.x)}
          y={n(sh.y)}
          textAnchor={s(sh.anchor) === 'middle' ? 'middle' : s(sh.anchor) === 'end' ? 'end' : 'start'}
          data-size={s(sh.size) || 'm'}
          fontSize={FONT[s(sh.size)] ?? FONT.m}
          data-weight={sh.weight === 'bold' ? 'bold' : undefined}
          data-draw="text"
          data-step={step}
        >
          {s(sh.text)}
          {hint ? <title>{hint}</title> : null}
        </text>
      </g>
    );
  }
  const isLine = sh.type === 'line';
  const filled = fill !== '' && !isLine;
  // A raised shape and a linear or radial fill are gradients; soft and solid on the flat are a CSS colour.
  const gradient = filled && (depth > 0 || fill === 'linear' || fill === 'radial');
  const kind = fill === 'radial' ? 'r' : 'v';
  const arrow = isLine ? sh.arrow : undefined;
  return (
    <g
      className={`sk-s sk-t-${tone}`}
      data-shape={sh.type}
      data-depth={depth || undefined}
      data-part={part}
      data-index={index}
    >
      {depth > 0 ? (
        <g
          transform={`translate(${depth * LIFT.x} ${depth * LIFT.y})`}
          className="sk-shadow"
          filter={`url(#${ctx.soft})`}
        >
          <Geo
            sh={sh}
            className={filled ? 'sk-shade' : 'sk-shade sk-shade--line'}
            data-draw="pop"
            data-step={step}
          />
        </g>
      ) : null}
      {filled ? (
        <Geo
          sh={sh}
          className="sk-fill"
          data-fill={fill}
          data-depth={depth}
          fill={gradient ? `url(#${ctx.grad(tone, fill, kind)})` : undefined}
          data-draw="pop"
          data-step={step}
        />
      ) : null}
      <Geo
        sh={sh}
        className="sk-line"
        pathLength={dash === undefined ? 1 : undefined}
        data-dash={dash}
        data-draw="stroke"
        data-step={step}
      >
        {hint ? <title>{hint}</title> : null}
      </Geo>
      {isLine && (arrow === true || arrow === 'both') ? (
        <polygon className="sk-head" points={head(sh, 'end')} data-draw="pop" data-step={step} />
      ) : null}
      {isLine && (arrow === 'start' || arrow === 'both') ? (
        <polygon className="sk-head" points={head(sh, 'start')} data-draw="pop" data-step={step} />
      ) : null}
    </g>
  );
}
