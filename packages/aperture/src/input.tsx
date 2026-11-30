/**
 * ------------------------------------------------------------------
 *  Title    |  Input, TextArea, Select, SearchField
 *  Ref      |  UO1a · studies kit.css (.inp)
 *  ID       |  aperture
 * ------------------------------------------------------------------
 *  Purpose  |  The inputs family: a field cut into the surface (a
 *           |  well), for text, numbers, search, long text and a
 *           |  choice from a list, plus the frame the composer's
 *           |  input sits in. Rest, hover, focus, disabled and invalid
 *           |  are drawn by input.css.
 *  How      |  Native <input>, <textarea> and <select> with the
 *           |  family's classes; `invalid` sets aria-invalid, which is
 *           |  what the CSS reads, so a screen that sets aria-invalid
 *           |  itself gets the same look. SearchField wraps an input
 *           |  with its glass and a clear button.
 *  Note     |  `frameClass()` is for a container that holds an input
 *           |  of its own (the composer): the well, with the focus
 *           |  line drawn when anything inside has focus.
 * ------------------------------------------------------------------
 */

import type {
  InputHTMLAttributes,
  ReactNode,
  Ref,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
} from 'react';

export type InputSize = 'sm' | 'md';

interface Look {
  size?: InputSize;
  /** Figures and code: the mono face. */
  mono?: boolean;
  /** Shows the invalid look and sets aria-invalid. Say what is wrong in a line the field is described by. */
  invalid?: boolean;
}

const cx = (...parts: (string | false | null | undefined)[]): string => parts.filter(Boolean).join(' ');

/** The family's classes for a text field. */
export function inputClass({ size = 'md', mono }: Look = {}, extra?: string): string {
  return cx('ap-input', size === 'sm' && 'ap-input--sm', mono && 'ap-input--mono', extra);
}

/** The well a composite input sits in (the composer): focus shows when anything inside has it. */
export function frameClass(extra?: string): string {
  return cx('ap-frame', extra);
}

export interface InputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'>, Look {
  ref?: Ref<HTMLInputElement>;
}

export function Input({ size, mono, invalid, className, type = 'text', ...rest }: InputProps) {
  return (
    <input
      type={type}
      {...rest}
      aria-invalid={invalid || rest['aria-invalid'] || undefined}
      className={inputClass({ size, mono }, cx(type === 'number' && 'ap-input--number', className))}
    />
  );
}

export interface TextAreaProps extends TextareaHTMLAttributes<HTMLTextAreaElement>, Look {
  ref?: Ref<HTMLTextAreaElement>;
}

export function TextArea({ size, mono, invalid, className, ...rest }: TextAreaProps) {
  return (
    <textarea
      {...rest}
      aria-invalid={invalid || rest['aria-invalid'] || undefined}
      className={inputClass({ size, mono }, cx('ap-input--area', className))}
    />
  );
}

export interface SelectProps extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'size'>, Look {
  ref?: Ref<HTMLSelectElement>;
}

/** A native select drawn as a raised plate with a chevron; the list is the system's own. */
export function Select({ size, mono, invalid, className, ...rest }: SelectProps) {
  return (
    <select
      {...rest}
      aria-invalid={invalid || rest['aria-invalid'] || undefined}
      className={inputClass({ size, mono }, cx('ap-input--select', className))}
    />
  );
}

export interface SearchFieldProps extends Omit<InputProps, 'type'> {
  /** Clears the query; the clear button shows only when there is one. */
  onClear?: () => void;
  /** The count of matches, shown at the end in tabular figures. */
  count?: ReactNode;
  /** The words on the clear button. */
  clearLabel?: string;
}

/** A search box: a glass at the start, the query, a count and a clear button at the end. */
export function SearchField({
  size,
  mono,
  invalid,
  className,
  onClear,
  count,
  clearLabel = 'Clear search',
  value,
  ...rest
}: SearchFieldProps) {
  const has = value !== undefined && value !== null && String(value) !== '';
  return (
    <span
      className={cx('ap-search', size === 'sm' && 'ap-search--sm', className)}
      data-invalid={invalid || undefined}
    >
      <svg className="ap-search__glass" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
        <circle cx="7" cy="7" r="4.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
        <path d="M10.5 10.5L14 14" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
      </svg>
      <input
        type="search"
        {...rest}
        value={value}
        aria-invalid={invalid || rest['aria-invalid'] || undefined}
        className={cx('ap-search__input', mono && 'ap-input--mono')}
        data-layout-ok="focus the search field around it draws the focus line (.ap-search:focus-within)"
      />
      {count !== undefined && count !== null ? (
        <span className="ap-search__count" data-text="meta">
          {count}
        </span>
      ) : null}
      {onClear && has ? (
        <button type="button" className="ap-search__clear" aria-label={clearLabel} onClick={onClear}>
          <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
            <path d="M4 4l8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
        </button>
      ) : null}
    </span>
  );
}
