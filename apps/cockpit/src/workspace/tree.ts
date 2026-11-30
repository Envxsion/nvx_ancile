/**
 * ------------------------------------------------------------------
 *  Title    |  The layout tree
 *  Ref      |  WS4 (spec WS4a) · packages/contracts/src/workspace.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every change the tiler can make to a layout, as pure
 *           |  functions: split, close, move, swap, stack as tabs,
 *           |  unstack, maximise and restore, resize by step, fold
 *           |  into the bar and back, dock at an edge, open a surface
 *           |  where it belongs.
 *  How      |  A layout is a binary split tree whose leaves are tab
 *           |  groups. Nothing is changed in place: each function
 *           |  returns a new layout, and `normalise` keeps the rules
 *           |  (no empty group, the active tab is one of the tabs,
 *           |  each surface once, exactly one `view`, ratios in range,
 *           |  ids unique). `check` says in words what breaks a rule.
 *  Note     |  The shape follows Orca's tab-group layout (MIT,
 *           |  Lovecast Inc., credited in NOTICE.md), written afresh.
 *           |  An operation that cannot apply returns the same object,
 *           |  so a caller can tell nothing happened (`===`).
 * ------------------------------------------------------------------
 */

import {
  type FloatingWindow,
  type FoldedPane,
  type LayoutNode,
  MAX_GROUPS,
  MAX_WINDOWS,
  RATIO_MAX,
  RATIO_MIN,
  type Side,
  type SplitNode,
  type TabGroup,
  WORKSPACE_VERSION,
  type WorkspaceLayout,
} from '@nvx/contracts/workspace';
import { drop as dropWindow, isWindow, raise, show } from './windows';

export type { FloatingWindow, FoldedPane, LayoutNode, Side, SplitNode, TabGroup, WorkspaceLayout };
export type Zone = Side | 'center';

export const VIEW = 'view';
/** The side space's panels (UX1a): panes beside the thread, not tabs of the drawer's panel. */
const SIDE_PANEL = /^panel:(cited|why|steps)$/;

export const isGroup = (n: LayoutNode): n is TabGroup => n.kind === 'group';
export const clampRatio = (r: number): number =>
  Math.min(RATIO_MAX, Math.max(RATIO_MIN, Math.round(r * 1000) / 1000));

/* ---- reading ---------------------------------------------------------------- */

/** The groups, in reading order (left before right, top before bottom). */
export function groupsOf(root: LayoutNode | null): TabGroup[] {
  if (!root) return [];
  if (isGroup(root)) return [root];
  return [...groupsOf(root.a), ...groupsOf(root.b)];
}

export function splitsOf(root: LayoutNode | null): SplitNode[] {
  if (!root || isGroup(root)) return [];
  return [root, ...splitsOf(root.a), ...splitsOf(root.b)];
}

/** Every surface in the tree, in reading order. */
export const surfacesOf = (root: LayoutNode | null): string[] => groupsOf(root).flatMap((g) => g.tabs);

export const groupOf = (root: LayoutNode | null, surface: string): TabGroup | undefined =>
  groupsOf(root).find((g) => g.tabs.includes(surface));

export const findGroup = (root: LayoutNode | null, id: string): TabGroup | undefined =>
  groupsOf(root).find((g) => g.id === id);

/** Is the surface anywhere in the layout: placed, folded into the bar, or in a window. */
export const has = (l: WorkspaceLayout, surface: string): boolean =>
  !!groupOf(l.root, surface) || l.folded.some((f) => f.tabs.includes(surface)) || isWindow(l, surface);

/** The chain of splits from the root down to node `id`, each with the side the path takes. */
export function pathTo(root: LayoutNode, id: string): { split: SplitNode; side: 'a' | 'b' }[] | null {
  if (root.id === id) return [];
  if (isGroup(root)) return null;
  const a = pathTo(root.a, id);
  if (a) return [{ split: root, side: 'a' }, ...a];
  const b = pathTo(root.b, id);
  if (b) return [{ split: root, side: 'b' }, ...b];
  return null;
}

/* ---- ids -------------------------------------------------------------------- */

