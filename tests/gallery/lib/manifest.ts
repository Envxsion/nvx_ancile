/**
 * ------------------------------------------------------------------
 *  Title    |  Gallery manifest
 *  Ref      |  LI1 · docs/testing.md (States gallery)
 *  ID       |  tests/gallery
 * ------------------------------------------------------------------
 *  Purpose  |  The list of stories and states the specs turn into
 *           |  tests. Playwright reads its test files before any
 *           |  browser runs, so `node tests/gallery/run.mjs` asks the
 *           |  built gallery for the list first and writes it here.
 * ------------------------------------------------------------------
 */

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { StoryInfo } from '../../../apps/cockpit/testbed/gallery/api';
import { storiesFor } from './pass';

export const MANIFEST_PATH = resolve(process.cwd(), 'tests/gallery/.cache/manifest.json');

export function loadManifest(opts: { all?: boolean } = {}): StoryInfo[] {
  if (!existsSync(MANIFEST_PATH))
    throw new Error(
      'tests/gallery/.cache/manifest.json is missing. Run the gallery with `pnpm test:gallery`, which builds it and writes the manifest first.',
    );
  const all = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8')) as StoryInfo[];
  return opts.all ? all : storiesFor(all);
}

export const isFault = (id: string) => id.startsWith('faults.');

/** The app's own screens run when no story filter is set, or when it names `screen`. */
export const filterRoutes = (routes: string[]): string[] =>
  process.env.GALLERY_ONLY && !process.env.GALLERY_ONLY.split(',').includes('screen') ? [] : routes;
