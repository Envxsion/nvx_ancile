/**
 * ------------------------------------------------------------------
 *  Title    |  History adapters for the kinds that exist today
 *  Ref      |  HI1 section 6 · RL1-auth (trailers) · SR2 · ST1 §5.2
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Answer the shared questions for memory files (git),
 *           |  source versions, flow versions, settings changes,
 *           |  thread branches and Recently deleted.
 *  How      |  Each adapter takes a narrow port, never a service, so a
 *           |  test gives it a fake. Authorship is read from what the
 *           |  kind already records: memory commit trailers (RL1),
 *           |  a source version's origin, a settings change's author.
 *           |  A kind that records no author says "Before authorship
 *           |  was recorded".
 *  Note     |  Notes (NK1), lab checkpoints (WS3) and repository file
 *           |  history (RP1) have no adapter yet: the service answers
 *           |  an empty list that names the row it waits on.
 * ------------------------------------------------------------------
 */

import {
  authorOfPrincipal,
  type ChangeAuthor,
  type DiffHunk,
  type HistoryAuthor,
  type HistoryDiff,
  type MemoryCommit,
  type RecentlyDeletedList,
  type SettingChange,
  type Source,
  type SourceDiff,
  type SourceVersions,
  type TrashEntry,
  type TrashKind,
} from '@nvx/contracts';
import { notFound } from '../obs/errors';
import type { HistoryAdapter, RawVersion } from './types';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/* ---- Memory: git commits, authors from RL1's trailers ---------------------------------- */

export interface MemoryPort {
  history(path: string, limit: number): Promise<MemoryCommit[]>;
  log(limit: number): Promise<MemoryCommit[]>;
  file(path: string, version?: string): Promise<{ content: string; version: string }>;
  diff(a: string, b: string, path?: string): Promise<string>;
  save(
    path: string,
    req: { content: string; base_sha: string | null; message?: string },
  ): Promise<{ version: string }>;
  /** Undo one commit with a revert commit (the timeline of all memory has no single file to restore). */
  revert(sha: string): Promise<{ version: string }>;
  /** What a single commit changed, as a unified diff. */
  commitDiff(sha: string): Promise<string>;
  /** Bytes the memory repository uses on disk; null when it cannot be read. */
  bytes(): Promise<number | null>;
  count(): Promise<number | null>;
}

export function memoryAuthor(c: MemoryCommit): HistoryAuthor {
  const a = c.authorship;
  if (a) return authorOfPrincipal(a.author, { run: a.run, model: a.model });
  // Before authorship was recorded: a hand edit in the editor is the person's, an automatic one is Ancile's own.
  return c.automatic ? { kind: 'automatic', name: 'Ancile' } : { kind: 'unknown' };
}

export class MemoryHistory implements HistoryAdapter {
  readonly kind = 'memory' as const;
  constructor(private readonly port: MemoryPort) {}

  private async commits(objectId: string): Promise<MemoryCommit[]> {
    return objectId === '*' ? this.port.log(200) : this.port.history(objectId, 200);
  }

  async list(objectId: string) {
    const commits = await this.commits(objectId);
    const items: RawVersion[] = commits.map((c, i) => ({
      version_id: c.sha,
      at: c.at,
      author: memoryAuthor(c),
      summary: c.summary,
      // A git commit shares its objects with the rest: its own share is not told.
      size_bytes: null,
      current: i === 0 && objectId !== '*',
      restored: /^restored from/i.test(c.summary),
      restorable: true,
      restorable_reason: null,
      // Git history is the record of how memory came to be: single commits are not deleted.
      deletable: false,
    }));
    return { items };
  }

  async diff(objectId: string, versionId: string): Promise<HistoryDiff> {
    // The timeline of all memory: what this one commit changed.
    if (objectId === '*') {
      const patch = await this.port.commitDiff(versionId);
      return patch.trim()
        ? { form: 'patch', patch, note: null, missing: false }
        : { form: 'none', note: 'This change has no text to show.', missing: false };
    }
    const now = (await this.port.history(objectId, 1))[0];
    if (!now) return { form: 'none', note: 'The file is not there now.', missing: false };
    const patch = await this.port.diff(versionId, now.sha, objectId);
    return patch.trim()
      ? { form: 'patch', patch, note: null, missing: false }
      : { form: 'none', note: 'Same as now.', missing: false };
  }

