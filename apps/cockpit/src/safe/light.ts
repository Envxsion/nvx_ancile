/**
 * ------------------------------------------------------------------
 *  Title    |  Safe mode: the small part every start may need
 *  Ref      |  ST1 5.4, 5.5 (spec ST1) · ST1c
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The notice that a settings copy was replaced, and the
 *           |  stamp of a good start. Both are small and either may
 *           |  be needed in any session.
 *  How      |  One chunk, reached through settings/safeLoader.ts.
 * ------------------------------------------------------------------
 */

export { announceBrowser, announceRecovery } from './announce';
export { stampGoodStart } from './goodStart';
