/**
 * ------------------------------------------------------------------
 *  Title    |  Recently deleted
 *  Ref      |  docs/notebooks.md (Restoring) · docs/api.md (Recently
 *           |  deleted) · NB2
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  One place for what was deleted lately: notebooks, notes,
 *           |  sources and threads. List them, restore one as it was,
 *           |  remove one for good, and let the daily pass remove what
 *           |  is past its time.
 *  How      |  Notebooks are restored by the notebook repo in one
 *           |  transaction (limits before members, so Sync never sees
 *           |  a half-restored private notebook); then the parts that
 *           |  live elsewhere come back: Claude Code folders, flows,
 *           |  automations, and the sources, through Knowledge. A part
 *           |  that cannot is counted and said, never silently lost.
 *           |  Removing for good follows NOTEBOOK_PURGE_PLAN and the
 *           |  thread PURGE_PLAN; Knowledge removes a source's rows,
 *           |  embeddings and files. Pro is told at the right moment
 *           |  (trashed, restored, removed) and may set retention.
 *  Note     |  The daily pass never runs while a run is active. A
 *           |  notebook whose sources cannot be removed because
 *           |  Knowledge is down waits for the next pass. Items deleted
 *           |  before this version count from the day it first ran
 *           |  (settings trash.since), so the first pass purges
 *           |  nothing that was never promised a window.
 * ------------------------------------------------------------------
 */

import {
  AncileError,
  type DeletedSource,
  type LeftBehindCode,
  type PurgeSourcesResult,
  RECENTLY_DELETED_DAYS,
  type RecentlyDeletedList,
  type RemovedForGood,
  type RestoreResult,
  type RestoreSourceResult,
  type TrashEntry,
  type TrashKind,
} from '@nvx/contracts';
import type { DismissedFolder } from '../claudecode/store';
import type { EventBus } from '../events/bus';
import type { FlowStore } from '../flows/store';
import type { KnowledgeClient } from '../knowledge/client';
import type { TombstoneStore } from '../knowledge/integrity';
import type { NotebookRepo } from '../notebooks/repo';
import type { DeletedNotebook } from '../notebooks/trash-record';
import { log } from '../obs/logger';
import type { ProRemoval, ProTrashEvent } from '../pro/types';
import type { RunStore } from '../runs/engine';
import { getEffectiveScope, keepsLocal, type ScopeStore } from '../scopes';
import { SETTING, type SettingsStore } from '../settings';
import { anyRunActive, bulkThreads } from '../threads/bulk';
import type { ThreadRepo } from '../threads/repo';
import { readLimits } from './limits';

const DAY_MS = 86_400_000;
/** Grants a delete revoked come back only inside the window the Permissions toast offers. */
export const GRANT_WINDOW_MS = 10 * 60_000;
const enc = encodeURIComponent;

export const needsKnowledge = (cause?: unknown) =>
  new AncileError({
    code: 'trash.needs_knowledge',
    title: 'The sources could not be reached, so nothing was removed',
    hint: 'Check Health, then try again. Nothing was changed.',
    status: 503,
    errorClass: 'transient',
    retryable: true,
    ...(cause !== undefined && { cause }),
  });

export const alreadyGone = () =>
  new AncileError({
    code: 'trash.not_found',
    title: 'That item was already removed or restored',
    hint: 'Refresh the list.',
    status: 404,
    errorClass: 'permanent',
  });

