/**
 * ------------------------------------------------------------------
 *  Title    |  Button, IconButton
 *  Ref      |  UO1a · studies kit.css (.b)
 *  ID       |  aperture
 * ------------------------------------------------------------------
 *  Purpose  |  The controls family: one button in every form a screen
 *           |  needs (secondary, primary, quiet, destructive, link,
 *           |  toolbar, icon-only, menu) with rest, hover, press,
 *           |  focus, disabled and busy drawn by button.css.
 *  How      |  A native <button> with the family's classes. Props set
 *           |  classes and ARIA only; every look is in button.css and
 *           |  reads tokens. `buttonClass()` gives the same classes to
 *           |  an element that must stay a link (<a>, a router Link)
 *           |  or a label, so it looks and answers the same.
 *  Note     |  Busy keeps the label, sets aria-busy and ignores clicks.
 *           |  A legacy `data-busy` attribute counts as busy too.
 *           |  IconButton (clarity pass): never under 32 px (44 on
 *           |  touch), must carry a name (`label`; a raw `aria-label`
 *           |  is a type error, `tip={false}` where the call site wraps
 *           |  its own Tip), and shows name and `shortcut` in a tooltip
 *           |  by default. The test clarityControls.test.tsx fails on
 *           |  an icon-only button with no name anywhere in the app.
 * ------------------------------------------------------------------
 */

import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react';
import { LabelTip } from './tooltip';

/** What the button is for. Signal violet is the primary only. */
export type ButtonVariant =
  | 'secondary'
  | 'primary'
  | 'quiet'
  | 'danger'
  | 'link'
  | 'link-danger'
  | 'link-quiet'
  | 'bar';
export type ButtonSize = 'xs' | 'sm' | 'md' | 'lg';

export interface ButtonLook {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Square, icon only: give it an aria-label. */
  icon?: boolean;
  /** Full width of its container. */
  block?: boolean;
}

const cx = (...parts: (string | false | null | undefined)[]): string => parts.filter(Boolean).join(' ');

/** The family's classes, for an element that cannot be a <button> (a link, a label). */
export function buttonClass(
  { variant = 'secondary', size = 'md', icon, block }: ButtonLook = {},
  extra?: string,
): string {
  return cx(
    'ap-btn',
    // A text action carries the link form too, so a screen can place every one of them with one class.
    variant.startsWith('link-') && 'ap-btn--link',
    `ap-btn--${variant}`,
    size !== 'md' && `ap-btn--${size}`,
    icon && 'ap-btn--icon',
    block && 'ap-btn--block',
    extra,
  );
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement>, ButtonLook {
  /** Working: the label stays, a crescent waxes beside it, clicks are ignored. */
  busy?: boolean;
  /** Opens a menu: a chevron after the label and aria-haspopup. */
  menu?: boolean;
  ref?: Ref<HTMLButtonElement>;
  'data-busy'?: unknown;
}

function Crescent() {
  return (
    <svg className="ap-btn__busy" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
      <circle cx="8" cy="8" r="6" fill="none" strokeWidth="2" />
    </svg>
  );
}

function Chevron() {
  return (
    <svg className="ap-btn__chev" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
      <path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}

export function Button({
  variant,
  size,
  icon,
  block,
  busy,
  menu,
  className,
  type = 'button',
  children,
  onClick,
  ...rest
}: ButtonProps) {
  const legacy = rest['data-busy'];
  // A caller's own aria-busy means busy too, so it is never dropped by the one this button writes.
  const asked = rest['aria-busy'];
  const working =
    Boolean(busy) ||
    (legacy !== undefined && legacy !== null && legacy !== false) ||
    asked === true ||
    asked === 'true';
  const body: ReactNode = (
    <>
      {working ? <Crescent /> : null}
      {children}
      {menu ? <Chevron /> : null}
    </>
  );
  return (
    <button
      type={type}
      {...rest}
      className={buttonClass({ variant, size, icon, block }, className)}
      aria-busy={working || undefined}
      aria-haspopup={menu ? (rest['aria-haspopup'] ?? 'menu') : rest['aria-haspopup']}
      data-busy={working ? '' : undefined}
      onClick={working ? (e) => e.preventDefault() : onClick}
    >
      {body}
    </button>
  );
}

/**
 * An icon-only button always has a name: `label`, or `aria-labelledby` for a name already on the page. A raw
 * `aria-label` is a type error here: it would name the button but give it no tooltip. A call site that wraps its
 * own Tip, or shows its own `title`, says `label` and `tip={false}`.
 */
type IconName =
  | { label: string; 'aria-label'?: never }
  | { label?: undefined; 'aria-label'?: never; 'aria-labelledby': string };

export type IconButtonProps = Omit<ButtonProps, 'icon' | 'aria-label'> &
  IconName & {
    children?: ReactNode;
    /** The keys that do the same, as they are written for this computer ("Ctrl K"); shown beside the name. */
    shortcut?: string | readonly string[];
    /** `false` where the control sits in a Tip or a menu trigger that already carries one. */
    tip?: boolean;
    /** Which side the tooltip opens on. */
    tipSide?: 'top' | 'bottom' | 'left' | 'right';
  };

/**
 * Icon only, in the toolbar form unless told otherwise. It is never smaller than 32 px (44 px on touch, in the
 * CSS), has to carry a name, and, given `label`, shows that name with its `shortcut` in a tooltip by default.
 * A call site that wraps its own Tip (or keeps a longer `title`) passes `tip={false}`: nothing is said twice.
 */
export function IconButton({ variant = 'bar', label, shortcut, tip, tipSide, ...props }: IconButtonProps) {
  const button = <Button variant={variant} icon {...props} {...(label ? { 'aria-label': label } : {})} />;
  // The tooltip is for a button named with `label`; `tip={false}` leaves it to a Tip the caller already drew.
  // The wrapper is there whether or not the button is disabled, so a button that turns off keeps its place.
  if (!label || tip === false) return button;
  return (
    <LabelTip label={label} {...(shortcut ? { shortcut } : {})} {...(tipSide ? { side: tipSide } : {})}>
      {button}
    </LabelTip>
  );
}
