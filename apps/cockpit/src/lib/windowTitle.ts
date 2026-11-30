/**
 * ------------------------------------------------------------------
 *  Title    |  The window's title
 *  Ref      |  ROADMAP W1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Windows and tabs on different threads need different
 *           |  titles, or the taskbar, Alt+Tab and the tab strip are
 *           |  a row of identical words. The title names the thread or
 *           |  notebook on screen.
 *  How      |  `windowTitle` is the one rule: the name when it is
 *           |  known and safe to show, "NVX Ancile" otherwise. The
 *           |  desktop shell copies the page's title onto its extra
 *           |  windows (the first window keeps its own, which counts
 *           |  what waits for you).
 *  Note     |  A private notebook's name, and the name of a thread in
 *           |  one, never reaches a title: the operating system shows
 *           |  titles in previews, on shared screens and in logs. Until
 *           |  the app is unlocked (the connect and sign-in screens are
 *           |  up) and until it is known the notebook is not private,
 *           |  the title is the product's name alone.
 * ------------------------------------------------------------------
 */

export const APP_TITLE = 'NVX Ancile';

export interface TitleInput {
  /** The connect or sign-in screen is up: nothing is unlocked yet. */
  locked: boolean;
  kind: 'thread' | 'notebook' | null;
  /** The thread's or notebook's name, once it has loaded. */
  name: string | undefined;
  /** True or false once known; undefined while it is still being read. */
  private: boolean | undefined;
}

/** How much of a long name fits a title bar. */
const MAX_NAME = 80;

export function windowTitle(t: TitleInput): string {
  if (t.locked || !t.kind) return APP_TITLE;
  if (t.private === undefined) return APP_TITLE;
  if (t.private) return `${t.kind === 'notebook' ? 'Private notebook' : 'Private thread'} · ${APP_TITLE}`;
  const name = t.name?.replace(/\s+/g, ' ').trim();
  if (!name) return APP_TITLE;
  const short = name.length > MAX_NAME ? `${name.slice(0, MAX_NAME - 1)}…` : name;
  return `${short} · ${APP_TITLE}`;
}
