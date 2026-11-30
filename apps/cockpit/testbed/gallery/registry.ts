/**
 * ------------------------------------------------------------------
 *  Title    |  Story registry
 *  Ref      |  LI1 (docs/testing.md, States gallery)
 *  ID       |  cockpit (dev server and gallery build only, never shipped)
 * ------------------------------------------------------------------
 *  Purpose  |  Find every story: the *.stories.tsx files beside the
 *           |  Cockpit's components, Pro's when pro/ is on disk, and
 *           |  the fault stories that prove the checker can fail.
 *  How      |  import.meta.glob, so a new story file is found with no
 *           |  list to edit. Ids are unique; a clash throws.
 * ------------------------------------------------------------------
 */

import type { Story } from './types';

const modules = import.meta.glob<Story | Story[]>(
  ['../../src/**/*.stories.tsx', '../../../../pro/cockpit/**/*.stories.tsx', './faults/*.stories.tsx'],
  { eager: true, import: 'default' },
);

const byId = new Map<string, Story>();
// A file holds one story, or (the fault stories) a list of them.
for (const [path, exported] of Object.entries(modules))
  for (const story of Array.isArray(exported) ? exported : [exported]) {
    if (!story?.id) throw new Error(`${path} has no default export from defineStories().`);
    if (byId.has(story.id))
      throw new Error(`Two stories are called ${story.id}: ${byId.get(story.id)?.source} and ${path}.`);
    byId.set(story.id, {
      ...story,
      source: path.replace(/^(\.\.\/)+/, '').replace(/^\.\//, 'testbed/gallery/'),
    });
  }

/** A fault story proves a rule can fail; the matrix leaves them out. */
export const isFault = (id: string) => id.startsWith('faults.');

export const allStories = (): Story[] => [...byId.values()].sort((a, b) => a.id.localeCompare(b.id));
export const storyById = (id: string): Story | undefined => byId.get(id);
