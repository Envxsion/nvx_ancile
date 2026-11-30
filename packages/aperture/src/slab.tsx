/**
 * ------------------------------------------------------------------
 *  Title    |  Slab
 *  Ref      |  DX3 (spec DX3 §5)
 *  ID       |  aperture
 * ------------------------------------------------------------------
 *  Purpose  |  A tile with thickness: the structure the material
 *           |  language draws on (cast, contact, side, edge, face),
 *           |  plus the edition and privacy edges.
 *  How      |  Renders the layers materials.css styles; every look
 *           |  comes from tokens and from data attributes on <html>
 *           |  (data-theme, data-fid, data-material). Props set data
 *           |  attributes on the slab and one custom property, --cut.
 *           |  Content goes in the face.
 *  Note     |  The face clips to the cut, so anything that must not be
 *           |  clipped (focus, popovers) draws inside it or is portalled.
 * ------------------------------------------------------------------
 */

import type { CSSProperties, HTMLAttributes, ReactNode } from 'react';

export type SlabCut = 'xs' | 's' | 'm' | 'l';
export type SlabLayer = 2 | 3 | 4;
export type SlabMaterial = 'solid' | 'air' | 'raise';

export interface SlabProps extends Omit<HTMLAttributes<HTMLDivElement>, 'children'> {
  /** Size of the cut corners: xs chips, s controls, m tiles (default), l dialogs. */
  cut?: SlabCut;
  /** Depth layer: 2 tiles and panels (default), 3 raised or held, 4 floating. */
  layer?: SlabLayer;
  /** solid (default), air (frosted glass in Beautiful), raise (a lifted face). */
  material?: SlabMaterial;
  /** Drift by Day, a breathing rim by Night, while something is live. */
  live?: boolean;
  /** The Pro edge. */
  edition?: 'free' | 'pro';
  /** The private edge. */
  privacy?: 'public' | 'private';
  /** Being dragged or resized: drops blur and cast until it lands. */
  moving?: boolean;
  /** Props for the face, the element that holds the content. */
  faceProps?: HTMLAttributes<HTMLDivElement>;
  /** Marks drawn outside the face, so its clip never cuts them (a tile's dock marks, UO1c). */
  outside?: ReactNode;
  children?: ReactNode;
}

export function Slab({
  cut = 'm',
  layer = 2,
  material = 'solid',
  live = false,
  edition = 'free',
  privacy = 'public',
  moving = false,
  faceProps,
  outside,
  className,
  style,
  children,
  ...rest
}: SlabProps) {
  const vars = { '--cut': `var(--cut-${cut})`, ...style } as CSSProperties;
  return (
    <div
      {...rest}
      className={className ? `slab ${className}` : 'slab'}
      style={vars}
      data-depth={layer}
      data-mat={material}
      data-live={live ? '' : undefined}
      data-edition={edition === 'pro' ? 'pro' : undefined}
      data-privacy={privacy === 'private' ? 'private' : undefined}
      data-moving={moving ? '' : undefined}
    >
      <i className="slab__cast" aria-hidden="true" />
      <i className="slab__contact" aria-hidden="true" />
      <i className="slab__side" aria-hidden="true" />
      <i className="slab__edge" aria-hidden="true" />
      <div
        {...faceProps}
        className={faceProps?.className ? `slab__face ${faceProps.className}` : 'slab__face'}
      >
        {children}
      </div>
      <i className="slab__crown" aria-hidden="true" />
      <i className="slab__rails" aria-hidden="true" />
      {outside}
    </div>
  );
}
