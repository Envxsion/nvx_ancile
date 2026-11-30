/**
 * ------------------------------------------------------------------
 *  Title    |  Loading the menu on demand
 *  Ref      |  CX1 · apps/cockpit/scripts/bundle-budget.mjs
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Keep the menu's code (the component, the registry it
 *           |  reads and your habits) out of the first download: the
 *           |  screens ask for a menu through small bindings, and the
 *           |  menu itself arrives in its own chunk.
 *  How      |  `preloadMenuSoon()` fetches the chunk once when the
 *           |  browser is idle after start-up, so the first right-click
 *           |  finds it there and opens in the same frame. If it is
 *           |  not there yet, the menu opens as soon as it arrives.
 *           |  `MenuHost` is for screens that draw the menu themselves.
 *  Note     |  One idle callback at start-up, then nothing: no timer
 *           |  is left running at rest.
 * ------------------------------------------------------------------
 */

import { type ComponentProps, useEffect, useState } from 'react';

type Mod = typeof import('./ObjectMenu');

let mod: Mod | null = null;
let pending: Promise<Mod> | null = null;

/** The menu component's module, fetched once. */
export const loadMenu = (): Promise<Mod> => {
  pending ??= import('./ObjectMenu').then((m) => {
    mod = m;
    return m;
  });
  return pending;
};

/** The module if it has arrived. */
export const loadedMenu = (): Mod | null => mod;

/** Fetch the menu when the browser has nothing else to do. */
export function preloadMenuSoon(): void {
  if (mod || pending || typeof window === 'undefined') return;
  const go = () => void loadMenu();
  const ric = (window as { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number })
    .requestIdleCallback;
  if (ric) ric.call(window, go, { timeout: 4000 });
  else setTimeout(go, 2000);
}

/** When and where a press outside last closed a menu: the "..." button that opened it reads this to toggle. */
export const outsidePress: { at: number; target: EventTarget | null } = { at: -1e9, target: null };

/** The menu, for a screen that holds its own open state (the tree, the flow editor, a highlight). */
export function MenuHost(props: ComponentProps<Mod['ObjectMenu']>) {
  const [M, setM] = useState<Mod['ObjectMenu'] | null>(() => mod?.ObjectMenu ?? null);
  useEffect(() => {
    if (M) return;
    let live = true;
    void loadMenu().then((m) => live && setM(() => m.ObjectMenu));
    return () => {
      live = false;
    };
  }, [M]);
  return M ? <M {...props} /> : null;
}
