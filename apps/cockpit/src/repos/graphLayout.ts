/**
 * ------------------------------------------------------------------
 *  Title    |  The branch tree: lanes, hues and the window
 *  Ref      |  DESIGN.md §17 · RP1bc item 1 · docs/repos.md
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Turn commits (newest first, a parent after its
 *           |  children) into rows with a lane each, the lines that
 *           |  pass, end or leave at that row, and the identity hue
 *           |  of every lane; and say which rows are on screen.
 *  How      |  A lane is the commit it expects next. A commit takes
 *           |  the left-most lane that expects it, the other lanes
 *           |  that expected it end there (they join it), its first
 *           |  parent keeps the lane and each further parent (a
 *           |  merge) gets a lane or joins the one already waiting
 *           |  for it. A lane's hue is the branch name it was
 *           |  started by; a lane met through a merge learns its hue
 *           |  when its branch tip turns up, and the lines already
 *           |  drawn follow because they share one box. The trunk
 *           |  (main, master) is the neutral hue.
 *  Note     |  Pure and fast: called again over everything loaded
 *           |  when a range arrives. Drawing is windowed by
 *           |  `visibleRows`, so a huge history draws what is on
 *           |  screen and a little over.
 * ------------------------------------------------------------------
 */

import type { GraphCommit, GraphRef } from '@nvx/contracts';
import type { Hue } from '../lib/types';
import { hash } from '../models/identity';

const RAMP: readonly Hue[] = ['azure', 'coral', 'jade', 'amber', 'cyan', 'magenta'];
const TRUNK = /^(main|master|trunk|develop|dev)$/;

/** The identity hue of a branch: the trunk is neutral; any other name gets the same hue every time. */
export function branchHue(name: string): Hue {
  const n = name.replace(/^(origin|upstream)\//, '');
  return TRUNK.test(n) ? 'chalk' : (RAMP[hash(n) % RAMP.length] as Hue);
}

/** A hue that may be learnt after it was first drawn: every line of a lane holds the same box. */
export interface HueBox {
  hue: Hue;
  known: boolean;
}

/** The hue the names on a commit give: this branch, then another, then a remote's; a tag or HEAD gives none. */
export function hueOfRefs(refs: readonly GraphRef[]): Hue | null {
  const pick =
    refs.find((r) => r.kind === 'branch' && r.current) ??
    refs.find((r) => r.kind === 'branch') ??
    refs.find((r) => r.kind === 'remote');
  if (!pick) return null;
  return branchHue(pick.kind === 'remote' ? pick.name.replace(/^[^/]+\//, '') : pick.name);
}

export interface Out {
  /** The lane the line goes down into. */
  to: number;
  /** A line to a merged-in parent (the second or later), drawn as a join. */
  merge: boolean;
  hue: HueBox;
}

export interface Row {
  commit: GraphCommit;
  lane: number;
  hue: HueBox;
  /** A line comes in from the row above, in this commit's own lane. */
  hasTop: boolean;
  /** Lanes that end at this commit, joining it from above. */
  ends: number[];
  endHues: HueBox[];
  /** Lanes that pass straight through. */
  through: number[];
  throughHues: HueBox[];
  /** Lines leaving this commit downward, one per parent. */
  outs: Out[];
}

export interface Layout {
  rows: Row[];
  /** The most lanes at once. */
  lanes: number;
  /** The commits lanes were still waiting for at the end of what was loaded. */
  open: string[];
}

interface Lane {
  waits: string;
  hue: HueBox;
}

export function layoutGraph(commits: readonly GraphCommit[]): Layout {
  const lanes: (Lane | null)[] = [];
  const rows: Row[] = [];
  let widest = 0;
  const free = () => {
    const i = lanes.indexOf(null);
    if (i >= 0) return i;
    lanes.push(null);
    return lanes.length - 1;
  };
  for (const commit of commits) {
    const cols: number[] = [];
    lanes.forEach((l, i) => {
      if (l?.waits === commit.sha) cols.push(i);
    });
    const hasTop = cols.length > 0;
    const lane = hasTop ? (cols[0] as number) : free();
    const own: Lane = lanes[lane] ?? { waits: commit.sha, hue: { hue: 'chalk', known: false } };
    // A lane learns its hue from the first branch name it meets.
    if (!own.hue.known) {
      const h = hueOfRefs(commit.refs);
      if (h) {
        own.hue.hue = h;
        own.hue.known = true;
      }
    }
    const ends = cols.slice(1);
    const endHues = ends.map((i) => (lanes[i] as Lane).hue);
    for (const i of ends) lanes[i] = null;
    const through: number[] = [];
    const throughHues: HueBox[] = [];
    lanes.forEach((l, i) => {
      if (l && i !== lane) {
        through.push(i);
        throughHues.push(l.hue);
      }
    });
    const outs: Out[] = [];
    commit.parents.forEach((p, k) => {
      if (k === 0) {
        lanes[lane] = { waits: p, hue: own.hue };
        outs.push({ to: lane, merge: false, hue: own.hue });
        return;
      }
      const waiting = lanes.findIndex((l, i) => i !== lane && l?.waits === p);
      if (waiting >= 0) {
        outs.push({ to: waiting, merge: true, hue: (lanes[waiting] as Lane).hue });
        return;
      }
      const to = free();
      const hue: HueBox = { hue: 'chalk', known: false };
      lanes[to] = { waits: p, hue };
      outs.push({ to, merge: true, hue });
    });
    // A commit with no parents ends its lane.
    if (commit.parents.length === 0) lanes[lane] = null;
    rows.push({ commit, lane, hue: own.hue, hasTop, ends, endHues, through, throughHues, outs });
    widest = Math.max(widest, lanes.length);
    while (lanes.length && lanes[lanes.length - 1] === null) lanes.pop();
  }
  return {
    rows,
    lanes: Math.max(
      widest,
      rows.reduce((m, r) => Math.max(m, r.lane + 1, ...r.outs.map((o) => o.to + 1)), 0),
    ),
    open: lanes.filter((l): l is Lane => l !== null).map((l) => l.waits),
  };
}

/** Which rows to draw: those in the viewport and a few either side, never beyond the list. */
export function visibleRows(a: {
  total: number;
  rowHeight: number;
  scrollTop: number;
  viewport: number;
  overscan: number;
}): { start: number; end: number; height: number } {
  const first = Math.floor(a.scrollTop / a.rowHeight);
  const last = Math.ceil((a.scrollTop + a.viewport) / a.rowHeight);
  const end = Math.min(a.total, Math.max(0, last + a.overscan));
  const start = Math.min(end, Math.max(0, first - a.overscan));
  return { start, end, height: a.rowHeight * a.total };
}

export type Zoom = 'overview' | 'tree' | 'detail';
const ZOOMS: readonly Zoom[] = ['overview', 'tree', 'detail'];

/** One step in or out, stopping at the ends. */
export function zoomStep(level: Zoom, direction: 1 | -1): Zoom {
  const i = ZOOMS.indexOf(level) + direction;
  return ZOOMS[Math.min(ZOOMS.length - 1, Math.max(0, i))] as Zoom;
}

/** How tall a row is at each zoom; touch asks for a larger target. */
export function rowHeightOf(zoom: Zoom, touch: boolean): number {
  const base = zoom === 'overview' ? 14 : zoom === 'tree' ? 28 : 56;
  return touch ? Math.max(base, zoom === 'overview' ? 24 : 44) : base;
}