function maxId(root: LayoutNode | null): number {
  if (!root) return 0;
  const own = Number(root.id.slice(1)) || 0;
  return isGroup(root) ? own : Math.max(own, maxId(root.a), maxId(root.b));
}

/** A source of fresh ids for one change: g<n> and s<n>, above any in the tree. */
export function ids(root: LayoutNode | null): { g: () => string; s: () => string } {
  let n = maxId(root);
  return { g: () => `g${++n}`, s: () => `s${++n}` };
}

/** A new pick surface id, above any in the layout. */
export function freshPick(l: WorkspaceLayout): string {
  const all = [...surfacesOf(l.root), ...l.folded.flatMap((f) => f.tabs)];
  let n = 0;
  for (const s of all) if (s.startsWith('pick:')) n = Math.max(n, Number(s.slice(5)) || 0);
  return `pick:${n + 1}`;
}

/* ---- tree edits (on nodes) -------------------------------------------------- */

/** Replace the node with `id` by what `fn` returns (null removes it; its sibling takes the parent's place). */
function edit(root: LayoutNode, id: string, fn: (n: LayoutNode) => LayoutNode | null): LayoutNode | null {
  if (root.id === id) return fn(root);
  if (isGroup(root)) return root;
  const a = edit(root.a, id, fn);
  const b = edit(root.b, id, fn);
  if (a === root.a && b === root.b) return root;
  if (!a) return b;
  if (!b) return a;
  return { ...root, a, b };
}

/** The tree with one surface taken out; a group left empty goes, and its split folds away. */
export function without(root: LayoutNode | null, surface: string): LayoutNode | null {
  if (!root) return null;
  const g = groupOf(root, surface);
  if (!g) return root;
  return edit(root, g.id, (n) => {
    const grp = n as TabGroup;
    const tabs = grp.tabs.filter((t) => t !== surface);
    if (!tabs.length) return null;
    const i = grp.tabs.indexOf(surface);
    const active = grp.active === surface ? (tabs[Math.min(i, tabs.length - 1)] as string) : grp.active;
    return { ...grp, tabs, active };
  });
}

/** A split that puts `node` on `side` of `target`, `size` being the new node's share. */
function beside(target: LayoutNode, node: LayoutNode, side: Side, size: number, id: string): SplitNode {
  const dir = side === 'left' || side === 'right' ? 'row' : 'column';
  const first = side === 'left' || side === 'up';
  return {
    kind: 'split',
    id,
    dir,
    ratio: clampRatio(first ? size : 1 - size),
    a: first ? node : target,
    b: first ? target : node,
  };
}

/* ---- the rules -------------------------------------------------------------- */

function tidy(
  root: LayoutNode | null,
  seen: Set<string>,
  used: Set<string>,
  fresh: () => string,
): LayoutNode | null {
  if (!root) return null;
  if (isGroup(root)) {
    const tabs: string[] = [];
    for (const t of root.tabs)
      if (!seen.has(t)) {
        seen.add(t);
        tabs.push(t);
      }
    if (!tabs.length) return null;
    const id = used.has(root.id) ? fresh() : root.id;
    used.add(id);
    const active = tabs.includes(root.active) ? root.active : (tabs[0] as string);
    return tabs.length === root.tabs.length && active === root.active && id === root.id
      ? root
      : { ...root, id, tabs, active };
  }
  const a = tidy(root.a, seen, used, fresh);
  const b = tidy(root.b, seen, used, fresh);
  if (!a) return b;
  if (!b) return a;
  const id = used.has(root.id) ? fresh() : root.id;
  used.add(id);
  const ratio = clampRatio(Number.isFinite(root.ratio) ? root.ratio : 0.5);
  if (a === root.a && b === root.b && ratio === root.ratio && id === root.id) return root;
  return { ...root, id, ratio, a, b };
}

/**
 * The layout with every rule kept: each surface once (placed wins over folded), no empty group, the active
 * tab one of the tabs, ratios in range, ids unique, the `view` present (put back on the left if it went),
 * focus and maximised naming a placed surface.
 */
