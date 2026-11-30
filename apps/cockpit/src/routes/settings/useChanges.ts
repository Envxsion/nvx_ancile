/**
 * ------------------------------------------------------------------
 *  Title    |  The changes timeline, as data
 *  Ref      |  ST1 §5.2 (spec ST1)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every change to a setting, newest first, from Core's
 *           |  history and from this window's own log, as one list:
 *           |  the count at the top of Settings, the changes sheet and
 *           |  a row's "last change" line all read it.
 *  How      |  Core's list (GET /settings/changes) is the long
 *           |  history; a change this window made that Core has not
 *           |  stored yet comes from the log. They are matched by the
 *           |  window's own id, so a change is never listed twice.
 *           |  While Core is away the log is the list.
 * ------------------------------------------------------------------
 */

import type { ChangeAuthor, ChangesPage, SettingChange } from '@nvx/contracts/settings-changes';
import { entryById, entryForPref, type SettingEntry } from '@nvx/contracts/settings-registry';
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { api } from '../../lib/api';
import { useConnection } from '../../lib/connection';
import { type LocalChange, useChangeLog } from '../../settings/changeLog';

export interface ChangeItem {
  id: string;
  /** The window's own id, when this window made it. */
  clientId: string | null;
  at: string;
  path: string;
  entry: SettingEntry | undefined;
  author: ChangeAuthor;
  via: string;
  from: unknown;
  to: unknown;
  /** The value is content: it is not listed. */
  redacted: boolean;
  /** The id of the change this one undid. */
  undoes: string | null;
  /** A later change undid this one. */
  undone: boolean;
  temporary: boolean;
  /** Core has it. */
  stored: boolean;
  scope: string;
}

const CHANGES_KEY = ['settings', 'changes'] as const;

function fromCore(c: SettingChange): ChangeItem {
  const entry = entryById(c.setting) ?? (c.path ? entryForPref(c.path) : undefined);
  return {
    id: c.id,
    clientId: c.client_id,
    at: c.at,
    path: c.path ?? c.setting,
    entry,
    author: c.author,
    via: c.via,
    from: c.from,
    to: c.to,
    redacted: c.redacted,
    undoes: c.undoes,
    undone: c.undone_by !== null,
    temporary: c.temporary,
    stored: true,
    scope: c.scope,
  };
}

function fromLocal(c: LocalChange): ChangeItem {
  return {
    id: c.id,
    clientId: c.id,
    at: c.at,
    path: c.path,
    entry: entryForPref(c.path),
    author: c.author,
    via: c.via,
    from: c.from,
    to: c.to,
    redacted: false,
    undoes: c.undoes,
    undone: false,
    temporary: c.temporary,
    stored: false,
    scope: c.scope,
  };
}

/** Merge Core's list with the log: a log entry Core already has is dropped; undone flags are worked out. */
export function mergeChanges(core: SettingChange[], local: LocalChange[]): ChangeItem[] {
  const mine = new Map(local.map((l) => [l.id, l]));
  const stored = core.map((c) => {
    const item = fromCore(c);
    const own = c.client_id ? mine.get(c.client_id) : undefined;
    if (own) {
      // Core keeps no value for custom CSS, and ignores which change a window says it undid:
      // this window remembers both.
      if (item.redacted) {
        item.from = own.from;
        item.to = own.to;
      }
      item.undoes ??= own.undoes;
    }
    return item;
  });
  const have = new Set(stored.map((c) => c.clientId).filter(Boolean));
  const items = [...stored, ...local.filter((l) => !have.has(l.id)).map(fromLocal)];
  const undid = new Set(items.map((i) => i.undoes).filter(Boolean));
  for (const i of items) if (undid.has(i.id) || (i.clientId && undid.has(i.clientId))) i.undone = true;
  return items.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
}

export function useChanges(): { items: ChangeItem[]; loading: boolean; away: boolean } {
  const away = useConnection((s) => s.status === 'offline');
  const local = useChangeLog((s) => s.entries);
  const q = useQuery({
    queryKey: CHANGES_KEY,
    queryFn: () => api.get<ChangesPage>('/settings/changes?limit=100'),
    // A change announces itself on the bus (setting.changed), so nothing asks again by the clock.
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  });
  const items = useMemo(() => mergeChanges(q.data?.changes ?? [], local), [q.data, local]);
  return { items, loading: q.isPending && !away && local.length === 0, away };
}

/** Changes made today (this computer's clock). */
export function todays(items: ChangeItem[], now: number = Date.now()): ChangeItem[] {
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  return items.filter((i) => !i.undoes && Date.parse(i.at) >= start.getTime());
}
