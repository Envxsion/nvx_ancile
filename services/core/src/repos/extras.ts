/**
 * ------------------------------------------------------------------
 *  Title    |  What the repository service is given after it is built
 *  Ref      |  DESIGN.md §17 · RP1bc · wiring/rp1bc.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The few things the branch tree and the conflict
 *           |  resolver read from other parts of Core (the Undo
 *           |  service's checkpoints, a model for suggestions, the
 *           |  privacy of the notebook a repository belongs to), which
 *           |  are made after the repository service is.
 *  How      |  Plain slots, empty at first and filled by one wiring
 *           |  call. An empty slot is a quiet feature, never an error:
 *           |  no ghost commits from Undo, no suggestion.
 * ------------------------------------------------------------------
 */

import type { ConflictSuggestion } from '@nvx/contracts';
import type { GhostSource } from './ghosts';

/** What a suggestion needs to know about a file's conflicting parts. Lines have no line endings. */
export interface SuggestInput {
  path: string;
  /** What each side is called (a branch name). */
  mine: string;
  theirs: string;
  parts: {
    index: number;
    mine: string[];
    theirs: string[];
    base: string[] | null;
    before: string[];
    after: string[];
  }[];
  /** A private notebook's repository: only a model on this computer may look at it. */
  local: boolean;
}

/** Asks a model for advice and returns what it said; the caller checks every field. null: no model could answer. */
export type SuggestFn = (
  input: SuggestInput,
) => Promise<{ text: string; model: string | null; local: boolean } | null>;

export class RepoExtras {
  /** Undo checkpoints per folder, for ghost commits. */
  ghosts: GhostSource | null = null;
  /** The model call behind "Suggest a resolution". */
  suggest: SuggestFn | null = null;
  /** Does this repository belong to a private notebook (or a thread that left one)? Unknown counts as private. */
  isPrivate: ((repoId: string) => Promise<boolean>) | null = null;
}

export type { ConflictSuggestion };