  async restore(objectId: string, versionId: string, opts: { against?: string | undefined }) {
    if (objectId === '*') {
      const r = await this.port.revert(versionId);
      return {
        outcome: 'restored' as const,
        version_id: r.version,
        message: 'That change is undone, as a new change.',
      };
    }
    const current = (await this.port.history(objectId, 1))[0];
    const old = await this.port.file(objectId, versionId);
    if (!current) throw notFound('That memory file');
    // Edited since the person looked: never a blind overwrite, open it as a merge (NB3).
    if (opts.against && opts.against !== current.sha) {
      const now = await this.port.file(objectId);
      return {
        outcome: 'merge' as const,
        current: now.content,
        restored: old.content,
        message: 'This file changed after you opened it. Both versions are shown so you can merge them.',
      };
    }
    const r = await this.port.save(objectId, {
      content: old.content,
      base_sha: current.sha,
      message: `Restored from ${versionId.slice(0, 7)}`,
    });
    return { outcome: 'restored' as const, version_id: r.version, message: 'Restored as a new version.' };
  }

  async size() {
    const [bytes, count] = await Promise.all([
      this.port.bytes().catch(() => null),
      this.port.count().catch(() => null),
    ]);
    return { bytes, count };
  }
}

/* ---- Sources: Knowledge's version rows (SR2) ------------------------------------------------ */

export interface SourcePort {
  versions(id: string): Promise<SourceVersions>;
  diff(id: string, from: number, to: number): Promise<SourceDiff>;
  use(
    id: string,
    version: number,
  ): Promise<{ unchanged: boolean; message: string | null; source: Pick<Source, 'id'> }>;
  /** `source_id@version` of every version an answer cites. */
  cited(): Promise<Set<string>>;
  /** What earlier versions use in all. */
  usage(): Promise<{ bytes: number | null; count: number | null }>;
}

const ORIGIN_WORDS: Record<string, string> = {
  upload: 'File added',
  replace: 'File replaced',
  refetch: 'Fetched again from the web',
  restore: 'Restored',
  paste: 'Text pasted',
};

export class SourceHistory implements HistoryAdapter {
  readonly kind = 'source' as const;
  constructor(private readonly port: SourcePort) {}

  async list(id: string) {
    const [v, cited] = await Promise.all([
      this.port.versions(id),
      this.port.cited().catch(() => new Set<string>()),
    ]);
    const items: RawVersion[] = v.items.map((x) => {
      const words =
        x.origin === 'restore' && x.restored_from
          ? `Restored from version ${x.restored_from}, now version ${x.version}`
          : `${ORIGIN_WORDS[x.origin] ?? 'Changed'}, version ${x.version}`;
      const delta =
        x.added_words !== null && x.removed_words !== null && (x.added_words || x.removed_words)
          ? `. ${plural(x.added_words, 'word', 'words')} added, ${x.removed_words} removed`
          : '';
      return {
        version_id: String(x.version),
        at: x.extracted_at,
        // A refetch is Ancile's own; the rest are the person's actions on a source.
        author: x.origin === 'refetch' ? { kind: 'automatic', name: 'Fetched again' } : { kind: 'you' },
        summary: `${words}${delta}`,
        size_bytes: x.purged ? 0 : (x.bytes ?? 0) + (x.body_bytes ?? 0),
        current: x.current,
        cited: cited.has(`${id}@${x.version}`),
        restored: x.origin === 'restore',
        missing: false,
        restorable: !x.purged && !x.current && !x.pending,
        restorable_reason: x.purged
          ? 'Its text and original were removed to save space. Add the file again to bring it back.'
          : x.current
            ? 'This is the version in use now.'
            : x.pending
              ? 'This version is still being read.'
              : null,
        // The tidy-up removes earlier versions by budget; one version is not removed on its own.
        deletable: false,
      };
    });
    return { items };
  }

