/**
 * ------------------------------------------------------------------
 *  Title    |  What a menu holds
 *  Ref      |  CX1 §1 and §4 · packages/contracts/src/actions.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Turn an object (its kind, what is true of it now and
 *           |  the handlers its screen already has) into the rows of
 *           |  its menu: a quick row of four, a "Now" slot of at most
 *           |  two, the fixed groups, then the destructive ones.
 *  How      |  Pure. The registry says which actions a kind has, when
 *           |  each applies, when it shows disabled and why; the
 *           |  object's screen only supplies `bindings`, the handlers
 *           |  it already uses for the same buttons. An action with no
 *           |  binding is not drawn, and a binding the registry does
 *           |  not know throws in a test (menus/homes.ts). Ranking for
 *           |  Now uses the object's facts and the local counts in
 *           |  habits.ts, never a model call, and never moves a group.
 *  Note     |  Safety-class actions (approvals) skip the quick row,
 *           |  Now and the filter: nothing about them is ranked,
 *           |  hidden or reordered.
 * ------------------------------------------------------------------
 */

import {
  type Action,
  type ActionGroup,
  type ActionId,
  actionsFor,
  bindingFor,
  CLOUD_OFF_REASON,
  type Fact,
  MENU_KINDS,
  NOW_MAX,
  type ObjectKind,
  shortcutFor,
} from '@nvx/contracts';
import { keysFor } from '../keys/registry';
import type { IconName } from '../ui/Icon';

export type Run = () => unknown;

/** One choice in a one-level list ("Move to…", "Colour", "Regenerate with…"). */
export interface Choice {
  label: string;
  run: Run;
  icon?: IconName;
  detail?: string;
  /** Why it is off, shown instead of running. */
  disabled?: string;
  checked?: boolean;
  /** A thin line above it. */
  line?: boolean;
  /** A heading above it (not a row you can choose). */
  heading?: string;
}

/** What the object's screen supplies for one action: the handler it already has, and little else. */
export interface Bound {
  run: Run;
  /** A name added to the action's words ("Rename Main"). Never a reword. */
  label?: string;
  /** A current value, muted beside the label. */
  detail?: string;
  /** The choices of an action that opens a one-level list. */
  choices?: Choice[];
  /** Off for a reason only this object knows. */
  disabled?: string;
  checked?: boolean;
}

export type Bindings = Partial<Record<ActionId, Bound | Bound[] | Run>>;

/** An object a menu can open for. `get` is called when the menu opens, never at rest. */
export interface MenuTarget {
  kind: ObjectKind;
  /** Stable, for tests and for nothing else. */
  id: string;
  facts: readonly Fact[];
  bindings: Bindings;
  /** More than one object chosen: only actions that work on several show, with the count. */
  count?: number;
  /** A line above the rows, for "Selected text". Several objects get one automatically. */
  header?: string;
  /** Draw inside this element (a modal layer that must keep focus), not on the page. */
  container?: HTMLElement | null;
  /** Pressing the menu must not collapse the highlighted words it acts on. */
  keepSelection?: boolean;
  /**
   * The action ids pinned for this kind of object (Pro; CX1 section 4), already checked against the registry.
   * Absent: the Pro module's own list. A caller that supplies it (a story, a test) is not asking Pro.
   */
  pins?: readonly string[];
}

export interface MenuItem {
  /** Unique within the menu. */
  key: string;
  action: ActionId | 'settings' | 'choice';
  label: string;
  icon?: IconName | undefined;
  detail?: string | undefined;
  /** A thin line above it, and a heading above that, inside a list of choices. */
  line?: boolean | undefined;
  heading?: string | undefined;
  /** Keys in the keymap's notation. */
  shortcut?: string | undefined;
  /** The shortcut glows once, because you have used this by mouse five times. */
  teach?: boolean;
  danger?: boolean;
  /** The reason it is off; the item is drawn and cannot run. */
  disabled?: string | undefined;
  checked?: boolean | undefined;
  /** In the Now slot. */
  now?: boolean;
  /** Something is waiting for you: a small amber dot. */
  attention?: boolean;
  safety?: boolean;
  /** A one-level list: choices, or the settings group. */
  sub?: MenuItem[];
  /** The kind and action ids habits are counted under. */
  habit?: { kind: ObjectKind; action: string };
  run: Run;
  /** Filter only: where it lives ("Thread settings…"). */
  where?: string;
}

