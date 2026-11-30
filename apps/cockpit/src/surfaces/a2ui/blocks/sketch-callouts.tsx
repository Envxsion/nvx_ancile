/**
 * ------------------------------------------------------------------
 *  Title    |  Building blocks: the callouts of a sketch
 *  Ref      |  roadmap DI1, GU3 (CMP1c)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A shape with a `tag` is named at the side of the
 *           |  drawing with a leader line to the part. Each callout is
 *           |  a button: point at it or tab to it and the part and
 *           |  its label come forward; press it to keep them there.
 *  How      |  The place of each label and leader comes from the
 *           |  contracts' layout, which keeps labels of a side apart
 *           |  and inside the canvas. A callout is `role="button"`
 *           |  with the part's name and whether it is held; its hit
 *           |  area is a rect behind the words, so it is easy to
 *           |  hit at the drawing's own scale.
 *  Note     |  TODO(phase-5): in a card narrower than about 420px the
 *           |  words scale down with the drawing; list the callouts
 *           |  under it there instead of at its sides.
 * ------------------------------------------------------------------
 */

import { SKETCH_TAG, type SketchShape, type SketchTagLayout } from '@nvx/contracts';
import type { ReactNode } from 'react';
import { f2 } from './sketch-ctx';
import { s } from './types';

interface Props {
  tags: SketchTagLayout[];
  shapes: SketchShape[];
  /** The part each tagged shape belongs to (sketch-parts.ts), by the shape's place. */
  partOf: (index: number) => string | undefined;
  /** The step the callouts fade in on: after the shapes. */
  step: number;
}

export function Callouts({ tags, shapes, partOf, step }: Props): ReactNode {
  return tags.map((t) => {
    const i = Number(t.key);
    const sh = shapes[i] as SketchShape;
    const tone = typeof sh.tone === 'string' ? sh.tone : 'ink';
    const label = s(sh.label);
    const width = Math.ceil(t.text.length * SKETCH_TAG.size * 0.58) + 2;
    const x = t.side === 'left' ? t.tx - 3 : t.tx - width - 3;
    const part = partOf(i);
    const [ax, ay] = t.at;
    return (
      <g
        key={t.key}
        className={`sk-tag sk-t-${tone}`}
        data-part={part}
        role="button"
        tabIndex={0}
        aria-pressed="false"
        aria-label={label && label !== t.text ? `${t.text}: ${label}` : t.text}
      >
        <rect className="sk-hit" x={f2(x)} y={f2(t.ty - 15)} width={width + 6} height={21} rx={5} />
        <polyline
          className="sk-leader"
          points={t.leader.map(([px, py]) => `${f2(px)},${f2(py)}`).join(' ')}
          pathLength={1}
          data-draw="stroke"
          data-step={step}
        />
        <circle className="sk-dot" cx={f2(ax)} cy={f2(ay)} r={2.6} data-draw="pop" data-step={step} />
        <text
          className="sk-tagtext"
          x={t.tx}
          y={f2(t.ty)}
          textAnchor={t.side === 'left' ? 'start' : 'end'}
          fontSize={SKETCH_TAG.size}
          data-draw="text"
          data-step={step}
        >
          {t.text}
        </text>
      </g>
    );
  });
}
