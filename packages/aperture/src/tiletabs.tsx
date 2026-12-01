/**
 * ------------------------------------------------------------------
 *  Title    |  Tile tabs
 *  Ref      |  UO1e · DX1 (the tab: a
 *           |  hairline with a notch) · UO1c's Tile
 *  ID       |  aperture
 * ------------------------------------------------------------------
 *  Purpose  |  The tab strip a tile carries in its head (a workspace
 *           |  pane, the terminal): a hairline along the top, the live
 *           |  tab hanging from it with a swallowtail notch under it.
 *           |  States: rest, hover, active, focus-visible, dirty,
 *           |  closing, and an overflow menu when the tabs do not fit.
 *  How      |  `TileTabs` is the tablist. It owns the keys: arrows
 *           |  move along the tabs, Home and End jump, Delete closes
 *           |  the tab in focus; the choice follows the focus. It
 *           |  measures itself and shows its `more` slot (the screen's
 *           |  menu of every tab) only while the tabs do not fit.
 *           |  `TileTab` is one tab: a button, an optional mark, an
 *           |  optional close. The screen keeps its own drag and data
 *           |  attributes through `buttonRef` and `buttonProps`.
 *  Note     |  The line and notch go violet only while the tile is in
 *           |  use (the Tile's `data-focused`); at rest they are ink.
 *           |  A tablist may hold only tabs (aria-required-children), so
 *           |  a tab's close button, which is for the pointer, is hidden
 *           |  from assistive technology and out of the tab order; Delete
 *           |  on the tab closes it for everyone else.
 * ------------------------------------------------------------------
 */

import {
  type ButtonHTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

const cx = (...parts: (string | false | null | undefined)[]): string => parts.filter(Boolean).join(' ');

export interface TileTabsProps {
  /** The list's name for a screen reader. */
  label: string;
  children: ReactNode;
  className?: string;
  /** Things after the tabs that stay in view (a new tab button). */
  end?: ReactNode;
  /** Shown only while the tabs do not fit: a menu of every tab. */
  more?: ReactNode;
  /** Show `more` even when everything fits (stories, tests). */
  forceOverflow?: boolean;
  /** Draw a hairline along the top of the strip (a strip under its own header). */
  rule?: boolean;
  /** Tabs other than the live one keep only their icons. */
  glyphs?: boolean;
}

/** The tabs of a strip, in order, that can take focus. */
function tabsIn(list: HTMLElement): HTMLButtonElement[] {
  return Array.from(list.querySelectorAll<HTMLButtonElement>('[role="tab"]')).filter((b) => !b.disabled);
}

export function TileTabs({
  label,
  children,
  className,
  end,
  more,
  forceOverflow,
  rule,
  glyphs,
}: TileTabsProps) {
  const list = useRef<HTMLDivElement>(null);
  const [over, setOver] = useState(false);

  // Measure after every render: tabs come and go without the strip being resized.
  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return;
    const measure = () => setOver(el.scrollWidth > el.clientWidth + 1);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  });

  // The live tab stays in view when the strip scrolls.
  useLayoutEffect(() => {
    if (!over) return;
    list.current
      ?.querySelector<HTMLElement>('[data-active]')
      ?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  });

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
    const el = list.current;
    const here = (e.target as HTMLElement).closest<HTMLButtonElement>('[role="tab"]');
    if (!el || !here) return;
    const tabs = tabsIn(el);
    const i = tabs.indexOf(here);
    if (i < 0) return;
    if (e.key === 'Delete') {
      const close = here.closest('.ap-ttab')?.querySelector<HTMLButtonElement>('[data-ttab-close]');
      if (!close) return;
      e.preventDefault();
      // Focus moves to the neighbour first, so the strip never loses its place when the tab goes.
      (tabs[i + 1] ?? tabs[i - 1])?.focus();
      close.click();
      return;
    }
    const to =
      e.key === 'ArrowRight'
        ? tabs[(i + 1) % tabs.length]
        : e.key === 'ArrowLeft'
          ? tabs[(i - 1 + tabs.length) % tabs.length]
          : e.key === 'Home'
            ? tabs[0]
            : e.key === 'End'
              ? tabs[tabs.length - 1]
              : undefined;
    if (!to) return;
    e.preventDefault();
    to.focus();
    // The choice follows the focus.
    if (to !== here) to.click();
  };

  const showMore = !!more && (over || forceOverflow);
  return (
    <div
      className={cx('ap-ttabs', className)}
      data-rule={rule || undefined}
      data-glyphs={glyphs || undefined}
      data-overflow={over || forceOverflow || undefined}
    >
      {/* biome-ignore lint/a11y/noNoninteractiveElementInteractions: a tablist takes the keys of its tabs */}
      <div ref={list} className="ap-ttabs__list" role="tablist" aria-label={label} onKeyDown={onKeyDown}>
        {children}
      </div>
      {showMore ? <div className="ap-ttabs__more">{more}</div> : null}
      {end ? <div className="ap-ttabs__end">{end}</div> : null}
    </div>
  );
}

