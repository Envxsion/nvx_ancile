/**
 * ------------------------------------------------------------------
 *  Title    |  Tabs
 *  Ref      |  UO1a · studies kit.css
 *           |  (.ktabs: the live tab's notch)
 *  ID       |  aperture
 * ------------------------------------------------------------------
 *  Purpose  |  The tabs family: top tabs (the live one raised, a
 *           |  violet line along its top and a notch under it), side
 *           |  tabs (the notch on the side) and the pill group used as
 *           |  tabs (one well, a raised plate). tabs.css draws rest,
 *           |  hover, press, focus, disabled and the live tab.
 *  How      |  `Tabs` is a tablist of buttons with roving focus: the
 *           |  arrow keys move along it (left and right, or up and
 *           |  down for side tabs), Home and End jump, and the choice
 *           |  follows the focus. Each tab names the panel it controls
 *           |  (`panelId`). `tabsClass` and `tabClass` give a Radix
 *           |  Tabs list the same look, keeping its behaviour.
 *  Note     |  The violet line and notch mark the live tab, the one
 *           |  place a tab row spends the signal.
 * ------------------------------------------------------------------
 */

import { type KeyboardEvent, type ReactNode, useRef } from 'react';

export type TabsForm = 'top' | 'side' | 'pills';

export interface TabItem<T extends string> {
  id: T;
  label: ReactNode;
  /** A small icon before the label. */
  icon?: ReactNode;
  /** A count after the label (badge size). */
  count?: ReactNode;
  disabled?: boolean;
  /** The words for a screen reader when the label is not text. */
  ariaLabel?: string;
  /** A tooltip (the shortcut, the full name). */
  title?: string;
  /** data-* attributes for the tab, without the prefix: { tour: 'memory-inbox' }. */
  data?: Record<string, string | undefined>;
}

const cx = (...parts: (string | false | null | undefined)[]): string => parts.filter(Boolean).join(' ');

/** The family's classes for a tab list drawn by another component (a Radix Tabs.List). */
export function tabsClass(form: TabsForm = 'top', extra?: string): string {
  return cx('ap-tabs', `ap-tabs--${form}`, extra);
}
/** The family's classes for one tab drawn by another component (a Radix Tabs.Trigger). */
export function tabClass(extra?: string): string {
  return cx('ap-tab', extra);
}

export interface TabsProps<T extends string> {
  tabs: TabItem<T>[];
  value: T;
  onChange: (next: T) => void;
  /** The list's name for a screen reader. */
  label: string;
  form?: TabsForm;
  /** The id of the panel each tab controls: `panelId(tab)`. */
  panelId?: (id: T) => string;
  /** The id of each tab, so a panel can be labelled by it. */
  tabId?: (id: T) => string;
  className?: string;
  /** Things after the tabs on the same row (a close or add button). */
  end?: ReactNode;
}

export function Tabs<T extends string>({
  tabs,
  value,
  onChange,
  label,
  form = 'top',
  panelId,
  tabId,
  className,
  end,
}: TabsProps<T>) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const vertical = form === 'side';
  const onKey = (e: KeyboardEvent, i: number) => {
    const n = tabs.length;
    const fwd = vertical ? 'ArrowDown' : 'ArrowRight';
    const back = vertical ? 'ArrowUp' : 'ArrowLeft';
    let next = -1;
    let step = 1;
    if (e.key === fwd) next = (i + 1) % n;
    else if (e.key === back) {
      next = (i - 1 + n) % n;
      step = -1;
    } else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') {
      next = n - 1;
      step = -1;
    }
    if (next < 0) return;
    e.preventDefault();
    for (let k = 0; k < n && tabs[next]?.disabled; k++) next = (next + step + n) % n;
    const t = tabs[next];
    if (!t || t.disabled) return;
    onChange(t.id);
    refs.current[next]?.focus();
  };
  const live = tabs.findIndex((t) => t.id === value);
  return (
    <div className={tabsClass(form, className)}>
      <div
        className="ap-tabs__list"
        role="tablist"
        aria-label={label}
        aria-orientation={vertical ? 'vertical' : 'horizontal'}
      >
        {tabs.map((t, i) => {
          const on = i === live;
          return (
            <button
              key={t.id}
              ref={(el) => {
                refs.current[i] = el;
              }}
              type="button"
              role="tab"
              id={tabId?.(t.id)}
              className="ap-tab"
              aria-selected={on}
              aria-controls={panelId?.(t.id)}
              aria-label={t.ariaLabel}
              title={t.title}
              {...Object.fromEntries(Object.entries(t.data ?? {}).map(([k, v]) => [`data-${k}`, v]))}
              disabled={t.disabled}
              tabIndex={on || (live < 0 && i === 0) ? 0 : -1}
              onClick={() => onChange(t.id)}
              onKeyDown={(e) => onKey(e, i)}
            >
              {t.icon ? (
                <span className="ap-tab__icon" aria-hidden="true">
                  {t.icon}
                </span>
              ) : null}
              <span className="ap-tab__label">{t.label}</span>
              {t.count !== undefined && t.count !== null ? (
                <span className="ap-tab__count" data-text="badge">
                  {t.count}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
      {end ? <div className="ap-tabs__end">{end}</div> : null}
    </div>
  );
}
