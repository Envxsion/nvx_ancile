/**
 * ------------------------------------------------------------------
 *  Title    |  Building blocks: sketch, a safe vector drawing
 *  Ref      |  roadmap DI1, GU3 (CMP1, CMP1c)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One drawing block a model composes into a card: the
 *           |  pins of a chip, a map, a neuron, a network, a layout, a
 *           |  board in three dimensions. It draws at the card's
 *           |  width, scaled from a w by h canvas, never at a fixed
 *           |  pixel size.
 *  How      |  Every element is built here from the checked spec
 *           |  (sketch-shapes.tsx for the flat shapes and `g`,
 *           |  sketch-solids.tsx for box and cylinder, and
 *           |  sketch-callouts.tsx for tags). Colour is a tone class
 *           |  (`sk-t-*`) that CSS maps to an Aperture token; there is
 *           |  no inline colour, no raw SVG and no link, image or
 *           |  foreignObject. Strokes, fills and words carry
 *           |  `data-draw` and a `data-step`, which surfaces/motion.ts
 *           |  reads: strokes trace, fills grow from their centre,
 *           |  words follow their shape; a group is one step. The
 *           |  picture is `role="img"` with a label built from its
 *           |  title, labels, tags and words, and a hidden list
 *           |  carries the words for a screen reader. With callouts
 *           |  the picture is a group instead, so each callout is a
 *           |  button a keyboard can reach (sketch-parts.ts).
 *  Note     |  The whole drawing is built once per spec: a pointer
 *           |  moving over it changes classes, it never draws again.
 * ------------------------------------------------------------------
 */

import {
  type SketchShape,
  type SketchView,
  sketchLayoutTags,
  sketchSceneBounds,
  sketchTagEntries,
} from '@nvx/contracts';
import { useId, useMemo, useRef } from 'react';
import { Callouts } from './sketch-callouts';
import { type DrawCtx, type GradKind, stepsOf } from './sketch-ctx';
import { partOf, taggedGroupsOf, usePartFocus } from './sketch-parts';
import { ShapeNode } from './sketch-shapes';
import type { BlockProps } from './types';
import { list, n, s } from './types';

/** The spoken name of a part: its label, its tag, or the words it carries, once each. */
function spokenWords(shapes: SketchShape[]): string[] {
  const out: string[] = [];
  const walk = (all: SketchShape[]) => {
    for (const sh of all) {
      out.push(s(sh.label), s(sh.tag), sh.type === 'text' ? s(sh.text) : '');
      if (sh.type === 'g') walk(list<SketchShape>(sh.shapes));
    }
  };
  walk(shapes);
  return [...new Set(out.filter(Boolean))];
}

export function SketchBlock({ b }: BlockProps) {
  const uid = useId().replace(/[^A-Za-z0-9_-]/g, '');
  const svg = useRef<SVGSVGElement>(null);
  const focus = usePartFocus(svg);
  const w = n(b.w, 320);
  const h = n(b.h, 240);
  const title = s(b.title);

  const built = useMemo(() => {
    const shapes = list<SketchShape>(b.shapes);
    const view = b.view && typeof b.view === 'object' ? (b.view as SketchView) : undefined;
    const { step, count } = stepsOf(shapes);
    const grads = new Set<string>();
    const ctx: DrawCtx = {
      grad: (tone: string, fill: string, kind: GradKind) => {
        grads.add(`${tone}:${fill}:${kind}`);
        return `${uid}-${tone}-${fill}-${kind}`;
      },
      soft: `${uid}-soft`,
    };
    // Callouts: each tag goes to the side its part is on, a label of a side clear of the next.
    const solids = view ? shapes.filter((sh) => sh.type === 'box' || sh.type === 'cylinder') : [];
    const bounds = view && solids.length ? sketchSceneBounds(solids, view) : undefined;
    const sceneMid = bounds ? (bounds.x0 + bounds.x1) / 2 : w / 2;
    const tags = sketchLayoutTags(sketchTagEntries(shapes, view, sceneMid, w / 2), { w, h });
    const taggedGroups = taggedGroupsOf(shapes);
    const partAt = (i: number) => partOf(shapes[i] as SketchShape, i, taggedGroups);
    const nodes = shapes.map((sh, i) => (
      // biome-ignore lint/suspicious/noArrayIndexKey: a sketch's shapes never reorder
      <ShapeNode key={i} sh={sh} index={i} step={step[i] as number} ctx={ctx} part={partAt(i)} view={view} />
    ));
    const spoken = spokenWords(shapes);
    return { shapes, nodes, tags, partAt, count, grads, spoken };
  }, [b.shapes, b.view, uid, w, h]);

  const { shapes, nodes, tags, partAt, count, grads, spoken } = built;
  const label = [title, ...spoken].filter(Boolean).join('. ').slice(0, 600) || 'A drawing';
  const hasTags = tags.length > 0;
  const ground = s(b.ground) && s(b.ground) !== 'none' ? s(b.ground) : undefined;

  return (
    <figure className="cb-sketch" data-sketch="">
      {title ? <p className="cb-sketch__title">{title}</p> : null}
      <div className="cb-sketch__stage" data-ground={ground}>
        <svg
          ref={svg}
          className="cb-sketch__svg"
          viewBox={`0 0 ${w} ${h}`}
          preserveAspectRatio="xMidYMid meet"
          role={hasTags ? 'group' : 'img'}
          aria-label={label}
          data-steps={count}
          {...focus}
        >
          <g aria-hidden={hasTags ? true : undefined}>{nodes}</g>
          {hasTags ? <Callouts tags={tags} shapes={shapes} partOf={partAt} step={count} /> : null}
          <defs>
            <filter id={`${uid}-soft`} x="-30%" y="-30%" width="160%" height="160%">
              <feGaussianBlur stdDeviation="2" />
            </filter>
            {[...grads].map((g) => {
              const [tone, fill, kind] = g.split(':') as [string, string, GradKind];
              const id = `${uid}-${tone}-${fill}-${kind}`;
              const stops = (
                <>
                  <stop offset="0" className="sk-stop sk-stop--hi" />
                  {kind === 'v' ? null : (
                    <stop offset={kind === 'x' ? 0.38 : 0.55} className="sk-stop sk-stop--mid" />
                  )}
                  <stop offset="1" className="sk-stop sk-stop--lo" />
                </>
              );
              return kind === 'r' ? (
                <radialGradient
                  key={g}
                  id={id}
                  className={`sk-grad sk-t-${tone}`}
                  data-fill={fill}
                  data-kind={kind}
                  cx="0.36"
                  cy="0.3"
                  r="0.8"
                >
                  {stops}
                </radialGradient>
              ) : (
                <linearGradient
                  key={g}
                  id={id}
                  className={`sk-grad sk-t-${tone}`}
                  data-fill={fill}
                  data-kind={kind}
                  x1="0"
                  y1="0"
                  x2={kind === 'x' ? '1' : '0'}
                  y2={kind === 'x' ? '0' : '1'}
                >
                  {stops}
                </linearGradient>
              );
            })}
          </defs>
        </svg>
      </div>
      {spoken.length ? (
        <ul className="cb-sketch__words">
          {spoken.map((x) => (
            <li key={x} className="cb-sr">
              {x}
            </li>
          ))}
        </ul>
      ) : null}
    </figure>
  );
}