  async diff(id: string, versionId: string): Promise<HistoryDiff> {
    const versions = (await this.port.versions(id)).items;
    const now = versions.find((x) => x.current);
    if (!now) return { form: 'none', note: 'The source has no current version.', missing: false };
    const d = await this.port.diff(id, Number(versionId), now.version);
    if (d.mode === 'none')
      return { form: 'none', note: d.note ?? 'Too long to compare here.', missing: false };
    const hunks: DiffHunk[] = d.hunks;
    const words = hunks.flatMap((h) => (h.kind === 'same' ? [] : h.ops));
    return words.length
      ? { form: 'words', words, note: d.truncated ? 'More changes than shown.' : null, missing: false }
      : { form: 'none', note: 'Same as now.', missing: false };
  }

  async restore(id: string, versionId: string) {
    const r = await this.port.use(id, Number(versionId));
    const after = (await this.port.versions(id)).items.find((x) => x.current);
    return {
      outcome: 'restored' as const,
      version_id: String(after?.version ?? versionId),
      message: r.unchanged ? (r.message ?? 'No changes found.') : 'Restored as a new version.',
    };
  }

  size() {
    return this.port.usage();
  }
}

/* ---- Flows: saved versions ------------------------------------------------------------------ */

export interface FlowPort {
  versions(id: string): Promise<{ version: number; at: string; message: string | null; nodes: number }[]>;
  /** The nodes of a version, or of the flow now (version omitted). */
  nodes(id: string, version?: number): Promise<{ id: string; label: string }[] | null>;
  restore(id: string, version: number): Promise<{ version: number }>;
  bytes(): Promise<{ bytes: number | null; count: number | null }>;
}

export class FlowHistory implements HistoryAdapter {
  readonly kind = 'flow' as const;
  constructor(private readonly port: FlowPort) {}

  async list(id: string) {
    const v = await this.port.versions(id);
    const items: RawVersion[] = v.map((x, i) => ({
      version_id: String(x.version),
      at: x.at,
      // A flow version does not record who saved it yet.
      author: { kind: 'unknown' },
      summary: `${x.message ?? 'Saved'}, ${plural(x.nodes, 'step', 'steps')}`,
      size_bytes: null,
      current: i === 0,
      restored: /^restored version/i.test(x.message ?? ''),
      deletable: false,
    }));
    return { items };
  }

  async diff(id: string, versionId: string): Promise<HistoryDiff> {
    const [old, now] = await Promise.all([this.port.nodes(id, Number(versionId)), this.port.nodes(id)]);
    if (!old || !now) return { form: 'none', note: null, missing: true };
    const oldIds = new Map(old.map((n) => [n.id, n.label]));
    const nowIds = new Map(now.map((n) => [n.id, n.label]));
    const rows: { label: string; from: string | null; to: string | null }[] = [];
    for (const [nid, label] of oldIds) {
      if (!nowIds.has(nid)) rows.push({ label: 'Step', from: label, to: null });
      else if (nowIds.get(nid) !== label)
        rows.push({ label: 'Step renamed', from: label, to: nowIds.get(nid) ?? null });
    }
    for (const [nid, label] of nowIds)
      if (!oldIds.has(nid)) rows.push({ label: 'Step', from: null, to: label });
    return rows.length
      ? { form: 'structural', rows, note: null, missing: false }
      : { form: 'none', note: 'Same steps as now.', missing: false };
  }

  async restore(id: string, versionId: string, opts: { against?: string | undefined }) {
    const current = (await this.port.versions(id))[0];
    if (opts.against && current && String(current.version) !== opts.against)
      return {
        outcome: 'merge' as const,
        current: `Version ${current.version}`,
        restored: `Version ${versionId}`,
        message: 'This flow was saved again after you opened it. Compare the two before restoring.',
      };
    const r = await this.port.restore(id, Number(versionId));
    return {
      outcome: 'restored' as const,
      version_id: String(r.version),
      message: 'Restored as a new version.',
    };
  }

