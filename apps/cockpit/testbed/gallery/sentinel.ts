/**
 * ------------------------------------------------------------------
 *  Title    |  Gallery sentinel
 *  Ref      |  LI1 (scripts/no-gallery.mjs)
 *  ID       |  cockpit (gallery build only, never shipped)
 * ------------------------------------------------------------------
 *  Purpose  |  A string that appears in the gallery's code and
 *           |  nowhere else. defineStories() carries it, so any
 *           |  bundle that holds a story holds this too.
 *  How      |  scripts/no-gallery.mjs fails the production build when
 *           |  it finds this string in dist/. Keep the value in step
 *           |  with that script.
 * ------------------------------------------------------------------
 */

export const GALLERY_SENTINEL = 'ancile-gallery-7f3a';