export function normalise(l: WorkspaceLayout): WorkspaceLayout {
  const seen = new Set<string>();
  const used = new Set<string>();
  const gen = ids(l.root);
  let root = tidy(l.root, seen, used, () => gen.g());
  if (!seen.has(VIEW)) {
    const view: TabGroup = { kind: 'group', id: gen.g(), tabs: [VIEW], active: VIEW };
    root = root ? beside(root, view, 'left', 0.6, gen.s()) : view;
    seen.add(VIEW);
  }
  // Windows: one surface each, never the screen, never one that is tiled (the tree wins).
  const had = l.windows ?? [];
  const windows: FloatingWindow[] = [];
  for (const w of had) {
    if (w.surface === VIEW || seen.has(w.surface) || windows.length >= MAX_WINDOWS) continue;
    seen.add(w.surface);
    windows.push(w);
  }
  const folded: FoldedPane[] = [];
  for (const f of l.folded) {
    const tabs: string[] = [];
    for (const t of f.tabs)
      if (!seen.has(t) && t !== VIEW) {
        seen.add(t);
        tabs.push(t);
      }
    if (tabs.length)
      folded.push({ ...f, tabs, active: tabs.includes(f.active) ? f.active : (tabs[0] as string) });
  }
  const placed = (s: string | null) => (s && groupOf(root, s) ? s : null);
  const focus = placed(l.focus) ?? (l.focus && windows.some((w) => w.surface === l.focus) ? l.focus : VIEW);
  const maximised = placed(l.maximised);
  const same =
    root === l.root &&
    focus === l.focus &&
    maximised === l.maximised &&
    windows.length === had.length &&
    windows.every((w, i) => w === had[i]) &&
    l.windows !== undefined &&
    folded.length === l.folded.length &&
    folded.every((f, i) => f.tabs.length === l.folded[i]?.tabs.length && f.active === l.folded[i]?.active);
  return same
    ? l
    : { version: WORKSPACE_VERSION, root: root as LayoutNode, focus, maximised, folded, windows };
}

/** What breaks a rule, in words; empty when the layout is sound. For tests and the import check. */
export function check(l: WorkspaceLayout): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const nodeIds = new Set<string>();
  const walk = (n: LayoutNode) => {
    if (nodeIds.has(n.id)) out.push(`${n.id}: id used twice`);
    nodeIds.add(n.id);
    if (isGroup(n)) {
      if (!n.tabs.length) out.push(`${n.id}: an empty group`);
      if (!n.tabs.includes(n.active)) out.push(`${n.id}: its active tab is not one of its tabs`);
      for (const t of n.tabs) {
        if (seen.has(t)) out.push(`${t}: placed twice`);
        seen.add(t);
      }
      return;
    }
    if (!(n.ratio >= RATIO_MIN && n.ratio <= RATIO_MAX)) out.push(`${n.id}: ratio ${n.ratio} out of range`);
    walk(n.a);
    walk(n.b);
  };
  walk(l.root);
  for (const f of l.folded)
    for (const t of f.tabs) {
      if (seen.has(t)) out.push(`${t}: folded and placed`);
      seen.add(t);
    }
  if (!groupOf(l.root, VIEW)) out.push('the view is not placed');
  if (groupsOf(l.root).length > MAX_GROUPS) out.push(`more than ${MAX_GROUPS} panes`);
  for (const w of l.windows) {
    if (seen.has(w.surface)) out.push(`${w.surface}: in a window and placed`);
    seen.add(w.surface);
    if (w.surface === VIEW) out.push('the view cannot float');
  }
  if (l.windows.length > MAX_WINDOWS) out.push(`more than ${MAX_WINDOWS} windows`);
  if (l.focus && !groupOf(l.root, l.focus) && !isWindow(l, l.focus))
    out.push(`focus ${l.focus} is not placed`);
  if (l.maximised && !groupOf(l.root, l.maximised)) out.push(`maximised ${l.maximised} is not placed`);
  return out;
}

/* ---- layouts ---------------------------------------------------------------- */

export const group = (id: string, tabs: string[], active = tabs[0] as string): TabGroup => ({
  kind: 'group',
  id,
  tabs,
  active,
});

