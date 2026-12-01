/**
 * ------------------------------------------------------------------
 *  Title    |  What can be a pane
 *  Ref      |  WS4 · DX1 §10 (layout intent)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Each surface's intent (read, write, watch, inspect or
 *           |  transient), its minimum and ideal size, its words and
 *           |  icon, and whether it may be closed. The tiler never
 *           |  draws a pane under its minimum.
 *  How      |  Minimums are in CSS pixels at the default type size
 *           |  and density, and scale with them (`scaleFor`), so a
 *           |  bigger type size asks for more room; touch adds to the
 *           |  width for its larger targets.
 * ------------------------------------------------------------------
 */

import type { DesignIntent } from '@nvx/contracts/design-contract';
import { RAIL } from '../state/measure';
import type { IconName } from '../ui/Icon';
import { kindOf, type SurfaceKind, VIEW } from './tree';

export interface Size {
  w: number;
  h: number;
}

export interface SurfaceSpec {
  intent: DesignIntent;
  min: Size;
  ideal: Size;
  /** Kept drawn while it is not the active tab, so it keeps its place (a thread's scroll, a shell). */
  keepAlive: boolean;
}

const SPECS: Record<SurfaceKind, SurfaceSpec> = {
  view: { intent: 'read', min: { w: 360, h: 280 }, ideal: { w: 760, h: 600 }, keepAlive: true },
  thread: { intent: 'read', min: { w: 360, h: 280 }, ideal: { w: 680, h: 600 }, keepAlive: true },
  panel: { intent: 'inspect', min: { w: 240, h: 200 }, ideal: { w: 360, h: 480 }, keepAlive: false },
  terminal: { intent: 'write', min: { w: 320, h: 160 }, ideal: { w: 900, h: 280 }, keepAlive: true },
  activity: { intent: 'watch', min: { w: 280, h: 200 }, ideal: { w: 380, h: 480 }, keepAlive: false },
  usage: { intent: 'watch', min: { w: 320, h: 240 }, ideal: { w: 480, h: 520 }, keepAlive: false },
  // AB1: the agents board. It asks for nothing while it is not the tab in view (no observer, no read).
  agents: { intent: 'watch', min: { w: 320, h: 280 }, ideal: { w: 760, h: 520 }, keepAlive: false },
  pick: { intent: 'transient', min: { w: 240, h: 160 }, ideal: { w: 360, h: 320 }, keepAlive: false },
};

export const specOf = (surface: string): SurfaceSpec => SPECS[kindOf(surface)];

const PANEL_WORDS: Record<string, { label: string; icon: IconName }> = {
  sources: { label: 'Sources', icon: 'sources' },
  notes: { label: 'Notes', icon: 'note' },
  tree: { label: 'Tree', icon: 'tree' },
  evidence: { label: 'Evidence', icon: 'evidence' },
  task: { label: 'Task', icon: 'logs' },
  repo: { label: 'Repo', icon: 'branch' },
  branches: { label: 'Branch tree', icon: 'merge' },
  cited: { label: 'Cited sources', icon: 'sources' },
  why: { label: 'Why', icon: 'evidence' },
  steps: { label: 'Steps', icon: 'logs' },
};

/** A surface's words, given the names the caller knows (the screen's title, a thread's title). */
export function labelOf(
  surface: string,
  names: { view?: string; thread?: (id: string) => string | undefined } = {},
): string {
  switch (kindOf(surface)) {
    case 'view':
      return names.view || 'This screen';
    case 'terminal':
      return 'Terminal';
    case 'activity':
      return 'Activity';
    case 'usage':
      return 'Usage';
    case 'agents':
      return 'Agents';
    case 'pick':
      return 'New pane';
    case 'thread':
      return names.thread?.(surface.slice(7)) || 'Thread';
    default:
      return PANEL_WORDS[surface.slice(6)]?.label ?? 'Panel';
  }
}

export function iconOf(surface: string): IconName {
  switch (kindOf(surface)) {
    case 'view':
      return 'workspace';
    case 'terminal':
      return 'terminal';
    case 'activity':
      return 'pulse';
    case 'usage':
      return 'value';
    case 'agents':
      return 'grid';
    case 'pick':
      return 'plus';
    case 'thread':
      return 'thread';
    default:
      return PANEL_WORDS[surface.slice(6)]?.icon ?? 'panelRight';
  }
}

/** The view is the way out; every other surface can be closed. */
export const closable = (surface: string): boolean => surface !== VIEW;

export interface MinimumContext {
  /** Reading size in px (13 to 20; 15 is the default). */
  readSize: number;
  density: 'compact' | 'comfortable' | 'spacious';
  touch: boolean;
  /** UX1a: panes of the side space are docked, so the thread must keep room for its readable measure. */
  side?: boolean;
}

export const DEFAULT_MINIMUM_CONTEXT: MinimumContext = { readSize: 15, density: 'comfortable', touch: false };

const DENSITY = { compact: 0.92, comfortable: 1, spacious: 1.1 } as const;

/** How much larger than the defaults every minimum is, for this type size and density. */
export function scaleFor(ctx: MinimumContext): number {
  const type = Math.min(1.4, Math.max(0.85, ctx.readSize / 15));
  return Math.round(type * DENSITY[ctx.density] * 100) / 100;
}

/**
 * The thread's smallest width that still holds the shortest readable measure (60 characters) with its side
 * gutters and tool rail. It counts each character at 0.55 of the reading size, the width of a zero and a little
 * wider than a letter (state/measure.ts CHAR_EM), so it asks for slightly more than 60 characters need; the rest
 * is the column's room.
 */
export function measureMinimum(readSize: number): number {
  // The column is the pane less two gutters (4% each, up to 48 px) and the tool rail.
  return Math.ceil((readSize * 0.55 * 60 + RAIL) / 0.92) + 1;
}

/** The side space's panels are lists and records: narrower than this and they stop being readable. */
const SIDE_PANEL_MIN_W = 280;

/**
 * A surface's minimum here: scaled with type size and density; touch adds 40 px of width. With the side
 * space open the thread asks for its measure, and a side panel for a readable column.
 */
export function minimumOf(surface: string, ctx: MinimumContext = DEFAULT_MINIMUM_CONTEXT): Size {
  const s = scaleFor(ctx);
  const m = specOf(surface).min;
  let w = Math.round(m.w * s);
  if (ctx.side && surface === VIEW) w = Math.max(w, measureMinimum(ctx.readSize));
  if (/^panel:(cited|why|steps)$/.test(surface)) w = Math.max(w, Math.round(SIDE_PANEL_MIN_W * s));
  return { w: w + (ctx.touch ? 40 : 0), h: Math.round(m.h * s) };
}

/**
 * The name a tour step uses for a pane's tab ([data-tour] in help/tours). The tours were written for the drawer's tab
 * strip (shell/Drawer.tsx); the panes that replaced it carry the same names, so "Every note is a file" and "Open the
 * repo" still find their tab (the sweep found both steps pointing at nothing).
 */
export const tourTargetOf = (surface: string): string | undefined =>
  (({ 'panel:notes': 'drawer-notes', 'panel:repo': 'drawer-repo' }) as Record<string, string>)[surface];
