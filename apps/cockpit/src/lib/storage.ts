/**
 * ------------------------------------------------------------------
 *  Title    |  Storage limits
 *  Ref      |  NB2 · docs/storage.md (Limits) · contracts storage.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Settings → This computer: what uses space, and the limits
 *           |  the person chooses so NVX Ancile does not hog the disk.
 *  How      |  GET /storage reads the report. PUT /storage/limits with
 *           |  dry_run says what the next daily pass would remove at
 *           |  new limits; without it the limits are saved. A lower
 *           |  limit never removes anything at once. The wording of
 *           |  each state is here, as plain functions, so it is one
 *           |  place and testable.
 * ------------------------------------------------------------------
 */

import {
  type SetStorageLimitsResult,
  STORAGE_LIMIT_MAX_GB,
  STORAGE_LIMIT_MIN_GB,
  type StorageLimitState,
  type StorageLimits,
  type StoragePreview,
  type StorageReport,
  type StorageSectionId,
} from '@nvx/contracts';
import { useQuery } from '@tanstack/react-query';
import { api } from './api';
import { bytesLabel } from './format';
import { queryClient } from './query';

export const STORAGE_KEY = ['storage'] as const;

export function useStorage(enabled = true) {
  return useQuery({
    queryKey: STORAGE_KEY,
    enabled,
    queryFn: () => api.get<StorageReport>('/storage'),
  });
}

/** CS1: a coding engine keeps its own copy of a thread, outside everything Ancile backs up. */
export const BACKUPS_ENGINE_NOTE =
  'A coding engine’s own folder (Claude Code keeps sessions in ~/.claude) is not part of these backups or of sync; a thread’s details say what is there.';

/** What each part of the view is called, and the one sentence under it. */
export const SECTION_WORDS: Record<StorageSectionId, { label: string; note: string }> = {
  threads: { label: 'Threads', note: 'Live and archived threads are never removed automatically.' },
  sources: { label: 'Sources', note: 'Originals and the current text of each source.' },
  earlier_versions: {
    label: 'Earlier source versions',
    note: 'Older readings of a source that was read again.',
  },
  recently_deleted: { label: 'Recently deleted', note: 'Kept for 30 days, then removed for good.' },
  logs: { label: 'Logs', note: 'Log lines, traces and run events.' },
  backups: { label: 'Backups', note: `Database backups taken before risky changes. ${BACKUPS_ENGINE_NOTE}` },
};

/** "2 GB" or "No limit". */
export const limitLabel = (gb: number | null) => (gb === null ? 'No limit' : `${gb} GB`);

/** What is wrong with a typed limit, or null when it is fine. */
export function limitProblem(text: string): string | null {
  const n = Number(text.trim().replace(',', '.'));
  if (!text.trim() || !Number.isFinite(n) || n < STORAGE_LIMIT_MIN_GB || n > STORAGE_LIMIT_MAX_GB)
    return `Choose between ${STORAGE_LIMIT_MIN_GB} and ${STORAGE_LIMIT_MAX_GB} GB, or No limit.`;
  return null;
}

/** A typed limit as a number of GB (call limitProblem first). */
export const parseLimit = (text: string) => Math.round(Number(text.trim().replace(',', '.')) * 100) / 100;

/**
 * How one limit stands, in a sentence; null when it is met or there is none. When the versions an
 * answer still cites are more than the limit by themselves, it says so and why, since no pass can fix that.
 */
export function standingWords(s: StorageLimitState, what: 'versions' | 'deleted'): string | null {
  if (s.limit_bytes === null || s.over_bytes <= 0) return null;
  if (what === 'versions') {
    const stuck = Math.max(0, s.held_bytes - s.limit_bytes);
    if (stuck > 0) {
      const n = s.held_versions;
      return `${bytesLabel(stuck)} over because ${n} cited ${n === 1 ? 'version is' : 'versions are'} kept. ${
        n === 1 ? 'It goes' : 'They go'
      } when the answers citing ${n === 1 ? 'it are' : 'them are'} deleted.`;
    }
  }
  return `${bytesLabel(s.over_bytes)} over. The next daily pass removes the oldest first.`;
}

/** "This removes 34 earlier versions, 1.2 GB, and 3 items from Recently deleted, 0.4 GB." or null when nothing goes. */
export function previewWords(p: StoragePreview): string | null {
  const parts: string[] = [];
  if (p.versions_known && p.earlier_versions.versions > 0) {
    const n = p.earlier_versions.versions;
    parts.push(`${n} earlier ${n === 1 ? 'version' : 'versions'}, ${bytesLabel(p.earlier_versions.bytes)}`);
  }
  if (p.recently_deleted.items > 0) {
    const n = p.recently_deleted.items;
    parts.push(
      `${n} ${n === 1 ? 'item' : 'items'} from Recently deleted, ${bytesLabel(p.recently_deleted.bytes)}`,
    );
  }
  return parts.length ? `This removes ${parts.join(' and ')}.` : null;
}

export const sameLimits = (a: StorageLimits, b: StorageLimits) =>
  a.recently_deleted_gb === b.recently_deleted_gb && a.earlier_versions_gb === b.earlier_versions_gb;

/** Ask what the next pass would remove at these limits. Saves nothing. */
export const previewLimits = (limits: StorageLimits) =>
  api.put<SetStorageLimitsResult>('/storage/limits', { limits, dry_run: true });

/** Save the limits. A lower one removes nothing now: the daily pass applies it. */
export async function saveLimits(limits: StorageLimits): Promise<SetStorageLimitsResult> {
  const r = await api.put<SetStorageLimitsResult>('/storage/limits', { limits });
  void queryClient.invalidateQueries({ queryKey: STORAGE_KEY });
  void queryClient.invalidateQueries({ queryKey: ['recently-deleted'] });
  return r;
}
