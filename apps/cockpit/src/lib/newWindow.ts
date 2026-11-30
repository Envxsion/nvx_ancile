/**
 * ------------------------------------------------------------------
 *  Title    |  Open in a new window
 *  Ref      |  ROADMAP W1 · docs/desktop.md (Windows)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One way to open a thread, a notebook or any other place
 *           |  in a window of its own: a new tab in a browser, a real
 *           |  operating system window in the desktop app. The row
 *           |  menu, the palette's action panel and Shift+click all
 *           |  come here.
 *  How      |  `openInNewWindow('/t/<id>')` calls window.open on the
 *           |  Cockpit's own address. The desktop shell hears that
 *           |  (its new-window handler, desktop/main.rs) and opens a
 *           |  window of its own on the same Cockpit: placed where the
 *           |  last one on that monitor was, paired with Core like the
 *           |  first. The Cockpit gets no native command for it.
 *           |  `installShiftHint` marks the page while Shift is held
 *           |  (html[data-shift]) so a row can show what a click will
 *           |  do, and `flashLaunch` gives the row that was clicked a
 *           |  short answer.
 *  Note     |  Only a path on this site opens. A browser that blocks
 *           |  the pop-up gets a notice that says what to allow.
 * ------------------------------------------------------------------
 */

import { notify } from '../state/notify';
import { isDesktop } from './runtime';

/** A path on this site ("/t/abc?panel=sources"): one slash first, no scheme, no second slash. */
export function isSitePath(path: string): boolean {
  if (!/^\/(?![/\\])/.test(path)) return false;
  for (let i = 0; i < path.length; i++) if (path.charCodeAt(i) < 0x20) return false;
  return true;
}

/**
 * Open `path` in a new window or tab. True when the window was asked for; false when the path is
 * not one of ours or the browser said no (and the person has been told).
 */
export function openInNewWindow(path: string): boolean {
  if (!isSitePath(path)) return false;
  const url = `${window.location.origin}${path}`;
  // 'noopener' would hide whether the browser blocked it; the opener is cut by hand instead.
  const w = window.open(url, '_blank');
  if (w) {
    try {
      w.opener = null;
    } catch {
      /* cross-origin handle: nothing to cut */
    }
    return true;
  }
  // The desktop shell opens its own window and answers null; a browser answering null blocked it.
  if (isDesktop()) return true;
  notify({
    level: 'warn',
    title: 'Your browser blocked the new window',
    body: 'Allow pop-ups for this address, then try again.',
  });
  return false;
}

/* ---- Shift: say what a click will do ---------------------------------------- */

/** Keeps `html[data-shift]` set while Shift is down. Returns what undoes it. */
export function installShiftHint(root: HTMLElement = document.documentElement): () => void {
  const set = (on: boolean) => {
    if (on) root.dataset.shift = '';
    else delete root.dataset.shift;
  };
  const key = (e: KeyboardEvent) => set(e.shiftKey);
  const off = () => set(false);
  window.addEventListener('keydown', key);
  window.addEventListener('keyup', key);
  // Shift released while another window had focus: the page must not stay marked.
  window.addEventListener('blur', off);
  document.addEventListener('visibilitychange', off);
  return () => {
    window.removeEventListener('keydown', key);
    window.removeEventListener('keyup', key);
    window.removeEventListener('blur', off);
    document.removeEventListener('visibilitychange', off);
    off();
  };
}

/** How long a row shows that its window was asked for. */
export const LAUNCH_MS = 420;

/** Mark a row for a moment: styles/window.css gives it a nudge, or a held shade under Reduced motion. */
export function flashLaunch(el: Element | null): void {
  if (!(el instanceof HTMLElement)) return;
  el.dataset.launched = '';
  window.setTimeout(() => delete el.dataset.launched, LAUNCH_MS);
}
