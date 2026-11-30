/**
 * ------------------------------------------------------------------
 *  Title    |  DropdownMenu, ContextMenu (the parts)
 *  Ref      |  UO1b · studies kit.css
 *           |  (.menu, .mi, .msep)
 *  ID       |  aperture
 * ------------------------------------------------------------------
 *  Purpose  |  The menus family: one raised surface for a "more"
 *           |  button's menu and a right-click menu, with items, a
 *           |  check item, a radio item, separators, a label, a
 *           |  submenu, a danger item and a shortcut hint.
 *  How      |  Radix DropdownMenu and ContextMenu underneath: the
 *           |  arrow keys, Home, End, type-ahead, a submenu on the
 *           |  right arrow, Escape and focus return are theirs. Each
 *           |  part adds the family classes (menu.css); a check or
 *           |  radio item draws its own tick or dot in the icon column.
 *  Note     |  The context-menu kit is its own module
 *           |  (context-menu.tsx), so a screen with only "more"
 *           |  buttons never carries it.
 * ------------------------------------------------------------------
 */

import * as DM from '@radix-ui/react-dropdown-menu';
import type { ComponentPropsWithRef, ReactNode } from 'react';

const cx = (...parts: (string | false | null | undefined)[]): string => parts.filter(Boolean).join(' ');

/** The kit both menus share the shape of (Radix's dropdown and context menus have the same parts). */
export type MenuKit = typeof DM;

type ItemExtra = {
  /** Deletes, removes or revokes: drawn in the fail colour. */
  danger?: boolean;
};

const Tick = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
    <path
      d="M2.5 6.3l2.4 2.4 4.6-5.2"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
    />
  </svg>
);
const Chevron = () => (
  <svg className="ap-menu__chev" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
    <path
      d="M4.5 2.5L8 6l-3.5 3.5"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
    />
  </svg>
);

/** The family's parts over one Radix kit. */
export function menuParts(K: MenuKit) {
  function Content({
    className,
    sideOffset = 6,
    collisionPadding = 8,
    ...rest
  }: ComponentPropsWithRef<typeof DM.Content>) {
    return (
      <K.Content
        {...rest}
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
        className={cx('ap-menu', className)}
      />
    );
  }
  function SubContent({
    className,
    sideOffset = 4,
    alignOffset = -5,
    collisionPadding = 8,
    ...rest
  }: ComponentPropsWithRef<typeof DM.SubContent>) {
    return (
      <K.SubContent
        {...rest}
        sideOffset={sideOffset}
        alignOffset={alignOffset}
        collisionPadding={collisionPadding}
        className={cx('ap-menu ap-menu--sub', className)}
      />
    );
  }
  function Item({ className, danger, ...rest }: ComponentPropsWithRef<typeof DM.Item> & ItemExtra) {
    return <K.Item {...rest} className={cx('ap-menu__item', className)} data-danger={danger || undefined} />;
  }
  function CheckboxItem({ className, children, ...rest }: ComponentPropsWithRef<typeof DM.CheckboxItem>) {
    return (
      <K.CheckboxItem {...rest} className={cx('ap-menu__item ap-menu__item--check', className)}>
        <span className="ap-menu__mark" data-shape="box" aria-hidden="true">
          <K.ItemIndicator>
            <Tick />
          </K.ItemIndicator>
        </span>
        {children}
      </K.CheckboxItem>
    );
  }
  function RadioItem({ className, children, ...rest }: ComponentPropsWithRef<typeof DM.RadioItem>) {
    return (
      <K.RadioItem {...rest} className={cx('ap-menu__item ap-menu__item--check', className)}>
        <span className="ap-menu__mark" data-shape="ring" aria-hidden="true">
          <K.ItemIndicator className="ap-menu__dot" />
        </span>
        {children}
      </K.RadioItem>
    );
  }
  function SubTrigger({ className, children, ...rest }: ComponentPropsWithRef<typeof DM.SubTrigger>) {
    return (
      <K.SubTrigger {...rest} className={cx('ap-menu__item ap-menu__item--sub', className)}>
        {children}
        <Chevron />
      </K.SubTrigger>
    );
  }
  function Separator({ className, ...rest }: ComponentPropsWithRef<typeof DM.Separator>) {
    return <K.Separator {...rest} className={cx('ap-menu__sep', className)} />;
  }
  function Label({ className, ...rest }: ComponentPropsWithRef<typeof DM.Label>) {
    return <K.Label {...rest} className={cx('ap-menu__label', className)} />;
  }
  return {
    Root: K.Root,
    Trigger: K.Trigger,
    Portal: K.Portal,
    Group: K.Group,
    Sub: K.Sub,
    RadioGroup: K.RadioGroup,
    ItemIndicator: K.ItemIndicator,
    Content,
    SubContent,
    Item,
    CheckboxItem,
    RadioItem,
    SubTrigger,
    Separator,
    Label,
    Shortcut: MenuShortcut,
    Text: MenuText,
    Detail: MenuDetail,
  };
}

/** The keys that do the same thing, at the end of an item (the screen passes its Kbd). */
export function MenuShortcut({ children }: { children: ReactNode }) {
  return <span className="ap-menu__keys">{children}</span>;
}

/** An item's words: they take the room and cut with an ellipsis rather than push the keys off. */
export function MenuText({ children }: { children: ReactNode }) {
  return <span className="ap-menu__text">{children}</span>;
}

/** A word or two beside the label, muted: a current value such as a folder name. */
export function MenuDetail({ children }: { children: ReactNode }) {
  return (
    <span className="ap-menu__detail" data-text="meta">
      {children}
    </span>
  );
}

/** A "more" button's menu: `DropdownMenu.Root`, `.Trigger`, `.Content`, `.Item` and the rest. */
export const DropdownMenu = /* @__PURE__ */ menuParts(DM);