export interface MenuModel {
  kind: ObjectKind;
  label: string;
  header?: string | undefined;
  quick: MenuItem[];
  now: MenuItem[];
  groups: { group: ActionGroup | 'yours'; items: MenuItem[] }[];
  /** Typing filters the rows. Off for safety-class menus. */
  filterable: boolean;
  safety: boolean;
  /** Rows below the quick row, a menu with a settings submenu counting it as one. */
  rows: number;
}

/** What `buildMenu` reads from outside the object: local habits and the teaching state. */
export interface Habits {
  /** Uses of this action on this kind in the last 30 days. */
  uses: (kind: ObjectKind, action: string) => number;
  /** The shortcut of this action glows now. */
  teach: (kind: ObjectKind, action: string) => boolean;
}

export const NO_HABITS: Habits = { uses: () => 0, teach: () => false };

const asBounds = (b: Bound | Bound[] | Run | undefined): Bound[] =>
  b === undefined ? [] : Array.isArray(b) ? b : [typeof b === 'function' ? { run: b } : b];

function keysOf(x: Action, kind: ObjectKind): string | undefined {
  // The keymap is the truth when the action mirrors a binding: a person may have changed the key.
  const bound = bindingFor(x, kind);
  const live = bound ? keysFor(bound) : undefined;
  return live ?? shortcutFor(x, kind);
}

function itemOf(
  x: Action,
  b: Bound,
  i: number,
  t: MenuTarget,
  facts: ReadonlySet<Fact>,
  habits: Habits,
  count: number,
): MenuItem {
  const kind = t.kind;
  const toggled = x.toggle && facts.has(x.toggle.fact) ? x.toggle.label : x.label;
  const named = b.label ? `${toggled} ${b.label}`.trim() : toggled;
  // Destructive items say how many ("Archive 3 threads"); the rest keep their words.
  const label =
    count > 1 && x.group === 'destructive' && !b.label
      ? `${toggled} ${count} ${MENU_KINDS[kind].plural}`
      : named;
  const unmet = x.needs?.find((n) => !facts.has(n.fact));
  const disabled =
    b.disabled ?? unmet?.reason ?? (x.cloud && facts.has('cloudBlocked') ? CLOUD_OFF_REASON : undefined);
  const shortcut = keysOf(x, kind);
  const sub = b.choices?.map(
    (c, j): MenuItem => ({
      key: `${x.id}.${j}`,
      action: 'choice',
      label: c.label,
      icon: c.icon,
      detail: c.detail,
      disabled: c.disabled,
      checked: c.checked,
      line: c.line,
      heading: c.heading,
      run: c.run,
    }),
  );
  return {
    key: i === 0 ? x.id : `${x.id}#${i}`,
    action: x.id as ActionId,
    label,
    icon: x.icon as IconName,
    detail: b.detail,
    shortcut,
    ...(shortcut && !x.safety && habits.teach(kind, x.id) && { teach: true }),
    ...(x.group === 'destructive' && { danger: true }),
    disabled,
    checked: b.checked,
    ...(x.safety && { safety: true }),
    ...(x.now === 'waiting' && { attention: true }),
    ...(sub && { sub }),
    ...(!x.safety && { habit: { kind, action: x.id } }),
    run: b.run,
  };
}

/**
 * The Yours group (CX1 section 1, item 5): your pinned actions that this object can run now, in the order you
 * pinned them. Only an action the object has a handler for, that applies, and that a menu may repeat, is
 * drawn; each is the same row as in its own group, so it calls the same handler with the same checks.
 */
function yoursOf(
  pinned: readonly string[],
  all: { x: Action; items: MenuItem[] }[],
  several: boolean,
): MenuItem[] {
  const out: MenuItem[] = [];
  for (const id of pinned) {
    const hit = all.find((e) => e.x.id === id);
    const first = hit?.items[0];
    if (!hit || !first || hit.x.safety || hit.x.group === 'destructive') continue;
    if (several && !hit.x.many) continue;
    out.push({
      ...first,
      key: `yours.${first.key}`,
      ...(first.sub && { sub: first.sub.map((c) => ({ ...c, key: `yours.${c.key}` })) }),
    });
  }
  return out;
}

