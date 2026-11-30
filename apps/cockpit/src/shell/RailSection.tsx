/**
 * ------------------------------------------------------------------
 *  Title    |  A sidebar section
 *  Ref      |  design note: calm chrome (sections that are visibly apart)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Pinned, Notebooks, the status groups and the date
 *           |  groups are one component, so each looks like the
 *           |  others: a header you can read, a count, a hairline
 *           |  above it and the same space round every one.
 *  How      |  The header is a button that folds the section; whether
 *           |  it is folded is kept on this computer (`nvx.ancile.rail.<id>`).
 *           |  `count` is the number of threads in it, drawn beside
 *           |  the button so the button's name stays the title;
 *           |  `action` is the section's one button (New notebook).
 *           |  `startsFolded` lets a long, old section begin folded.
 *  Note     |  Split out of Rail.tsx (long-file ratchet). The look is
 *           |  in calm.css; nothing here draws a colour.
 * ------------------------------------------------------------------
 */

import { type ReactNode, useState } from 'react';
import { Icon } from '../ui/Icon';

const key = (id: string) => `nvx.ancile.rail.${id}`;

export function Section({
  title,
  children,
  action,
  id,
  count,
  state,
  startsFolded = false,
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
  id: string;
  /** How many threads are in it; shown beside the title. */
  count?: number;
  /** A status group names its state, for the stylesheet and a test. */
  state?: string;
  /** Folded until the person opens it once (a long Done list). */
  startsFolded?: boolean;
}) {
  const [open, setOpen] = useState(() => {
    try {
      const saved = localStorage.getItem(key(id));
      return saved === null ? !startsFolded : saved !== 'closed';
    } catch {
      return !startsFolded;
    }
  });
  const toggle = () =>
    setOpen((o) => {
      try {
        localStorage.setItem(key(id), o ? 'closed' : 'open');
      } catch {
        /* blocked */
      }
      return !o;
    });
  return (
    <section className="rail__group" data-open={open} data-state={state}>
      <div className="rail__section">
        <button type="button" className="rail__section-btn" onClick={toggle} aria-expanded={open}>
          <Icon name="chevronDown" size={11} className="rail__caret" />
          <span className="rail__section-title">{title}</span>
        </button>
        {count !== undefined ? (
          <span className="rail__count" data-num data-text="badge" title={`${count} in ${title}`}>
            {count}
          </span>
        ) : null}
        {action}
      </div>
      {open ? children : null}
    </section>
  );
}
