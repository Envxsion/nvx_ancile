/**
 * ------------------------------------------------------------------
 *  Title    |  Model mark
 *  Ref      |  MI1 (spec SB4) · models/identity.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The small mark that says which model wrote or ran
 *           |  something: a shape for its family, the family's colour,
 *           |  and the model's initials.
 *  How      |  An inline SVG in a 20 by 20 box. Colour comes from the
 *           |  identity ramp tokens (--s-*) through --hue; the initials
 *           |  use the ramp-ink mix, which passes contrast in both
 *           |  worlds. The shape repeats what the colour says, so the
 *           |  mark reads without colour. The name shows on hover and
 *           |  focus; with `decorative` (the name is written next to
 *           |  it) the mark is hidden from screen readers.
 *  Note     |  A tooltip is used only when the mark stands alone.
 * ------------------------------------------------------------------
 */

import type { CSSProperties } from 'react';
import { hueVar } from '../lib/format';
import type { Hue } from '../lib/types';
import { familyShape, initialsOf, type MarkShape, SHAPE_PATHS } from '../models/mark';

export interface ModelMarkProps {
  name: string;
  /** The model's family as its provider names it. */
  family?: string | null | undefined;
  hue: Hue;
  /** Pixels: 20 beside text, 16 where space is tight (a chip in a bar), 24 on its own. */
  size?: 16 | 20 | 24;
  /** The name is written next to the mark: hide the mark from screen readers and skip the title. */
  decorative?: boolean;
}

function Shape({ shape }: { shape: MarkShape }) {
  const p = SHAPE_PATHS[shape];
  if (shape === 'circle') return <circle cx="10" cy="10" r="8.6" />;
  if (shape === 'square') return <rect x="2" y="2" width="16" height="16" rx="3.2" />;
  return <polygon points={p.points} strokeLinejoin="round" />;
}

export function ModelMark({ name, family, hue, size = 20, decorative = false }: ModelMarkProps) {
  const shape = familyShape(family);
  const initials = initialsOf(name);
  return (
    <svg
      className="mmark"
      data-shape={shape}
      width={size}
      height={size}
      viewBox="0 0 20 20"
      style={{ '--hue': hueVar(hue) } as CSSProperties}
      {...(decorative ? { 'aria-hidden': true } : { role: 'img', 'aria-label': name })}
      focusable="false"
    >
      <title>{name}</title>
      <g className="mmark__shape">
        <Shape shape={shape} />
      </g>
      <text className="mmark__initials" x="10" y={SHAPE_PATHS[shape].y} textAnchor="middle" fontSize={8.4}>
        {initials}
      </text>
    </svg>
  );
}