/** The rows of a menu. Pure: the same target, habits and keymap give the same menu. */
export function buildMenu(t: MenuTarget, habits: Habits = NO_HABITS): MenuModel {
  const meta = MENU_KINDS[t.kind];
  const facts = new Set<Fact>(t.facts);
  const count = t.count ?? 1;
  const several = count > 1;
  const live = actionsFor(t.kind);
  const safety = live.some((x) => x.safety);

  // Every action that applies and has a handler, in registry order.
  const all: { x: Action; items: MenuItem[] }[] = [];
  for (const x of live) {
    if (x.applies && !x.applies.every((f) => facts.has(f))) continue;
    if (several && !x.many) continue;
    const bounds = asBounds(t.bindings[x.id as ActionId]);
    if (!bounds.length) continue;
    all.push({ x, items: bounds.map((b, i) => itemOf(x, b, i, t, facts, habits, count)) });
  }

  const taken = new Set<string>();
  // The quick row: fixed per object, up to four, skipping what is planned or does not apply here.
  const quick: MenuItem[] = [];
  if (!safety && !several) {
    for (const id of meta.quick) {
      const hit = all.find((e) => e.x.id === id);
      if (hit?.items[0]) quick.push(hit.items[0]);
    }
    // A row of one is not a row: its action stays in its group.
    if (quick.length < 2) quick.length = 0;
    for (const q of quick) taken.add(q.action);
  }

  // Now: the object's state picks the candidates, your own habits order them, two at most.
  const now: MenuItem[] = [];
  if (!safety && !several) {
    const cands = all
      .filter((e) => !taken.has(e.x.id) && e.x.now && facts.has(e.x.now) && !e.items[0]?.disabled)
      .map((e, order) => ({ e, order, n: habits.uses(t.kind, e.x.id) }))
      .sort((p, q) => q.n - p.n || p.order - q.order)
      .slice(0, NOW_MAX);
    for (const c of cands) {
      const first = c.e.items[0];
      if (!first) continue;
      now.push({ ...first, now: true, icon: 'beacon' });
      taken.add(c.e.x.id);
    }
  }

  const byGroup = new Map<ActionGroup, MenuItem[]>();
  for (const e of all) {
    if (taken.has(e.x.id)) continue;
    byGroup.set(e.x.group, [...(byGroup.get(e.x.group) ?? []), ...e.items]);
  }

  const groups: MenuModel['groups'] = [];
  const yours = safety ? [] : yoursOf(t.pins ?? [], all, several);
  for (const g of ['act', 'ask', 'organise', 'share', 'settings', 'yours', 'destructive'] as const) {
    if (g === 'yours') {
      // Pro's own group sits after the fixed ones and before the destructive ones; Free never has one.
      if (yours.length) groups.push({ group: 'yours', items: yours });
      continue;
    }
    const items = byGroup.get(g);
    if (!items?.length) continue;
    if (g === 'settings' && items.length > 1)
      groups.push({
        group: g,
        items: [
          {
            key: 'settings',
            action: 'settings',
            label: meta.settings,
            icon: 'settings',
            sub: items.map((i) => ({ ...i, where: meta.settings })),
            run: () => undefined,
          },
        ],
      });
    else groups.push({ group: g, items });
  }

  const header = t.header ?? (several ? `${count} ${meta.plural}` : undefined);
  return {
    kind: t.kind,
    label: meta.label,
    header,
    quick,
    now,
    groups,
    filterable: !safety,
    safety,
    rows: now.length + groups.reduce((n, g) => n + g.items.length, 0),
  };
}

/** Every row the filter can reach: the quick row, Now, the groups and what is inside the settings row. */
export function flatten(m: MenuModel): MenuItem[] {
  const out: MenuItem[] = [...m.quick, ...m.now];
  for (const g of m.groups) {
    // Pinned rows repeat rows the groups already hold: the filter finds each action once.
    if (g.group === 'yours') continue;
    for (const i of g.items) {
      if (i.action === 'settings' && i.sub) out.push(...i.sub);
      else out.push(i);
    }
  }
  return out;
}

/** "mo" finds "Move to…": a word that starts with what you typed. Case and accents do not matter. */
export function matches(label: string, query: string): boolean {
  const q = fold(query).trim();
  if (!q) return true;
  const words = fold(label).split(/[^\p{L}\p{N}]+/u);
  if (q.includes(' ')) return fold(label).includes(q);
  return words.some((w) => w.startsWith(q));
}

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

export interface Filtered {
  items: MenuItem[];
  /** All rows the filter could have reached. */
  total: number;
}

/** The rows that match, in the menu's own order. Safety-class menus are never filtered. */
export function filterMenu(m: MenuModel, query: string): Filtered {
  const flat = flatten(m);
  if (!m.filterable || !query.trim()) return { items: flat, total: flat.length };
  return { items: flat.filter((i) => matches(i.label, query)), total: flat.length };
}
