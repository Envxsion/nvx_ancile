/**
 * ------------------------------------------------------------------
 *  Title    |  Recently deleted
 *  Ref      |  HI1 section 3 · history/Shelf.tsx
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Where deleted things wait. It is the History view's
 *           |  Shelf: the same component, grouped by kind, with one
 *           |  Restore. This name stays for the places that open it
 *           |  (the rail's Archive area, Settings and the palette).
 *  How      |  Re-exports the Shelf under its older name.
 * ------------------------------------------------------------------
 */

export { contentsLine, removalWords, Shelf as RecentlyDeleted } from '../history/Shelf';
