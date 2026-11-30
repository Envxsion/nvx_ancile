/**
 * ------------------------------------------------------------------
 *  Title    |  Dial profiles
 *  Ref      |  LI1 (docs/testing.md, States gallery)
 *  ID       |  cockpit (dev server and gallery build only, never shipped)
 * ------------------------------------------------------------------
 *  Purpose  |  Settings change the layout: interface zoom, the width
 *           |  axis, density, reading size, larger targets. A profile
 *           |  is a set of those dials, applied the way Settings does.
 *  How      |  `default` leaves everything alone. `max` turns the
 *           |  dials up (zoom 1.4, width 120, spacious, read size 20,
 *           |  system font, large targets, thick focus, underlined
 *           |  links). `min` turns them down (zoom 0.8, width 80,
 *           |  compact, read size 13). `calm` is high contrast with
 *           |  reduced motion and transparency, on the lite governor.
 *           |  `reduced-transparency` turns only that setting on (DX3:
 *           |  "air" and the bars become solid).
 *           |  `random:<seed>` draws every dial from a seeded
 *           |  generator, for the nightly sweep.
 * ------------------------------------------------------------------
 */

import { DEFAULT_PREFERENCES, Preferences } from '@nvx/contracts/prefs';

type Patch = Partial<{ [G in keyof Preferences]: Partial<Preferences[G]> }>;

export const PROFILES: Record<string, Patch> = {
  default: {},
  max: {
    appearance: { zoom: 1.4, width: 120, font: 'system', mono: 'system' },
    layout: { density: 'spacious' },
    reading: { size: 20, lineHeight: 'loose', codeSize: 17 },
    accessibility: { largeTargets: true, focus: 'thick', underlineLinks: true },
  },
  min: {
    appearance: { zoom: 0.8, width: 80, corners: 'sharp' },
    layout: { density: 'compact' },
    reading: { size: 13, lineHeight: 'tight', codeSize: 11 },
  },
  calm: {
    appearance: { contrast: 'high', material: 'solid', gilt: 'off', mark: 'still' },
    accessibility: { motion: 'reduced', transparency: 'reduced' },
    advanced: { performance: 'performance' },
  },
  'reduced-transparency': {
    accessibility: { transparency: 'reduced' },
  },
  // AC1: each colour-vision choice, and the readable font with the widest letter spacing (the worst case for overflow).
  'vision-red-green': { accessibility: { vision: 'red-green' } },
  'vision-blue-yellow': { accessibility: { vision: 'blue-yellow' } },
  readable: { accessibility: { readableFont: true, letterSpacing: 'wider' } },
};

export const PROFILE_IDS = Object.keys(PROFILES);

function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Every dial from a seeded generator: the same seed always gives the same settings. */
export function randomPatch(seed: number): Patch {
  const r = rng(seed);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)] as T;
  const between = (lo: number, hi: number, step: number) => Math.round((lo + r() * (hi - lo)) / step) * step;
  return {
    appearance: {
      zoom: between(0.8, 1.4, 0.05),
      width: between(80, 120, 4),
      font: pick(['archivo', 'system'] as const),
      mono: pick(['martian', 'system'] as const),
      corners: pick(['rounded', 'sharp'] as const),
      contrast: pick(['standard', 'high'] as const),
      material: pick(['glass', 'solid'] as const),
      gilt: pick(['on', 'subtle', 'off'] as const),
    },
    layout: { density: pick(['compact', 'comfortable', 'spacious'] as const) },
    reading: {
      size: between(13, 20, 0.5),
      lineHeight: pick(['tight', 'normal', 'loose'] as const),
      codeSize: between(11, 17, 1),
    },
    accessibility: {
      largeTargets: r() < 0.5,
      focus: pick(['standard', 'thick'] as const),
      underlineLinks: r() < 0.5,
      readableFont: r() < 0.25,
      letterSpacing: pick(['standard', 'wide', 'wider'] as const),
      vision: pick(['standard', 'red-green', 'blue-yellow'] as const),
      motion: pick(['system', 'reduced', 'full'] as const),
      transparency: pick(['system', 'reduced'] as const),
    },
  };
}

export function profilePatch(id: string): Patch {
  if (id.startsWith('random:')) return randomPatch(Number(id.slice(7)) || 1);
  const p = PROFILES[id];
  if (!p) throw new Error(`No dial profile called ${id}. Known: ${PROFILE_IDS.join(', ')}, random:<seed>.`);
  return p;
}

/** The preferences a profile asks for, built on the defaults and checked by the contract. */
export function preferencesFor(id: string): Preferences {
  const patch = profilePatch(id);
  const base = DEFAULT_PREFERENCES as unknown as Record<string, Record<string, unknown>>;
  const patches = patch as unknown as Record<string, Record<string, unknown> | undefined>;
  const merged: Record<string, unknown> = { version: 1 };
  for (const group of Object.keys(base).filter((g) => g !== 'version'))
    merged[group] = { ...base[group], ...patches[group] };
  return Preferences.parse(merged);
}
