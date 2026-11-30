/**
 * ------------------------------------------------------------------
 *  Title    |  List
 *  Ref      |  UO1d · DX1 §15 (the stagger)
 *  ID       |  aperture
 * ------------------------------------------------------------------
 *  Purpose  |  The list family: a column of rows, each with a leading
 *           |  mark, a title, meta and trailing actions. The sidebar's
 *           |  notebooks and threads, sources, runs, approvals and the
 *           |  rest all draw their rows from it.
 *  How      |  `List` is the column and owns the keys: the arrows,
 *           |  Home and End move between rows, and with `typeahead` a
 *           |  typed letter jumps to the next row starting with it.
 *           |  `ListRow` is one row: states selected, active and
 *           |  disabled, a drag handle slot, and trailing actions that
 *           |  are quiet until hover or focus but always in the tab
 *           |  order and always shown on touch. A new list arrives on
 *           |  the four-beat stagger, never a slow cascade.
 *  Note     |  Rows keep their own 40 px floor: in a list the next row
 *           |  is closer than a link's outside hit area.
 * ------------------------------------------------------------------
 */

import {
  type ComponentPropsWithRef,
  type KeyboardEvent,
  type ReactNode,
  useLayoutEffect,
  useRef,
} from 'react';
import { readMotionContext } from './motion/context';
import { staggerPlan } from './motion/stagger';

const cx = (...parts: (string | false | null | undefined)[]): string => parts.filter(Boolean).join(' ');

const MAIN = '[data-row-main]:not([disabled]):not([aria-disabled="true"])';

/** The next focus target for a key, or null when the key is not ours. Pure, so the paths are testable. */
export function nextRowIndex(key: string, from: number, count: number): number | null {
  if (count === 0) return null;
  if (key === 'ArrowDown') return Math.min(count - 1, from + 1);
  if (key === 'ArrowUp') return Math.max(0, from - 1);
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return null;
}

/** The first row after `from` (wrapping) whose text starts with `typed`; -1 when none does. */
export function typeaheadIndex(texts: readonly string[], from: number, typed: string): number {
  const q = typed.trim().toLowerCase();
  if (!q) return -1;
  const n = texts.length;
  for (let k = 1; k <= n; k++) {
    const i = (from + k) % n;
    if (texts[i]?.trim().toLowerCase().startsWith(q)) return i;
  }
  return -1;
}

export interface ListProps extends Omit<ComponentPropsWithRef<'ul'>, 'role'> {
  /** The list's name for a screen reader. */
  label: string;
  /** A typed letter jumps to the next row that starts with it. */
  typeahead?: boolean;
  /** Draw the rows' arrival on the four-beat stagger (a list that is already on screen never replays it). */
  stagger?: boolean;
  /** A listbox: the rows are options and the choice follows `selected`. Rows then carry no trailing actions. */
  listbox?: boolean;
  /** The list is waiting for its rows. */
  loading?: boolean;
  /** What to say when there are no rows: a sentence and, if it helps, a button. */
  empty?: ReactNode;
  /** What went wrong and what to do about it; shown in place of the rows. */
  error?: ReactNode;
  /** Draw the rows without the hairline between them (a list inside a card). */
  bare?: boolean;
  /** The list keeps its own keys and tab stop (a windowed list that already does): no roving focus here. */
  ownKeys?: boolean;
}

export function List({
  label,
  typeahead,
  stagger = true,
  listbox,
  loading,
  empty,
  error,
  bare,
  ownKeys,
  className,
  children,
  onKeyDown,
  ...rest
}: ListProps) {
  const ref = useRef<HTMLUListElement>(null);
  const typed = useRef({ text: '', at: 0 });

  // Rows arrive on the four beats whenever they appear: the first draw, or a query landing later. A row
  // already tagged never replays; the untagged rows of this pass are staggered among themselves, so a
  // late batch is four beats too, never a slow cascade.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !stagger) return;
    const fresh = Array.from(
      el.querySelectorAll<HTMLElement>(':scope > .ap-row:not(.ap-row--skeleton)'),
    ).filter((row) => row.dataset.arrive === undefined);
    if (fresh.length === 0) return;
    const plan = staggerPlan(fresh.length, readMotionContext());
    fresh.forEach((row, i) => {
      const m = plan.rows(i);
      row.dataset.arrive = m.kind;
      row.style.setProperty('--ap-row-delay', `${m.delay}ms`);
    });
  });

  // One row is in the tab order (the current one, else the selected, else the first); the arrows move the rest.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || ownKeys) return;
    const mains = Array.from(el.querySelectorAll<HTMLElement>(MAIN));
    const keep =
      mains.find((m) => m === document.activeElement) ??
      mains.find((m) => m.closest('.ap-row')?.matches('[data-active]')) ??
      mains.find((m) => m.closest('.ap-row')?.matches('[data-selected]')) ??
      mains[0];
    for (const m of mains) m.tabIndex = m === keep ? 0 : -1;
  });

  const move = (to: HTMLElement | undefined) => {
    if (!to) return;
    const el = ref.current;
    if (el)
      for (const m of Array.from(el.querySelectorAll<HTMLElement>(MAIN))) m.tabIndex = m === to ? 0 : -1;
    to.focus();
  };

  const onKey = (e: KeyboardEvent<HTMLUListElement>) => {
    onKeyDown?.(e);
    if (e.defaultPrevented || ownKeys) return;
    const target = e.target as HTMLElement;
    if (!target.matches('[data-row-main]')) return; // a key inside a row's own action is that action's
    const mains = Array.from(e.currentTarget.querySelectorAll<HTMLElement>(MAIN));
    const from = mains.indexOf(target);
    const to = nextRowIndex(e.key, from, mains.length);
    if (to !== null) {
      e.preventDefault();
      move(mains[to]);
      return;
    }
    if (typeahead && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && e.key !== ' ') {
      const now = Date.now();
      typed.current.text = now - typed.current.at > 700 ? e.key : typed.current.text + e.key;
      typed.current.at = now;
      const texts = mains.map((m) => m.textContent ?? '');
      let i = typeaheadIndex(texts, from, typed.current.text);
      // A repeated letter steps through the rows that start with it.
      if (i < 0 && typed.current.text.length > 1) i = typeaheadIndex(texts, from, e.key);
      if (i >= 0) {
        e.preventDefault();
        move(mains[i]);
      }
    }
  };

  const hasRows = Array.isArray(children) ? children.length > 0 : Boolean(children);
  return (
    <ul
      {...rest}
      ref={ref}
      role={listbox ? 'listbox' : 'list'}
      aria-label={label}
      aria-busy={loading || undefined}
      className={cx('ap-list', bare && 'ap-list--bare', className)}
      onKeyDown={onKey}
    >
      {error ? (
        <li className="ap-list__note ap-list__note--error">{error}</li>
      ) : loading ? (
        <>
          {[0, 1, 2].map((i) => (
            <li key={i} className="ap-row ap-row--skeleton" aria-hidden="true">
              <span className="ap-row__ghost" />
            </li>
          ))}
        </>
      ) : !hasRows && empty ? (
        <li className="ap-list__note">{empty}</li>
      ) : (
        children
      )}
    </ul>
  );
}

