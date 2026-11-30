/**
 * ------------------------------------------------------------------
 *  Title    |  Gallery: variants
 *  Ref      |  LI1 · docs/testing.md (States gallery)
 *  ID       |  tests/gallery
 * ------------------------------------------------------------------
 *  Purpose  |  The same states with what changes layout turned on:
 *           |  Reduced motion, forced colours, and the dial profiles
 *           |  max, min and calm (Settings: zoom, width, density,
 *           |  reading size, larger targets). Tiles at 360 and 900 px
 *           |  on the hard data; a stage at the 900 px window, at its
 *           |  top-left and bottom-right. A story that lists
 *           |  `meta.variants` (the materials story) also runs in
 *           |  Performance, Beautiful and Reduced transparency (DX3),
 *           |  each in both worlds.
 *  How      |  One test per state, one page load: each variant is a
 *           |  clean show on the same page. Reduced motion and forced
 *           |  colours are Playwright's media emulation (the OS
 *           |  setting the app resolves); an engine that cannot
 *           |  emulate one skips it. Dial profiles go through
 *           |  applyLook, as Settings does. Forced colours is
 *           |  advisory until AC1 lands (config.mjs).
 *           |  GALLERY_SEED=<n> adds one seeded random profile.
 *           |  GALLERY_NO_VARIANTS=1 skips this file (the fast path).
 * ------------------------------------------------------------------
 */

import {
  type DataSet,
  type Fidelity,
  WINDOW_HEIGHT,
  WORLD_IDS,
  type WorldId,
} from '../../../apps/cockpit/testbed/gallery/dims';
import type { CellSpec } from '../../../apps/cockpit/testbed/gallery/harness';
import { test } from '../lib/fixtures';
import { isFault, loadManifest } from '../lib/manifest';
import { attachResults, cellKey, env, inParallel, measure, play, prepare, show } from '../lib/pass';
import type { CellResult } from '../lib/types';

const manifest = loadManifest().filter((s) => !isFault(s.id));
const DATA: DataSet = 'hard';
const CHEAP = ['spill', 'clip', 'overlap', 'hscroll', 'onscreen', 'focus'];

interface Variant {
  name: string;
  profile: string;
  /** The first is shown; each is measured. */
  worlds: readonly WorldId[];
  /** The fidelity (`data-fid`) to draw in; Balanced when absent. */
  fid?: Fidelity;
  media?: { reducedMotion?: 'reduce'; forcedColors?: 'active' };
  forced?: boolean;
  /** Text and tap sizes do not depend on motion or colours: those two run the shorter list. */
  cheap?: boolean;
  walk?: boolean;
  textSize?: boolean;
}

const VARIANTS: Variant[] = [
  {
    name: 'reduced-motion',
    profile: 'default',
    worlds: ['night'],
    media: { reducedMotion: 'reduce' },
    cheap: true,
  },
  {
    name: 'forced-colours',
    profile: 'default',
    worlds: ['night'],
    media: { forcedColors: 'active' },
    forced: true,
    cheap: true,
    walk: true,
  },
  { name: 'max', profile: 'max', worlds: ['night'], walk: true, textSize: true },
  { name: 'min', profile: 'min', worlds: ['day'] },
  { name: 'calm', profile: 'calm', worlds: ['night'] },
  ...(env.seed
    ? [{ name: `random:${env.seed}`, profile: `random:${env.seed}`, worlds: ['night' as const] }]
    : []),
];

/**
 * What `meta.variants` asks for (DX3). Each is walked with Tab, because the focus ring must sit inside the cut
 * corner at every fidelity. Reduced transparency is Beautiful with the setting on: that is where "air" changes.
 */
const FIDELITY_VARIANTS: Record<string, Variant> = {
  performance: { name: 'performance', profile: 'default', worlds: WORLD_IDS, fid: 'performance', walk: true },
  beautiful: { name: 'beautiful', profile: 'default', worlds: WORLD_IDS, fid: 'beautiful', walk: true },
  'reduced-transparency': {
    name: 'reduced-transparency',
    profile: 'reduced-transparency',
    worlds: WORLD_IDS,
    fid: 'beautiful',
    walk: true,
  },
  // AC1: the status colours and the chart remapped; the readable font with the widest letter spacing.
  'vision-red-green': { name: 'vision-red-green', profile: 'vision-red-green', worlds: WORLD_IDS },
  'vision-blue-yellow': { name: 'vision-blue-yellow', profile: 'vision-blue-yellow', worlds: WORLD_IDS },
  readable: { name: 'readable', profile: 'readable', worlds: WORLD_IDS, textSize: true },
};

const variantsOf = (story: { variants?: string[] }): Variant[] => [
  ...VARIANTS,
  ...(story.variants ?? []).map((name) => {
    const v = FIDELITY_VARIANTS[name];
    if (!v)
      throw new Error(
        `Unknown story variant "${name}". Known: ${Object.keys(FIDELITY_VARIANTS).join(', ')}.`,
      );
    return v;
  }),
];

const eligible = env.noVariants
  ? []
  : manifest.flatMap((story) => story.states.filter((st) => !st.na).map((st) => ({ story, st })));

for (const { story, st } of eligible)
  test(`${story.id} / ${st.name} / variants`, async ({ page, twin }, info) => {
    // Every fidelity variant of a story is walked with Tab in both worlds: three times the usual time.
    if (story.variants.length) test.slow();
    const width = st.stage ? 900 : 1400;
    await prepare([page, twin], { width, height: WINDOW_HEIGHT });
    const groups: CellSpec[][] = st.stage
      ? [
          [{ kind: 'stage', at: 'tl', width: st.stage.width, fill: st.stage.fill }],
          [{ kind: 'stage', at: 'br', width: st.stage.width, fill: st.stage.fill }],
        ]
      : [
          [
            { kind: 'tile', w: 360 },
            { kind: 'tile', w: 900 },
          ],
        ];
    // One job per variant and group, on whichever of the two pages is free. A page keeps one variant's media
    // emulation until its next job sets another, and both are reset at the end.
    const jobs = variantsOf(story).flatMap((v) => groups.map((cells) => ({ v, cells })));
    const results: CellResult[] = [];
    await inParallel([page, twin], jobs, async (pg, { v, cells }) => {
      try {
        await pg.emulateMedia({
          reducedMotion: v.media?.reducedMotion ?? 'no-preference',
          forcedColors: v.media?.forcedColors ?? 'none',
        });
      } catch {
        return; // this engine cannot emulate it: the variant is skipped
      }
      await show(pg, {
        id: story.id,
        state: st.name,
        data: DATA,
        world: v.worlds[0] ?? 'night',
        cells,
        profile: v.profile,
        ...(v.fid ? { fidelity: v.fid } : {}),
      });
      const problems = st.play.length
        ? await play(pg, pg.locator(`[data-cell="${cellKey(cells[0] as CellSpec)}"]`), st.play)
        : [];
      const out = await measure(pg, {
        info: { ...st, storyId: story.id },
        data: DATA,
        variant: v.name,
        worlds: v.worlds,
        cells,
        windowWidth: width,
        engine: info.project.name,
        forced: Boolean(v.forced),
        shots: false,
        walk: Boolean(v.walk),
        textSize: Boolean(v.textSize),
        ...(v.cheap ? { only: CHEAP } : {}),
      });
      if (out[0]) out[0].harness.push(...problems);
      results.push(...out);
    });
    for (const pg of [page, twin])
      await pg.emulateMedia({ reducedMotion: 'no-preference', forcedColors: 'none' }).catch(() => undefined);
    await attachResults(info, results);
  });
