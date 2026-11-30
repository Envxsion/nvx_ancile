/**
 * ------------------------------------------------------------------
 *  Title    |  What deleting a notebook removed
 *  Ref      |  docs/notebooks.md (Restoring) · migrations/0050
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Deleting a notebook discards links, a scope row and the
 *           |  link from each of its threads. Recently deleted can put
 *           |  them back only if they were written down first. This is
 *           |  that record, and the shapes the notebook repo and the
 *           |  restore service share.
 *  How      |  The repo builds the record inside the delete
 *           |  transaction (core.notebook_trash). The pieces only the
 *           |  deleter knows (flows, folders, sources, the threads it
 *           |  put in the Trash) come in as RemoveExtra.
 *  Note     |  A notebook deleted before this version has no record:
 *           |  it restores with its notes only, and says so.
 * ------------------------------------------------------------------
 */

import type { ScopePatch } from '@nvx/contracts';
import type { DismissedFolder } from '../claudecode/store';
import type { LinkRecord } from '../links/store';

/** One thread of the notebook when it was deleted. */
export interface TrashedThread {
  id: string;
  /** "Delete with everything" put it in the Trash (it comes back live). */
  trashed_with: boolean;
  /** It was in the Trash already (it rejoins the notebook and stays there). */
  was_trashed: boolean;
  /** The limits written onto it from the notebook's, with what it held before; null: none were written. */
  limits: { before: ScopePatch | null; after: ScopePatch } | null;
}

export interface TrashedSource {
  id: string;
  context_level: string;
  /** `deleted`: gone with the notebook (it comes back from Knowledge). `unlinked`: kept, only unlinked from it. */
  fate: 'deleted' | 'unlinked';
}

export interface NotebookTrashRecord {
  /** The notebook's `private` switch when it went (the column is never cleared; kept for the view). */
  private: boolean;
  /** Its own scope row; null when it had none. */
  scope: ScopePatch | null;
  threads: TrashedThread[];
  links: LinkRecord[];
  image_hosts: string[];
  /** Grants revoked by the delete (restored only inside the undo window). */
  grants: string[];
  flows: { id: string; active: boolean }[];
  folders: DismissedFolder[];
  sources: TrashedSource[];
}

export const emptyRecord = (): NotebookTrashRecord => ({
  private: false,
  scope: null,
  threads: [],
  links: [],
  image_hosts: [],
  grants: [],
  flows: [],
  folders: [],
  sources: [],
});

/** What only the deleter knows, handed to `NotebookRepo.remove` so the record is complete. */
export interface RemoveExtra {
  mode: 'plain' | 'contents';
  /** Threads "with everything" put in the Trash just before. */
  trashedWith?: string[];
  flows?: { id: string; active: boolean }[];
  folders?: DismissedFolder[];
  sources?: TrashedSource[];
}

/** A deleted notebook as Recently deleted lists it (a merged-away one is not deleted, only merged). */
export interface DeletedNotebook {
  id: string;
  workspace_id: string;
  title: string;
  deleted_at: string;
  private: boolean;
  /** Null: deleted before this version, nothing was written down. */
  mode: 'plain' | 'contents' | null;
  record: NotebookTrashRecord | null;
  /** Its notes the delete took (the ones stamped with its own deletion time). */
  notes: number;
}

export interface DeletedNote {
  id: string;
  notebook_id: string;
  notebook_title: string;
  notebook_private: boolean;
  title: string;
  deleted_at: string;
  bytes: number;
}

export interface RestoreOptions {
  /** Grants revoked inside this window come back; older ones stay revoked. */
  grantWindowMs: number;
  /** Test clock. */
  now?: () => Date;
}

export interface RestoreOutcome {
  title: string;
  renamed_to: string | null;
  threads: { back: number; elsewhere: number; gone: number; private: number };
  notes: number;
  links: { back: number; missing: number };
  grants: { back: number; left: number };
  /** True when there was no record (deleted before this version). */
  legacy: boolean;
}

/** Same title, said the way a person would: case and Unicode form do not tell two notebooks apart. */
export const titleKey = (t: string) => t.normalize('NFC').trim().toLowerCase();

/** "Title (restored)", and "Title (restored 2)" when that is taken too. */
export function restoredTitle(title: string, taken: Iterable<string>): string {
  const used = new Set([...taken].map(titleKey));
  if (!used.has(titleKey(title))) return title;
  let candidate = `${title} (restored)`;
  for (let i = 2; used.has(titleKey(candidate)); i++) candidate = `${title} (restored ${i})`;
  return candidate;
}

/** A stored patch compared with another, key order aside. */
export function samePatch(a: ScopePatch | null | undefined, b: ScopePatch | null | undefined): boolean {
  const norm = (p: ScopePatch | null | undefined) =>
    JSON.stringify(
      Object.fromEntries(
        Object.entries(p ?? {})
          .filter(([, v]) => v !== undefined && v !== null)
          .sort(([x], [y]) => x.localeCompare(y)),
      ),
    );
  return norm(a) === norm(b);
}

/** The merge patch that turns `current` into `target` (a null field removes it). */
export function patchTo(current: ScopePatch, target: ScopePatch | null): ScopePatch {
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(current)) out[k] = null;
  for (const [k, v] of Object.entries(target ?? {})) if (v !== undefined) out[k] = v;
  return out as ScopePatch;
}