export interface TileTabProps {
  active: boolean;
  /** The words on the tab. */
  label: ReactNode;
  /** A small icon before the words. */
  icon?: ReactNode;
  /** A mark after the words (a live lamp, an agent's state). */
  mark?: ReactNode;
  /** Unsaved changes: a dot that gives way to the close button on hover and focus. */
  dirty?: boolean;
  /** Going away: dimmed, out of reach, until the screen removes it. */
  closing?: boolean;
  /** Hide the words and keep the icon. */
  short?: boolean;
  /** The tooltip (the full name). */
  title?: string;
  onSelect: () => void;
  /** Gives the tab its close button; Delete in the strip calls it too. */
  onClose?: () => void;
  closeLabel?: string;
  buttonRef?: Ref<HTMLButtonElement>;
  /** More attributes for the tab button (data-*, aria-controls, id). */
  buttonProps?: Omit<
    ButtonHTMLAttributes<HTMLButtonElement>,
    'type' | 'role' | 'onClick' | 'className' | 'title' | 'tabIndex'
  > &
    Record<`data-${string}`, string | undefined>;
  className?: string;
}

export function TileTab({
  active,
  label,
  icon,
  mark,
  dirty,
  closing,
  short,
  title,
  onSelect,
  onClose,
  closeLabel,
  buttonRef,
  buttonProps,
  className,
}: TileTabProps) {
  return (
    <div
      className={cx('ap-ttab', className)}
      role="presentation"
      data-active={active || undefined}
      data-dirty={dirty || undefined}
      data-closing={closing || undefined}
      data-short={short || undefined}
    >
      <button
        {...buttonProps}
        ref={buttonRef}
        type="button"
        role="tab"
        className="ap-ttab__btn"
        aria-selected={active}
        aria-keyshortcuts={onClose ? 'Delete' : undefined}
        aria-busy={closing || undefined}
        disabled={closing || undefined}
        tabIndex={active ? 0 : -1}
        title={title}
        onClick={onSelect}
      >
        {icon ? <span className="ap-ttab__icon">{icon}</span> : null}
        {short ? null : <span className="ap-ttab__label">{label}</span>}
        {mark}
      </button>
      {dirty ? <i className="ap-ttab__dirty" role="img" aria-label="Unsaved changes" /> : null}
      {onClose ? (
        <button
          type="button"
          className="ap-ttab__close"
          data-ttab-close=""
          // A tablist may hold only tabs, so the pointer's close button is left out of the accessibility tree:
          // the keyboard has Delete on the tab (above) and the pane's own menu closes it too.
          aria-hidden="true"
          title={closeLabel ?? 'Close tab'}
          tabIndex={-1}
          disabled={closing || undefined}
          onClick={onClose}
        >
          <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" focusable="false">
            <path
              d="M2.5 2.5l7 7m0-7l-7 7"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
            />
          </svg>
        </button>
      ) : null}
    </div>
  );
}
