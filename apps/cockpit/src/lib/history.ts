/**
 * ------------------------------------------------------------------
 *  Title    |  History: reading and acting
 *  Ref      |  HI1 · packages/contracts/src/history.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The calls and the words behind the one History view and
 *           |  the one storage control, so the component only draws.
 *  How      |  useHistory lists an object's versions; the diff loads
 *           |  when one is selected. Restore, Keep, Repair and Delete
 *           |  this version say what happened in plain words, and
 *           |  Restore returns the version to go back to, so every
 *           |  restore has an Undo. When Core is away the last list
 *           |  stays on screen (it is the query cache) and the actions
 *           |  say they cannot run now; nothing is queued silently.
 *           |  "Since you last looked" is kept on this computer only.
 *  Note     |  Words are sentence case, British spelling, no em dashes.
 * ------------------------------------------------------------------
 */

import {
  authorWords,
  type HistoryAuthor,
  type HistoryDeleteResult,
  type HistoryDiff,
  type HistoryEntry,
  type HistoryKeepResult,
  type HistoryKind,
  type HistoryLimits,
  type HistoryList,
  type HistoryRepairResult,
  type HistoryRestoreResult,
  type HistoryStorageReport,
  type HistoryTidyPlan,
  type HistoryTidyRunResult,
} from '@nvx/contracts';
import { useQuery } from '@tanstack/react-query';
import { addChangeNote } from '../settings/changeNotes';
import { notify } from '../state/notify';
import { ApiCallError, api } from './api';
import { bytesLabel } from './format';
import { refreshHistory } from './historyRefresh';

export const historyKey = (kind: HistoryKind, id: string) => ['history', kind, id] as const;
export const HISTORY_STORAGE_KEY = ['history-storage'] as const;
export const HISTORY_TIDY_KEY = ['history-tidy'] as const;

const path = (kind: HistoryKind, id: string, v?: string) =>
  `/history/${kind}/${encodeURIComponent(id)}${v === undefined ? '' : `/${encodeURIComponent(v)}`}`;

export function useHistory(kind: HistoryKind, id: string, enabled = true) {
  return useQuery({
    queryKey: historyKey(kind, id),
    enabled,
    queryFn: () => api.get<HistoryList>(path(kind, id)),
  });
}

export function useHistoryDiff(kind: HistoryKind, id: string, version: string | null) {
  return useQuery({
    queryKey: ['history-diff', kind, id, version],
    enabled: version !== null,
    queryFn: () => api.get<HistoryDiff>(`${path(kind, id, version as string)}/diff`),
  });
}

export { refreshHistory };

export function useHistoryStorage(enabled = true) {
  return useQuery({
    queryKey: HISTORY_STORAGE_KEY,
    enabled,
    queryFn: () => api.get<HistoryStorageReport>('/history/storage'),
  });
}

export function useTidyPlan(enabled: boolean) {
  return useQuery({
    queryKey: HISTORY_TIDY_KEY,
    enabled,
    queryFn: () => api.get<HistoryTidyPlan>('/history/tidy'),
  });
}

/* ---- Actions ----------------------------------------------------------------------------------- */

function failed(error: unknown, what: string) {
  notify({
    level: 'error',
    title: error instanceof ApiCallError ? error.body.error.title : what,
    body:
      error instanceof ApiCallError
        ? error.body.error.hint
        : 'Nothing was changed. Check that NVX Ancile is running, then try again.',
  });
}

/**
 * Restore a version. It makes a new version equal to the old one, so the toast carries an Undo that restores
 * the version we left. A newer change turns it into a merge: nothing is written and the caller opens the merge.
 */
export async function restoreVersion(
  e: Pick<HistoryEntry, 'kind' | 'object_id' | 'version_id'>,
  opts: { against?: string; quiet?: boolean } = {},
): Promise<HistoryRestoreResult | null> {
  try {
    const r = await api.post<HistoryRestoreResult>(`${path(e.kind, e.object_id, e.version_id)}/restore`, {
      ...(opts.against && { against: opts.against }),
    });
    if (!opts.quiet) {
      const undo = r.undo;
      notify({
        level: r.outcome === 'restored' ? 'success' : 'info',
        title:
          r.outcome === 'restored'
            ? 'Restored as a new version'
            : r.outcome === 'merge'
              ? 'A newer change exists'
              : 'Waiting for the lab',
        body: r.message,
        ...(r.outcome === 'restored' &&
          undo && {
            undo: () =>
              void restoreVersion(
                { kind: e.kind, object_id: e.object_id, version_id: undo.version_id },
                { quiet: true },
              ),
          }),
      });
    }
    refreshHistory();
    return r;
  } catch (error) {
    failed(error, 'That version was not restored');
    return null;
  }
}

export async function keepVersion(
  e: Pick<HistoryEntry, 'kind' | 'object_id' | 'version_id'>,
  keep: boolean,
): Promise<boolean> {
  try {
    await api.post<HistoryKeepResult>(`${path(e.kind, e.object_id, e.version_id)}/keep`, { keep });
    refreshHistory();
    return true;
  } catch (error) {
    failed(error, 'That was not saved');
    return false;
  }
}

