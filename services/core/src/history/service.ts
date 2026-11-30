/**
 * ------------------------------------------------------------------
 *  Title    |  The history service
 *  Ref      |  HI1 sections 2, 3 and 5 · docs/history.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  One place that answers "what are this object's earlier
 *           |  versions, who made them, and what can I do with them",
 *           |  whatever the kind keeps underneath.
 *  How      |  Asks the kind's adapter, then adds what is common: the
 *           |  Kept and lost marks, the reasons Delete is refused
 *           |  (cited, kept, current, or the kind keeps its history),
 *           |  a deep link, and a "Deleted by you" entry at the end of
 *           |  an object's spine when it sits in Recently deleted.
 *           |  Restore checks first: a newer change turns it into a
 *           |  merge, the lab holding a file makes it wait, and a full
 *           |  disk stops it (history stops growing, nothing is
 *           |  deleted). Kept versions and versions found lost are
 *           |  remembered in settings, as ids only.
 *  Note     |  A kind whose row is not built (note, checkpoint,
 *           |  repository file) answers an empty list that says which
 *           |  row it waits on.
 * ------------------------------------------------------------------
 */

import {
  AncileError,
  HISTORY_KIND_INFO,
  type HistoryAction,
  type HistoryDeleteResult,
  type HistoryDiff,
  type HistoryEntry,
  type HistoryKeepResult,
  type HistoryKind,
  type HistoryList,
  type HistoryMark,
  type HistoryRepairResult,
  type HistoryRestoreResult,
  historyLink,
} from '@nvx/contracts';
import type { EventBus } from '../events/bus';
import { notFound } from '../obs/errors';
import { SETTING, type SettingsStore } from '../settings';
import type { HistoryAdapter, RawVersion } from './types';

const keyOf = (kind: HistoryKind, objectId: string, versionId: string) => `${kind}|${objectId}|${versionId}`;

/** Kept and lost versions: small sets of ids in settings. */
export class HistoryMarks {
  constructor(private readonly settings: Pick<SettingsStore, 'get' | 'set'>) {}

  private async read(key: string): Promise<Set<string>> {
    const v = await this.settings.get<unknown>(key);
    return new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
  }

  keeps = () => this.read(SETTING.historyKeeps);
  lost = () => this.read(SETTING.historyLost);

  private async toggle(key: string, id: string, on: boolean) {
    const s = await this.read(key);
    if (on) s.add(id);
    else s.delete(id);
    await this.settings.set(key, s.size ? [...s] : null);
  }

  keep = (k: HistoryKind, o: string, v: string, on: boolean) =>
    this.toggle(SETTING.historyKeeps, keyOf(k, o, v), on);
  markLost = (k: HistoryKind, o: string, v: string) => this.toggle(SETTING.historyLost, keyOf(k, o, v), true);
  /** Forget everything about an object's versions (its history was purged with it). */
  async forget(kind: HistoryKind, objectId: string) {
    for (const key of [SETTING.historyKeeps, SETTING.historyLost]) {
      const s = await this.read(key);
      const next = [...s].filter((x) => !x.startsWith(`${kind}|${objectId}|`));
      if (next.length !== s.size) await this.settings.set(key, next.length ? next : null);
    }
  }
}

export interface HistoryServiceDeps {
  adapters: HistoryAdapter[];
  marks: HistoryMarks;
  /** Looks up an object in Recently deleted, for the last entry of its spine. */
  deletedEntry?: (kind: HistoryKind, objectId: string) => Promise<RawVersion | null>;
  /** Restoring from Recently deleted, for that last entry. */
  restoreDeleted?: (kind: HistoryKind, objectId: string) => Promise<void>;
  bus?: Pick<EventBus, 'publish'>;
  /** True when the disk itself is out of room. */
  diskFull?: () => Promise<boolean>;
  now?: () => Date;
}

export const DELETED_VERSION = 'deleted';

const err = (code: string, title: string, hint: string, status = 409) =>
  new AncileError({ code, title, hint, status, errorClass: 'permanent' });

export class HistoryService {
  private readonly by = new Map<HistoryKind, HistoryAdapter>();

  constructor(private readonly deps: HistoryServiceDeps) {
    for (const a of deps.adapters) this.by.set(a.kind, a);
  }

  adapters(): HistoryAdapter[] {
    return [...this.by.values()];
  }

