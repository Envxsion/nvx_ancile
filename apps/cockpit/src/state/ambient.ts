/**
 * ------------------------------------------------------------------
 *  Title    |  The ambient clock
 *  Ref      |  EF1 §1 (Rest) · FG1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Slow light (a glow that breathes, the sun on a surface)
 *           |  must not be drawn every frame at rest: a compositor
 *           |  that never sleeps costs battery and heat for nothing the
 *           |  eye can see. Whatever moves that slowly asks this clock
 *           |  for the time instead, and sets it as a CSS value that
 *           |  eases over the minute.
 *  How      |  subscribe(fn) calls fn with the time at once and then
 *           |  once a minute. It runs only while the window is in use:
 *           |  never when hidden, and not once the window has been out
 *           |  of focus for 30 seconds; coming back tells the time at
 *           |  once. With no listener there is no timer and no event
 *           |  handler. One timer serves every listener.
 *  Note     |  Nothing in the app listens yet (the breathing mark is
 *           |  driven by state, not time). Light that follows the
 *           |  clock starts here, not with its own interval.
 * ------------------------------------------------------------------
 */

/** How often ambient motion is told the time. */
export const AMBIENT_EVERY_MS = 60_000;
/** How long after the window loses focus it still counts as in use. */
export const AMBIENT_UNFOCUSED_MS = 30_000;

/** What the clock needs to know about the page. */
export interface AmbientPage {
  visible(): boolean;
  focused(): boolean;
}

const livePage: AmbientPage = {
  visible: () => document.visibilityState === 'visible',
  focused: () => (typeof document.hasFocus === 'function' ? document.hasFocus() : true),
};

export interface AmbientClock {
  /** `fn` gets the time in ms now and once a minute while the window is in use. Returns the way to stop. */
  subscribe(fn: (at: number) => void): () => void;
}

export function createAmbientClock(page: AmbientPage = livePage): AmbientClock {
  const listeners = new Set<(at: number) => void>();
  let tickTimer: ReturnType<typeof setTimeout> | null = null;
  let blurTimer: ReturnType<typeof setTimeout> | null = null;
  let attached = false;
  /** The window has been out of focus for 30 seconds, or is hidden. */
  let paused = false;

  const tell = () => {
    const at = Date.now();
    for (const fn of [...listeners]) {
      try {
        fn(at);
      } catch {
        /* one listener's trouble is not another's */
      }
    }
  };

  const stopTicking = () => {
    if (tickTimer) clearTimeout(tickTimer);
    tickTimer = null;
  };
  const stopBlurTimer = () => {
    if (blurTimer) clearTimeout(blurTimer);
    blurTimer = null;
  };

  const scheduleTick = () => {
    stopTicking();
    if (paused || listeners.size === 0) return;
    tickTimer = setTimeout(() => {
      tickTimer = null;
      tell();
      scheduleTick();
    }, AMBIENT_EVERY_MS);
  };

  /** Work out whether the window is in use now, and start or stop accordingly. */
  const settle = () => {
    stopBlurTimer();
    if (!page.visible()) {
      paused = true;
      stopTicking();
      return;
    }
    if (!page.focused()) {
      // Out of focus but visible (a second screen): in use for a while longer, then at rest.
      if (!paused)
        blurTimer = setTimeout(() => {
          blurTimer = null;
          paused = true;
          stopTicking();
        }, AMBIENT_UNFOCUSED_MS);
      return;
    }
    if (paused) {
      paused = false;
      tell();
    }
    scheduleTick();
  };

  const attach = () => {
    if (attached) return;
    attached = true;
    document.addEventListener('visibilitychange', settle);
    window.addEventListener('focus', settle);
    window.addEventListener('blur', settle);
  };
  const detach = () => {
    if (!attached) return;
    attached = false;
    document.removeEventListener('visibilitychange', settle);
    window.removeEventListener('focus', settle);
    window.removeEventListener('blur', settle);
    stopTicking();
    stopBlurTimer();
  };

  return {
    subscribe(fn) {
      listeners.add(fn);
      if (listeners.size === 1) {
        attach();
        paused = !page.visible();
        settle();
      }
      // The light is right from the first moment, not a minute on.
      if (!paused) {
        try {
          fn(Date.now());
        } catch {
          /* as above */
        }
      }
      return () => {
        listeners.delete(fn);
        if (listeners.size === 0) detach();
      };
    },
  };
}

/** The window's own clock. */
export const ambientClock = createAmbientClock();