export async function repairVersion(
  e: Pick<HistoryEntry, 'kind' | 'object_id' | 'version_id'>,
): Promise<HistoryRepairResult | null> {
  try {
    const r = await api.post<HistoryRepairResult>(`${path(e.kind, e.object_id, e.version_id)}/repair`, {});
    notify({ level: r.outcome === 'lost' ? 'warn' : 'success', title: 'Repair finished', body: r.message });
    refreshHistory();
    return r;
  } catch (error) {
    failed(error, 'That version was not repaired');
    return null;
  }
}

/** Delete one version for good. Call only after the person confirmed. */
export async function deleteVersion(
  e: Pick<HistoryEntry, 'kind' | 'object_id' | 'version_id'>,
): Promise<HistoryDeleteResult | null> {
  try {
    const r = await api.post<HistoryDeleteResult>(`${path(e.kind, e.object_id, e.version_id)}/delete`, {
      confirm: true,
    });
    refreshHistory();
    return r;
  } catch (error) {
    failed(error, 'That version was not deleted');
    return null;
  }
}

export async function saveHistoryLimits(limits: HistoryLimits): Promise<boolean> {
  try {
    await api.put('/history/limits', { limits });
    refreshHistory();
    notify({
      level: 'success',
      title: 'History limit saved',
      body: 'Nothing is removed now. You see a plan first, and the daily pass applies it.',
    });
    return true;
  } catch (error) {
    failed(error, 'The limit was not saved');
    return false;
  }
}

/** Run the tidy-up the plan showed. The record goes to the changes list. */
export async function runTidy(): Promise<HistoryTidyRunResult | null> {
  try {
    const r = await api.post<HistoryTidyRunResult>('/history/tidy/run', { confirm: true });
    refreshHistory();
    addChangeNote(`history-tidy-${Date.now()}`, r.record);
    notify({ level: 'success', title: r.removed ? 'History tidied' : 'Nothing to remove', body: r.record });
    return r;
  } catch (error) {
    failed(error, 'The tidy-up did not finish');
    refreshHistory();
    return null;
  }
}

/* ---- Words ------------------------------------------------------------------------------------- */

/** "You", "Inbox tidy (agent), run run_7, haiku". */
export function whoWords(a: HistoryAuthor): string {
  const parts = [authorWords(a)];
  if (a.kind === 'agent') {
    if (a.run) parts.push(`run ${a.run}`);
    if (a.model) parts.push(a.model);
  }
  return parts.join(', ');
}

export const MARK_WORDS: Record<string, string> = {
  current: 'In use now',
  cited: 'Cited',
  kept: 'Kept',
  restored: 'Restored',
  lost: 'Lost',
};

/** The exact time, for the hover. */
export const exactTime = (iso: string) => new Date(iso).toLocaleString();

export const sizeWords = (n: number | null) => (n === null ? null : bytesLabel(n));

const SEEN_KEY = 'nvx.ancile.history-seen';

function seenMap(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(SEEN_KEY) ?? '{}') as Record<string, string>;
  } catch {
    return {};
  }
}

/** When this history was last looked at on this computer; null the first time. */
export function lastSeen(kind: HistoryKind, id: string): string | null {
  return seenMap()[`${kind}|${id}`] ?? null;
}

export function markSeen(kind: HistoryKind, id: string, at = new Date()): void {
  try {
    const m = seenMap();
    m[`${kind}|${id}`] = at.toISOString();
    localStorage.setItem(SEEN_KEY, JSON.stringify(m));
  } catch {
    // private window or blocked storage: "since you last looked" simply starts again
  }
}

/** "3 changes since you last looked: 2 by you, 1 by an agent", or null when nothing changed. */
export function sinceWords(items: HistoryEntry[], since: string | null): string | null {
  if (!since) return null;
  const fresh = items.filter((i) => Date.parse(i.at) > Date.parse(since));
  if (fresh.length === 0) return null;
  const by = new Map<string, number>();
  for (const i of fresh) {
    const w =
      i.author.kind === 'you'
        ? 'you'
        : i.author.kind === 'agent'
          ? 'an agent'
          : i.author.kind === 'unknown'
            ? 'someone not recorded'
            : i.author.kind === 'device'
              ? 'another device'
              : i.author.kind === 'extension'
                ? 'an extension'
                : 'Ancile';
    by.set(w, (by.get(w) ?? 0) + 1);
  }
  const who = [...by].map(([w, n]) => `${n} by ${w}`).join(', ');
  return `${fresh.length} ${fresh.length === 1 ? 'change' : 'changes'} since you last looked: ${who}.`;
}

/** The line under the bar: "Under the limit", "Near the limit", "Over the limit". */
export function standingLine(r: HistoryStorageReport): string {
  if (r.limit_bytes === null) return 'No limit. History keeps everything.';
  const used = bytesLabel(r.used_bytes);
  const limit = bytesLabel(r.limit_bytes);
  if (r.state === 'over') return `${used} of ${limit}. Over the limit.`;
  if (r.state === 'near') return `${used} of ${limit}. Near the limit.`;
  return `${used} of ${limit}.`;
}

export function forecastLine(weeks: number | null): string | null {
  if (weeks === null) return null;
  if (weeks < 1) return 'At this rate, history reaches its limit in less than a week.';
  const w = Math.round(weeks);
  return `At this rate, history reaches its limit in about ${w} ${w === 1 ? 'week' : 'weeks'}.`;
}