/** One pane holding one surface. */
export function single(surface = VIEW): WorkspaceLayout {
  return normalise({
    version: WORKSPACE_VERSION,
    root: group('g1', [surface]),
    focus: surface,
    maximised: null,
    folded: [],
    windows: [],
  });
}

const withRoot = (l: WorkspaceLayout, root: LayoutNode | null, extra: Partial<WorkspaceLayout> = {}) =>
  normalise({ ...l, ...extra, root: (root ?? group('g1', [VIEW])) as LayoutNode });

/** Make `surface` its group's active tab and the focus. */
export function activate(l: WorkspaceLayout, surface: string): WorkspaceLayout {
  const g = groupOf(l.root, surface);
  if (!g) return raise(l, surface);
  if (g.active === surface && l.focus === surface) return l;
  const root = edit(l.root, g.id, (n) => ({ ...(n as TabGroup), active: surface }));
  return withRoot(l, root, { focus: surface });
}

/** Take a surface out of the layout. The `view` cannot be closed: it is the way out. */
export function close(l: WorkspaceLayout, surface: string): WorkspaceLayout {
  if (surface === VIEW) return l;
  const g = groupOf(l.root, surface);
  if (!g) {
    if (isWindow(l, surface)) return dropWindow(l, surface);
    if (!l.folded.some((f) => f.tabs.includes(surface))) return l;
    const kept = l.folded.map((f) => ({ ...f, tabs: f.tabs.filter((t) => t !== surface) }));
    return normalise({ ...l, folded: kept.filter((f) => f.tabs.length) });
  }
  const root = without(l.root, surface);
  // Focus moves to what took the closed tab's place: the group's next tab, or the neighbour that grew.
  const stays = root ? findGroup(root, g.id) : undefined;
  const nextFocus = l.focus === surface ? (stays?.active ?? neighbourByTree(l.root, g.id) ?? VIEW) : l.focus;
  return withRoot(l, root, { focus: nextFocus });
}

/** The active surface of the leaf nearest to group `id` across its parent split, for focus after a close. */
function neighbourByTree(root: LayoutNode, id: string): string | undefined {
  const path = pathTo(root, id);
  const last = path?.[path.length - 1];
  if (!last) return undefined;
  const other = last.side === 'a' ? last.split.b : last.split.a;
  return nearestLeaf(other, last.split.dir, last.side === 'a' ? 'first' : 'last').active;
}

/** In `node`, the leaf nearest the edge it shares with its sibling along `dir`. */
export function nearestLeaf(node: LayoutNode, dir: 'row' | 'column', end: 'first' | 'last'): TabGroup {
  if (isGroup(node)) return node;
  if (node.dir === dir) return nearestLeaf(end === 'first' ? node.a : node.b, dir, end);
  return nearestLeaf(node.a, dir, end);
}

/** The group across the split from group `id`, nearest to it: where it stacks when room runs out. */
export function adjacentGroup(root: LayoutNode, id: string): TabGroup | undefined {
  const path = pathTo(root, id);
  const last = path?.[path.length - 1];
  if (!last) return undefined;
  const other = last.side === 'a' ? last.split.b : last.split.a;
  return nearestLeaf(other, last.split.dir, last.side === 'a' ? 'first' : 'last');
}

/**
 * Put `surface` on `side` of the group holding `target`, in a pane of its own; `size` is its share. A surface
 * already in the layout moves (from a group or the bar). Splitting a pane with itself does nothing.
 */
export function split(
  l: WorkspaceLayout,
  target: string,
  side: Side,
  surface: string,
  size = 0.5,
): WorkspaceLayout {
  const host = groupOf(l.root, target);
  if (!host) return l;
  if (host.tabs.length === 1 && host.tabs[0] === surface) return l;
  const base = removeEverywhere(l, surface);
  const root = base.root;
  const still = groupOf(root, target);
  if (!still) return l;
  const gen = ids(root);
  const next = edit(root, still.id, (n) => beside(n, group(gen.g(), [surface]), side, size, gen.s()));
  return withRoot(base, next, { focus: surface });
}

