/**
 * ------------------------------------------------------------------
 *  Title    |  Table
 *  Ref      |  UO1d
 *  ID       |  aperture
 * ------------------------------------------------------------------
 *  Purpose  |  The table family: a sticky header, sorting where the
 *           |  screen sorts, row selection where it selects, numbers
 *           |  right-aligned in tabular figures, and its own empty,
 *           |  loading and error bodies.
 *  How      |  `Table` is the scroll container and the table in one:
 *           |  when the columns do not fit it scrolls inside itself and
 *           |  the page never scrolls sideways. `Thead`, `Tbody`, `Tr`,
 *           |  `Th` and `Td` are the parts. A `Th` with `sort` is a
 *           |  button (Enter or Space) and carries `aria-sort`; a `Tr`
 *           |  with `onSelect` is a row you can reach with Tab and
 *           |  choose with Space or Enter.
 *  Note     |  A table is for data you compare across columns; a list
 *           |  of things you open is a List.
 * ------------------------------------------------------------------
 */

import type { ComponentPropsWithRef, KeyboardEvent, ReactNode } from 'react';

const cx = (...parts: (string | false | null | undefined)[]): string => parts.filter(Boolean).join(' ');

export type SortDirection = 'asc' | 'desc';

export interface TableProps extends Omit<ComponentPropsWithRef<'table'>, 'children'> {
  /** The table's name for a screen reader. */
  label: string;
  /** How many columns, so an empty, loading or error body spans them. */
  columns?: number;
  loading?: boolean;
  /** What went wrong and what to do about it. */
  error?: ReactNode;
  /** What to say when the body has no rows. */
  empty?: ReactNode;
  /** The body has no rows (the screen knows; the table cannot count children it did not draw). */
  isEmpty?: boolean;
  /** A height cap: the body scrolls under a sticky header. */
  maxHeight?: string;
  /** Classes for the scroll container. */
  wrapClassName?: string;
  children?: ReactNode;
}

export function Table({
  label,
  columns = 1,
  loading,
  error,
  empty,
  isEmpty,
  maxHeight,
  wrapClassName,
  className,
  children,
  ...rest
}: TableProps) {
  const note = error ? (
    <tr>
      <td colSpan={columns} className="ap-table__note ap-table__note--error">
        {error}
      </td>
    </tr>
  ) : loading ? (
    [0, 1, 2].map((i) => (
      // biome-ignore lint/a11y/noAriaHiddenOnFocusable: a skeleton row holds nothing focusable; it is only a drawn placeholder
      <tr key={i} className="ap-tr--skeleton" aria-hidden="true">
        <td colSpan={columns}>
          <span className="ap-table__ghost" />
        </td>
      </tr>
    ))
  ) : isEmpty && empty ? (
    <tr>
      <td colSpan={columns} className="ap-table__note">
        {empty}
      </td>
    </tr>
  ) : null;
  return (
    <div
      className={cx('ap-table-wrap', wrapClassName)}
      style={maxHeight ? { maxHeight } : undefined}
      // A scrolling region must be reachable by keyboard to be scrolled.
      // biome-ignore lint/a11y/noNoninteractiveTabindex: a scroll container is reached with Tab
      tabIndex={0}
      role="region"
      aria-label={label}
    >
      <table {...rest} className={cx('ap-table', className)} aria-busy={loading || undefined}>
        {note ? (
          <>
            {extractHead(children)}
            <tbody>{note}</tbody>
          </>
        ) : (
          children
        )}
      </table>
    </div>
  );
}

/** With a note in place of the rows, the header still shows: pick the Thead out of the children. */
function extractHead(children: ReactNode): ReactNode {
  const out: ReactNode[] = [];
  const walk = (n: ReactNode) => {
    if (Array.isArray(n)) {
      for (const c of n) walk(c);
      return;
    }
    if (n && typeof n === 'object' && 'type' in n && (n.type === Thead || n.type === 'thead')) out.push(n);
  };
  walk(children);
  return out;
}

export function Thead({ className, ...rest }: ComponentPropsWithRef<'thead'>) {
  return <thead {...rest} className={cx('ap-thead', className)} />;
}

export function Tbody(props: ComponentPropsWithRef<'tbody'>) {
  return <tbody {...props} />;
}

export interface TrProps extends Omit<ComponentPropsWithRef<'tr'>, 'onSelect'> {
  selected?: boolean;
  disabled?: boolean;
  /** Makes the row choosable: Tab reaches it, Space or Enter chooses. */
  onSelect?: () => void;
}

export function Tr({ selected, disabled, onSelect, className, onKeyDown, onClick, ...rest }: TrProps) {
  const key = (e: KeyboardEvent<HTMLTableRowElement>) => {
    onKeyDown?.(e);
    if (e.defaultPrevented || !onSelect || disabled) return;
    if (e.target !== e.currentTarget) return; // a key inside a cell's own control is that control's
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault();
      onSelect();
    }
  };
  return (
    <tr
      {...rest}
      className={cx('ap-tr', className)}
      data-selected={selected || undefined}
      data-disabled={disabled || undefined}
      data-interactive={onSelect ? '' : undefined}
      aria-selected={onSelect ? Boolean(selected) : undefined}
      tabIndex={onSelect && !disabled ? 0 : rest.tabIndex}
      onKeyDown={key}
      onClick={(e) => {
        onClick?.(e);
        if (
          !e.defaultPrevented &&
          onSelect &&
          !disabled &&
          !(e.target as HTMLElement).closest('button, a, input, select, textarea, label')
        )
          onSelect();
      }}
    />
  );
}

export interface ThProps extends Omit<ComponentPropsWithRef<'th'>, 'onSelect'> {
  /** Makes the header a sort button: the current direction, or 'none' when another column sorts. */
  sort?: SortDirection | 'none';
  onSort?: () => void;
  /** A numbers column: right-aligned. */
  num?: boolean;
  /** A row header: drawn as a cell, not as the sticky column header. */
  row?: boolean;
  /** A row header whose words may be long: they wrap, and break inside a word, instead of widening the column. */
  wrap?: boolean;
}

export function Th({ sort, onSort, num, row, wrap, className, children, ...rest }: ThProps) {
  const sortable = sort !== undefined && onSort;
  return (
    <th
      {...rest}
      scope={rest.scope ?? (row ? 'row' : 'col')}
      className={cx(
        row ? 'ap-td ap-td--row' : 'ap-th',
        num && 'ap-cell--num',
        row && wrap && 'ap-cell--wrap',
        className,
      )}
      aria-sort={
        sort === undefined
          ? undefined
          : sort === 'none'
            ? 'none'
            : sort === 'asc'
              ? 'ascending'
              : 'descending'
      }
    >
      {sortable ? (
        <button type="button" className="ap-th__sort" onClick={onSort}>
          <span className="ap-th__label">{children}</span>
          <span className="ap-th__dir" aria-hidden="true" data-dir={sort}>
            {sort === 'asc' ? '▲' : sort === 'desc' ? '▼' : '↕'}
          </span>
        </button>
      ) : (
        children
      )}
    </th>
  );
}

export interface TdProps extends ComponentPropsWithRef<'td'> {
  /** A number: right-aligned in tabular figures. */
  num?: boolean;
  /** Long words wrap instead of widening the column. */
  wrap?: boolean;
}

export function Td({ num, wrap, className, ...rest }: TdProps) {
  return <td {...rest} className={cx('ap-td', num && 'ap-cell--num', wrap && 'ap-cell--wrap', className)} />;
}