export interface ListRowProps extends Omit<ComponentPropsWithRef<'li'>, 'title' | 'onSelect'> {
  /** A leading mark or icon. */
  lead?: ReactNode;
  title: ReactNode;
  /** Muted words under or beside the title (a count, a time, a path). */
  meta?: ReactNode;
  /** Trailing actions: quiet until hover or focus, always reachable by keyboard, always shown on touch. */
  actions?: ReactNode;
  /** A drag handle (shown on hover, focus and touch). */
  handle?: ReactNode;
  /** Words or a control the row always shows at its end (a cost, a time, a switch): unlike `actions`, never quiet. */
  trail?: ReactNode;
  /** The row the person has chosen (a checked or marked row). */
  selected?: boolean;
  /** The row the screen is showing now. */
  active?: boolean;
  disabled?: boolean;
  /** What pressing the row does. With none, the row is a reading. */
  onSelect?: () => void;
  /** Draw the row's main part with another element (a router link): it must take className, children and the props. */
  renderMain?: (props: { className: string; children: ReactNode; 'data-row-main': '' }) => ReactNode;
  /** The words for a screen reader when the title is not plain text. */
  ariaLabel?: string;
  /** Shown larger: a thread with two lines of meta. */
  tall?: boolean;
  /** The element drawn: an `li` in a List, or a `div` where a wrapper already is the `li` (a windowed list). */
  as?: 'li' | 'div';
  /** A compact row for a sidebar: 30 px (40 on a coarse pointer). */
  dense?: boolean;
  /** Draw the main part's contents yourself (marks, label and counts on one line); `lead`, `title` and `meta` are then not drawn. */
  body?: ReactNode;
}

export function ListRow({
  lead,
  title,
  meta,
  actions,
  handle,
  trail,
  selected,
  active,
  disabled,
  onSelect,
  renderMain,
  ariaLabel,
  tall,
  dense,
  as = 'li',
  body: custom,
  className,
  ...rest
}: ListRowProps) {
  const body = custom ?? (
    <>
      {lead ? (
        <span className="ap-row__lead" aria-hidden={typeof lead === 'string' ? true : undefined}>
          {lead}
        </span>
      ) : null}
      <span className="ap-row__text">
        <span className="ap-row__title" dir="auto" title={typeof title === 'string' ? title : undefined}>
          {title}
        </span>
        {meta ? (
          <span className="ap-row__meta" data-text="meta" title={typeof meta === 'string' ? meta : undefined}>
            {meta}
          </span>
        ) : null}
      </span>
    </>
  );
  const mainClass = 'ap-row__main';
  const interactive = Boolean(onSelect || renderMain);
  const main = renderMain ? (
    renderMain({ className: mainClass, children: body, 'data-row-main': '' })
  ) : onSelect ? (
    <button
      type="button"
      className={mainClass}
      data-row-main=""
      disabled={disabled}
      aria-label={ariaLabel}
      aria-current={active ? 'true' : undefined}
      aria-pressed={selected === undefined ? undefined : selected}
      onClick={onSelect}
    >
      {body}
    </button>
  ) : (
    // A name needs a role to be read: a row with no action but a name is a group of its words.
    <div className={mainClass} {...(ariaLabel ? { role: 'group', 'aria-label': ariaLabel } : {})}>
      {body}
    </div>
  );
  const Tag = as as 'li';
  return (
    <Tag
      {...rest}
      className={cx('ap-row', tall && 'ap-row--tall', dense && 'ap-row--dense', className)}
      data-selected={selected || undefined}
      data-active={active || undefined}
      data-disabled={disabled || undefined}
      data-interactive={interactive || undefined}
    >
      {handle ? <span className="ap-row__handle">{handle}</span> : null}
      {main}
      {trail ? (
        <span className="ap-row__trail" data-text="meta">
          {trail}
        </span>
      ) : null}
      {actions ? <span className="ap-row__actions">{actions}</span> : null}
    </Tag>
  );
}
