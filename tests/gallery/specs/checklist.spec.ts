/**
 * ------------------------------------------------------------------
 *  Title    |  Gallery: the checklist across states and worlds
 *  Ref      |  DX5 · docs/testing.md (States gallery, DX5)
 *  ID       |  tests/gallery
 * ------------------------------------------------------------------
 *  Purpose  |  Two rules of the standing oversight list need two
 *           |  drawings: `shift` (loading against loaded) and
 *           |  `theme-flash` (a swap of world). Every story with a
 *           |  loading and a loaded state is measured for the first;
 *           |  every story, once, for the second. Both are advisory
 *           |  (tests/gallery/config.mjs ADVISORY_RULES).
 *  How      |  Real stories attach their findings to the run (the
 *           |  reporter lists them as advisory). The fault stories
 *           |  prove the checks can fail: faults.shift jumps,
 *           |  faults.shift-clean does not; faults.theme-flash fades,
 *           |  its `instant` twin does not.
 * ------------------------------------------------------------------
 */

import { expect, test as plain } from '@playwright/test';
import { NEIGHBOUR_WINDOW, WINDOW_HEIGHT } from '../../../apps/cockpit/testbed/gallery/dims';
import type { CellSpec } from '../../../apps/cockpit/testbed/gallery/harness';
import { flashFault, flashOf, resultFor, SHIFT_PX, shiftFault, shiftOf } from '../lib/checklist';
import { test } from '../lib/fixtures';
import { isFault, loadManifest } from '../lib/manifest';
import { attachResults, measure, openGallery, prepare, show } from '../lib/pass';
import type { CellResult } from '../lib/types';

const wantedSelfTest = !process.env.GALLERY_ONLY || process.env.GALLERY_ONLY.split(',').includes('faults');

if (wantedSelfTest) {
  const all = loadManifest({ all: true });
  const byId = (id: string) => all.find((s) => s.id === id);

  plain('faults.shift: the jump between loading and loaded is reported', async ({ page }) => {
    await page.setViewportSize({ width: 1400, height: WINDOW_HEIGHT });
    await openGallery(page);
    const px = await shiftOf(page, 'faults.shift', byId('faults.shift')?.loaded ?? 'loaded');
    expect(px, 'faults.shift is built to jump').toBeGreaterThan(SHIFT_PX);
  });

  plain('faults.shift-clean: a loading state that holds the size is not', async ({ page }) => {
    await page.setViewportSize({ width: 1400, height: WINDOW_HEIGHT });
    await openGallery(page);
    const px = await shiftOf(page, 'faults.shift-clean', byId('faults.shift-clean')?.loaded ?? 'loaded');
    expect(px, 'faults.shift-clean holds its size').toBeLessThanOrEqual(SHIFT_PX);
  });

  for (const [state, wantSpill] of [
    ['broken', true],
    ['fits', false],
  ] as const)
    plain(
      `faults.neighbours / ${state}: judged in the middle pane, between two real ones`,
      async ({ page }, info) => {
        await page.setViewportSize({ width: NEIGHBOUR_WINDOW, height: WINDOW_HEIGHT });
        await openGallery(page);
        const cells: CellSpec[] = [{ kind: 'neighbours', w: 240 }];
        await show(page, { id: 'faults.neighbours', state, data: 'normal', world: 'night', cells });
        const [res] = await measure(page, {
          info: {
            name: state,
            stage: null,
            play: [],
            breakpoints: [],
            route: '/',
            storyId: 'faults.neighbours',
          },
          data: 'normal',
          variant: 'selftest',
          worlds: ['night'],
          cells,
          windowWidth: NEIGHBOUR_WINDOW,
          engine: info.project.name,
          scope: '[data-neigh-main]',
          shots: false,
          walk: false,
        });
        const rules = (res?.faults ?? []).map((f) => f.rule);
        if (wantSpill) expect(rules, 'a box wider than its pane spills into the next one').toContain('spill');
        else
          expect(
            res?.faults ?? [],
            'the neighbours are other stories: their faults are not this one',
          ).toEqual([]);
      },
    );

  plain('faults.theme-flash: a colour that fades on a swap is reported', async ({ page }) => {
    await page.setViewportSize({ width: 1400, height: WINDOW_HEIGHT });
    await openGallery(page);
    const names = await flashOf(page, 'faults.theme-flash', 'broken');
    expect(names.length, 'faults.theme-flash is built to fade').toBeGreaterThan(0);
  });

  plain('faults.theme-flash: an instant change is not', async ({ page }) => {
    await page.setViewportSize({ width: 1400, height: WINDOW_HEIGHT });
    await openGallery(page);
    const names = await flashOf(page, 'faults.theme-flash', 'instant');
    expect(names, 'the instant twin changes at once').toEqual([]);
  });
}

for (const story of loadManifest().filter((s) => !isFault(s.id))) {
  const first = story.states.find((s) => !s.na && !s.stage && s.play.length === 0);
  if (!first && !story.loaded) continue;
  test(`${story.id} / checklist`, async ({ page }, info) => {
    await prepare([page], { width: 1400, height: WINDOW_HEIGHT });
    const results: CellResult[] = [];
    const engine = info.project.name;
    if (story.loaded) {
      const px = await shiftOf(page, story.id, story.loaded);
      if (px > SHIFT_PX)
        results.push(
          resultFor(story.id, `loading to ${story.loaded}`, engine, [
            shiftFault('loading', story.loaded, px),
          ]),
        );
    }
    if (first) {
      const names = await flashOf(page, story.id, first.name);
      if (names.length) results.push(resultFor(story.id, first.name, engine, [flashFault(names)]));
    }
    await attachResults(info, results);
  });
}
