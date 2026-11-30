/**
 * ------------------------------------------------------------------
 *  Title    |  History adapters: the shared questions
 *  Ref      |  HI1 section 6 · packages/contracts/src/history.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Each kind keeps its own storage (git for memory, version
 *           |  rows for sources, a table for flows, the changes log for
 *           |  settings, Recently deleted for deletions). A small
 *           |  adapter per kind answers the same questions so the
 *           |  service, the routes and the one Cockpit view never know
 *           |  which storage is underneath.
 *  How      |  list, diff, restore, delete, repair and size. An adapter
 *           |  reports facts (this version is cited, its content is
 *           |  missing); the service adds what is common (Kept, lost,
 *           |  deep links, the reasons a delete is refused).
 *  Note     |  A restore always makes a new version equal to the old
 *           |  one. Nothing here removes the old one.
 * ------------------------------------------------------------------
 */

import type { HistoryAuthor, HistoryDiff, HistoryKind, HistoryRepairResult } from '@nvx/contracts';

/** What an adapter says about one version. */
export interface RawVersion {
  version_id: string;
  at: string;
  author: HistoryAuthor;
  summary: string;
  size_bytes: number | null;
  /** Answers still cite it. */
  cited?: boolean;
  /** It is the version in use now. */
  current?: boolean;
  /** It was made by a restore. */
  restored?: boolean;
  /** The content is missing or corrupt. */
  missing?: boolean;
  restorable?: boolean;
  restorable_reason?: string | null;
  /** This adapter may delete the version at all (git history may not). */
  deletable?: boolean;
  /** Actions beyond restore, keep, compare and copy. */
  branch?: boolean;
}

export type RestoreOutcome =
  | { outcome: 'restored'; version_id: string; message: string }
  | { outcome: 'merge'; current: string; restored: string; message: string }
  | { outcome: 'waiting'; message: string };

export interface HistoryAdapter {
  readonly kind: HistoryKind;
  /** Newest first. `unavailable`: the storage could not be read now (the list may be short). */
  list(objectId: string): Promise<{ items: RawVersion[]; unavailable?: boolean }>;
  diff(objectId: string, versionId: string): Promise<HistoryDiff>;
  restore(
    objectId: string,
    versionId: string,
    opts: { against?: string | undefined; ctx?: unknown },
  ): Promise<RestoreOutcome>;
  /** Remove one version for good. Absent: the kind keeps its history (git) and offers no delete. */
  remove?(objectId: string, versionId: string): Promise<{ freed_bytes: number }>;
  /** Re-fetch or re-derive a version whose content is missing. Absent: it can only be marked lost. */
  repair?(objectId: string, versionId: string): Promise<HistoryRepairResult>;
  /** What this kind's history holds in all. Null bytes: could not be read now. */
  size(): Promise<{ bytes: number | null; count: number | null }>;
  /** A plugged-in kind (history/plug.ts) is handed the Keep marks once the service exists, so its own tidy-up honours them. */
  attach?(marks: { keeps(): Promise<Set<string>> }): void;
}
