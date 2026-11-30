/**
 * ------------------------------------------------------------------
 *  Title    |  Tile
 *  Ref      |  UO1c · DX1 (depth, the
 *           |  microinteraction table) · studies base.css (.thead),
 *           |  kit.css (.bastion)
 *  ID       |  aperture
 * ------------------------------------------------------------------
 *  Purpose  |  The tile family: a working surface on the slab, with
 *           |  its head (tabs, the name, the actions), its dock marks
 *           |  and the focus line, carrying the UR3 contract's intent
 *           |  and minimum size, the live light and the privacy and
 *           |  edition edges.
 *  How      |  `Tile` draws a `Slab` (layer 2, 3 while held; cut m)
 *           |  with the head first and the body under it. tile.css
 *           |  draws rest, hover (dock marks), press (the dip), the
 *           |  focus line (`focused`: the pane in use) and live. The
 *           |  `back` slot is held hidden for PX1's flip, and
 *           |  `onFold` reaches the head through `useTile()`, so a
 *           |  fold can start from anything in the tile.
 *  Note     |  A tile is not a raised layer: no cast shadow while
 *           |  idle, only the contact shadow by Day and a lit rim by
 *           |  Night (DX1 §04). A live tile casts again. The focus
 *           |  line is the one place a tile spends the signal.
 * ------------------------------------------------------------------
 */

import { createContext, type HTMLAttributes, type ReactNode, useContext, useMemo } from 'react';
import { Slab, type SlabMaterial, type SlabProps } from './slab';

/** What kind of tile it is (DX1 §10, UR3): how it reads, and how the tiler weighs it. */
export type TileIntent = 'read' | 'write' | 'watch' | 'inspect' | 'transient';

export interface TileProps extends Omit<SlabProps, 'cut' | 'layer' | 'children' | 'outside'> {
  /** The contract's intent, written on the tile (`data-intent`). */
  intent: TileIntent;
  /** The contract's minimum size in CSS pixels; the tiler never draws the tile smaller. */
  minSize?: { w: number; h: number };
  /** The tile in use: a violet line along its top edge, joined to its live tab. */
  focused?: boolean;
  /** Picked up (dragged): layer 3, and no blur or cast while it moves. */
  held?: boolean;
  /** The head: tabs, the name, the mark and the actions, in reading order. */
  head?: ReactNode;
  headProps?: HTMLAttributes<HTMLDivElement>;
  /** The tile's back (its own settings). Held hidden until PX1's flip shows it. */
  back?: ReactNode;
  /** Fold the tile into the bar. Anything inside reaches it through `useTile().fold`. */
  onFold?: () => void;
  /** Dock marks on the sides while the head is under the pointer (default on). */
  docks?: boolean;
  material?: SlabMaterial;
  children?: ReactNode;
}

interface TileApi {
  focused: boolean;
  /** Undefined when the tile cannot fold (the screen itself never folds). */
  fold: (() => void) | undefined;
}

const TileContext = createContext<TileApi>({ focused: false, fold: undefined });

/** The tile around this element: whether it is in use, and its fold (PX1's hook). */
export function useTile(): TileApi {
  return useContext(TileContext);
}

const cx = (...parts: (string | false | null | undefined)[]): string => parts.filter(Boolean).join(' ');

/** For content placed over a tile's body from outside it: the tile's cut at its foot. */
export const tileFootClass = 'ap-tile-foot';

export function Tile({
  intent,
  minSize,
  focused = false,
  held = false,
  head,
  headProps,
  back,
  onFold,
  docks = true,
  material = 'solid',
  moving,
  className,
  faceProps,
  children,
  ...rest
}: TileProps) {
  const api = useMemo<TileApi>(() => ({ focused, fold: onFold }), [focused, onFold]);
  return (
    <Slab
      {...rest}
      cut="m"
      layer={held ? 3 : 2}
      material={material}
      moving={moving || held}
      className={cx('ap-tile', className)}
      data-intent={intent}
      data-focused={focused || undefined}
      data-held={held || undefined}
      data-min-w={minSize?.w}
      data-min-h={minSize?.h}
      faceProps={{ ...faceProps, className: cx('ap-tile__face', faceProps?.className) }}
      outside={
        docks ? (
          <>
            <i className="ap-tile__dock" data-side="left" aria-hidden="true" />
            <i className="ap-tile__dock" data-side="right" aria-hidden="true" />
          </>
        ) : null
      }
    >
      <TileContext.Provider value={api}>
        {head ? (
          <div {...headProps} className={cx('ap-tile__head', headProps?.className)}>
            {head}
          </div>
        ) : null}
        {children !== undefined && children !== null ? <div className="ap-tile__body">{children}</div> : null}
        {back ? (
          <div className="ap-tile__back" hidden>
            {back}
          </div>
        ) : null}
      </TileContext.Provider>
    </Slab>
  );
}
