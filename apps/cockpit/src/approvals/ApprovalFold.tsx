/**
 * ------------------------------------------------------------------
 *  Title    |  A fold on the approval card
 *  Ref      |  QU1 · DESIGN.md §13 (quiet by default)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The card's first view is one sentence and two buttons.
 *           |  Everything else the person could need (the raw call,
 *           |  what to remember, the other requests waiting) sits
 *           |  behind one of these: a button with a chevron that
 *           |  opens the body in place.
 *  How      |  `open` and `onToggle` belong to the card, so what is
 *           |  chosen inside a closed fold (a scope, a pattern) is
 *           |  still what the buttons answer with. `forced` keeps a
 *           |  fold open while something inside it is in use (the
 *           |  call while its arguments are being changed).
 *  Note     |  The body is not drawn while the fold is shut, so
 *           |  nothing in it can be tabbed to or read by accident.
 *           |  The fold's button is not an answer: it carries no
 *           |  data-protected-action mark.
 * ------------------------------------------------------------------
 */

import { type ReactNode, useId } from 'react';

export function Fold({
  label,
  open,
  onToggle,
  forced,
  children,
}: {
  label: ReactNode;
  open: boolean;
  onToggle: () => void;
  forced?: boolean;
  children: ReactNode;
}) {
  const id = useId();
  const shown = open || !!forced;
  return (
    <div className="approval__fold" data-open={shown || undefined}>
      <button
        type="button"
        className="approval__fold-btn"
        aria-expanded={shown}
        aria-controls={id}
        disabled={forced}
        onClick={onToggle}
      >
        <svg className="approval__fold-chev" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
          <path
            d="M6 4l4 4-4 4"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        {label}
      </button>
      {shown ? (
        <div id={id} className="approval__fold-body">
          {children}
        </div>
      ) : null}
    </div>
  );
}
