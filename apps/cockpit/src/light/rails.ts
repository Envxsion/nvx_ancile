/**
 * ------------------------------------------------------------------
 *  Title    |  When the light must not change
 *  Ref      |  ST1 §13 "The guard rails stay" (ST1e)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A handover that changes the colour of every surface
 *           |  must never do it under a hand that is dragging, over a
 *           |  permission request, or on a screen that is being shown
 *           |  to others, and the flip, which is the one visible step,
 *           |  waits for a quiet moment.
 *  How      |  watchRails() listens (passively, on the document) for
 *           |  the pointer going down and up, a native drag, and the
 *           |  last sign of a hand: it keeps three facts. busy() says
 *           |  why nothing may change now (a drag, an approval,
 *           |  Presentation mode), or null; idle() says nothing has
 *           |  been touched for a few seconds. A window nobody can see
 *           |  is never busy and always idle: whatever is waiting goes
 *           |  through at once, so no one watches it.
 *  Note     |  What is open (an approval, Presentation mode) is read
 *           |  through `outside`, so this file knows no store.
 * ------------------------------------------------------------------
 */

/** How long without a hand on the page before the flip is allowed. */
export const IDLE_MS = 3000;

export interface Rails {
  busy(): string | null;
  idle(): boolean;
  /** Stop listening. */
  stop(): void;
}

export interface RailsOptions {
  /** What else holds the light still: an open approval, Presentation mode. A reason, or null. */
  outside?: () => string | null;
  now?: () => number;
  hidden?: () => boolean;
  doc?: Document;
}

export function watchRails(opts: RailsOptions = {}): Rails {
  const doc = opts.doc ?? document;
  const now = opts.now ?? (() => performance.now());
  const hidden = opts.hidden ?? (() => doc.visibilityState === 'hidden');
  let down = false;
  let dragging = false;
  let last = -Infinity;
  const mark = () => {
    last = now();
  };
  const press = () => {
    down = true;
    mark();
  };
  const lift = () => {
    down = false;
    mark();
  };
  const dragStart = () => {
    dragging = true;
  };
  const dragEnd = () => {
    dragging = false;
    mark();
  };
  const o = { passive: true, capture: true } as const;
  const on: [string, EventListener][] = [
    ['pointerdown', press],
    ['pointerup', lift],
    ['pointercancel', lift],
    ['dragstart', dragStart],
    ['dragend', dragEnd],
    ['drop', dragEnd],
    ['pointermove', mark],
    ['keydown', mark],
    ['wheel', mark],
  ];
  for (const [type, fn] of on) doc.addEventListener(type, fn, o);
  return {
    busy: () => {
      if (hidden()) return null;
      if (down || dragging) return 'drag';
      return opts.outside?.() ?? null;
    },
    idle: () => hidden() || now() - last >= IDLE_MS,
    stop: () => {
      for (const [type, fn] of on) doc.removeEventListener(type, fn, o);
    },
  };
}