/** Put `surface` in the group holding `target`, as its active tab. */
export function stackOn(l: WorkspaceLayout, target: string, surface: string): WorkspaceLayout {
  const host = groupOf(l.root, target);
  if (!host || host.tabs.includes(surface)) return host?.tabs.includes(surface) ? activate(l, surface) : l;
  const base = removeEverywhere(l, surface);
  const still = groupOf(base.root, target);
  if (!still) return l;
  const root = edit(base.root, still.id, (n) => {
    const g = n as TabGroup;
    return { ...g, tabs: [...g.tabs, surface], active: surface };
  });
  return withRoot(base, root, { focus: surface });
}

function removeEverywhere(l: WorkspaceLayout, surface: string): WorkspaceLayout {
  const folded = l.folded
    .map((f) => ({ ...f, tabs: f.tabs.filter((t) => t !== surface) }))
    .filter((f) => f.tabs.length);
  const root = without(l.root, surface) ?? group(ids(l.root).g(), [VIEW]);
  return {
    ...l,
    root,
    folded: folded.map((f) => ({
      ...f,
      active: f.tabs.includes(f.active) ? f.active : (f.tabs[0] as string),
    })),
  };
}

/** Move a surface next to (or onto) another: `center` stacks it as a tab, a side splits. */
export function move(
  l: WorkspaceLayout,
  surface: string,
  target: string,
  zone: Zone,
  size = 0.5,
): WorkspaceLayout {
  if (surface === target) return l;
  return zone === 'center' ? stackOn(l, target, surface) : split(l, target, zone, surface, size);
}

/** Move a whole pane (every tab in the group holding `surface`) next to, or onto, another surface's pane. */
export function moveGroup(
  l: WorkspaceLayout,
  surface: string,
  target: string,
  zone: Zone,
  size = 0.5,
): WorkspaceLayout {
  const g = groupOf(l.root, surface);
  const t = groupOf(l.root, target);
  if (!g || !t || g.id === t.id) return l;
  let next = move(l, g.active, target, zone, size);
  if (next === l) return l;
  for (const tab of g.tabs) if (tab !== g.active) next = stackOn(next, g.active, tab);
  return activate(next, g.active);
}

/** Dock a surface's whole pane (or, `whole` false, just that tab) at an edge of the workspace, `size` its share. */
export function dock(
  l: WorkspaceLayout,
  surface: string,
  edge: Side,
  size = 0.28,
  whole = true,
): WorkspaceLayout {
  const g = groupOf(l.root, surface);
  const tabs = g && whole ? g.tabs : [surface];
  const active = g && whole ? g.active : surface;
  // A pane alone in the workspace has nothing to dock beside.
  if (g && groupsOf(l.root).length === 1 && tabs.length === g.tabs.length) return l;
  let root: LayoutNode | null = l.root;
  for (const t of tabs) root = without(root, t);
  if (!root) return l;
  const folded = l.folded
    .map((f) => ({ ...f, tabs: f.tabs.filter((t) => !tabs.includes(t)) }))
    .filter((f) => f.tabs.length);
  const gen = ids(l.root);
  const next = beside(root, group(gen.g(), tabs, active), edge, size, gen.s());
  return withRoot(l, next, { focus: active, folded });
}

/** Exchange two panes' places (their tabs move; the tree's shape stays). */
export function swap(l: WorkspaceLayout, a: string, b: string): WorkspaceLayout {
  const ga = groupOf(l.root, a);
  const gb = groupOf(l.root, b);
  if (!ga || !gb || ga.id === gb.id) return l;
  let root = edit(l.root, ga.id, () => ({ ...ga, tabs: gb.tabs, active: gb.active }));
  root = root && edit(root, gb.id, () => ({ ...gb, tabs: ga.tabs, active: ga.active }));
  return withRoot(l, root, { focus: l.focus });
}

