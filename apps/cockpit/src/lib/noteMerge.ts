/**
 * ------------------------------------------------------------------
 *  Title    |  Merging two versions of a note
 *  Ref      |  NB3 · NK2a · packages/contracts/src/note-merge.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  When Core refuses a save because the note has newer
 *           |  text, or a suggestion was made against an older
 *           |  version, show both as one merge and lose neither.
 *  How      |  The merge itself moved to @nvx/contracts (Core merges
 *           |  a suggestion with the same code before accepting it).
 *           |  This file keeps the names the editor already uses.
 * ------------------------------------------------------------------
 */

export {
  conflictsOf,
  type MergeChoice as Choice,
  type MergeHunk as Hunk,
  mergeLines,
  mergeTitle,
  resolveHunks as resolve,
  tallyHunks as tally,
} from '@nvx/contracts';
