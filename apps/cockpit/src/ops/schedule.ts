/**
 * ------------------------------------------------------------------
 *  Title    |  Schedules (moved)
 *  Ref      |  apps/cockpit/src/schedule/draft.ts · SD1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The schedule picker's draft logic moved to src/schedule
 *           |  when the picker became the one every schedule uses.
 *  How      |  This file only re-exports it, so older imports still work.
 * ------------------------------------------------------------------
 */

export * from '../schedule/draft';
