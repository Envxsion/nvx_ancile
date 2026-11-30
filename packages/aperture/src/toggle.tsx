/**
 * ------------------------------------------------------------------
 *  Title    |  Switch, Checkbox, Radio, RadioGroup, Segmented
 *  Ref      |  UO1a · studies kit.css
 *           |  (.sw, .cb, .rd, .segc)
 *  ID       |  aperture
 * ------------------------------------------------------------------
 *  Purpose  |  The toggles family: on and off (switch), a mark
 *           |  (checkbox, with a mixed state), one of a few (radio
 *           |  group) and one of a few drawn as one well with a plate
 *           |  that slides to the choice (segmented). toggle.css draws
 *           |  rest, hover, press, focus, disabled and on.
 *  How      |  Buttons with ARIA roles (switch, checkbox, radio), so
 *           |  a label beside them and the keyboard work the same in
 *           |  every screen: Space toggles; in a group the arrow keys,
 *           |  Home and End move the choice and the focus together.
 *           |  `onChange` gets the next value, never an event.
 *  Note     |  On is ink, not violet: violet is focus, the primary
 *           |  action and live state only (direction §6). The plate
 *           |  of a segmented choice measures the chosen option and
 *           |  moves there on a transform; with reduced motion it
 *           |  jumps (prefs.css).
 * ------------------------------------------------------------------
 */

import {
  type ButtonHTMLAttributes,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
  type Ref,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';

const cx = (...parts: (string | false | null | undefined)[]): string => parts.filter(Boolean).join(' ');

type ButtonBase = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onChange' | 'role' | 'type' | 'value'>;

export interface SwitchProps extends ButtonBase {
  checked: boolean;
  onChange: (next: boolean) => void;
  /** Its name for a screen reader, when no visible label names it. */
  label?: string;
  /** The id of the line that explains it (why it is off, what it does). */
  describedBy?: string;
  ref?: Ref<HTMLButtonElement>;
}

export function Switch({ checked, onChange, label, describedBy, className, onClick, ...rest }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      {...rest}
      className={cx('ap-switch', className)}
      aria-checked={checked}
      aria-label={rest['aria-label'] ?? label}
      aria-describedby={rest['aria-describedby'] ?? describedBy}
      onClick={(e) => {
        onClick?.(e);
        if (!e.defaultPrevented) onChange(!checked);
      }}
    >
      <span className="ap-switch__track" aria-hidden="true">
        <span className="ap-switch__thumb" />
      </span>
    </button>
  );
}

export interface CheckboxProps extends ButtonBase {
  /** `'mixed'` for a group that is partly on. */
  checked: boolean | 'mixed';
  onChange: (next: boolean) => void;
  label?: string;
  describedBy?: string;
  /** Words beside the box; the whole row is the target. */
  children?: ReactNode;
  ref?: Ref<HTMLButtonElement>;
}

export function Checkbox({
  checked,
  onChange,
  label,
  describedBy,
  className,
  children,
  onClick,
  ...rest
}: CheckboxProps) {
  return (
    <button
      type="button"
      role="checkbox"
      {...rest}
      className={cx('ap-check', children != null && 'ap-check--labelled', className)}
      aria-checked={checked}
      aria-label={rest['aria-label'] ?? label}
      aria-describedby={rest['aria-describedby'] ?? describedBy}
      onClick={(e) => {
        onClick?.(e);
        if (!e.defaultPrevented) onChange(checked !== true);
      }}
    >
      <span className="ap-check__box" aria-hidden="true">
        <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
          {checked === 'mixed' ? (
            <path d="M4 8h8" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
          ) : (
            <path
              d="M3.5 8.5l3 3 6-7"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}
        </svg>
      </span>
      {children != null ? <span className="ap-check__label">{children}</span> : null}
    </button>
  );
}

export interface ChoiceOption<T extends string> {
  value: T;
  label: string;
  /** A line under the label (radio group only). */
  hint?: ReactNode;
  /** A small icon before the label (segmented only). */
  icon?: ReactNode;
  disabled?: boolean;
}

/** Arrow keys, Home and End move the choice and the focus together (a radio group's keyboard). */
function useRoving<T extends string>(options: ChoiceOption<T>[], onChange: (v: T) => void) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const onKey = (e: KeyboardEvent, i: number) => {
    const n = options.length;
    let next = -1;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (i + 1) % n;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (i - 1 + n) % n;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = n - 1;
    if (next < 0) return;
    e.preventDefault();
    // Skip the options that cannot be chosen, in the direction of travel.
    const step = e.key === 'ArrowLeft' || e.key === 'ArrowUp' || e.key === 'End' ? -1 : 1;
    for (let k = 0; k < n && options[next]?.disabled; k++) next = (next + step + n) % n;
    const opt = options[next];
    if (!opt || opt.disabled) return;
    onChange(opt.value);
    refs.current[next]?.focus();
  };
  return { refs, onKey };
}

