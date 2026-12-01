/**
 * ------------------------------------------------------------------
 *  Title    |  Bar
 *  Ref      |  UO1d · DX3 (the bars)
 *  ID       |  aperture
 * ------------------------------------------------------------------
 *  Purpose  |  The bars family: the title bar, the status bar and a
 *           |  screen's toolbar. One row of segments with separators,
 *           |  a spacer, and an overflow that moves the segments that
 *           |  do not fit into a "More" menu instead of clipping them.
 *  How      |  `Bar` is the row (a header, a footer or a div) with a
 *           |  name for a screen reader. `BarSegment` is one pressable
 *           |  or static part; `segmentClass` gives the same look to a
 *           |  link or a Radix trigger. `BarOverflow` takes segments in
 *           |  order of importance and shows as many as fit; the rest
 *           |  are the items of its menu (the UO1b DropdownMenu).
 *           |  `fitCount` is the pure rule it uses.
 *  Note     |  What a segment claims from the UR2 arbiter stays with
 *           |  the segment; the bar only lays it out.
 * ------------------------------------------------------------------
 */

import {
  type ComponentPropsWithRef,
  type ReactNode,
  useCallback,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { DropdownMenu } from './menu';

const cx = (...parts: (string | false | null | undefined)[]): string => parts.filter(Boolean).join(' ');

export type BarForm = 'title' | 'status' | 'tool';
export type BarTone = 'quiet' | 'attention' | 'warn';

export interface BarProps extends Omit<ComponentPropsWithRef<'div'>, 'role'> {
  /** The bar's name for a screen reader. */
  label: string;
  /** title: the window's top bar; status: its foot; tool: a screen's toolbar or header row. */
  form?: BarForm;
  /** The element drawn: a header, a footer or a div. */
  as?: 'header' | 'footer' | 'div';
  role?: string;
}

/** A row of segments. The form picks its height, gaps and type; the element and role come from `as`. */
export function Bar({ label, form = 'tool', as = 'div', role, className, children, ...rest }: BarProps) {
  const Tag = as as 'div';
  const r = role ?? (form === 'tool' ? 'toolbar' : form === 'status' ? 'contentinfo' : undefined);
  return (
    <Tag
      {...rest}
      role={r}
      aria-label={label}
      className={cx(className, 'ap-bar', `ap-bar--${form}`)}
      data-form={form}
    >
      {children}
    </Tag>
  );
}

export interface SegmentOptions {
  /** Not pressable: a reading (a clock, a count). */
  static?: boolean;
  /** attention: the one segment that wants you (signal ink); warn: a notice (the warn colour). */
  tone?: BarTone;
  /** The live segment (a tab-like choice on a toolbar). */
  selected?: boolean;
}

/** The family's classes for a segment drawn by another component (a router link, a Radix trigger). */
export function segmentClass(opts: SegmentOptions = {}, extra?: string): string {
  return cx(
    'ap-bar-seg',
    opts.static && 'ap-bar-seg--static',
    opts.tone === 'attention' && 'ap-bar-seg--attention',
    opts.tone === 'warn' && 'ap-bar-seg--warn',
    opts.selected && 'ap-bar-seg--selected',
    extra,
  );
}

export interface BarSegmentProps extends SegmentOptions, Omit<ComponentPropsWithRef<'button'>, 'children'> {
  children: ReactNode;
}

/** One part of a bar: a button, or a plain span when `static`. */
export function BarSegment({
  static: isStatic,
  tone,
  selected,
  className,
  children,
  type = 'button',
  ...rest
}: BarSegmentProps) {
  const cls = segmentClass({ static: isStatic, tone, selected }, className);
  // A plain-text label cuts with an ellipsis (and says all of itself on hover) rather than push its neighbours.
  const inner =
    typeof children === 'string' ? (
      <span className="ap-bar-seg__text" title={children}>
        {children}
      </span>
    ) : (
      children
    );
  if (isStatic) {
    const { ref: _r, onClick: _c, disabled: _d, ...span } = rest;
    return (
      <span {...(span as ComponentPropsWithRef<'span'>)} className={cls}>
        {inner}
      </span>
    );
  }
  return (
    <button {...rest} type={type} className={cls} aria-pressed={rest['aria-pressed'] ?? selected}>
      {inner}
    </button>
  );
}

/** A hairline between groups of segments. */
export function BarSeparator() {
  return <span className="ap-bar__sep" role="separator" aria-orientation="vertical" />;
}

/** Takes the room left over: what comes after it sits at the far end. */
export function BarSpacer() {
  return <span className="ap-bar__spacer" aria-hidden="true" />;
}

/* ---- Overflow ---- */

/**
 * How many of `widths` fit in `avail` px with `gap` between them. When some do not,
 * room for the "More" trigger (`moreW`, and a gap) is kept. Pure; never negative.
 */
export function fitCount(widths: readonly number[], avail: number, gap: number, moreW: number): number {
  const total = widths.reduce((s, w) => s + w, 0) + gap * Math.max(0, widths.length - 1);
  if (total <= avail) return widths.length;
  let used = 0;
  let n = 0;
  for (const w of widths) {
    const next = used + w + (n > 0 ? gap : 0);
    if (next + gap + moreW > avail) break;
    used = next;
    n += 1;
  }
  return n;
}

export interface BarOverflowItem {
  id: string;
  /** The segment as it is drawn when there is room. */
  node: ReactNode;
  /** Its words in the More menu. */
  label: string;
  /** What choosing it in the menu does. */
  onSelect: () => void;
}

/** A row that is always in the More menu, whatever the width: the way back for what the bar cannot show. */
export interface BarPinnedEntry {
  id: string;
  label: string;
  onSelect: () => void;
}

export interface BarOverflowProps {
  /** In order of importance: the last ones move into the menu first. */
  items: BarOverflowItem[];
  /**
   * Rows that are always in the menu, after the folded segments. With any, the More button is always drawn and
   * its room is always kept, so these are never out of reach.
   */
  pinned?: readonly BarPinnedEntry[];
  /** The menu trigger's name. */
  moreLabel?: string;
  /** Show this many, whatever the width (stories and tests, where nothing is measured). */
  limit?: number;
  /**
   * Segments that never fold: drawn first in the same run, ahead of the items, and counted before anything else.
   * The bar keeps their room, so a title bar can promise Search and the bell at every width.
   */
  lead?: ReactNode;
}

/** Segments that give way into a More menu, last first, when the bar is too narrow. */
export function BarOverflow({ items, pinned = [], moreLabel = 'More', limit, lead }: BarOverflowProps) {
  const wrap = useRef<HTMLDivElement>(null);
  const more = useRef<HTMLButtonElement>(null);
  const widths = useRef(new Map<string, number>());
  const [fit, setFit] = useState<number>(items.length);
  // Ids of items that draw nothing right now (a segment with no value). They take no room and never reach the menu.
  const [empty, setEmpty] = useState<ReadonlySet<string>>(() => new Set());
  const shown = limit === undefined ? Math.min(fit, items.length) : Math.min(limit, items.length);
  const pinnedCount = pinned.length;
  // The caller builds `items` afresh on every render. Measuring is a read of layout (offsetWidth), so it must not run on
  // every render: it runs when the set of segments changes (their ids) and when a segment or the bar changes size (the
  // observer below). The latest items are read through a ref.
  const itemsRef = useRef(items);
  itemsRef.current = items;
  const ids = items.map((i) => i.id).join('|');

  const measure = useCallback(() => {
    const items = itemsRef.current;
    const el = wrap.current;
    if (!el || limit !== undefined) return;
    for (const c of Array.from(el.querySelectorAll<HTMLElement>('[data-bar-item]'))) {
      const id = c.dataset.barItem;
      if (!id || c.hidden) continue;
      // A cell with no content is empty; a cell that is only hidden for room keeps the width it had.
      widths.current.set(id, c.offsetWidth);
    }
    const none = new Set(items.filter((i) => widths.current.get(i.id) === 0).map((i) => i.id));
    setEmpty((prev) => (prev.size === none.size && [...none].every((id) => prev.has(id)) ? prev : none));
    const kept = items.filter((i) => !none.has(i.id));
    const ws = kept.map((i) => widths.current.get(i.id) ?? 0);
    if (ws.some((w) => w === 0)) return;
    const gap = Number.parseFloat(getComputedStyle(el).columnGap) || 0;
    const moreW = more.current?.offsetWidth || 56;
    // The lead segments never fold: their room is kept before anything is counted, and so is the More button's when
    // there are pinned rows.
    const leadW = el.querySelector<HTMLElement>('[data-bar-lead]')?.offsetWidth ?? 0;
    const reserve = (pinnedCount > 0 ? moreW + gap : 0) + (leadW > 0 ? leadW + gap : 0);
    const n = fitCount(ws, el.clientWidth - reserve, gap, moreW);
    // Back to a place in `items`: everything from the first kept item that does not fit is folded.
    const firstOut = n < kept.length ? items.indexOf(kept[n] as BarOverflowItem) : items.length;
    setFit(firstOut);
  }, [limit, pinnedCount]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `ids` is when the segments change: measure again, and observe the new cells
  useLayoutEffect(() => {
    measure();
    const el = wrap.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    // A segment whose value arrives later changes its own width, not the bar's.
    for (const c of Array.from(el.querySelectorAll<HTMLElement>('[data-bar-item], [data-bar-lead]')))
      ro.observe(c);
    return () => ro.disconnect();
  }, [measure, ids]);

  const hidden = items.slice(shown).filter((i) => !empty.has(i.id));
  return (
    <div ref={wrap} className="ap-bar__flex">
      {lead ? (
        <span data-bar-lead className="ap-bar__cell">
          {lead}
        </span>
      ) : null}
      {items.map((it, i) => (
        <span key={it.id} data-bar-item={it.id} className="ap-bar__cell" hidden={i >= shown}>
          {it.node}
        </span>
      ))}
      {hidden.length > 0 || pinnedCount > 0 ? (
        <DropdownMenu.Root>
          <DropdownMenu.Trigger asChild>
            <button
              ref={more}
              type="button"
              className={cx(segmentClass(), 'ap-bar__more')}
              aria-label={moreLabel}
            >
              <span aria-hidden="true">...</span>
            </button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Portal>
            <DropdownMenu.Content align="end">
              {hidden.map((it) => (
                <DropdownMenu.Item key={it.id} onSelect={it.onSelect}>
                  {it.label}
                </DropdownMenu.Item>
              ))}
              {hidden.length > 0 && pinnedCount > 0 ? <DropdownMenu.Separator /> : null}
              {pinned.map((it) => (
                <DropdownMenu.Item key={it.id} onSelect={it.onSelect}>
                  {it.label}
                </DropdownMenu.Item>
              ))}
            </DropdownMenu.Content>
          </DropdownMenu.Portal>
        </DropdownMenu.Root>
      ) : null}
    </div>
  );
}
