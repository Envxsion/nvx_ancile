/**
 * ------------------------------------------------------------------
 *  Title    |  Gallery: checks across two states or two worlds
 *  Ref      |  DX5 · docs/testing.md (States gallery, DX5)
 *  ID       |  tests/gallery
 * ------------------------------------------------------------------
 *  Purpose  |  Two items of the standing oversight list cannot be
 *           |  measured in one cell: layout that jumps while loading
 *           |  (loading against loaded) and a flash on theme change
 *           |  (the frame after a swap). Both are advisory: which
 *           |  state is "loaded" is a story's word, and frame timing
 *           |  differs by engine.
 *  How      |  `shiftOf` shows the two states in one tile and returns
 *           |  the jump; `flashOf` swaps the world the way an instant
 *           |  change does (no fade) and lists the colour transitions
 *           |  still running one frame later. `faultFor` turns either
 *           |  into the fault shape the reporter judges.
 * ------------------------------------------------------------------
 */

import type { Page } from '@playwright/test';
import { WORLDS } from '../../../apps/cockpit/testbed/gallery/dims';
import { show } from './pass';
import type { CellResult, Fault } from './types';

/** A jump this many px or more between loading and loaded is reported. */
export const SHIFT_PX = 8;
const TILE = 360;
const CELL = `tile-${TILE}`;

const heightOf = async (page: Page, id: string, state: string): Promise<number> => {
  await show(page, { id, state, data: 'normal', world: 'night', cells: [{ kind: 'tile', w: TILE }] });
  return page.evaluate((cell) => {
    const el = document.querySelector(`[data-cell="${cell}"]`);
    return el ? el.getBoundingClientRect().height : 0;
  }, CELL);
};

/** How far the tile's height jumps from `loading` to `loaded`, in px (0 when it holds). */
export async function shiftOf(page: Page, id: string, loaded: string): Promise<number> {
  const a = await heightOf(page, id, 'loading');
  const b = await heightOf(page, id, loaded);
  return Math.round(Math.abs(b - a));
}

/** The colour transitions still running a frame after an instant swap from Night to Day. */
export async function flashOf(page: Page, id: string, state: string): Promise<string[]> {
  await show(page, { id, state, data: 'normal', world: 'night', cells: [{ kind: 'tile', w: TILE }] });
  const day = WORLDS.find((w) => w.id === 'day');
  const night = WORLDS.find((w) => w.id === 'night');
  if (!day || !night) return [];
  const found = await page.evaluate(
    async ({ cell, d, n }) => {
      // Load the Day look first (the app does it before it swaps), then come back.
      const w = window as unknown as { __dx5Warm?: boolean };
      if (!w.__dx5Warm) {
        await window.__gallery.setWorld(d.id);
        await window.__gallery.setWorld(n.id);
        w.__dx5Warm = true;
      }
      const root = document.documentElement;
      const box = document.querySelector(`[data-cell="${cell}"]`);
      // The checks switch transitions off (gallery.css, ?bare=1); this one is about them, so they are back for the swap.
      root.removeAttribute('data-gallery-bare');
      root.dataset.theme = d.theme;
      root.dataset.look = d.look;
      root.dataset.world = d.id;
      await new Promise<void>((r) => requestAnimationFrame(() => r()));
      const out = new Set<string>();
      for (const a of document.getAnimations()) {
        if (!(a instanceof CSSTransition)) continue;
        const t = (a.effect as KeyframeEffect | null)?.target;
        if (!(t instanceof Element) || !box?.contains(t)) continue;
        if (!/color|background|border|outline|fill|stroke|shadow/.test(a.transitionProperty)) continue;
        const cls = typeof t.className === 'string' ? t.className.trim().split(/\s+/)[0] : '';
        out.add(`${t.tagName.toLowerCase()}${cls ? `.${cls}` : ''}`);
      }
      for (const a of document.getAnimations()) a.cancel();
      root.dataset.galleryBare = '';
      return [...out];
    },
    { cell: CELL, d: day, n: night },
  );
  return found;
}

const cell = (id: string, state: string, faults: Fault[]): CellResult => ({
  id,
  state,
  // Its own variant, so a baseline entry of the same story and state is never called stale by this pass.
  variant: 'checklist',
  data: 'normal',
  world: 'night',
  cell: CELL,
  window: 1400,
  engine: '',
  faults,
  optOuts: [],
  harness: [],
  stats: { elements: 0, texts: 0, targets: 0, tabStops: 0 },
});

export const shiftFault = (loading: string, loaded: string, px: number): Fault => ({
  rule: 'shift',
  label: 'cell',
  target: `${loading} to ${loaded}`,
  message: `the layout jumps ${px}px between ${loading} and ${loaded}; hold the loaded size while loading (a skeleton the size of the content, or useSizeMemory)`,
  hint: 'Draw the loading state at the size the loaded state will have: a skeleton of the same height, or the remembered size (useSizeMemory).',
  rect: null,
  cell: CELL,
});

export const flashFault = (names: string[]): Fault => ({
  rule: 'theme-flash',
  label: names[0] ?? 'cell',
  target: names.slice(0, 3).join(', '),
  message: `${names.length} element${names.length === 1 ? '' : 's'} still fade colour a frame after an instant world swap (${names.slice(0, 3).join(', ')}): they show a wash between Night and Day`,
  hint: 'A swap with no fade is one frame. Take colour properties out of the element’s own transition, or leave them to the swap’s (html[data-theme-switching]).',
  rect: null,
  cell: CELL,
});

/** A result the reporter judges, for a story the checklist found something in. */
export const resultFor = (id: string, state: string, engine: string, faults: Fault[]): CellResult => ({
  ...cell(id, state, faults),
  engine,
});