export interface RadioGroupProps<T extends string> {
  value: T | null;
  options: ChoiceOption<T>[];
  onChange: (next: T) => void;
  /** The group's name for a screen reader. */
  label: string;
  disabled?: boolean;
  className?: string;
  /** Side by side instead of one under the other. */
  inline?: boolean;
}

export function RadioGroup<T extends string>({
  value,
  options,
  onChange,
  label,
  disabled,
  className,
  inline,
}: RadioGroupProps<T>) {
  const { refs, onKey } = useRoving(options, onChange);
  const focusable = Math.max(
    0,
    options.findIndex((o) => o.value === value),
  );
  return (
    <div
      className={cx('ap-radios', inline && 'ap-radios--inline', className)}
      role="radiogroup"
      aria-label={label}
      aria-disabled={disabled || undefined}
    >
      {options.map((o, i) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            className="ap-radio"
            aria-checked={on}
            disabled={disabled || o.disabled}
            tabIndex={i === focusable ? 0 : -1}
            onClick={() => onChange(o.value)}
            onKeyDown={(e) => onKey(e, i)}
          >
            <span className="ap-radio__dot" aria-hidden="true" />
            <span className="ap-radio__text">
              <span className="ap-radio__label">{o.label}</span>
              {o.hint ? <span className="ap-radio__hint">{o.hint}</span> : null}
            </span>
          </button>
        );
      })}
    </div>
  );
}

export interface SegmentedProps<T extends string> {
  value: T;
  options: ChoiceOption<T>[];
  onChange: (next: T) => void;
  label: string;
  size?: 'sm' | 'md';
  disabled?: boolean;
  className?: string;
}

/**
 * One of a few, drawn as one well with a plate that slides to the choice. The chosen one reads at a glance: a
 * raised plate with a hard edge and heavier words (toggle.css). Arrow keys, Home and End move the choice.
 */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
  size,
  disabled,
  className,
}: SegmentedProps<T>) {
  const { refs, onKey } = useRoving(options, onChange);
  const index = options.findIndex((o) => o.value === value);
  const [plate, setPlate] = useState<CSSProperties | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the plate follows the choice and the labels
  useLayoutEffect(() => {
    const el = refs.current[index];
    if (!el) {
      setPlate(null);
      return;
    }
    const place = () =>
      setPlate({
        width: el.offsetWidth,
        height: el.offsetHeight,
        transform: `translate(${el.offsetLeft}px, ${el.offsetTop}px)`,
      });
    place();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(place);
    ro.observe(el);
    return () => ro.disconnect();
  }, [index, options.length, options.map((o) => o.label).join('\u0000')]);
  return (
    <div
      className={cx('ap-seg', size === 'sm' && 'ap-seg--sm', className)}
      role="radiogroup"
      aria-label={label}
      aria-disabled={disabled || undefined}
    >
      {plate ? <span className="ap-seg__plate" style={plate} aria-hidden="true" /> : null}
      {options.map((o, i) => {
        const on = i === index;
        return (
          <button
            key={o.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={on}
            disabled={disabled || o.disabled}
            tabIndex={on || (index < 0 && i === 0) ? 0 : -1}
            className="ap-seg__opt"
            data-plate={plate ? undefined : on ? '' : undefined}
            onClick={() => onChange(o.value)}
            onKeyDown={(e) => onKey(e, i)}
          >
            {o.icon ? (
              <span className="ap-seg__icon" aria-hidden="true">
                {o.icon}
              </span>
            ) : null}
            <span className="ap-seg__label" data-seg={o.label}>
              {o.label}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/** The same control under the name the clarity pass gave it, for screens that say "segmented control". */
export const SegmentedControl = Segmented;
export type SegmentedControlProps<T extends string> = SegmentedProps<T>;