/** Stack every tab of `surface`'s pane into the pane across its split, as tabs. */
export function stackIntoNeighbour(l: WorkspaceLayout, surface: string): WorkspaceLayout {
  const g = groupOf(l.root, surface);
  if (!g) return l;
  const n = adjacentGroup(l.root, g.id);
  if (!n) return l;
  let next = l;
  for (const t of g.tabs) next = stackOn(next, n.active, t);
  return activate(next, g.active);
}

/** Take one tab out of its pane into a pane of its own beside it. */
export function unstack(l: WorkspaceLayout, surface: string, side: Side = 'right'): WorkspaceLayout {
  const g = groupOf(l.root, surface);
  if (!g || g.tabs.length < 2) return l;
  const stay = g.tabs.find((t) => t !== surface) as string;
  return split(l, stay, side, surface, 0.5);
}

/** Show one pane alone (`surface`'s), or put everything back when it already is. */
export function toggleMaximise(l: WorkspaceLayout, surface: string): WorkspaceLayout {
  if (!groupOf(l.root, surface)) return l;
  if (l.maximised && groupOf(l.root, l.maximised)?.tabs.includes(surface)) return restore(l);
  if (groupsOf(l.root).length < 2) return l;
  return normalise({ ...l, maximised: surface, focus: surface });
}

export function restore(l: WorkspaceLayout): WorkspaceLayout {
  return l.maximised ? normalise({ ...l, maximised: null }) : l;
}

/** Set a split's share (a gutter dragged, or a key). */
export function setRatio(l: WorkspaceLayout, splitId: string, ratio: number): WorkspaceLayout {
  const s = splitsOf(l.root).find((x) => x.id === splitId);
  const r = clampRatio(ratio);
  if (!s || s.ratio === r) return l;
  return withRoot(
    l,
    edit(l.root, splitId, (n) => ({ ...(n as SplitNode), ratio: r })),
  );
}

/** Pin a split (the tiler keeps it), or unpin it. */
export function togglePin(l: WorkspaceLayout, splitId: string): WorkspaceLayout {
  const s = splitsOf(l.root).find((x) => x.id === splitId);
  if (!s) return l;
  return withRoot(
    l,
    edit(l.root, splitId, (n) => {
      const { pinned, ...rest } = n as SplitNode;
      return pinned ? rest : { ...rest, pinned: true };
    }),
  );
}

/**
 * Make `surface`'s pane larger (`step` > 0) or smaller by moving the nearest split it is in, along `axis`
 * when given. The person may move a pinned split; only the tiler leaves it alone.
 */
export function resizeBy(
  l: WorkspaceLayout,
  surface: string,
  step: number,
  axis?: 'row' | 'column',
): WorkspaceLayout {
  const g = groupOf(l.root, surface);
  if (!g) return l;
  const path = pathTo(l.root, g.id) ?? [];
  for (let i = path.length - 1; i >= 0; i--) {
    const p = path[i] as { split: SplitNode; side: 'a' | 'b' };
    if (axis && p.split.dir !== axis) continue;
    return setRatio(l, p.split.id, p.split.ratio + (p.side === 'a' ? step : -step));
  }
  return l;
}

/**
 * Fold `surface`'s pane into the bar, remembering where it sat. The pane holding the `view` stays: it is the
 * way out. A pane alone in the workspace stays too.
 */
export function fold(l: WorkspaceLayout, surface: string): WorkspaceLayout {
  const g = groupOf(l.root, surface);
  if (!g || g.tabs.includes(VIEW)) return l;
  const path = pathTo(l.root, g.id);
  const last = path?.[path.length - 1];
  if (!last) return l;
  const other = last.side === 'a' ? last.split.b : last.split.a;
  const near = nearestLeaf(other, last.split.dir, last.side === 'a' ? 'first' : 'last');
  const side: Side =
    last.split.dir === 'row' ? (last.side === 'a' ? 'left' : 'right') : last.side === 'a' ? 'up' : 'down';
  let root: LayoutNode | null = l.root;
  for (const t of g.tabs) root = without(root, t);
  const card: FoldedPane = { tabs: g.tabs, active: g.active, near: near.active, side };
  const focus = l.focus && g.tabs.includes(l.focus) ? near.active : l.focus;
  return withRoot(l, root, { folded: [...l.folded, card], focus });
}

