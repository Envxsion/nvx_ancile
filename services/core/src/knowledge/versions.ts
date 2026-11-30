/**
 * ------------------------------------------------------------------
 *  Title    |  Earlier versions of sources: what they use, and removing them safely
 *  Ref      |  SR2 · docs/storage.md · packages/contracts (VersionsPurgeRequest, StorageUsage)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A replaced source keeps its earlier versions' text,
 *           |  pages and original. This says how much disk they use
 *           |  (with how much of it an answer's citation holds), and
 *           |  is the one way to remove them: Knowledge deletes only
 *           |  what it is told is not cited, so a cited version is
 *           |  never removed.
 *  How      |  Core works out every cited version from the answers
 *           |  (knowledge/citations.ts) and sends it as `protect` with
 *           |  every purge, a preview ("dry run") included. The policy
 *           |  (how many versions, how many bytes) and its schedule
 *           |  belong to the storage settings and the daily pass; they
 *           |  call purgeEarlierVersions.
 *  Note     |  A purge across all sources needs every citation, so it
 *           |  reads them all (citationsOf): maintenance only.
 * ------------------------------------------------------------------
 */

import type { StorageUsage, VersionsPurgeResponse } from '@nvx/contracts';
import type { Sql } from 'postgres';
import { protectedVersions } from './citations';
import type { KnowledgeClient } from './client';

export interface PurgeOptions {
  /** Per source, the newest earlier versions to leave alone. */
  keepLast?: number;
  /** Remove the oldest earlier versions until what is left is at most this many bytes. */
  maxBytes?: number;
  /** Work out what would go and remove nothing. */
  dryRun?: boolean;
}

/**
 * Remove earlier versions, oldest first, within the policy given, never touching the current or pending
 * version of a source or any version an answer cites. Throws what Knowledge throws (maintenance.busy while
 * sources are being read). A dry run says what it would remove, and what it could not (held_by_protect_*).
 */
export async function purgeEarlierVersions(
  kn: Pick<KnowledgeClient, 'post'>,
  sql: Sql,
  opts: PurgeOptions,
): Promise<VersionsPurgeResponse> {
  if (opts.keepLast === undefined && opts.maxBytes === undefined)
    throw new Error('purgeEarlierVersions needs keepLast, maxBytes, or both');
  return kn.post<VersionsPurgeResponse>(
    '/maintenance/versions/purge',
    {
      ...(opts.keepLast !== undefined && { keep_last: opts.keepLast }),
      ...(opts.maxBytes !== undefined && { max_bytes: opts.maxBytes }),
      protect: await protectedVersions(sql),
      dry_run: opts.dryRun === true,
    },
    { timeoutMs: 10 * 60_000 },
  );
}

/**
 * What the sources use on disk. Knowledge measures; the part of the earlier versions an answer cites is
 * Core's to say (null if it could not be worked out, say while sources are being read).
 */
export async function knowledgeStorage(
  kn: Pick<KnowledgeClient, 'get' | 'post'>,
  sql: Sql,
): Promise<StorageUsage> {
  const usage = await kn.get<StorageUsage>('/storage');
  let held: StorageUsage['held_by_citations'] = null;
  if (usage.earlier_versions.count > 0) {
    try {
      const everything = await kn.post<VersionsPurgeResponse>('/maintenance/versions/purge', {
        keep_last: 0,
        max_bytes: 0,
        protect: await protectedVersions(sql),
        dry_run: true,
      });
      held = { count: everything.held_by_protect_count, bytes: everything.held_by_protect_bytes };
    } catch {
      held = null;
    }
  } else held = { count: 0, bytes: 0 };
  return { ...usage, held_by_citations: held };
}