  size() {
    return this.port.bytes();
  }
}

/* ---- Settings: the changes log (ST1 §5.2) ------------------------------------------------------ */

export interface SettingsPort {
  changes(q: { limit: number }): Promise<{ changes: SettingChange[] }>;
  /** Undo one change: the setting returns to the value before it, recorded as a new change. */
  undo(id: string, ctx: unknown): Promise<{ change: { id: string } }>;
  bytes(): Promise<number | null>;
}

const AUTHOR_KIND: Record<ChangeAuthor['kind'], HistoryAuthor['kind']> = {
  you: 'you',
  agent: 'agent',
  extension: 'extension',
  automatic: 'automatic',
  device: 'device',
};

export const settingsAuthor = (a: ChangeAuthor): HistoryAuthor => ({
  kind: AUTHOR_KIND[a.kind],
  ...(a.name && { name: a.name }),
  ...(a.run && { run: a.run }),
});

const show = (v: unknown): string | null =>
  v === undefined ? null : typeof v === 'string' ? v : JSON.stringify(v);

export class SettingsHistory implements HistoryAdapter {
  readonly kind = 'settings' as const;
  constructor(private readonly port: SettingsPort) {}

  private async all(objectId: string): Promise<SettingChange[]> {
    const { changes } = await this.port.changes({ limit: 200 });
    return objectId === '*' ? changes : changes.filter((c) => c.scope === objectId || c.setting === objectId);
  }

  async list(objectId: string) {
    const changes = await this.all(objectId);
    const items: RawVersion[] = changes.map((c) => ({
      version_id: c.id,
      at: c.at,
      author: settingsAuthor(c.author),
      summary: c.undoes ? `Undid a change to ${c.setting}` : `Changed ${c.setting}`,
      size_bytes: null,
      current:
        !c.undone_by &&
        !c.undoes &&
        changes.find((x) => x.setting === c.setting && x.scope === c.scope)?.id === c.id,
      restored: !!c.undoes,
      restorable: !c.undone_by && !c.undoes,
      restorable_reason: c.undone_by
        ? 'This change was already undone.'
        : c.undoes
          ? 'This change is an undo. Undo the one before it instead.'
          : null,
      deletable: false,
    }));
    return { items };
  }

  async diff(objectId: string, versionId: string): Promise<HistoryDiff> {
    const c = (await this.all(objectId)).find((x) => x.id === versionId);
    if (!c) return { form: 'none', note: null, missing: true };
    if (c.redacted)
      return {
        form: 'none',
        note: 'The value is content, so it is kept on this computer and not shown.',
        missing: false,
      };
    return {
      form: 'structural',
      rows: [{ label: c.setting, from: show(c.from), to: show(c.to) }],
      note: null,
      missing: false,
    };
  }

  async restore(_objectId: string, versionId: string, opts: { ctx?: unknown }) {
    const r = await this.port.undo(versionId, opts.ctx);
    return {
      outcome: 'restored' as const,
      version_id: r.change.id,
      message: 'The setting is back as it was. This is a new change, so it can be undone.',
    };
  }

  async size() {
    return { bytes: await this.port.bytes().catch(() => null), count: null };
  }
}

/* ---- Thread branches (NB2-branches) --------------------------------------------------------- */

export interface BranchRow {
  id: string;
  name: string;
  created_by: 'user' | 'suggestion';
  created_at: string;
  archived_at: string | null;
}

export interface ThreadPort {
  branches(threadId: string): Promise<BranchRow[]>;
  unarchive(branchId: string): Promise<void>;
  count(): Promise<number | null>;
}

export class ThreadHistory implements HistoryAdapter {
  readonly kind = 'thread' as const;
  constructor(private readonly port: ThreadPort) {}