export interface TrashServiceDeps {
  workspaceId: string;
  notebooks: NotebookRepo;
  threads: ThreadRepo;
  kn: KnowledgeClient;
  tombstones: TombstoneStore;
  scopes: ScopeStore;
  settings: SettingsStore;
  runs: Pick<RunStore, 'activeForThread' | 'withStatus'>;
  flowStore?: Pick<FlowStore, 'reattach'>;
  claudeCode?: {
    restoreNotebook(
      notebookId: string,
      folders: DismissedFolder[],
    ): Promise<{ restored: number; taken: number }>;
  };
  automations?: { resumeFor(target: string): Promise<number> };
  bus?: Pick<EventBus, 'publish'>;
  /** Pro's hooks, read when used (they appear after Pro loads). All optional. */
  pro?: {
    removed?: (e: ProRemoval) => Promise<unknown> | unknown;
    restored?: (e: ProTrashEvent) => Promise<unknown> | unknown;
    retentionDays?: (e: ProTrashEvent) => Promise<number | null> | number | null;
  };
  /** After a thread is gone for good: its images are swept, its flows kept as drafts. */
  afterThreadPurge?: (threadId: string) => Promise<unknown>;
  /** Space each trashed thread and note uses; absent: not counted. */
  sizes?: TrashSizes;
  /** HI1: the person chose to keep this one forever, so no pass removes it. */
  isKept?: (kind: TrashKind, id: string) => Promise<boolean>;
  now?: () => Date;
}

/** What the Storage view and its limit need to know about the size of Recently deleted. */
export interface TrashSizes {
  /** Bytes of messages per trashed thread. */
  trashedThreads(workspaceId: string): Promise<Map<string, number>>;
  /** Bytes of notes the delete took, per deleted notebook. */
  trashedNotes(workspaceId: string): Promise<Map<string, number>>;
}

/** One thing that can be removed to make room, with when it was deleted and what it uses. */
export interface TrashUnit {
  kind: TrashKind;
  id: string;
  deleted_at: string;
  bytes: number;
}

export interface SweepResult {
  purged: Record<TrashKind, number>;
  /** Kinds whose pass failed, with why (logged too). */
  failed: TrashKind[];
}