  private adapter(kind: HistoryKind): HistoryAdapter | null {
    return this.by.get(kind) ?? null;
  }

  private decorate(
    kind: HistoryKind,
    objectId: string,
    v: RawVersion,
    keeps: Set<string>,
    lost: Set<string>,
    adapter: HistoryAdapter | null,
    deletedMark = false,
  ): HistoryEntry {
    const k = keyOf(kind, objectId, v.version_id);
    const kept = keeps.has(k);
    const isLost = lost.has(k);
    const marks: HistoryMark[] = [];
    if (v.current) marks.push('current');
    if (v.cited) marks.push('cited');
    if (kept) marks.push('kept');
    if (v.restored) marks.push('restored');
    if (isLost) marks.push('lost');
    const deletable = !deletedMark && !!adapter?.remove && v.deletable !== false;
    const refused = deletedMark
      ? 'Use Delete now in Recently deleted.'
      : this.deleteRefusal(deletable, !!v.current, !!v.cited, kept, kind);
    const actions: HistoryAction[] = ['copy'];
    if (v.restorable !== false && !isLost) actions.unshift('restore');
    if (!v.current) actions.push('compare');
    if (v.branch) actions.push('branch');
    actions.push('keep');
    if (deletable) actions.push('delete');
    return {
      kind,
      object_id: objectId,
      version_id: v.version_id,
      at: v.at,
      author: v.author,
      summary: v.summary,
      size_bytes: v.size_bytes,
      marks,
      content: v.missing || isLost ? 'missing' : 'ok',
      restorable: v.restorable !== false && !v.missing && !isLost,
      restorable_reason:
        v.restorable === false
          ? (v.restorable_reason ?? 'This version cannot be restored.')
          : v.missing || isLost
            ? "This version's content is missing."
            : null,
      delete_refused: refused,
      actions,
      link: historyLink(kind, objectId, v.version_id),
    };
  }

  /** Why Delete this version is refused, or null when it may go. Cited and kept versions are never deleted. */
  private deleteRefusal(
    deletable: boolean,
    current: boolean,
    cited: boolean,
    kept: boolean,
    kind: HistoryKind,
  ): string | null {
    if (cited) return 'An answer cites this version, so it stays until those answers are deleted.';
    if (kept) return 'You chose to keep this one forever. Turn that off first.';
    if (current) return 'This is the version in use now.';
    if (!deletable)
      return kind === 'deleted'
        ? 'Use Delete now in Recently deleted.'
        : 'This kind keeps its whole history and does not delete single versions.';
    return null;
  }

  async list(kind: HistoryKind, objectId: string): Promise<HistoryList> {
    const info = HISTORY_KIND_INFO[kind];
    const adapter = this.adapter(kind);
    if (!adapter)
      return {
        kind,
        object_id: objectId,
        items: [],
        planned: info.planned ?? 'unavailable',
        unavailable: false,
      };
    const [raw, keeps, lost] = await Promise.all([
      adapter.list(objectId),
      this.deps.marks.keeps(),
      this.deps.marks.lost(),
    ]);
    const items = raw.items.map((v) => this.decorate(kind, objectId, v, keeps, lost, adapter));
    // The end of the spine: an object in Recently deleted says so, and Restore finds it there.
    if (kind !== 'deleted' && this.deps.deletedEntry) {
      const d = await this.deps.deletedEntry(kind, objectId).catch(() => null);
      if (d) items.unshift(this.decorate(kind, objectId, d, keeps, lost, null, true));
    }
    return { kind, object_id: objectId, items, planned: null, unavailable: !!raw.unavailable };
  }

  private async find(kind: HistoryKind, objectId: string, versionId: string): Promise<HistoryEntry> {
    const l = await this.list(kind, objectId);
    const e = l.items.find((i) => i.version_id === versionId);
    if (!e) throw notFound('That version');
    return e;
  }

  async diff(kind: HistoryKind, objectId: string, versionId: string): Promise<HistoryDiff> {
    const adapter = this.adapter(kind);
    if (!adapter) throw notFound('That history');
    if (versionId === DELETED_VERSION)
      return {
        form: 'none',
        note: 'It was deleted. Restore brings it back with its history.',
        missing: false,
      };
    const e = await this.find(kind, objectId, versionId);
    if (e.content === 'missing') return { form: 'none', note: null, missing: true };
    if (e.marks.includes('current'))
      return { form: 'none', note: 'This is the version in use now.', missing: false };
    try {
      return await adapter.diff(objectId, versionId);
    } catch {
      // A version whose content cannot be read is shown as missing, never as a broken preview.
      return { form: 'none', note: null, missing: true };
    }
  }