/** Put a folded pane back where it was (beside the surface it was near), or docked on the right. */
export function unfold(l: WorkspaceLayout, index: number): WorkspaceLayout {
  const f = l.folded[index];
  if (!f) return l;
  const rest = { ...l, folded: l.folded.filter((_, i) => i !== index) };
  const nearGroup = f.near ? groupOf(l.root, f.near) : undefined;
  const gen = ids(l.root);
  const pane = group(gen.g(), f.tabs, f.active);
  const root = nearGroup
    ? edit(l.root, nearGroup.id, (n) => beside(n, pane, f.side, 0.4, gen.s()))
    : beside(l.root, pane, 'right', 0.3, gen.s());
  return withRoot(rest, root, { focus: f.active });
}

/* ---- where things go -------------------------------------------------------- */

export type SurfaceKind = 'view' | 'panel' | 'terminal' | 'thread' | 'activity' | 'usage' | 'agents' | 'pick';

export function kindOf(surface: string): SurfaceKind {
  if (surface === VIEW) return 'view';
  if (surface === 'terminal') return 'terminal';
  if (surface === 'activity') return 'activity';
  if (surface === 'usage') return 'usage';
  if (surface === 'agents') return 'agents';
  if (surface.startsWith('panel:')) return 'panel';
  if (surface.startsWith('thread:')) return 'thread';
  return 'pick';
}

/**
 * Put a surface where it belongs, or bring it forward if it is already there: a folded one unfolds; a side
 * panel joins the other side panels (or docks on the right); the terminal docks at the bottom; a thread
 * opens to the right of the screen; anything else splits beside the focused pane.
 */
// TODO(phase-6): Pro seam.
export function open(l: WorkspaceLayout, surface: string): WorkspaceLayout {
  if (groupOf(l.root, surface)) return activate(l, surface);
  if (isWindow(l, surface)) return show(l, surface);
  const fi = l.folded.findIndex((f) => f.tabs.includes(surface));
  if (fi >= 0) return activate(unfold(l, fi), surface);
  const kind = kindOf(surface);
  if (kind === 'panel') {
    // The side space's panels (UX1a) are their own panes: never tabs of the drawer's panel, and not its mates.
    if (SIDE_PANEL.test(surface)) return dock(l, surface, 'right', 0.3);
    const mates = groupsOf(l.root).find((g) =>
      g.tabs.some((t) => t.startsWith('panel:') && !SIDE_PANEL.test(t)),
    );
    return mates ? stackOn(l, mates.active, surface) : dock(l, surface, 'right', 0.27);
  }
  if (kind === 'terminal') return dock(l, surface, 'down', 0.32);
  if (kind === 'thread') return split(l, VIEW, 'right', surface, 0.5);
  // Beside the pane in focus; a window in focus has no pane to split, so beside the screen.
  return split(l, l.focus && groupOf(l.root, l.focus) ? l.focus : VIEW, 'right', surface, 0.4);
}

/** Replace a surface by another in the same place (a pick pane turning into what was picked). */
export function replace(l: WorkspaceLayout, from: string, to: string): WorkspaceLayout {
  const g = groupOf(l.root, from);
  if (!g || from === to) return l;
  if (has(l, to)) return activate(close(l, from), to);
  const root = edit(l.root, g.id, (n) => {
    const grp = n as TabGroup;
    return {
      ...grp,
      tabs: grp.tabs.map((t) => (t === from ? to : t)),
      active: grp.active === from ? to : grp.active,
    };
  });
  return withRoot(l, root, { focus: to });
}

/** The layout with the surfaces `hide` names taken out (tiles and windows), for drawing (the saved layout keeps them). */
export function prune(l: WorkspaceLayout, hide: (surface: string) => boolean): WorkspaceLayout {
  let root: LayoutNode | null = l.root;
  for (const s of surfacesOf(l.root)) if (s !== VIEW && hide(s)) root = without(root, s);
  const windows = l.windows.filter((w) => !hide(w.surface));
  if (root === l.root && windows.length === l.windows.length) return l;
  return withRoot(l, root, { windows });
}
