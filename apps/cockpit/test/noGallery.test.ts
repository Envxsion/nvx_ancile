/**
 * ------------------------------------------------------------------
 *  Title    |  No gallery in the release build
 *  Ref      |  LI1 · docs/testing.md (States gallery, Never ships)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The check that fails the build when the states gallery
 *           |  is in dist/ can fail: a clean fake dist passes, and one
 *           |  holding the gallery page, a story file, or the sentinel
 *           |  inside an ordinary bundle does not. The sentinel the
 *           |  script looks for is the one the gallery really carries.
 * ------------------------------------------------------------------
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
// @ts-expect-error plain ESM script, no types
import { findGallery, readSentinel } from '../scripts/no-gallery.mjs';
import { GALLERY_SENTINEL } from '../testbed/gallery/sentinel';

let dir = '';
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function fakeDist(files: Record<string, string>): string {
  dir = mkdtempSync(join(tmpdir(), 'ancile-nogallery-'));
  for (const [name, body] of Object.entries(files)) {
    const p = join(dir, name);
    mkdirSync(join(p, '..'), { recursive: true });
    writeFileSync(p, body);
  }
  return dir;
}

const CLEAN = {
  'index.html': '<script type="module" src="/assets/index-a.js"></script>',
  'assets/index-a.js': 'console.log("the app");',
  'assets/index-a.css': 'body{margin:0}',
  'frame.html': '<!doctype html>',
};

describe('no gallery in the release build', () => {
  it('reads the sentinel from the file the gallery imports it from', () => {
    expect(readSentinel()).toBe(GALLERY_SENTINEL);
  });

  it('passes a build with only the app in it', () => {
    expect(findGallery(fakeDist(CLEAN), GALLERY_SENTINEL)).toEqual([]);
  });

  it('fails a build that emitted the gallery page', () => {
    const d = fakeDist({ ...CLEAN, 'testbed/gallery.html': '<!doctype html>' });
    expect(findGallery(d, GALLERY_SENTINEL).join('\n')).toMatch(
      /testbed\/gallery\.html is the states gallery/,
    );
  });

  it('fails a build that holds a story file, however it is named', () => {
    const d = fakeDist({ ...CLEAN, 'assets/Composer.stories-abc.js': 'export default 1' });
    expect(findGallery(d, GALLERY_SENTINEL).join('\n')).toMatch(
      /Composer\.stories-abc\.js is the states gallery/,
    );
  });

  it('fails a build that bundled the harness into an ordinary chunk', () => {
    const d = fakeDist({ ...CLEAN, 'assets/index-a.js': `var s="${GALLERY_SENTINEL}";console.log(s);` });
    const found = findGallery(d, GALLERY_SENTINEL).join('\n');
    expect(found).toMatch(/assets\/index-a\.js contains the gallery sentinel/);
  });

  it('looks inside source maps too', () => {
    const d = fakeDist({ ...CLEAN, 'assets/index-a.js.map': `{"sourcesContent":["${GALLERY_SENTINEL}"]}` });
    expect(findGallery(d, GALLERY_SENTINEL)).toHaveLength(1);
  });
});