  async restore(
    kind: HistoryKind,
    objectId: string,
    versionId: string,
    opts: { against?: string | undefined; ctx?: unknown } = {},
  ): Promise<HistoryRestoreResult> {
    const e = await this.find(kind, objectId, versionId);
    if (!e.restorable)
      throw err(
        'history.not_restorable',
        'This version cannot be restored',
        e.restorable_reason ?? 'Try another version.',
      );
    if (await this.deps.diskFull?.())
      throw err(
        'history.disk_full',
        'Your disk is nearly full',
        'History has stopped growing and nothing was deleted. Free some space, then restore again.',
        507,
      );
    if (versionId === DELETED_VERSION) {
      if (!this.deps.restoreDeleted) throw notFound('That version');
      await this.deps.restoreDeleted(kind, objectId);
      return {
        outcome: 'restored',
        entry: null,
        undo: null,
        merge: null,
        message: 'Brought back with its history.',
      };
    }
    const adapter = this.adapter(kind) as HistoryAdapter;
    // What is current now is what Undo goes back to: a restore is a new version, so the old one is still there.
    const previous = (await adapter.list(objectId)).items.find((v) => v.current)?.version_id ?? null;
    const r = await adapter.restore(objectId, versionId, { against: opts.against, ctx: opts.ctx });
    if (r.outcome === 'merge')
      return {
        outcome: 'merge',
        entry: null,
        undo: null,
        merge: { current: r.current, restored: r.restored },
        message: r.message,
      };
    if (r.outcome === 'waiting')
      return { outcome: 'waiting', entry: null, undo: null, merge: null, message: r.message };
    const after = (await adapter.list(objectId)).items.find((v) => v.version_id === r.version_id);
    await this.deps.bus
      ?.publish({ type: 'history.entry.added', kind, object_id: objectId, version_id: r.version_id })
      .catch(() => undefined);
    return {
      outcome: 'restored',
      entry: after
        ? this.decorate(
            kind,
            objectId,
            after,
            await this.deps.marks.keeps(),
            await this.deps.marks.lost(),
            adapter,
          )
        : null,
      undo: previous && previous !== r.version_id ? { version_id: previous } : null,
      merge: null,
      message: r.message,
    };
  }

  async keep(
    kind: HistoryKind,
    objectId: string,
    versionId: string,
    keep: boolean,
  ): Promise<HistoryKeepResult> {
    await this.find(kind, objectId, versionId);
    await this.deps.marks.keep(kind, objectId, versionId, keep);
    return { kept: keep };
  }

  async repair(kind: HistoryKind, objectId: string, versionId: string): Promise<HistoryRepairResult> {
    const e = await this.find(kind, objectId, versionId);
    const adapter = this.adapter(kind) as HistoryAdapter;
    if (e.content === 'ok' && !e.marks.includes('lost'))
      return { outcome: 'rederived', message: 'Nothing to repair. The content is there.' };
    if (adapter.repair) {
      try {
        const r = await adapter.repair(objectId, versionId);
        if (r.outcome !== 'lost') return r;
      } catch {
        // fall through: marked lost, the entry stays
      }
    }
    await this.deps.marks.markLost(kind, objectId, versionId);
    return {
      outcome: 'lost',
      message: 'The content could not be recovered. The entry stays, marked as lost.',
    };
  }

  async remove(kind: HistoryKind, objectId: string, versionId: string): Promise<HistoryDeleteResult> {
    const e = await this.find(kind, objectId, versionId);
    if (e.delete_refused)
      throw err('history.delete_refused', 'This version cannot be deleted', e.delete_refused);
    const adapter = this.adapter(kind) as HistoryAdapter;
    const r = await (adapter.remove as NonNullable<HistoryAdapter['remove']>)(objectId, versionId);
    await this.deps.marks.keep(kind, objectId, versionId, false);
    if (r.freed_bytes > 0)
      await this.deps.bus
        ?.publish({ type: 'history.purged', count: 1, bytes: r.freed_bytes })
        .catch(() => undefined);
    return { deleted: true, freed_bytes: r.freed_bytes };
  }
}
