/**
 * ------------------------------------------------------------------
 *  Title    |  A coding story as a live-lab scenario
 *  Ref      |  AE1 · section 4.6 · piece A0
 *  ID       |  tests
 * ------------------------------------------------------------------
 *  Purpose  |  Wrap one story of coding/stories.mjs in the shape the
 *           |  live lab loads (id, title, area, notebook, run). The
 *           |  files in tests/live/scenarios/7x-code-*.mjs are one
 *           |  line each, so a story's words, fixture and checks stay
 *           |  in one place.
 *  How      |  Ids are `code-c1` ... `code-c14`, all in the group
 *           |  `code`: `--only code` runs every story, `--only
 *           |  code-c2,code-c4` two of them. `estimateUsd` is what the
 *           |  lab's cost gate assumes before a story starts. The lab's
 *           |  `--run-cap` counts everything spent in the invocation,
 *           |  so a story sets no cap of its own; `--story-cap` stops
 *           |  the further runs of one story.
 *  Note     |  Stories do their own thread, folder and notebook work
 *           |  (harness.mjs), so `notebook` here is only the loader's
 *           |  default.
 * ------------------------------------------------------------------
 */

import { runStory } from './harness.mjs';
import { STORIES } from './stories.mjs';

export function codingScenario(id) {
  const story = STORIES[id];
  if (!story) throw new Error(`There is no coding story called ${id}.`);
  const variants = story.variants?.length ?? 1;
  return {
    id: `code-${id}`,
    group: 'code',
    title: `${story.label}: ${story.title}`,
    area: story.area,
    notebook: 'coding',
    estimateUsd: 0.06 * variants,
    async run(ctx) {
      await runStory(ctx, story);
    },
  };
}
