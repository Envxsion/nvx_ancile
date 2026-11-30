/**
 * ------------------------------------------------------------------
 *  Title    |  Recently deleted
 *  Ref      |  docs/notebooks.md (Restoring) · docs/api.md (Recently deleted)
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  One list for what was deleted lately: notebooks, notes,
 *           |  sources and threads. Each can be restored for 30 days,
 *           |  then the daily pass removes it for good.
 *  How      |  GET /trash lists the four kinds. POST /trash/:kind/:id/
 *           |  restore puts one back and says what it could not bring
 *           |  back. POST /trash/:kind/:id/delete and POST /trash/empty
 *           |  remove for good and need the paired browser and a
 *           |  confirm. The thread-only routes (GET /threads/trash,
 *           |  POST /threads/trash/empty) stay as they were.
 *  Note     |  Titles of deleted items are shown here, to the person,
 *           |  and nowhere else: search, the palette, MCP tools, Sync
 *           |  and statistics never list them.
 * ------------------------------------------------------------------
 */

import { z } from 'zod';
import { EmptyTrashResult, TRASH_DAYS } from './bulk';

/** Days a deleted item waits before the daily pass removes it (Pro may change it per notebook). */
export const RECENTLY_DELETED_DAYS = TRASH_DAYS;

export const TrashKind = z.enum(['notebook', 'note', 'source', 'thread']);
export type TrashKind = z.infer<typeof TrashKind>;

/** What a notebook row holds, counted live: what is still there to restore. */
export const TrashContents = z.object({
  threads: z.number().int().nonnegative(),
  notes: z.number().int().nonnegative(),
  sources: z.number().int().nonnegative(),
});
export type TrashContents = z.infer<typeof TrashContents>;

export const TrashEntry = z.object({
  kind: TrashKind,
  id: z.string(),
  title: z.string(),
  /** Where it lived. `deleted`: that notebook is in Recently deleted too. */
  notebook: z.object({ id: z.string(), title: z.string(), deleted: z.boolean() }).nullable(),
  /** The notebook it came from keeps its data on this machine (the lock mark). */
  private: z.boolean(),
  deleted_at: z.string(),
  /** When the daily pass removes it for good. */
  purge_at: z.string(),
  /** Notebook rows only. */
  contents: TrashContents.nullable(),
  /** In words, when Restore does less than usual ("Its notebook is deleted. Restore brings it back without one."). */
  caution: z.string().nullable(),
  /** Deleted before this version: restored without what was never kept (a notebook's threads and limits). */
  legacy: z.boolean(),
  /** Space it uses, when known (the Storage view counts these). */
  bytes: z.number().int().nonnegative().nullable(),
});
export type TrashEntry = z.infer<typeof TrashEntry>;

/** GET /trash */
export const RecentlyDeletedList = z.object({
  items: z.array(TrashEntry),
  retention_days: z.number().int(),
  /** The "Recently deleted: keep up to N GB" limit; null: no limit (Settings → Storage). */
  limit_gb: z.number().nullable(),
  /** Parts that could not be read now (the knowledge service is down): their kind is missing above. */
  unavailable: z.array(z.enum(['sources'])),
});
export type RecentlyDeletedList = z.infer<typeof RecentlyDeletedList>;

/** What a restore could not bring back, in words a person can act on. */
export const LeftBehindCode = z.enum([
  'grants',
  'threads_elsewhere',
  'threads_gone',
  'threads_private',
  'sources_waiting',
  'sources_gone',
  'links_missing',
  'folder_taken',
  'legacy',
]);
export type LeftBehindCode = z.infer<typeof LeftBehindCode>;

export const RestoreResult = z.object({
  restored: z.object({ kind: TrashKind, id: z.string(), title: z.string() }),
  /** The new title when another notebook already had its name. */
  renamed_to: z.string().nullable(),
  brought_back: z.object({
    threads: z.number().int().nonnegative(),
    notes: z.number().int().nonnegative(),
    sources: z.number().int().nonnegative(),
    links: z.number().int().nonnegative(),
    flows: z.number().int().nonnegative(),
  }),
  left_behind: z.array(z.object({ code: LeftBehindCode, text: z.string() })),
});
export type RestoreResult = z.infer<typeof RestoreResult>;

/** POST /trash/:kind/:id/delete: remove one item for good. Needs the confirm. */
export const DeleteNowRequest = z.object({ confirm: z.boolean() }).strict();
export type DeleteNowRequest = z.infer<typeof DeleteNowRequest>;

/** POST /trash/empty: remove everything of these kinds (all when omitted). Needs the confirm. */
export const EmptyRecentlyDeletedRequest = z
  .object({ confirm: z.boolean(), kinds: z.array(TrashKind).min(1).optional() })
  .strict();
export type EmptyRecentlyDeletedRequest = z.infer<typeof EmptyRecentlyDeletedRequest>;

/** `purged` went for good; `kept` stayed (a thread that is answering). */
export const RemovedForGood = EmptyTrashResult;
export type RemovedForGood = z.infer<typeof RemovedForGood>;
