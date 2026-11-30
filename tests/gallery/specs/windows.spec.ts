/**
 * ------------------------------------------------------------------
 *  Title    |  Gallery: windows
 *  Ref      |  LI1 · docs/testing.md (States gallery)
 *  ID       |  tests/gallery
 * ------------------------------------------------------------------
 *  Purpose  |  The states that live in the whole window (menus,
 *           |  popovers, dialogs, toasts, the status bar, the palette)
 *           |  at 400, 900, 1400 and 2560 px, pinned at each corner
 *           |  and the centre, in Night and Day, on the hard data.
 *           |  A layer must stay on screen at every edge.
 *  How      |  One test per state and window. Each anchor is shown
 *           |  again from a clean room and its play steps run with
 *           |  real input. A second set runs at 400, 900 and 1400 px
 *           |  with a touch pointer (hasTouch, coarse) and checks the
 *           |  tap rule only.
 * ------------------------------------------------------------------
 */

import { ANCHORS, WINDOW_HEIGHT, WINDOWS, WORLD_IDS } from '../../../apps/cockpit/testbed/gallery/dims';
import type { CellSpec } from '../../../apps/cockpit/testbed/gallery/harness';
import { test } from '../lib/fixtures';
import { isFault, loadManifest } from '../lib/manifest';
import { attachResults, cellKey, inParallel, measure, play, prepare, show } from '../lib/pass';
import type { CellResult } from '../lib/types';

const manifest = loadManifest().filter((s) => !isFault(s.id));
const TOUCH_WINDOWS = [400, 900, 1400];

async function run(
  pages: import('@playwright/test').Page[],
  info: import('@playwright/test').TestInfo,
  story: (typeof manifest)[number],
  st: (typeof manifest)[number]['states'][number],
  width: number,
  touch: boolean,
) {
  if (!st.stage) return;
  const stage = st.stage;
  await prepare(pages, { width, height: WINDOW_HEIGHT });
  const matches = await (pages[0] as import('@playwright/test').Page).evaluate(
    () => matchMedia('(pointer: coarse)').matches,
  );
  const results: CellResult[] = [];
  // Every corner and the centre in the narrow and the common window; the two opposite corners in the wide ones.
  const all = stage.at.length ? stage.at : [...ANCHORS];
  const anchors = touch
    ? all.slice(0, 1)
    : width === 900 || width === 2560
      ? all.filter((a) => a === 'tl' || a === 'br')
      : all;
  // One job per anchor and world (touch: one world), on whichever of the two pages is free.
  const worlds = touch ? (['night'] as const) : WORLD_IDS;
  const jobs = anchors.flatMap((at) => worlds.map((world) => ({ at, world })));
  await inParallel(pages, jobs, async (pg, { at, world }) => {
    const cell: CellSpec = { kind: 'stage', at, width: stage.width, fill: stage.fill };
    await show(pg, { id: story.id, state: st.name, data: 'hard', world, cells: [cell] });
    const problems = st.play.length
      ? await play(pg, pg.locator(`[data-cell="${cellKey(cell)}"]`), st.play)
      : [];
    const out = await measure(pg, {
      info: { ...st, storyId: story.id },
      data: 'hard',
      variant: touch ? 'touch' : 'base',
      worlds: [world],
      cells: [cell],
      windowWidth: width,
      engine: info.project.name,
      pointer: touch ? 'coarse' : 'fine',
      ...(touch ? { only: ['tap'] } : {}),
      walk: false,
    });
    if (out[0]) out[0].harness.push(...problems);
    if (touch && !matches && out[0])
      out[0].harness.push(
        'the touch context did not report (pointer: coarse); the tap floor was checked at 40px anyway',
      );
    results.push(...out);
  });
  await attachResults(info, results);
}

for (const story of manifest)
  for (const st of story.states) {
    if (st.na || !st.stage) continue;
    for (const width of WINDOWS)
      test(`${story.id} / ${st.name} / window ${width}`, async ({ page, twin }, info) => {
        await run([page, twin], info, story, st, width, false);
      });
  }

test.describe('touch pointer', () => {
  // A touch context cannot be made out of a page that exists: the worker keeps a second page for these (lib/fixtures.ts).
  for (const story of manifest)
    for (const st of story.states) {
      if (st.na || !st.stage) continue;
      for (const width of TOUCH_WINDOWS)
        test(`${story.id} / ${st.name} / touch ${width}`, async ({ touchPage, touchTwin }, info) => {
          await run([touchPage, touchTwin], info, story, st, width, true);
        });
    }
});
