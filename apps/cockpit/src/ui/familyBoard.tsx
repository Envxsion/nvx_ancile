/**
 * ------------------------------------------------------------------
 *  Title    |  The family board (stories only)
 *  Ref      |  UO1a · the stories aperture.controls, .inputs,
 *           |  .toggles and .tabs
 *  ID       |  cockpit (stories only: it imports nothing from the testbed)
 * ------------------------------------------------------------------
 *  Purpose  |  The frame the four family stories draw in: a region
 *           |  that scrolls inside itself, headed groups that wrap,
 *           |  and the words every story uses for the states a
 *           |  control has no part in.
 * ------------------------------------------------------------------
 */

import type { CSSProperties, ReactNode } from 'react';

const heading: CSSProperties = {
  margin: '12px 0 6px',
  fontSize: 'var(--t-small)',
  fontWeight: 650,
  color: 'var(--ink-2)',
};
const row: CSSProperties = {
  display: 'flex',
  flexWrap: 'wrap',
  alignItems: 'center',
  gap: 12,
  minWidth: 0,
  padding: 4,
};

export function Board({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div
      data-scrollable
      role="region"
      aria-label={label}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrolling region must be reachable from the keyboard
      tabIndex={0}
      style={{ padding: 8, minWidth: 0, height: '100%', overflowY: 'auto', overscrollBehavior: 'contain' }}
    >
      {children}
    </div>
  );
}

export function Group({ title, children, column }: { title: string; children: ReactNode; column?: boolean }) {
  return (
    <section style={{ minWidth: 0 }}>
      <h3 style={heading}>{title}</h3>
      <div style={column ? { ...row, flexDirection: 'column', alignItems: 'stretch' } : row}>{children}</div>
    </section>
  );
}

const na = (why: string) => ({ na: why });
const NA = 'A control makes no request and holds no data, so it has no';

/** The data states every family story marks as not applicable, with the reason. */
export const dataStatesNa = {
  partial: na(`${NA} partial state; the screen that holds it draws one.`),
  cancelled: na(`${NA} cancelled state; the screen that holds it draws one.`),
  offline: na(`${NA} offline state; the screen that holds it says Core is away.`),
  private: na(`${NA} private look: it is the same in a private notebook.`),
  noKey: na(`${NA} key to be missing.`),
  overBudget: na(`${NA} budget to go over.`),
  modelUnavailable: na(`${NA} model to be unavailable.`),
};
