/**
 * ------------------------------------------------------------------
 *  Title    |  Starting the light cycle on a page
 *  Ref      |  ST1 §13 (ST1e)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The lazy side of world.ts: everything that is only
 *           |  needed once the light cycle runs. It wires an Engine
 *           |  to this page: the tokens read off the style sheets, the
 *           |  tiles and bars the screens registered, the fidelity the
 *           |  page is at, and the rails that hold the light still.
 *  How      |  createEngine() returns a started engine, or null where
 *           |  the page has nothing to read a theme from. resolveSun()
 *           |  works out the sun for the person's place or time zone,
 *           |  with no lookup. Both are in this one chunk with the
 *           |  curves, the guard and the layers, and none of it is in
 *           |  the first download.
 * ------------------------------------------------------------------
 */

import { modeOn } from '../runtime/fidelity';
import '../styles/light.css';
import { Engine, type EngineHooks } from './engine';
import type { BarBox, Fid, TileBox } from './layers';
import { type Place, placeFor } from './places';
import type { EngineConfig } from './plan';
import { readTheme } from './probe';
import type { Rails } from './rails';
import { sunToday } from './sun';
import { targetsOf } from './targets';

/** Whether a box is at least partly in the window: what is wholly outside it has no light to draw. */
const onScreen = (r: DOMRect): boolean =>
  r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;

/** Where the tiles and bars are on this page now, skipping what is not on screen. */
export function measureBoxes(): { tiles: TileBox[]; bars: BarBox[] } {
  const tiles: TileBox[] = [];
  const bars: BarBox[] = [];
  const view = window.innerHeight;
  for (const el of targetsOf('tile')) {
    const r = el.getBoundingClientRect();
    if (r.width < 8 || r.height < 8 || !onScreen(r)) continue;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') continue;
    tiles.push({
      x: Math.round(r.left),
      y: Math.round(r.top),
      w: Math.round(r.width),
      h: Math.round(r.height),
      radius: cs.borderRadius || '0px',
      clip: cs.clipPath && cs.clipPath !== 'none' ? cs.clipPath : '',
    });
  }
  for (const el of targetsOf('bar')) {
    const r = el.getBoundingClientRect();
    if (r.width < 8 || r.height < 8 || !onScreen(r)) continue;
    const cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') continue;
    bars.push({
      x: Math.round(r.left),
      y: Math.round(r.top),
      w: Math.round(r.width),
      h: Math.round(r.height),
      top: r.top + r.height / 2 < view / 2,
    });
  }
  return { tiles, bars };
}

/** The fidelity this page is at (the runtime's answer, runtime/fidelity.ts). */
export const fidelityOf: (root?: HTMLElement) => Fid = modeOn;

export interface Env {
  rails: Rails;
  systemLight: () => boolean;
  now?: () => Date;
}

/** An engine for this page, started; null where the page has no style sheet it can read. */
export function createEngine(cfg: EngineConfig, env: Env): Engine | null {
  const root = document.documentElement;
  const hooks: EngineHooks = {
    busy: () => env.rails.busy(),
    idle: () => env.rails.idle(),
    reduced: () => root.dataset.motion === 'reduced',
    fidelity: () => fidelityOf(root),
    systemLight: env.systemLight,
    now: env.now ?? (() => new Date()),
    readTokens: (world, look) => readTheme(world, look),
    boxes: measureBoxes,
  };
  const engine = new Engine(cfg, hooks);
  return engine.start() ? engine : null;
}

export interface SunDay {
  /** Minutes after local midnight. */
  from: number;
  to: number;
  place: Place;
  /** The sun does not rise or set today here (polar day or night): the times are the fallback. */
  polar: boolean;
}

/**
 * Sunrise and sunset today, for a place the person set or the main city of their time zone. No lookup, no
 * prompt. Where the sun does not cross the horizon today, `fallback` stands.
 */
export function resolveSun(
  set: { lat: number; lon: number; name?: string } | null,
  fallback: { from: number; to: number },
  date: Date = new Date(),
): SunDay {
  const place = placeFor(set);
  const { rise, set: sunset } = sunToday(place.lat, place.lon, date);
  if (rise === null || sunset === null) return { ...fallback, place, polar: true };
  return { from: Math.round(rise), to: Math.round(sunset), place, polar: false };
}