  async list(threadId: string) {
    const rows = await this.port.branches(threadId);
    const items: RawVersion[] = rows
      .map((b) => ({
        version_id: b.id,
        at: b.created_at,
        author: (b.created_by === 'suggestion'
          ? { kind: 'automatic', name: 'Branch suggestion' }
          : { kind: 'you' }) as HistoryAuthor,
        summary: b.archived_at ? `Branch “${b.name}”, archived` : `Branch “${b.name}”`,
        size_bytes: null,
        current: !b.archived_at,
        restorable: !!b.archived_at,
        restorable_reason: b.archived_at ? null : 'This branch is already in use.',
        deletable: false,
      }))
      .sort((a, b) => b.at.localeCompare(a.at));
    return { items };
  }

  async diff(): Promise<HistoryDiff> {
    // TODO(phase-5): NB2-branches' compare view draws this; until then the branch tree does it.
    return { form: 'none', note: 'Compare branches in the branch tree.', missing: false };
  }

  async restore(threadId: string, versionId: string) {
    const b = (await this.port.branches(threadId)).find((x) => x.id === versionId);
    if (!b) throw notFound('That branch');
    await this.port.unarchive(versionId);
    return {
      outcome: 'restored' as const,
      version_id: versionId,
      message: 'The branch is back in the tree.',
    };
  }

  async size() {
    return { bytes: null, count: await this.port.count().catch(() => null) };
  }
}

/* ---- Recently deleted ----------------------------------------------------------------------- */

export interface DeletedPort {
  list(): Promise<RecentlyDeletedList>;
  restore(kind: TrashKind, id: string): Promise<unknown>;
  deleteNow(kind: TrashKind, id: string): Promise<unknown>;
  units(): Promise<{ bytes: number }[]>;
}

const entryOf = (t: TrashEntry): RawVersion => ({
  version_id: `${t.kind}:${t.id}`,
  at: t.deleted_at,
  author: { kind: 'you' },
  summary: `Deleted by you: ${t.title}`,
  size_bytes: t.bytes,
  current: false,
  restorable: true,
  deletable: true,
});

export class DeletedHistory implements HistoryAdapter {
  readonly kind = 'deleted' as const;
  constructor(private readonly port: DeletedPort) {}

  private async items(objectId: string): Promise<TrashEntry[]> {
    const all = (await this.port.list()).items;
    return objectId === 'all' || objectId === '*' ? all : all.filter((i) => i.kind === objectId);
  }

  async list(objectId: string) {
    const list = await this.port.list();
    const keep =
      objectId === 'all' || objectId === '*' ? list.items : list.items.filter((i) => i.kind === objectId);
    return { items: keep.map(entryOf), unavailable: list.unavailable.length > 0 };
  }

  /** The "Deleted by you" entry at the end of one object's own spine, if it is in Recently deleted. */
  async entryFor(kind: TrashKind, id: string): Promise<RawVersion | null> {
    const t = (await this.items('all')).find((i) => i.kind === kind && i.id === id);
    return t ? { ...entryOf(t), version_id: 'deleted', summary: 'Deleted by you' } : null;
  }

  async diff(): Promise<HistoryDiff> {
    return { form: 'none', note: 'It was deleted. Restore brings it back with its history.', missing: false };
  }

  private split(versionId: string): [TrashKind, string] {
    const i = versionId.indexOf(':');
    return [versionId.slice(0, i) as TrashKind, versionId.slice(i + 1)];
  }

  async restore(_o: string, versionId: string) {
    const [kind, id] = this.split(versionId);
    await this.port.restore(kind, id);
    return { outcome: 'restored' as const, version_id: versionId, message: 'Brought back with its history.' };
  }

  async remove(_o: string, versionId: string) {
    const [kind, id] = this.split(versionId);
    const t = (await this.items('all')).find((i) => i.kind === kind && i.id === id);
    await this.port.deleteNow(kind, id);
    return { freed_bytes: t?.bytes ?? 0 };
  }

  async size() {
    const units = await this.port.units();
    return { bytes: units.reduce((n, u) => n + u.bytes, 0), count: units.length };
  }
}
