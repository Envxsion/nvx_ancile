/**
 * ------------------------------------------------------------------
 *  Title    |  Gallery: the eight themes
 *  Ref      |  TT1 (spec TT1 §C)
 *  ID       |  tests/gallery
 * ------------------------------------------------------------------
 *  Purpose  |  Every story runs in Lime plaster and Basalt, as it
 *           |  always has. This file adds the other six themes, and
 *           |  draws all eight on four surfaces: a thread message,
 *           |  Settings at Look, an approval card and the question
 *           |  rail, at three widths. The layout check (spill, clip,
 *           |  overlap, scroll, on-screen, text size, focus, tap) must
 *           |  pass in every one.
 *  How      |  One test per surface and width, one page load; each
 *           |  theme is a clean show on the same page. A story that
 *           |  lives in the window (a stage) is drawn at the window's
 *           |  width; one that is a tile is drawn at a tile width to
 *           |  match. A theme that is a chunk of its own is put on the
 *           |  page by the harness before it is named (applyWorld).
 *           |  GALLERY_NO_VARIANTS=1 skips this file with the other
 *           |  extra runs; --only names a story as it does elsewhere.
 * ------------------------------------------------------------------
 */

import { test } from '@playwright/test';
import {
  ALL_WORLDS,
  THEME_SURFACES,
  THEME_WINDOWS,
  WINDOW_HEIGHT,
} from '../../../apps/cockpit/testbed/gallery/dims';
import type { CellSpec } from '../../../apps/cockpit/testbed/gallery/harness';
import { isFault, loadManifest } from '../lib/manifest';
import { attachResults, cellKey, env, measure, openGallery, play, show } from '../lib/pass';
import type { CellResult } from '../lib/types';

const manifest = loadManifest().filter((s) => !isFault(s.id));
/** A tile's width for each window width, so the three widths mean the same thing for a tile and a stage. */
const TILE_FOR: Record<number, number> = { 400: 360, 900: 560, 1400: 900 };

if (!env.noVariants)
  for (const surface of THEME_SURFACES) {
    const story = manifest.find((s) => s.id === surface.story);
    const st = story?.states.find((x) => x.name === surface.state);
    if (!story || !st || st.na) continue;
    for (const width of THEME_WINDOWS)
      test(`themes / ${surface.label} / window ${width}`, async ({ page }, info) => {
        test.slow();
        // A tile is measured in a roomy window, as tiles.spec does: the width under test is the tile's.
        await page.setViewportSize({ width: st.stage ? width : 1400, height: WINDOW_HEIGHT });
        await openGallery(page);
        const cell: CellSpec = st.stage
          ? { kind: 'stage', at: st.stage.at[0] ?? 'tl', width: st.stage.width, fill: st.stage.fill }
          : { kind: 'tile', w: TILE_FOR[width] ?? 560 };
        const results: CellResult[] = [];
        for (const w of ALL_WORLDS) {
          await show(page, {
            id: story.id,
            state: st.name,
            data: 'hard',
            world: w.id,
            cells: [cell],
          });
          const problems = st.play.length
            ? await play(page, page.locator(`[data-cell="${cellKey(cell)}"]`), st.play)
            : [];
          const out = await measure(page, {
            info: { ...st, storyId: story.id },
            data: 'hard',
            variant: 'base',
            worlds: [w.id],
            cells: [cell],
            windowWidth: st.stage ? width : 1400,
            engine: info.project.name,
            shots: true,
            walk: false,
          });
          if (out[0]) out[0].harness.push(...problems);
          results.push(...out);
        }
        await attachResults(info, results);
      });
  }
