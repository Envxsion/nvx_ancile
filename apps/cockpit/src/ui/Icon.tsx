/**
 * ------------------------------------------------------------------
 *  Title    |  Icons
 *  Ref      |  D13 · ui/icons/ (the glyphs) · styles/icons.css
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The family's hand-drawn line set, drawn for Ancile:
 *           |  16 grid, one pen, round caps, currentColor, no fill.
 *           |  No icon library, so every glyph sits on the same pen,
 *           |  and no icon means two different actions on a surface
 *           |  (test/iconTwins.test.ts).
 *  How      |  <Icon name size label className /> as before. The
 *           |  glyph is cut for the size: 12, 16, 20, 24 or 32, each
 *           |  with its own pen weight, and a simpler drawing at 12
 *           |  where it would clog. A glyph may carry an accent and a
 *           |  glint; on Pro they are gold and saffron (the duotone
 *           |  style, icons.css), and one ink otherwise.
 *           |  Animated variants take D11's intents from the CSS
 *           |  variables on <html>, so each follows the world, the
 *           |  motion form and the fidelity in force:
 *           |    motion="draw"   the pen draws on (Acknowledge)
 *           |    motion="settle" the seal lands, then its tick draws
 *           |                    (Acknowledge)
 *           |    motion="morph"  one glyph becomes another, `to` and
 *           |                    `on` (Transform): play to stop
 *           |    motion="turn"   the tool cog, a tooth at a time
 *           |                    while `playing` (Think)
 *           |    motion="wax"    the thinking crescent takes up a
 *           |                    pearl at a time while `playing`
 *           |                    (Think)
 *           |  Reduced motion and Still show the end state; loops
 *           |  run only where the fidelity keeps loops.
 *  Note     |  The mark is not an icon (@nvx/aperture, mark.tsx).
 * ------------------------------------------------------------------
 */

import { type CSSProperties, Fragment } from 'react';
import { cutOf, GLYPHS, type Glyph, type IconName, isIconName, STROKE_OF } from './icons';

export { type IconName, isIconName };

export type IconMotion = 'draw' | 'settle' | 'morph' | 'turn' | 'wax';

export interface IconProps {
  name: IconName;
  size?: number;
  label?: string;
  className?: string;
  /** An animated variant (see above). Without it the icon is still. */
  motion?: IconMotion;
  /** morph: the glyph it becomes. */
  to?: IconName;
  /** morph: show `to` (true) or `name` (false). */
  on?: boolean;
  /** turn and wax: the work is running. */
  playing?: boolean;
}

/** One glyph's strokes: the pen, then the accent, then the glint's dots. */
function Strokes({ glyph, cut, drawn, dots }: { glyph: Glyph; cut: number; drawn: boolean; dots: boolean }) {
  const d = cut === 12 && glyph.d12 ? glyph.d12 : glyph.d;
  const pl = drawn ? { pathLength: 1 } : {};
  return (
    <Fragment>
      <path className="icon__d" d={d} {...pl} />
      {glyph.a ? <path className="icon__a" d={glyph.a} {...pl} /> : null}
      {glyph.g ? (
        dots ? (
          // One path to a dot, so each can take its turn.
          glyph.g
            .split(/(?=M)/)
            .map((seg, i) => (
              <path key={seg} className="icon__g" d={seg} style={{ '--i': i } as CSSProperties} />
            ))
        ) : (
          <path className="icon__g" d={glyph.g} />
        )
      ) : null}
    </Fragment>
  );
}

export function Icon({ name, size = 16, label, className, motion, to, on, playing }: IconProps) {
  const cut = cutOf(size);
  const glyph = GLYPHS[name];
  const drawn = motion === 'draw' || motion === 'settle';
  return (
    <svg
      className={['icon', className].filter(Boolean).join(' ')}
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={STROKE_OF[cut]}
      strokeLinecap="round"
      strokeLinejoin="round"
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      data-icon={name}
      data-cut={cut}
      data-flip={glyph.flip ? '' : undefined}
      data-anim={motion}
      data-playing={playing ? '' : undefined}
      data-on={motion === 'morph' && on ? '' : undefined}
    >
      {motion === 'morph' && to && GLYPHS[to] ? (
        <>
          <g className="icon__from">
            <Strokes glyph={glyph} cut={cut} drawn={false} dots={false} />
          </g>
          <g className="icon__to">
            <Strokes glyph={GLYPHS[to]} cut={cut} drawn={false} dots={false} />
          </g>
        </>
      ) : (
        <Strokes glyph={glyph} cut={cut} drawn={drawn} dots={motion === 'wax'} />
      )}
    </svg>
  );
}
