/**
 * ------------------------------------------------------------------
 *  Title    |  Popover, HoverCard (the parts)
 *  Ref      |  UO1b · studies kit.css
 *           |  (.menu: the same raised face)
 *  ID       |  aperture
 * ------------------------------------------------------------------
 *  Purpose  |  The popovers family: one raised surface for a panel
 *           |  opened from a control (a hint, a picker, a usage card)
 *           |  and for a card shown while a pointer rests on a link (a
 *           |  citation, a claim), with an arrow when it points at
 *           |  something small.
 *  How      |  Radix Popover and HoverCard underneath (Escape, focus
 *           |  return, staying on screen). Content adds the family
 *           |  classes; `arrow` draws the pointer; `bare` keeps the
 *           |  behaviour and adds no look.
 *  Note     |  The face is clipped to its cut but leaves a band outside
 *           |  each straight edge, so the arrow is never clipped
 *           |  (popover.css). Arrow padding keeps it off the cut corners.
 * ------------------------------------------------------------------
 */

import * as HC from '@radix-ui/react-hover-card';
import * as RP from '@radix-ui/react-popover';
import type { ComponentPropsWithRef } from 'react';

const cx = (...parts: (string | false | null | undefined)[]): string => parts.filter(Boolean).join(' ');

/** Keeps the arrow clear of the cut corner. */
const ARROW_PAD = 14;

type Look = {
  /** Keep the behaviour, add no family look. */
  bare?: boolean;
  /** Point at the trigger with a small arrow. */
  arrow?: boolean;
};

function PopContent({
  bare,
  arrow,
  className,
  children,
  sideOffset = 8,
  collisionPadding = 8,
  arrowPadding = ARROW_PAD,
  ...rest
}: ComponentPropsWithRef<typeof RP.Content> & Look) {
  return (
    <RP.Content
      {...rest}
      sideOffset={sideOffset}
      collisionPadding={collisionPadding}
      arrowPadding={arrowPadding}
      className={bare ? className : cx('ap-pop', className)}
    >
      {children}
      {arrow ? <RP.Arrow className="ap-pop__arrow" width={12} height={6} /> : null}
    </RP.Content>
  );
}

function PopArrow({ className, width = 12, height = 6, ...rest }: ComponentPropsWithRef<typeof RP.Arrow>) {
  return <RP.Arrow {...rest} width={width} height={height} className={cx('ap-pop__arrow', className)} />;
}

/** A panel opened from a control: `Popover.Root`, `.Trigger`, `.Anchor`, `.Portal`, `.Content`, `.Arrow`, `.Close`. */
export const Popover = {
  Root: RP.Root,
  Trigger: RP.Trigger,
  Anchor: RP.Anchor,
  Portal: RP.Portal,
  Close: RP.Close,
  Content: PopContent,
  Arrow: PopArrow,
};

function CardContent({
  bare,
  arrow,
  className,
  children,
  sideOffset = 8,
  collisionPadding = 8,
  arrowPadding = ARROW_PAD,
  ...rest
}: ComponentPropsWithRef<typeof HC.Content> & Look) {
  return (
    <HC.Content
      {...rest}
      sideOffset={sideOffset}
      collisionPadding={collisionPadding}
      arrowPadding={arrowPadding}
      className={bare ? className : cx('ap-pop ap-pop--card', className)}
    >
      {children}
      {arrow ? <HC.Arrow className="ap-pop__arrow" width={12} height={6} /> : null}
    </HC.Content>
  );
}

function CardArrow({ className, width = 12, height = 6, ...rest }: ComponentPropsWithRef<typeof HC.Arrow>) {
  return <HC.Arrow {...rest} width={width} height={height} className={cx('ap-pop__arrow', className)} />;
}

/** A card shown while the pointer rests on its trigger (or it has focus): `HoverCard.Root`, `.Trigger`, `.Portal`, `.Content`, `.Arrow`. */
export const HoverCard = {
  Root: HC.Root,
  Trigger: HC.Trigger,
  Portal: HC.Portal,
  Content: CardContent,
  Arrow: CardArrow,
};
