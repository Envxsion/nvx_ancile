/**
 * ------------------------------------------------------------------
 *  Title    |  Gallery: neighbours
 *  Ref      |  DX5 · WS4 · docs/testing.md (States gallery, DX5)
 *  ID       |  tests/gallery
 * ------------------------------------------------------------------
 *  Purpose  |  A component that lives in a pane (the composer, a
 *           |  message, an approval card, a side pane) is drawn in a
 *           |  real screen: in the middle of three panes, with a real
 *           |  component either side, at each pane size class (WS4:
 *           |  slim 240, narrow 360, medium 560, wide 900, vast 1280).
 *           |  A tile alone cannot show a component that collides with
 *           |  what is beside it, or one that only breaks when its
 *           |  neighbours are there.
 *  How      |  One pass per state (not stage, no play steps), both
 *           |  worlds, all five widths in one window. The rules run
 *           |  over the whole cell but judge only the middle pane
 *           |  (`scope`), so a fault of a neighbour is its own story's
 *           |  business. Faults carry the variant `neighbours`.
 * ------------------------------------------------------------------
 */

import {
  NEIGHBOUR_WIDTHS,
  NEIGHBOUR_WINDOW,
  WINDOW_HEIGHT,
  WORLD_IDS,
} from '../../../apps/cockpit/testbed/gallery/dims';
import type { CellSpec } from '../../../apps/cockpit/testbed/gallery/harness';
import { test } from '../lib/fixtures';
import { isFault, loadManifest } from '../lib/manifest';
import { attachResults, inParallel, measure, prepare, show } from '../lib/pass';
import type { CellResult } from '../lib/types';

const stories = loadManifest().filter((s) => s.pane && !isFault(s.id));

for (const story of stories)
  for (const st of story.states) {
    if (st.na || st.stage || st.play.length) continue;
    test(`${story.id} / ${st.name} / neighbours`, async ({ page, twin }, info) => {
      await prepare([page, twin], { width: NEIGHBOUR_WINDOW, height: WINDOW_HEIGHT });
      const cells: CellSpec[] = NEIGHBOUR_WIDTHS.map((w) => ({ kind: 'neighbours', w }));
      const results: CellResult[] = [];
      await inParallel([page, twin], [...WORLD_IDS], async (pg, world) => {
        await show(pg, { id: story.id, state: st.name, data: 'normal', world, cells });
        const out = await measure(pg, {
          info: { ...st, storyId: story.id },
          data: 'normal',
          variant: 'neighbours',
          worlds: [world],
          cells,
          windowWidth: NEIGHBOUR_WINDOW,
          engine: info.project.name,
          scope: '[data-neigh-main]',
          shots: false,
          walk: false,
        });
        results.push(...out);
      });
      await attachResults(info, results);
    });
  }
