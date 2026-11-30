/**
 * ------------------------------------------------------------------
 *  Title    |  The command surface
 *  Ref      |  UO1e · DX3 (the Keystone
 *           |  material) · studies keystone.css
 *  ID       |  aperture
 * ------------------------------------------------------------------
 *  Purpose  |  What Keystone and its action panel are drawn on: a
 *           |  layer 4 panel with cut corners and a lit edge, the input
 *           |  row, result groups with a count, the foot, and the
 *           |  empty, loading and no-results notes.
 *  How      |  Parts, not behaviour: the screen keeps cmdk and the
 *           |  dialog (focus return, Escape, the arrow keys, Enter).
 *           |  `commandClass` goes on the dialog's content, and
 *           |  `CommandPanel` inside it draws the shade and the face.
 *           |  The rows are cmdk's own items, styled by `.ap-cmd`.
 *           |  command.css is loaded with the palette's chunk, never
 *           |  up front.
 *  Note     |  The selected row is the one place a result list spends
 *           |  the signal (focus); nothing else here is violet.
 * ------------------------------------------------------------------
 */

import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode } from 'react';

const cx = (...parts: (string | false | null | undefined)[]): string => parts.filter(Boolean).join(' ');

/** The class of the scrim behind the surface. */
export const COMMAND_SCRIM = 'ap-cmd-scrim';

/** The class for the dialog content that holds a command surface. */
export function commandClass(extra?: string): string {
  return cx('ap-cmd', extra);
}

export interface CommandPanelProps extends HTMLAttributes<HTMLDivElement> {
  /** The Pro edge: a gilt hairline along the top. */
  pro?: boolean;
}

/** The shade and the face. Goes inside the dialog content; everything else goes inside it. */
export function CommandPanel({ pro, className, children, ...rest }: CommandPanelProps) {
  return (
    <>
      <span className="ap-cmd__shade" aria-hidden="true" />
      <div {...rest} className={cx('ap-cmd__face m-glass-thick', className)} data-pro={pro || undefined}>
        {children}
      </div>
    </>
  );
}

export interface CommandInputRowProps {
  /** The icon at the start (decorative). */
  icon: ReactNode;
  /** The scope the search is narrowed to ("Web"), as a chip after the icon. With `onClearScope` it removes itself. */
  scope?: string | undefined;
  /** Take the scope off. The chip is then a button, so a scope is never something you are stuck in without noticing. */
  onClearScope?: (() => void) | undefined;
  /** The box itself: a cmdk input or a plain one. */
  children: ReactNode;
  /** A search is under way: a small spinner at the end. */
  busy?: boolean;
  /** At the end of the row, before the spinner: a labelled control for this search (Filters). */
  end?: ReactNode;
  className?: string;
}

export function CommandInputRow({
  icon,
  scope,
  onClearScope,
  children,
  busy,
  end,
  className,
}: CommandInputRowProps) {
  return (
    <div className={cx('ap-cmd__input', className)}>
      {icon}
      {scope ? (
        onClearScope ? (
          <button
            type="button"
            className="ap-cmd__scope ap-cmd__scope--removable"
            tabIndex={-1}
            onClick={onClearScope}
            aria-label={`Searching only ${scope}. Remove`}
            title={`Searching only ${scope}. Remove it (Backspace on an empty box)`}
          >
            <span>{scope}</span>
            <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
              <path
                d="M4 4l8 8M12 4l-8 8"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
              />
            </svg>
          </button>
        ) : (
          <span className="ap-cmd__scope">{scope}</span>
        )
      ) : null}
      {children}
      {end}
      {busy ? <span className="ap-cmd__busy" role="status" aria-label="Searching" /> : null}
    </div>
  );
}

export interface CommandChipProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type'> {
  /** The word on it ("Filters"). Always visible: a control in this row says what it is. */
  label: string;
  /** A small icon before the word. */
  icon?: ReactNode;
  /** How many are on; 0 draws none. */
  count?: number;
}

/** A labelled control in the input row (Filters): a word, an icon, a count when something is on. */
export function CommandChip({ label, icon, count = 0, className, ...rest }: CommandChipProps) {
  return (
    <button
      type="button"
      {...rest}
      className={cx('ap-cmd__chip', className)}
      data-on={count > 0 || undefined}
    >
      {icon}
      <span>{label}</span>
      {count > 0 ? (
        <span className="ap-cmd__chip-count" data-text="badge">
          {count}
        </span>
      ) : null}
    </button>
  );
}

/**
 * A quiet status line between the list and the foot: something the person should know that is not a result
 * (places that did not answer in time, Core being away). One sentence, an optional action, and it is only there while
 * it is true. Never inside the hint row.
 */
export function CommandStatus({
  tone = 'note',
  icon,
  children,
  action,
  title,
}: {
  tone?: 'note' | 'warn';
  icon?: ReactNode;
  children: ReactNode;
  /** One action that makes it better ("Try again"). */
  action?: ReactNode;
  /** The whole sentence, when what is drawn is cut short. */
  title?: string;
}) {
  return (
    <div className="ap-cmd__status" role="status" data-tone={tone}>
      {icon}
      <span className="ap-cmd__status-text" title={title}>
        {children}
      </span>
      {action}
    </div>
  );
}

/** One hint in the foot: its keys as caps and what they do. Only hints that apply to the selected row are drawn. */
export function CommandHint({ keys, children }: { keys: ReactNode; children: ReactNode }) {
  return (
    <span className="ap-cmd__hint">
      <span className="ap-cmd__keys" aria-hidden="true">
        {keys}
      </span>
      <span>{children}</span>
    </span>
  );
}

/** A group heading's words with the number of rows under it. */
export function CommandHeading({ label, count }: { label: ReactNode; count?: number }) {
  return (
    <>
      {label}
      {count !== undefined ? (
        <span className="ap-cmd__count" role="img" aria-label={`${count} results`}>
          {count}
        </span>
      ) : null}
    </>
  );
}

export type CommandNoteKind = 'empty' | 'loading' | 'none';

/** The note a list shows with no rows: nothing typed yet, a search under way, or no match. */
export function CommandNote({ kind, children }: { kind: CommandNoteKind; children: ReactNode }) {
  return (
    <span className="ap-cmd__note" data-kind={kind}>
      {kind === 'loading' ? <span className="ap-cmd__busy" aria-hidden="true" /> : null}
      {children}
    </span>
  );
}

/** The foot: the keys that work here. */
export function CommandFoot({ children, ...rest }: HTMLAttributes<HTMLElement>) {
  return (
    <footer {...rest} className={cx('ap-cmd__foot', rest.className)}>
      {children}
    </footer>
  );
}