const LEGACY_NOTEBOOK =
  'It was deleted before this version, so its threads, links and limits were not kept. Its notes are back.';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export class RecentlyDeleted {
  constructor(private readonly deps: TrashServiceDeps) {}

  private now = () => (this.deps.now ?? (() => new Date()))();

  /* ---- The clock ------------------------------------------------------------------ */

  /** When this version first ran: items deleted before it count from here (notebooks, notes, sources). */
  async since(): Promise<string> {
    const have = await this.deps.settings.get<string>(SETTING.trashSince);
    if (have) return have;
    const at = this.now().toISOString();
    await this.deps.settings.set(SETTING.trashSince, at);
    return at;
  }

  /** Days this item waits: Pro may say, otherwise 30; always 1 to 365. */
  async retentionDays(e: ProTrashEvent): Promise<number> {
    try {
      const d = await this.deps.pro?.retentionDays?.(e);
      if (typeof d === 'number' && Number.isFinite(d)) return Math.min(365, Math.max(1, Math.round(d)));
    } catch (err) {
      log.warn({ err: err instanceof Error ? err.message : String(err) }, 'retention hook failed');
    }
    return RECENTLY_DELETED_DAYS;
  }

  private async purgeAt(
    kind: TrashKind,
    deletedAt: string,
    e: ProTrashEvent,
    since: string,
  ): Promise<string> {
    // Threads had a Trash and a purge already; the others count from this version at the earliest.
    const from = kind === 'thread' || deletedAt >= since ? deletedAt : since;
    const days = await this.retentionDays(e);
    return new Date(Date.parse(from) + days * DAY_MS).toISOString();
  }

  /* ---- Reading Knowledge ------------------------------------------------------------ */

  /** Deleted sources a person deleted (not merged away), or null when Knowledge cannot be asked. */
  private async deletedSources(): Promise<DeletedSource[] | null> {
    const { kn, workspaceId, tombstones } = this.deps;
    let rows: DeletedSource[];
    try {
      rows = await kn.get<DeletedSource[]>(`/sources/deleted?workspace_id=${enc(workspaceId)}`);
    } catch (err) {
      log.warn(
        { err: err instanceof Error ? err.message : String(err) },
        'deleted sources could not be listed',
      );
      return null;
    }
    const unknown = rows.filter((r) => r.deleted_reason === null).map((r) => r.id);
    const tombs = unknown.length
      ? await tombstones.get(workspaceId, unknown).catch(() => new Map())
      : new Map();
    return rows.filter((r) =>
      r.deleted_reason === null ? tombs.get(r.id)?.reason === 'deleted' : r.deleted_reason === 'deleted',
    );
  }

  /* ---- Listing ---------------------------------------------------------------------- */

  async list(): Promise<RecentlyDeletedList> {
    const { workspaceId: ws, notebooks, threads, scopes } = this.deps;
    const since = await this.since();
    const limits = await readLimits(this.deps.settings);
    const [live, deleted, notes, trash, grouped, sources] = await Promise.all([
      notebooks.list(ws),
      notebooks.listDeleted(ws),
      notebooks.deletedNotes(ws),
      threads.listTrash(ws),
      threads.groupedTrash(ws),
      this.deletedSources(),
    ]);
    const where = new Map<string, { title: string; deleted: boolean }>();
    for (const n of live) where.set(n.id, { title: n.title, deleted: false });
    for (const d of deleted) where.set(d.id, { title: d.title, deleted: true });
    const nbOf = (id: string | null) => {
      const w = id ? where.get(id) : undefined;
      return id && w ? { id, title: w.title, deleted: w.deleted } : null;
    };
    const items: TrashEntry[] = [];

    for (const d of deleted) {
      const rec = d.record;
      const states = rec?.threads.length
        ? await threads.statesOf(
            ws,
            rec.threads.map((t) => t.id),
          )
        : [];
      items.push({
        kind: 'notebook',
        id: d.id,
        title: d.title,
        notebook: null,
        private: d.private || rec?.private === true,
        deleted_at: d.deleted_at,
        purge_at: await this.purgeAt(
          'notebook',
          d.deleted_at,
          { kind: 'notebook', id: d.id, notebookId: d.id },
          since,
        ),
        contents: {
          threads: states.filter((s) => s.notebook_id === null).length,
          notes: d.notes,
          sources: rec?.sources.length ?? 0,
        },
        caution: rec ? null : LEGACY_NOTEBOOK,
        legacy: !rec,
        bytes: null,
      });
    }

    for (const n of notes) {
      items.push({
        kind: 'note',
        id: n.id,
        title: n.title,
        notebook: nbOf(n.notebook_id),
        private: n.notebook_private,
        deleted_at: n.deleted_at,
        purge_at: await this.purgeAt(
          'note',
          n.deleted_at,
          { kind: 'note', id: n.id, notebookId: n.notebook_id },
          since,
        ),
        contents: null,
        caution: null,
        legacy: n.deleted_at < since,
        bytes: n.bytes,
      });
    }

    for (const t of trash) {
      if (grouped.has(t.id)) continue;
      // A thread whose limits cannot be read is shown with the mark: cannot tell counts as private.
      let isPrivate = true;
      try {
        isPrivate = keepsLocal(await getEffectiveScope(scopes, { threadId: t.id }));
      } catch {
        /* shown, marked private */
      }
      items.push({
        kind: 'thread',
        id: t.id,
        title: t.title,
        notebook: nbOf(t.notebook_id),
        private: isPrivate,
        deleted_at: t.deleted_at,
        purge_at: await this.purgeAt(
          'thread',
          t.deleted_at,
          { kind: 'thread', id: t.id, notebookId: t.notebook_id },
          since,
        ),
        contents: null,
        caution: null,
        legacy: false,
        bytes: null,
      });
    }

    if (sources) {
      const withNotebook = new Set(
        deleted.flatMap((d) => d.record?.sources.filter((s) => s.fate === 'deleted').map((s) => s.id) ?? []),
      );
      for (const s of sources) {
        if (withNotebook.has(s.id)) continue;
        const first = s.links[0]?.notebook_id ?? null;
        const nb = nbOf(first);
        const anyLive = s.links.some((l) => where.get(l.notebook_id)?.deleted === false);
        items.push({
          kind: 'source',
          id: s.id,
          title: s.title,
          notebook: nb,
          private: await this.sourcePrivate(s),
          deleted_at: s.deleted_at,
          purge_at: await this.purgeAt(
            'source',
            s.deleted_at,
            { kind: 'source', id: s.id, notebookId: first },
            since,
          ),
          contents: null,
          caution:
            s.links.length && !anyLive
              ? 'Its notebook is deleted. Restore brings it back without one.'
              : null,
          legacy: s.deleted_at < since,
          bytes: s.bytes,
        });
      }
    }

    items.sort((a, b) => b.deleted_at.localeCompare(a.deleted_at) || a.id.localeCompare(b.id));
    return {
      items,
      retention_days: RECENTLY_DELETED_DAYS,
      limit_gb: limits.recently_deleted_gb,
      unavailable: sources === null ? ['sources'] : [],
    };
  }

  private async sourcePrivate(s: DeletedSource): Promise<boolean> {
    for (const l of s.links)
      if (await this.deps.scopes.isPrivate(l.notebook_id).catch(() => true)) return true; // cannot tell: private
    return false;
  }

  /** Everything that can be removed to make room, with its size, for the storage limit. */
  async units(): Promise<TrashUnit[]> {
    const { workspaceId: ws, threads, notebooks, sizes } = this.deps;
    const [deleted, notes, trash, grouped, sources, threadBytes, noteBytes] = await Promise.all([
      notebooks.listDeleted(ws),
      notebooks.deletedNotes(ws),
      threads.listTrash(ws),
      threads.groupedTrash(ws),
      this.deletedSources(),
      sizes?.trashedThreads(ws) ?? Promise.resolve(new Map<string, number>()),
      sizes?.trashedNotes(ws) ?? Promise.resolve(new Map<string, number>()),
    ]);
    const sourceBytes = new Map((sources ?? []).map((s) => [s.id, s.bytes] as const));
    const out: TrashUnit[] = [];
    for (const d of deleted) {
      let bytes = noteBytes.get(d.id) ?? 0;
      for (const [tid, nb] of grouped) if (nb === d.id) bytes += threadBytes.get(tid) ?? 0;
      for (const s of d.record?.sources ?? []) if (s.fate === 'deleted') bytes += sourceBytes.get(s.id) ?? 0;
      out.push({ kind: 'notebook', id: d.id, deleted_at: d.deleted_at, bytes });
    }
    for (const n of notes) out.push({ kind: 'note', id: n.id, deleted_at: n.deleted_at, bytes: n.bytes });
    for (const t of trash)
      if (!grouped.has(t.id))
        out.push({ kind: 'thread', id: t.id, deleted_at: t.deleted_at, bytes: threadBytes.get(t.id) ?? 0 });
    const inNotebook = new Set(
      deleted.flatMap((d) => d.record?.sources.filter((s) => s.fate === 'deleted').map((s) => s.id) ?? []),
    );
    for (const s of sources ?? [])
      if (!inNotebook.has(s.id))
        out.push({ kind: 'source', id: s.id, deleted_at: s.deleted_at, bytes: s.bytes });
    return out;
  }

  /* ---- Restoring -------------------------------------------------------------------- */

  async restore(kind: TrashKind, id: string): Promise<RestoreResult> {
    const result = await (kind === 'notebook'
      ? this.restoreNotebook(id)
      : kind === 'note'
        ? this.restoreNote(id)
        : kind === 'source'
          ? this.restoreSource(id)
          : this.restoreThread(id));
    const e = await this.eventFor(kind, id);
    try {
      await this.deps.pro?.restored?.(e);
    } catch (err) {
      log.warn({ err: err instanceof Error ? err.message : String(err), kind }, 'restore notice failed');
    }
    await this.deps.bus?.publish({ type: 'trash.restored', kind, id }).catch(() => undefined);
    return result;
  }

  private async eventFor(kind: TrashKind, id: string): Promise<ProTrashEvent> {
    if (kind === 'notebook') return { kind, id, notebookId: id };
    if (kind === 'note')
      return { kind, id, notebookId: (await this.deps.notebooks.getNote(id))?.notebook_id ?? null };
    if (kind === 'thread')
      return { kind, id, notebookId: (await this.deps.threads.getThread(id))?.notebook_id ?? null };
    return { kind, id, notebookId: null };
  }

  private empty(kind: TrashKind, id: string, title: string): RestoreResult {
    return {
      restored: { kind, id, title },
      renamed_to: null,
      brought_back: { threads: 0, notes: 0, sources: 0, links: 0, flows: 0 },
      left_behind: [],
    };
  }

  private async restoreNotebook(id: string): Promise<RestoreResult> {
    const { workspaceId: ws, notebooks, kn, tombstones } = this.deps;
    const d = await notebooks.getDeleted(id);
    if (!d || d.workspace_id !== ws) throw alreadyGone();
    const out = await notebooks.restore(id, { grantWindowMs: GRANT_WINDOW_MS, now: this.now });
    if (!out) throw alreadyGone();
    const rec = d.record;
    const result = this.empty('notebook', id, d.title);
    result.restored.title = out.renamed_to ?? d.title;
    result.renamed_to = out.renamed_to;
    result.brought_back.threads = out.threads.back;
    result.brought_back.notes = out.notes;
    result.brought_back.links = out.links.back;
    const left = (code: LeftBehindCode, text: string) => result.left_behind.push({ code, text });
    if (out.legacy) left('legacy', LEGACY_NOTEBOOK);
    if (out.grants.left)
      left(
        'grants',
        `${plural(out.grants.left, 'permission was', 'permissions were')} not brought back. Agents will ask again.`,
      );
    if (out.threads.elsewhere)
      left(
        'threads_elsewhere',
        `${plural(out.threads.elsewhere, 'thread had', 'threads had')} been moved to another notebook and stay there.`,
      );
    if (out.threads.gone)
      left(
        'threads_gone',
        `${plural(out.threads.gone, 'thread had', 'threads had')} already been removed for good.`,
      );
    if (out.threads.private)
      left(
        'threads_private',
        `${plural(out.threads.private, 'Claude Code thread stays', 'Claude Code threads stay')} out of a private notebook.`,
      );
    if (out.links.missing)
      left(
        'links_missing',
        `${plural(out.links.missing, 'link pointed', 'links pointed')} at something that is gone.`,
      );

    // What lives elsewhere. None of it is allowed to fail the restore.
    if (rec) {
      try {
        const f = await this.deps.claudeCode?.restoreNotebook(id, rec.folders);
        if (f?.taken) left('folder_taken', 'Its Claude Code folder is used by another notebook now.');
      } catch (err) {
        log.warn({ err: err instanceof Error ? err.message : String(err) }, 'folders were not restored');
      }
      try {
        result.brought_back.flows = (await this.deps.flowStore?.reattach(id, rec.flows)) ?? 0;
      } catch (err) {
        log.warn({ err: err instanceof Error ? err.message : String(err) }, 'flows were not restored');
      }
    }
    try {
      await this.deps.automations?.resumeFor(`notebook:${id}`);
    } catch (err) {
      log.warn({ err: err instanceof Error ? err.message : String(err) }, 'automations were not resumed');
    }
    let waiting = 0;
    let unlinked = 0;
    for (const s of rec?.sources ?? []) {
      try {
        if (s.fate === 'deleted') {
          await kn.post<RestoreSourceResult>(`/sources/${enc(s.id)}/restore`, {
            workspace_id: ws,
            notebook_ids: [id],
          });
          await tombstones.forget(ws, [s.id]);
        } else {
          await kn.put(`/notebooks/${enc(id)}/sources/${enc(s.id)}`, { context_level: s.context_level });
        }
        result.brought_back.sources++;
      } catch (err) {
        if (s.fate === 'deleted') waiting++;
        else unlinked++;
        log.warn(
          { err: err instanceof Error ? err.message : String(err), fate: s.fate },
          'a source was not restored',
        );
      }
    }
    if (waiting)
      left(
        'sources_waiting',
        `${plural(waiting, 'source could', 'sources could')} not be brought back yet. ${waiting === 1 ? 'It stays' : 'They stay'} in Recently deleted.`,
      );
    if (unlinked)
      left(
        'sources_gone',
        `${plural(unlinked, 'source could', 'sources could')} not be added back to the notebook. Add ${unlinked === 1 ? 'it' : 'them'} from its Sources panel.`,
      );
    return result;
  }

  private async restoreNote(id: string): Promise<RestoreResult> {
    const n = await this.deps.notebooks.restoreNote(id);
    if (!n) throw alreadyGone();
    return this.empty('note', id, n.title);
  }

  private async restoreThread(id: string): Promise<RestoreResult> {
    const { workspaceId, threads, runs } = this.deps;
    const [state] = await threads.statesOf(workspaceId, [id]);
    if (!state?.deleted_at) throw alreadyGone();
    const r = await bulkThreads({ repo: threads, runs, workspaceId }, { action: 'restore', ids: [id] });
    if (!r.done.length) throw alreadyGone();
    return this.empty('thread', id, state.title);
  }

  private async restoreSource(id: string): Promise<RestoreResult> {
    const { workspaceId: ws, notebooks, kn, tombstones } = this.deps;
    const all = await this.deletedSources();
    if (all === null) throw needsKnowledge();
    const s = all.find((x) => x.id === id);
    if (!s) throw alreadyGone();
    const live: string[] = [];
    for (const l of s.links) if (await notebooks.get(l.notebook_id)) live.push(l.notebook_id);
    let r: RestoreSourceResult;
    try {
      r = await kn.post<RestoreSourceResult>(`/sources/${enc(id)}/restore`, {
        workspace_id: ws,
        notebook_ids: live,
      });
    } catch (err) {
      if (err instanceof AncileError && err.status === 404) throw alreadyGone();
      throw err;
    }
    await tombstones.forget(ws, [id]);
    const result = this.empty('source', id, s.title);
    result.brought_back.sources = 1;
    if (!r.linked.length && s.links.length)
      result.left_behind.push({
        code: 'links_missing',
        text: 'Its notebook is not there any more, so it is in your sources without a notebook.',
      });
    return result;
  }

  /* ---- Removing for good ------------------------------------------------------------ */

  /** Remove one item for good. A thread that is answering is kept and counted. */
  async deleteNow(kind: TrashKind, id: string): Promise<RemovedForGood> {
    const r = await this.purgeOne(kind, id, true);
    await this.announcePurged(kind, r.purged);
    return r;
  }

  /** Remove one unit to make room under a storage limit. Nothing is thrown for an item that is gone already. */
  async removeUnit(u: TrashUnit): Promise<RemovedForGood> {
    const r = await this.purgeOne(u.kind, u.id, false);
    await this.announcePurged(u.kind, r.purged);
    return r;
  }

  /** Remove everything of these kinds (all when none given). */
  async emptyKinds(kinds?: TrashKind[]): Promise<RemovedForGood> {
    const want = new Set<TrashKind>(kinds ?? ['notebook', 'note', 'source', 'thread']);
    const list = await this.list();
    if (list.unavailable.includes('sources') && (want.has('source') || want.has('notebook')))
      throw needsKnowledge();
    const total: RemovedForGood = { purged: 0, kept: 0 };
    const byKind: Partial<Record<TrashKind, number>> = {};
    for (const e of list.items) {
      if (!want.has(e.kind)) continue;
      const r = await this.purgeOne(e.kind, e.id, false);
      total.purged += r.purged;
      total.kept += r.kept;
      byKind[e.kind] = (byKind[e.kind] ?? 0) + r.purged;
    }
    for (const [k, n] of Object.entries(byKind)) await this.announcePurged(k as TrashKind, n);
    return total;
  }

  private async announcePurged(kind: TrashKind, count: number) {
    if (count > 0) await this.deps.bus?.publish({ type: 'trash.purged', kind, count }).catch(() => undefined);
  }

  private async removed(e: ProRemoval) {
    try {
      await this.deps.pro?.removed?.(e);
    } catch (err) {
      log.warn(
        { err: err instanceof Error ? err.message : String(err), kind: e.kind },
        'removal notice failed',
      );
    }
  }

  /** `explicit`: a person asked for this one, so a missing item is an error rather than nothing. */
  private async purgeOne(kind: TrashKind, id: string, explicit: boolean): Promise<RemovedForGood> {
    switch (kind) {
      case 'thread':
        return this.purgeThreads([id], explicit);
      case 'note': {
        const n = await this.deps.notebooks.purgeNotes([id]);
        if (n === 0 && explicit) throw alreadyGone();
        if (n) await this.removed({ kind: 'note', id });
        return { purged: n, kept: 0 };
      }
      case 'source': {
        const gone = await this.purgeSources([id]);
        if (!gone.length && explicit) throw alreadyGone();
        return { purged: gone.length, kept: 0 };
      }
      case 'notebook':
        return this.purgeNotebook(id, explicit);
    }
  }

  private async purgeThreads(ids: string[], explicit: boolean): Promise<RemovedForGood> {
    const { threads, runs } = this.deps;
    const free: string[] = [];
    for (const id of ids) if ((await runs.activeForThread(id)).length === 0) free.push(id);
    const gone = await threads.purge(free);
    if (explicit && ids.length === 1 && !gone.length && free.length) throw alreadyGone();
    for (const id of gone) {
      await this.deps.afterThreadPurge?.(id).catch(() => undefined);
      await this.removed({ kind: 'thread', id });
    }
    if (gone.length) log.info({ purged: gone.length }, 'threads purged from Recently deleted');
    return { purged: gone.length, kept: ids.length - gone.length };
  }

  /** Knowledge removes the rows, embeddings and files; the tombstone stays so citations keep the title. */
  private async purgeSources(ids: string[]): Promise<string[]> {
    if (!ids.length) return [];
    const { kn, workspaceId } = this.deps;
    let res: PurgeSourcesResult;
    try {
      res = await kn.post<PurgeSourcesResult>('/sources/purge', { workspace_id: workspaceId, ids });
    } catch (err) {
      throw needsKnowledge(err);
    }
    for (const id of res.purged) await this.removed({ kind: 'source', id });
    if (res.folders_left) log.warn({ folders: res.folders_left }, 'source folders could not be removed yet');
    return res.purged;
  }

  private async purgeNotebook(id: string, explicit: boolean): Promise<RemovedForGood> {
    const { workspaceId: ws, notebooks, threads, runs } = this.deps;
    const d = await notebooks.getDeleted(id);
    if (!d || d.workspace_id !== ws) {
      if (explicit) throw alreadyGone();
      return { purged: 0, kept: 0 };
    }
    const grouped = [...(await threads.groupedTrash(ws)).entries()]
      .filter(([, nb]) => nb === id)
      .map(([t]) => t);
    for (const t of grouped) if ((await runs.activeForThread(t)).length) return { purged: 0, kept: 1 };
    // Its sources first: if Knowledge cannot be reached nothing has changed and the notebook waits.
    const sources = d.record?.sources.filter((s) => s.fate === 'deleted').map((s) => s.id) ?? [];
    if (sources.length) await this.purgeSources(sources);
    const t = await this.purgeThreads(grouped, false);
    if (t.kept) return { purged: 0, kept: 1 };
    if (!(await notebooks.purge(id))) return { purged: 0, kept: 0 };
    await this.removed({ kind: 'notebook', id });
    log.info({ notebook_id: id, threads: grouped.length, sources: sources.length }, 'notebook purged');
    return { purged: 1, kept: 0 };
  }

  /* ---- The daily pass --------------------------------------------------------------- */

  private async expired(
    kind: TrashKind,
    deletedAt: string,
    e: ProTrashEvent,
    since: string,
  ): Promise<boolean> {
    // Kept forever (History): the daily pass leaves it, whatever its age. If the keeps cannot be read
    // we do not know, and a purge cannot be undone: leave it for the next pass and say which one.
    try {
      if (await this.deps.isKept?.(kind, e.id)) return false;
    } catch (err) {
      log.warn(
        { err: err instanceof Error ? err.message : String(err), kind, id: e.id },
        'could not read the keep list, so this item is left out of the daily purge',
      );
      return false;
    }
    const at = Date.parse(await this.purgeAt(kind, deletedAt, e, since));
    return this.now().getTime() >= at;
  }

  /**
   * Remove what is past its time. Null when a run is active: the pass waits for the next one.
   * Each kind has its own try/catch, so one failing never stops the others.
   */
  async sweep(): Promise<SweepResult | null> {
    if (await anyRunActive(this.deps.runs)) return null;
    const { workspaceId: ws, notebooks, threads } = this.deps;
    const since = await this.since();
    const out: SweepResult = { purged: { notebook: 0, note: 0, source: 0, thread: 0 }, failed: [] };
    const guard = async (kind: TrashKind, fn: () => Promise<number>) => {
      try {
        out.purged[kind] = await fn();
      } catch (err) {
        out.failed.push(kind);
        log.warn(
          { err: err instanceof Error ? err.message : String(err), kind },
          'recently deleted pass failed for a kind',
        );
      }
    };
    await guard('notebook', async () => {
      let n = 0;
      for (const d of await notebooks.listDeleted(ws)) {
        if (
          !(await this.expired(
            'notebook',
            d.deleted_at,
            { kind: 'notebook', id: d.id, notebookId: d.id },
            since,
          ))
        )
          continue;
        try {
          n += (await this.purgeNotebook(d.id, false)).purged;
        } catch (err) {
          // Knowledge down: this notebook waits for the next pass; the rest go on.
          log.warn(
            { err: err instanceof Error ? err.message : String(err) },
            'a notebook waits for the next pass',
          );
        }
      }
      return n;
    });
    await guard('note', async () => {
      const ids: string[] = [];
      for (const n of await notebooks.deletedNotes(ws))
        if (
          await this.expired(
            'note',
            n.deleted_at,
            { kind: 'note', id: n.id, notebookId: n.notebook_id },
            since,
          )
        )
          ids.push(n.id);
      const n = await notebooks.purgeNotes(ids);
      for (const id of ids.slice(0, n)) await this.removed({ kind: 'note', id });
      return n;
    });
    await guard('source', async () => {
      const all = await this.deletedSources();
      if (!all) throw needsKnowledge();
      const ids: string[] = [];
      const inNotebook = new Set(
        (await notebooks.listDeleted(ws)).flatMap(
          (d) => d.record?.sources.filter((s) => s.fate === 'deleted').map((s) => s.id) ?? [],
        ),
      );
      for (const s of all) {
        if (inNotebook.has(s.id)) continue;
        if (
          await this.expired(
            'source',
            s.deleted_at,
            { kind: 'source', id: s.id, notebookId: s.links[0]?.notebook_id ?? null },
            since,
          )
        )
          ids.push(s.id);
      }
      let n = 0;
      for (let i = 0; i < ids.length; i += 100) n += (await this.purgeSources(ids.slice(i, i + 100))).length;
      return n;
    });
    await guard('thread', async () => {
      const grouped = await threads.groupedTrash(ws);
      const ids: string[] = [];
      for (const t of await threads.listTrash(ws)) {
        if (grouped.has(t.id)) continue;
        if (
          await this.expired(
            'thread',
            t.deleted_at,
            { kind: 'thread', id: t.id, notebookId: t.notebook_id },
            since,
          )
        )
          ids.push(t.id);
      }
      return (await this.purgeThreads(ids, false)).purged;
    });
    for (const k of Object.keys(out.purged) as TrashKind[]) await this.announcePurged(k, out.purged[k]);
    return out;
  }
}

export type { DeletedNotebook };
