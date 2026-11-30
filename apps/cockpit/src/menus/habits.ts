/**
 * ------------------------------------------------------------------
 *  Title    |  Your habits, on this computer
 *  Ref      |  CX1 §1 (Now, teaching) and §4 (ranking)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Count what you use in menus so that "Now" can put the
 *           |  likelier of two pressing actions first, and so that a
 *           |  menu can teach a shortcut once: after the fifth time
 *           |  you choose an action with the mouse, its key glows
 *           |  beside it, one time.
 *  How      |  Counts per day for the last 30 days, per kind and
 *           |  action, and a mouse count per action, in localStorage.
 *           |  Nothing is sent anywhere and no model is asked. Using
 *           |  the shortcut itself retires the glow (keys/dispatch.ts
 *           |  calls `shortcutUsed`). Safety-class actions are never
 *           |  counted: nothing about an approval is learned.
 *  Note     |  localStorage is a per-viewer convenience. When it is
 *           |  blocked the menu is the same, with no ranking and no
 *           |  glow. Nothing here ticks: it is read when a menu opens
 *           |  and written when one is used.
 * ------------------------------------------------------------------
 */

import { ACTIONS, actionById, type ObjectKind } from '@nvx/contracts';
import type { Habits } from './model';
import { usedKeys } from './retire';

const KEY = 'nvx.ancile.menu.habits';
const DAY = 86_400_000;
/** How far back "your uses" counts. */
export const WINDOW_DAYS = 30;
/** Mouse uses before a shortcut glows. */
export const TEACH_AFTER = 5;

interface Store {
  /** `kind:action` to day number to count. */
  uses: Record<string, Record<string, number>>;
  /** Action to how many times it was chosen with the mouse. */
  mouse: Record<string, number>;
  /** Actions whose shortcut has glowed. */
  shown: string[];
  /** Actions whose shortcut you have used: never taught. */
  retired: string[];
}

let mem: Store | null = null;
let clock: () => number = () => Date.now();

const empty = (): Store => ({ uses: {}, mouse: {}, shown: [], retired: [] });

function load(): Store {
  if (mem) return mem;
  try {
    const raw = localStorage.getItem(KEY);
    const parsed = raw ? (JSON.parse(raw) as Partial<Store>) : null;
    mem = { ...empty(), ...(parsed && typeof parsed === 'object' ? parsed : {}) };
  } catch {
    mem = empty();
  }
  return mem;
}

function save(): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(mem));
  } catch {
    /* blocked: the menus work, they just do not learn */
  }
}

const dayOf = (t: number) => Math.floor(t / DAY);

/** Uses of this action on this kind of object in the last 30 days. */
export function usesOf(kind: ObjectKind, action: string): number {
  const days = load().uses[`${kind}:${action}`];
  if (!days) return 0;
  const from = dayOf(clock()) - WINDOW_DAYS;
  let n = 0;
  for (const [d, c] of Object.entries(days)) if (Number(d) > from) n += c;
  return n;
}

/** The action was chosen. `via` is how: only the mouse counts toward teaching a key, only the key itself retires it. */
export function recordUse(kind: ObjectKind, action: string, via: 'mouse' | 'menu' | 'shortcut'): void {
  const s = load();
  const k = `${kind}:${action}`;
  const today = String(dayOf(clock()));
  const days = { ...(s.uses[k] ?? {}) };
  days[today] = (days[today] ?? 0) + 1;
  // Keep a month: older days are dropped as new ones are written.
  const from = dayOf(clock()) - WINDOW_DAYS;
  for (const d of Object.keys(days)) if (Number(d) <= from) delete days[d];
  s.uses[k] = days;
  if (via === 'mouse') s.mouse[action] = (s.mouse[action] ?? 0) + 1;
  else if (via === 'shortcut') retire(action);
  save();
}

/** The key of this action should glow in the menu that is opening now. */
export function shouldTeach(_kind: ObjectKind, action: string): boolean {
  const s = load();
  if ((s.mouse[action] ?? 0) < TEACH_AFTER || s.shown.includes(action) || s.retired.includes(action))
    return false;
  // Its key has been used from the keyboard (keys/dispatch.ts notes every binding that fires).
  const x = actionById(action);
  const b = x?.binding;
  const ids = typeof b === 'string' ? [b] : b ? Object.values(b) : [];
  const used = usedKeys();
  return !ids.some((i) => used.includes(i));
}

/** It glowed: it will not again. */
export function markTaught(action: string): void {
  const s = load();
  if (s.shown.includes(action)) return;
  s.shown = [...s.shown, action];
  save();
}

/** Its shortcut was used, so the glow is not needed. */
export function retire(action: string): void {
  const s = load();
  if (s.retired.includes(action)) return;
  s.retired = [...s.retired, action];
  save();
}

/** A keymap binding fired (keys/dispatch.ts): the actions that mirror it are retired. */
export function shortcutUsed(bindingId: string): void {
  for (const x of ACTIONS) {
    const b = x.binding;
    if (b === bindingId || (typeof b === 'object' && Object.values(b).includes(bindingId))) retire(x.id);
  }
}

export const habits: Habits = {
  uses: usesOf,
  teach: shouldTeach,
};

/** Tests only: a clean slate, and a clock. */
export function resetHabits(now?: () => number): void {
  mem = empty();
  clock = now ?? (() => Date.now());
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* blocked */
  }
}
