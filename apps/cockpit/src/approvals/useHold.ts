/**
 * ------------------------------------------------------------------
 *  Title    |  Hold a key to confirm
 *  Ref      |  KB1 (Free part; spec SB4) · DESIGN.md §5
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A critical approval is answered from the keyboard only
 *           |  by holding A for a second, so a stray tap, a key stuck
 *           |  down or a cat on the keyboard cannot allow it.
 *  How      |  begin() starts the clock when the key goes down; the
 *           |  hook watches for that key coming up, for the window
 *           |  losing focus, and for the dialog going away, and any of
 *           |  them cancels. Reaching the time calls onDone once. The
 *           |  progress (0 to 1) drives the button's fill. A repeat of
 *           |  the held key does not restart it.
 *  Note     |  onDone is the very function a click on the button
 *           |  calls, so the answer takes the same path.
 * ------------------------------------------------------------------
 */

import { useCallback, useEffect, useRef, useState } from 'react';

/** How long A is held for a critical approval. */
export const HOLD_MS = 1_000;

export function useHold(key: string, onDone: () => void, ms = HOLD_MS) {
  const [progress, setProgress] = useState(0);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const began = useRef(0);
  const done = useRef(onDone);
  done.current = onDone;

  const cancel = useCallback(() => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
    setProgress(0);
  }, []);

  const begin = useCallback(() => {
    if (timer.current) return;
    began.current = Date.now();
    setProgress(0.001);
    timer.current = setInterval(() => {
      const p = Math.min(1, (Date.now() - began.current) / ms);
      if (p < 1) return setProgress(p);
      cancel();
      done.current();
    }, 40);
  }, [ms, cancel]);

  useEffect(() => {
    const up = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === key) cancel();
    };
    window.addEventListener('keyup', up, true);
    window.addEventListener('blur', cancel);
    return () => {
      window.removeEventListener('keyup', up, true);
      window.removeEventListener('blur', cancel);
      cancel();
    };
  }, [key, cancel]);

  return { progress, holding: progress > 0, begin, cancel };
}
