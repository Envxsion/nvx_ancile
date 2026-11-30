/**
 * ------------------------------------------------------------------
 *  Title    |  States gallery
 *  Ref      |  LI1 · docs/testing.md (States gallery)
 *  ID       |  cockpit (dev server and gallery build only, never shipped)
 * ------------------------------------------------------------------
 *  Purpose  |  Every registered component in every state, in tiles
 *           |  and windows, in both worlds, for people to browse and
 *           |  for tests/gallery to measure.
 *  How      |  Open /testbed/gallery.html on `pnpm gallery` (:7912),
 *           |  or the built copy on `pnpm test:gallery` (:7911).
 *           |  Stories are the *.stories.tsx files beside the
 *           |  components; testbed/gallery/ is the harness. The page
 *           |  talks to no Core: ctx.api() declares what a story's
 *           |  component may ask for.
 * ------------------------------------------------------------------
 */

import './gallery/bootstrap';
import '../src/styles/all';
import './gallery/gallery.css';

import { galleryApi } from './gallery/api';
import { mountChrome } from './gallery/Gallery';
import { mountHarness } from './gallery/harness';

const frame = document.getElementById('g-frame');
const chrome = document.getElementById('g-chrome');
if (!frame || !chrome) throw new Error('gallery.html is missing #g-frame or #g-chrome');

const bare = new URLSearchParams(location.search).has('bare');
// A check measures geometry, not the way there: CSS transitions and keyframes jump to their end (gallery.css).
if (bare) document.documentElement.dataset.galleryBare = '';
mountHarness(frame);
if (!bare) mountChrome(chrome);
window.__gallery = galleryApi;
document.documentElement.dataset.galleryReady = '';
