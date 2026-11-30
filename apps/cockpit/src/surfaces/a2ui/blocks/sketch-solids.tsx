/**
 * ------------------------------------------------------------------
 *  Title    |  Building blocks: the solids of a sketch
 *  Ref      |  roadmap DI1, GU3 (CMP1c)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Draw a box or a cylinder the way a person would draw
 *           |  it: a top and two sides that take the light, an
 *           |  outline, and a soft shadow when it is raised.
 *  How      |  The faces come from the contracts' own maths, the same
 *           |  the checker used to fit the scene and to put the
 *           |  solids back to front, so what was checked is what is
 *           |  drawn. A face's colour is a class (`sk-face--top`,
 *           |  `--lit`, `--dim`) that CSS mixes from the tone and the
 *           |  Aperture light and shade; a cylinder's side is a
 *           |  gradient that runs across it. No raw colour.
 *  Note     |  A solid is `data-draw="pop"` for its faces and
 *           |  `stroke` for its outline, like any other shape.
 * ------------------------------------------------------------------
 */

import { type SketchShape, type SketchView, sketchBoxFaces, sketchCylinder } from '@nvx/contracts';
import type { ReactNode } from 'react';
import { type DrawCtx, LIFT, toneOf } from './sketch-ctx';
import { s } from './types';

interface SolidProps {
  sh: SketchShape;
  step: number;
  ctx: DrawCtx;
  part?: string;
  view: SketchView;
}

const ring = (pts: [number, number][]): string => `M ${pts.map(([x, y]) => `${x} ${y}`).join(' L ')} Z`;

export function SolidNode({ sh, step, ctx, part, view }: SolidProps): ReactNode {
  const tone = toneOf(sh);
  const depth = typeof sh.depth === 'number' ? sh.depth : 0;
  const fill = typeof sh.fill === 'string' ? sh.fill : '';
  const dash = sh.dash === 'dot' ? 'dot' : sh.dash === true ? '' : undefined;
  const hint = s(sh.label);
  const title = hint ? <title>{hint}</title> : null;
  const stroke = {
    className: 'sk-line',
    pathLength: dash === undefined ? 1 : undefined,
    'data-dash': dash,
    'data-draw': 'stroke',
    'data-step': step,
  } as const;
  const shadow = (children: ReactNode) =>
    depth > 0 ? (
      <g
        className="sk-shadow"
        transform={`translate(${depth * LIFT.x * 1.5} ${depth * LIFT.y * 1.5})`}
        filter={`url(#${ctx.soft})`}
      >
        {children}
      </g>
    ) : null;

  if (sh.type === 'box') {
    const g = sketchBoxFaces(sh, view);
    return (
      <g
        className={`sk-s sk-solid sk-t-${tone}`}
        data-shape="box"
        data-depth={depth || undefined}
        data-part={part}
      >
        {shadow(
          <polygon
            className="sk-shade"
            points={g.foot.map(([x, y]) => `${x},${y}`).join(' ')}
            data-draw="pop"
            data-step={step}
          />,
        )}
        {fill
          ? g.faces.map((f) => (
              <polygon
                key={f.shade}
                className={`sk-face sk-face--${f.shade}`}
                data-fill={fill === 'soft' ? 'soft' : 'solid'}
                points={f.pts.map(([x, y]) => `${x},${y}`).join(' ')}
                data-draw="pop"
                data-step={step}
              />
            ))
          : null}
        <path d={g.faces.map((f) => ring(f.pts)).join(' ')} {...stroke}>
          {title}
        </path>
      </g>
    );
  }

  const g = sketchCylinder(sh, view);
  const kind = fill === 'soft' ? 'soft' : 'solid';
  return (
    <g
      className={`sk-s sk-solid sk-t-${tone}`}
      data-shape="cylinder"
      data-depth={depth || undefined}
      data-part={part}
    >
      {shadow(
        <ellipse
          className="sk-shade"
          cx={g.foot.cx}
          cy={g.foot.cy}
          rx={g.foot.rx}
          ry={g.foot.ry}
          data-draw="pop"
          data-step={step}
        />,
      )}
      {fill ? (
        <>
          <path
            className="sk-face sk-face--side"
            d={g.side}
            fill={`url(#${ctx.grad(tone, kind, 'x')})`}
            data-draw="pop"
            data-step={step}
          />
          <ellipse
            className="sk-face sk-face--top"
            data-fill={kind}
            cx={g.top.cx}
            cy={g.top.cy}
            rx={g.top.rx}
            ry={g.top.ry}
            data-draw="pop"
            data-step={step}
          />
        </>
      ) : null}
      <path d={g.side} {...stroke}>
        {title}
      </path>
      <ellipse cx={g.top.cx} cy={g.top.cy} rx={g.top.rx} ry={g.top.ry} {...stroke} />
    </g>
  );
}
