/**
 * ------------------------------------------------------------------
 *  Title    |  Layout health
 *  Ref      |  docs/ux.md (Nothing can be lost) · DESIGN §13.11
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What the shell's remembered arrangement may be when it
 *           |  is read back, so a saved state can never leave a person
 *           |  with the sidebar, the side panel, the status bar and
 *           |  the way back all hidden. What is read is repaired, never
 *           |  trusted.
 *  How      |  `repairShell` is pure: it takes what was stored (any
 *           |  shape) and the status bar's setting, and returns the
 *           |  arrangement to use and what it changed, in words. Focus
 *           |  mode is a mode for now, not a place: it never survives a
 *           |  restart. If the sidebar, the side panel and the status
 *           |  bar were all off, the sidebar comes back. The words wait
 *           |  in a small queue the shell empties once, as one notice.
 *  Note     |  Floating artifact windows have their own repair
 *           |  (artifacts/winPlacement.ts) and the workspace its own
 *           |  (workspace/windows.ts clamp); this file is the shell's
 *           |  three panels.
 * ------------------------------------------------------------------
 */

export interface ShellArrangement {
  railOpen: boolean;
  drawerOpen: boolean;
  focusMode: boolean;
}

export interface Repaired extends ShellArrangement {
  /** What was changed, one plain sentence each. */
  repairs: string[];
}

const bool = (v: unknown, otherwise: boolean): boolean => (typeof v === 'boolean' ? v : otherwise);

export function repairShell(
  raw: { railOpen?: unknown; drawerOpen?: unknown; focusMode?: unknown } | null | undefined,
  ctx: { statusBar: boolean },
): Repaired {
  const repairs: string[] = [];
  let railOpen = bool(raw?.railOpen, true);
  const drawerOpen = bool(raw?.drawerOpen, true);
  let focusMode = bool(raw?.focusMode, false);
  // Focus mode hides the sidebar and the side panel on purpose; it ends with the window it was set in.
  if (focusMode) {
    focusMode = false;
    repairs.push('Focus mode was on when this window last closed, so it has ended.');
  }
  // Everything away, nothing left to bring it back: the sidebar returns.
  if (!railOpen && !drawerOpen && !ctx.statusBar) {
    railOpen = true;
    repairs.push('The sidebar, the side panel and the status bar were all hidden, so the sidebar is back.');
  }
  return { railOpen, drawerOpen, focusMode, repairs };
}

/* ---- the words the shell says once ---------------------------------------------------- */

let waiting: string[] = [];

/** Remember what a repair did, for the shell to say once it has drawn. */
export function noteRepairs(repairs: readonly string[]): void {
  if (repairs.length) waiting = [...waiting, ...repairs];
}

/** What is waiting to be said, and forget it. */
export function takeRepairs(): string[] {
  const out = waiting;
  waiting = [];
  return out;
}
