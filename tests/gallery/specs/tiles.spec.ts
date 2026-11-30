/**
 * ------------------------------------------------------------------
 *  Title    |  Gallery: tiles
 *  Ref      |  LI1 · docs/testing.md (States gallery)
 *  ID       |  tests/gallery
 * ------------------------------------------------------------------
 *  Purpose  |  Every story state, in a tile of 240, 360, 560 and 900
 *           |  px (and the story's own minimum tile, clipped), in Night
 *           |  and Day, for the normal and the hard data. Tiles hold
 *           |  the component to its container, not the window: the
 *           |  window stays 1400 px wide.
 *  How      |  One test per state and data set. A state with `play`
 *           |  steps shows one tile at a time, because only one
 *           |  control can have focus; the rest show all tiles at
 *           |  once. A story's own breakpoints add tiles at bp-1 and
 *           |  bp. Results go to the reporter as an attachment.
 * ------------------------------------------------------------------
 */

import { DATA_SETS, TILE_WIDTHS, WINDOW_HEIGHT, WORLD_IDS } from '../../../apps/cockpit/testbed/gallery/dims';
import type { CellSpec } from '../../../apps/cockpit/testbed/gallery/harness';
import { test } from '../lib/fixtures';
import { isFault, loadManifest } from '../lib/manifest';
import { attachResults, cellKey, inParallel, measure, play, prepare, show } from '../lib/pass';
import type { CellResult } from '../lib/types';

const manifest = loadManifest().filter((s) => !isFault(s.id));

for (const story of manifest)
  for (const st of story.states) {
    if (st.na || st.stage) continue;
    for (const data of DATA_SETS)
      test(`${story.id} / ${st.name} / ${data}`, async ({ page, twin }, info) => {
        // Typing into a long text with real keys is slow in WebKit, and each width is its own pass. So is a story
        // that asks for fidelity variants: it has many Tab stops to walk, in two worlds.
        if (st.play.some((s) => s.do === 'type') || story.variants.length) test.slow();
        const engine = info.project.name;
        await prepare([page, twin], { width: 1400, height: WINDOW_HEIGHT });
        // A contract names its own widths and worlds (UR3); every other story is drawn at the standard ones.
        const contract = story.contract;
        const worlds = contract
          ? WORLD_IDS.filter((w) => contract.worlds.includes(w as 'day' | 'night'))
          : WORLD_IDS;
        const widths = [
          ...new Set([...(contract?.widths ?? TILE_WIDTHS), ...st.breakpoints.flatMap((b) => [b - 1, b])]),
        ].sort((a, b) => a - b);
        const tiles: CellSpec[] = widths.map((w) => ({ kind: 'tile', w }));
        // The story's own minimum tile, clipped, on the normal words: its promise is that it works in this much room.
        const [minW, minH] = story.minTile;
        const min: CellSpec[] = data === 'normal' ? [{ kind: 'tile', w: minW, h: minH }] : [];
        const groups: CellSpec[][] = st.play.length
          ? [...tiles, ...min].map((c) => [c])
          : [[...tiles, ...min]];
        // One job per group and world, on whichever of the two pages is free: each draws the state in its own world.
        const jobs = groups.flatMap((cells) => worlds.map((world) => ({ cells, world })));
        const results: CellResult[] = [];
        await inParallel([page, twin], jobs, async (pg, { cells, world }) => {
          await show(pg, { id: story.id, state: st.name, data, world, cells });
          const problems = st.play.length
            ? await play(pg, pg.locator(`[data-cell="${cellKey(cells[0] as CellSpec)}"]`), st.play)
            : [];
          const out = await measure(pg, {
            info: { ...st, storyId: story.id },
            data,
            variant: 'base',
            worlds: [world],
            cells,
            windowWidth: 1400,
            engine,
            // The focus walk does not depend on the words, so it runs on the normal set only.
            walk: data === 'normal',
          });
          if (out[0]) out[0].harness.push(...problems);
          results.push(...out);
        });
        await attachResults(info, results);
      });
  }
