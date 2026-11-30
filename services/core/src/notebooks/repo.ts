/**
 * ------------------------------------------------------------------
 *  Title    |  Notebooks and notes
 *  Ref      |  DESIGN.md §3.1 · ROADMAP.md Phase 3
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Core owns the notebook itself (name, colour, pin) and
 *           |  the notes kept in it; Knowledge owns its sources and
 *           |  links them by notebook id.
 *  How      |  NotebookRepo is the interface the routes use;
 *           |  PgNotebookRepo is real, MemoryNotebookRepo backs tests.
 *           |  Deletes are soft (deleted_at) and write down what they
 *           |  removed (core.notebook_trash), so Recently deleted can
 *           |  restore the notebook as it was, or purge it for good.
 * ------------------------------------------------------------------
 */

import { type Note, SourcesMode } from '@nvx/contracts';
import type { Sql } from 'postgres';
import { pgSafe } from '../db/json';
import type { LinkRecord, LinkStore } from '../links/store';
import { inheritInStore, inheritIntoThreads } from '../scopes/inherit';
import { parsePatch, type ScopeStore } from '../scopes/store';
import type { MemoryThreadRepo } from '../threads/repo';
import { baseRevisionRequired, staleRevision } from './note-edit';
import { purgeNotebook } from './purge-plan';
import {
  type DeletedNote,
  type DeletedNotebook,
  emptyRecord,
  type NotebookTrashRecord,
  patchTo,
  type RemoveExtra,
  type RestoreOptions,
  type RestoreOutcome,
  restoredTitle,
  samePatch,
  type TrashedThread,
} from './trash-record';

export interface NotebookRecord {
  id: string;
  workspace_id: string;
  title: string;
  slug: string;
  description: string | null;
  icon: string | null;
  color: string | null;
  pinned_at: string | null;
  archived_at: string | null;
  last_opened_at: string | null;
  created_at: string;
  updated_at: string;
  /** Grounded mode: every answer is fact-checked when it finishes (DESIGN.md §10.7). */
  grounded: boolean;
  /** Fact-checks here may look claims up on the web (FC4). */
  check_on_web: boolean;
  /** Mission-critical fact-checks (TR3). */
  critical: boolean;
  /** Verdicts shared with other notebooks (SI1). */
  share_checks: boolean;
  /** S1: how sources reach the model; null follows the model. */
  sources_mode: SourcesMode | null;
  /** S2: sources marked "Always include", oldest mark first. */
  always_include: AlwaysMark[];
}

/** A source marked "Always include", and when (the newest-marked are the first left out of the budget). */
export interface AlwaysMark {
  source_id: string;
  at: string;
}

export interface NotebookPatch {
  title?: string;
  description?: string | null;
  icon?: string | null;
  color?: string | null;
  pinned?: boolean;
  archived?: boolean;
  opened?: boolean;
  grounded?: boolean;
  check_on_web?: boolean;
  critical?: boolean;
  share_checks?: boolean;
  sources_mode?: SourcesMode | null;
}

export interface NoteRecord extends Note {
  deleted_at?: string | null;
}

export interface NotePatch {
  title?: string;
  content_md?: string;
  pinned?: boolean;
  /** The revision the words were written from. Required with `title` or `content_md`. */
  base_revision?: number;
}

export interface NotebookRepo {
  list(workspaceId: string): Promise<NotebookRecord[]>;
  get(id: string): Promise<NotebookRecord | undefined>;
  create(n: {
    id: string;
    workspace_id: string;
    title: string;
    description?: string | null;
    icon?: string | null;
    color?: string | null;
  }): Promise<NotebookRecord>;
  patch(id: string, p: NotebookPatch): Promise<NotebookRecord | undefined>;
  /**
   * S2: mark or unmark a source "Always include". Marking again keeps the first mark's time, so the
   * order the budget reads does not move. Undefined: the notebook is not there.
   */
  setAlways(id: string, sourceId: string, on: boolean): Promise<NotebookRecord | undefined>;
  /**
   * Delete the notebook and write down what that removed (core.notebook_trash). `extra` carries
   * what only the deleter knows. False: it was not there to delete.
   */
  remove(id: string, extra?: RemoveExtra): Promise<boolean>;
  /** Deleted notebooks (not merged-away ones), newest deletion first. */
  listDeleted(workspaceId: string): Promise<DeletedNotebook[]>;
  getDeleted(id: string): Promise<DeletedNotebook | undefined>;
  /**
   * Bring a deleted notebook back as one unit: the notebook, its scope row, its threads and their
   * limits, its notes, links, image hosts and (inside the undo window) grants. Undefined: it is
   * not in Recently deleted.
   */
  restore(id: string, opts: RestoreOptions): Promise<RestoreOutcome | undefined>;
  /** Remove a deleted notebook for good (NOTEBOOK_PURGE_PLAN). False: it was not deleted. */
  purge(id: string): Promise<boolean>;
  /** Notes deleted by hand from a notebook that still exists, newest first. */
  deletedNotes(workspaceId: string): Promise<DeletedNote[]>;
  restoreNote(id: string): Promise<NoteRecord | undefined>;
  /** Remove these hand-deleted notes for good. Returns how many went. */
  purgeNotes(ids: string[]): Promise<number>;
  notes(notebookId: string): Promise<NoteRecord[]>;
  noteCounts(workspaceId: string): Promise<Map<string, number>>;
  getNote(id: string): Promise<NoteRecord | undefined>;
  createNote(n: {
    id: string;
    notebook_id: string;
    kind: 'human' | 'ai';
    title: string;
    content_md: string;
    from_message_id?: string | null;
  }): Promise<NoteRecord>;
  /**
   * Change a note. Its words (title, text) are written only from the revision the writer read
   * (`base_revision`, NB3): from an older one the write is refused with `note.stale_revision`, carrying
   * the note as it is, and nothing changes; with none, `note.base_revision_required`. Pinning needs no
   * revision. Words that already read as asked are not a change, and do not move the revision.
   */
  patchNote(id: string, p: NotePatch): Promise<NoteRecord | undefined>;
  removeNote(id: string): Promise<boolean>;
  /** NK1a: put a note in another notebook (its id, text and revision stay). Undefined: it is not there. */
  moveNote(id: string, notebookId: string): Promise<NoteRecord | undefined>;
}

/** A url-safe slug, unique within the workspace by suffix. */
export function slugify(title: string): string {
  return (
    title
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 60) || 'notebook'
  );
}

/* ---- Postgres ------------------------------------------------------------- */

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

interface NotebookRow {
  id: string;
  workspace_id: string;
  title: string;
  slug: string;
  description: string | null;
  icon: string | null;
  color: string | null;
  pinned_at: Date | null;
  archived_at: Date | null;
  last_opened_at: Date | null;
  created_at: Date;
  updated_at: Date;
  settings: Record<string, unknown> | null;
}

export const nbFromRow = (r: NotebookRow, webDefault = true): NotebookRecord => ({
  id: r.id,
  workspace_id: r.workspace_id,
  title: r.title,
  slug: r.slug,
  description: r.description,
  icon: r.icon,
  color: r.color,
  pinned_at: iso(r.pinned_at),
  archived_at: iso(r.archived_at),
  last_opened_at: iso(r.last_opened_at),
  created_at: r.created_at.toISOString(),
  updated_at: r.updated_at.toISOString(),
  grounded: r.settings?.grounded === true,
  check_on_web: typeof r.settings?.check_on_web === 'boolean' ? r.settings.check_on_web : webDefault,
  critical: r.settings?.critical === true,
  share_checks: r.settings?.share_checks === true,
  sources_mode: parseSourcesMode(r.settings?.sources_mode),
  always_include: parseAlways(r.settings?.always_include),
});

const parseSourcesMode = (v: unknown): SourcesMode | null => {
  const r = SourcesMode.safeParse(v);
  return r.success ? r.data : null;
};

/** The marks after turning one source on or off: a mark already there keeps its time. */
export function nextMarks(marks: AlwaysMark[], sourceId: string, on: boolean, at: string): AlwaysMark[] {
  const without = marks.filter((m) => m.source_id !== sourceId);
  if (!on) return without;
  return marks.some((m) => m.source_id === sourceId) ? marks : [...without, { source_id: sourceId, at }];
}

/** The marks as stored; anything malformed is dropped, never thrown on. */
export const parseAlways = (v: unknown): AlwaysMark[] =>
  Array.isArray(v)
    ? v.flatMap((m): AlwaysMark[] => {
        const o = m as { source_id?: unknown; at?: unknown } | null;
        return o && typeof o.source_id === 'string' && typeof o.at === 'string'
          ? [{ source_id: o.source_id, at: o.at }]
          : [];
      })
    : [];

interface NoteRow {
  id: string;
  notebook_id: string;
  kind: 'human' | 'ai';
  title: string;
  content_md: string;
  from_message_id: string | null;
  pinned_at: Date | null;
  revision: number;
  created_at: Date;
  updated_at: Date;
}

const noteFromRow = (r: NoteRow): NoteRecord => ({
  id: r.id,
  notebook_id: r.notebook_id,
  kind: r.kind,
  title: r.title,
  content_md: r.content_md,
  from_message_id: r.from_message_id,
  pinned: r.pinned_at !== null,
  revision: r.revision,
  created_at: r.created_at.toISOString(),
  updated_at: r.updated_at.toISOString(),
});

/** Whether the note already reads as a patch's words ask: then a stale write has nothing to lose. */
const sameWords = (n: Note, p: NotePatch): boolean =>
  (p.title === undefined || p.title === n.title) &&
  (p.content_md === undefined || p.content_md === n.content_md);

type LinkRow = Omit<LinkRecord, 'created_at'> & { created_at: Date };
const linkFromRow = (r: LinkRow): LinkRecord => ({
  id: r.id,
  workspace_id: r.workspace_id,
  from_kind: r.from_kind,
  from_id: r.from_id,
  to_kind: r.to_kind,
  to_id: r.to_id,
  kind: r.kind,
  created_at: r.created_at.toISOString(),
});

interface DeletedRow {
  id: string;
  workspace_id: string;
  title: string;
  deleted_at: Date;
  private: boolean;
  mode: 'plain' | 'contents' | null;
  record: NotebookTrashRecord | null;
  notes: number;
}

const deletedFromRow = (r: DeletedRow): DeletedNotebook => ({
  id: r.id,
  workspace_id: r.workspace_id,
  title: r.title,
  deleted_at: r.deleted_at.toISOString(),
  private: r.private,
  mode: r.mode,
  record: r.record ? { ...emptyRecord(), ...r.record } : null,
  notes: Number(r.notes),
});

export class PgNotebookRepo implements NotebookRepo {
  constructor(
    private readonly sql: Sql,
    /** What a notebook that never chose gets for "use the web" (config/factcheck.yaml web_search). */
    private readonly opts: {
      webDefault?: () => boolean;
      /**
       * Is a memory file already there for this slug? A purged notebook leaves its file in Memory,
       * and a new notebook must not take that file (and its privacy) over just because the name is free.
       */
      slugTaken?: (slug: string) => Promise<boolean> | boolean;
    } = {},
  ) {}

  private from = (r: NotebookRow): NotebookRecord => nbFromRow(r, this.opts.webDefault?.() ?? true);

  async list(workspaceId: string) {
    const rows = await this.sql<NotebookRow[]>`
      select * from core.notebooks where workspace_id = ${workspaceId} and deleted_at is null
      order by pinned_at desc nulls last, coalesce(last_opened_at, updated_at) desc`;
    return rows.map(this.from);
  }

  async get(id: string) {
    const rows = await this.sql<
      NotebookRow[]
    >`select * from core.notebooks where id = ${id} and deleted_at is null`;
    return rows[0] ? this.from(rows[0]) : undefined;
  }

  async create(n: Parameters<NotebookRepo['create']>[0]) {
    const base = slugify(n.title);
    const taken = await this.sql<{ slug: string }[]>`
      select slug from core.notebooks where workspace_id = ${n.workspace_id} and (slug = ${base} or slug like ${`${base}-%`})`;
    const used = new Set(taken.map((t) => t.slug));
    let slug = base;
    for (let i = 2; used.has(slug) || (await this.opts.slugTaken?.(slug)); i++) slug = `${base}-${i}`;
    const rows = await this.sql<NotebookRow[]>`
      insert into core.notebooks (id, workspace_id, title, slug, description, icon, color, memory_path)
      values (${n.id}, ${n.workspace_id}, ${n.title}, ${slug}, ${n.description ?? null}, ${n.icon ?? null},
        ${n.color ?? null}, ${`notebooks/${slug}`})
      returning *`;
    return this.from(rows[0] as NotebookRow);
  }

  async patch(id: string, p: NotebookPatch) {
    const rows = await this.sql<NotebookRow[]>`
      update core.notebooks set
        title = coalesce(${p.title ?? null}, title),
        description = case when ${p.description === undefined} then description else ${p.description ?? null} end,
        icon = case when ${p.icon === undefined} then icon else ${p.icon ?? null} end,
        color = case when ${p.color === undefined} then color else ${p.color ?? null} end,
        pinned_at = case when ${p.pinned === undefined} then pinned_at
          when ${p.pinned === true} then coalesce(pinned_at, now()) else null end,
        archived_at = case when ${p.archived === undefined} then archived_at
          when ${p.archived === true} then coalesce(archived_at, now()) else null end,
        last_opened_at = case when ${p.opened === true} then now() else last_opened_at end,
        settings = settings || ${this.sql.json({
          ...(p.grounded !== undefined && { grounded: p.grounded === true }),
          ...(p.check_on_web !== undefined && { check_on_web: p.check_on_web === true }),
          ...(p.critical !== undefined && { critical: p.critical === true }),
          ...(p.share_checks !== undefined && { share_checks: p.share_checks === true }),
          ...(p.sources_mode !== undefined && { sources_mode: p.sources_mode }),
        } as never)},
        updated_at = case when ${p.opened === true && Object.keys(p).length === 1} then updated_at else now() end
      where id = ${id} and deleted_at is null
      returning *`;
    return rows[0] ? this.from(rows[0]) : undefined;
  }

  async setAlways(id: string, sourceId: string, on: boolean) {
    return this.sql.begin(async (tx) => {
      const rows = await tx<{ settings: Record<string, unknown> | null }[]>`
        select settings from core.notebooks where id = ${id} and deleted_at is null for update`;
      if (!rows[0]) return undefined;
      const marks = parseAlways(rows[0].settings?.always_include);
      const next = nextMarks(marks, sourceId, on, new Date().toISOString());
      const out = await tx<NotebookRow[]>`
        update core.notebooks set settings = settings || ${tx.json({ always_include: next } as never)}
        where id = ${id} returning *`;
      return out[0] ? this.from(out[0]) : undefined;
    });
  }

  /**
   * Delete the notebook and settle everything that pointed at it, in one transaction: its limits
   * (private, local only, any scope patch) move onto each of its threads first, then the threads
   * leave, its notes and links go, and its own scope rows, grants and image hosts are dropped.
   * Everything it removes is written down in core.notebook_trash first, so Restore can put it
   * back. Either all of that happens or none of it does.
   */
  async remove(id: string, extra: RemoveExtra = { mode: 'plain' }) {
    return this.sql.begin(async (tx) => {
      const [live] = await tx<{ workspace_id: string; private: boolean }[]>`
        select workspace_id, private from core.notebooks where id = ${id} and deleted_at is null for update`;
      if (!live) return false;
      const t = tx as unknown as Sql;
      // Read what is about to go while the threads still know their notebook and its rows exist.
      const [scopeRow] = await t<{ patch: unknown }[]>`
        select patch from core.scopes where level = 'notebook' and ref_id = ${id}`;
      const links = await t<LinkRow[]>`
        select * from core.context_links
        where (from_kind = 'notebook' and from_id = ${id}) or (to_kind = 'notebook' and to_id = ${id})`;
      const hosts = await t<
        { host: string }[]
      >`select host from core.image_remote_hosts where scope_key = ${id}`;
      const members = await t<{ id: string; deleted_at: Date | null }[]>`
        select id, deleted_at from core.threads where notebook_id = ${id}`;
      // First, while the threads still know their notebook and its scope row still exists.
      const inherited = await inheritIntoThreads(t, id);
      const limits = new Map(inherited.map((i) => [i.id, i] as const));
      const trashedWith = new Set(extra.trashedWith ?? []);
      const threads: TrashedThread[] = members.map((m) => {
        const lim = limits.get(m.id);
        return {
          id: m.id,
          trashed_with: trashedWith.has(m.id),
          was_trashed: m.deleted_at !== null && !trashedWith.has(m.id),
          limits: lim ? { before: lim.before, after: lim.after } : null,
        };
      });
      if (trashedWith.size)
        await t`update core.threads set deleted_from_notebook_id = ${id} where id = any(${[...trashedWith]})`;
      // Threads stay (trashed and archived ones too); they just leave the notebook. placed_at is
      // the signal Sync reads, because a move must not reorder the rail by touching updated_at.
      await t`update core.threads set notebook_id = null, placed_at = now() where notebook_id = ${id}`;
      await t`update core.notes set deleted_at = now() where notebook_id = ${id} and deleted_at is null`;
      await t`
        delete from core.context_links
        where (from_kind = 'notebook' and from_id = ${id}) or (to_kind = 'notebook' and to_id = ${id})`;
      await t`delete from core.scopes where level = 'notebook' and ref_id = ${id}`;
      await t`delete from core.image_remote_hosts where scope_key = ${id}`;
      const revoked = await t<{ id: string }[]>`
        update core.grants set revoked_at = now()
        where scope = 'notebook' and scope_ref = ${id} and revoked_at is null
        returning id`;
      await t`update core.notebooks set deleted_at = now() where id = ${id}`;
      const record: NotebookTrashRecord = {
        private: live.private,
        scope: scopeRow ? parsePatch(scopeRow.patch) : null,
        threads,
        links: links.map(linkFromRow),
        image_hosts: hosts.map((h) => h.host),
        grants: revoked.map((g) => g.id),
        flows: extra.flows ?? [],
        folders: extra.folders ?? [],
        sources: extra.sources ?? [],
      };
      await t`
        insert into core.notebook_trash (notebook_id, workspace_id, mode, record)
        values (${id}, ${live.workspace_id}, ${extra.mode}, ${t.json(pgSafe(record) as never)})
        on conflict (notebook_id) do update set mode = excluded.mode, record = excluded.record, created_at = now()`;
      return true;
    });
  }

  async listDeleted(workspaceId: string) {
    const rows = await this.sql<DeletedRow[]>`
      select b.id, b.workspace_id, b.title, b.deleted_at, b.private, t.mode, t.record,
        (select count(*)::int from core.notes n where n.notebook_id = b.id and n.deleted_at = b.deleted_at) as notes
      from core.notebooks b left join core.notebook_trash t on t.notebook_id = b.id
      where b.workspace_id = ${workspaceId} and b.deleted_at is not null and b.merged_into is null
      order by b.deleted_at desc, b.id desc`;
    return rows.map(deletedFromRow);
  }

  async getDeleted(id: string) {
    const [r] = await this.sql<DeletedRow[]>`
      select b.id, b.workspace_id, b.title, b.deleted_at, b.private, t.mode, t.record,
        (select count(*)::int from core.notes n where n.notebook_id = b.id and n.deleted_at = b.deleted_at) as notes
      from core.notebooks b left join core.notebook_trash t on t.notebook_id = b.id
      where b.id = ${id} and b.deleted_at is not null and b.merged_into is null`;
    return r ? deletedFromRow(r) : undefined;
  }

  /**
   * One transaction, in an order that never shows a half-restored notebook to Sync (which ticks
   * every 30 seconds): its limits come back first, then the notebook, then what belonged to it.
   */
  async restore(id: string, opts: RestoreOptions) {
    return this.sql.begin(async (tx) => {
      const t = tx as unknown as Sql;
      const [nb] = await t<{ workspace_id: string; title: string; private: boolean }[]>`
        select workspace_id, title, private from core.notebooks
        where id = ${id} and deleted_at is not null and merged_into is null for update`;
      if (!nb) return undefined;
      const [saved] = await t<{ record: NotebookTrashRecord }[]>`
        select record from core.notebook_trash where notebook_id = ${id}`;
      const record = saved ? { ...emptyRecord(), ...saved.record } : null;
      const rec = record ?? emptyRecord();
      const out: RestoreOutcome = {
        title: nb.title,
        renamed_to: null,
        threads: { back: 0, elsewhere: 0, gone: 0, private: 0 },
        notes: 0,
        links: { back: 0, missing: 0 },
        grants: { back: 0, left: 0 },
        legacy: record === null,
      };
      // 1. Its limits, before anything that was under them.
      if (rec.scope && Object.keys(rec.scope).length)
        await t`
          insert into core.scopes (level, ref_id, patch) values ('notebook', ${id}, ${t.json(pgSafe(rec.scope) as never)})
          on conflict (level, ref_id) do nothing`;
      for (const host of rec.image_hosts)
        await t`insert into core.image_remote_hosts (scope_key, host) values (${id}, ${host}) on conflict do nothing`;
      // 2. The notebook, named as it was unless that name is taken now.
      const names = await t<{ title: string }[]>`
        select title from core.notebooks
        where workspace_id = ${nb.workspace_id} and deleted_at is null and id <> ${id}`;
      const title = restoredTitle(
        nb.title,
        names.map((n) => n.title),
      );
      if (title !== nb.title) out.renamed_to = title;
      // 3. Notes, grants and threads are matched on the notebook's own deletion time (one now()
      //    per transaction), so only what this delete took comes back.
      const notes = await t`
        update core.notes n set deleted_at = null, updated_at = now()
        from core.notebooks b
        where b.id = ${id} and n.notebook_id = b.id and n.deleted_at = b.deleted_at
        returning n.id`;
      out.notes = notes.length;
      const grants = await t<{ id: string; back: boolean }[]>`
        update core.grants g set revoked_at = case
            when b.deleted_at > ${(opts.now?.() ?? new Date()).toISOString()}::timestamptz - make_interval(secs => ${opts.grantWindowMs / 1000})
            then null else g.revoked_at end
        from core.notebooks b
        where b.id = ${id} and g.scope = 'notebook' and g.scope_ref = b.id and g.revoked_at = b.deleted_at
        returning g.id, (g.revoked_at is null) as back`;
      out.grants = {
        back: grants.filter((g) => g.back).length,
        left: grants.filter((g) => !g.back).length,
      };
      await t`
        update core.notebooks set deleted_at = null, title = ${title}, updated_at = now() where id = ${id}`;
      // 4. Its threads.
      for (const th of rec.threads) {
        const [cur] = await t<{ notebook_id: string | null; settings: { claude_code?: unknown } | null }[]>`
          select notebook_id, settings from core.threads where id = ${th.id} for update`;
        if (!cur) {
          out.threads.gone++;
          continue;
        }
        if (cur.notebook_id !== null) {
          out.threads.elsewhere++;
          continue;
        }
        if (nb.private && cur.settings?.claude_code) {
          out.threads.private++;
          continue;
        }
        if (th.limits) {
          const [own] = await t<{ patch: unknown }[]>`
            select patch from core.scopes where level = 'thread' and ref_id = ${th.id}`;
          // Only if you have not changed it since: limits you set meanwhile stay.
          if (samePatch(parsePatch(own?.patch), th.limits.after)) {
            if (th.limits.before === null)
              await t`delete from core.scopes where level = 'thread' and ref_id = ${th.id}`;
            else
              await t`
                update core.scopes set patch = ${t.json(pgSafe(th.limits.before) as never)}, updated_at = now()
                where level = 'thread' and ref_id = ${th.id}`;
          }
        }
        await t`
          update core.threads set notebook_id = ${id}, placed_at = now(),
            deleted_at = case when ${th.trashed_with} then null else deleted_at end,
            deleted_from_notebook_id = null
          where id = ${th.id}`;
        out.threads.back++;
      }
      // 5. Links, where the other end is still there.
      for (const l of rec.links) {
        const otherKind = l.from_kind === 'notebook' && l.from_id === id ? l.to_kind : l.from_kind;
        const otherId = l.from_kind === 'notebook' && l.from_id === id ? l.to_id : l.from_id;
        const [there] =
          otherKind === 'notebook'
            ? await t`select 1 from core.notebooks where id = ${otherId} and deleted_at is null`
            : await t`select 1 from core.threads where id = ${otherId}`;
        if (!there) {
          out.links.missing++;
          continue;
        }
        const made = await t`
          insert into core.context_links (id, workspace_id, from_kind, from_id, to_kind, to_id, kind)
          values (${l.id}, ${l.workspace_id}, ${l.from_kind}, ${l.from_id}, ${l.to_kind}, ${l.to_id}, ${l.kind})
          on conflict do nothing returning id`;
        if (made.length) out.links.back++;
      }
      await t`delete from core.notebook_trash where notebook_id = ${id}`;
      return out;
    });
  }

  async purge(id: string) {
    return this.sql.begin(async (tx) => {
      const t = tx as unknown as Sql;
      const [nb] = await t`
        select 1 from core.notebooks where id = ${id} and deleted_at is not null and merged_into is null for update`;
      if (!nb) return false;
      await purgeNotebook(t, id);
      return true;
    });
  }

  async deletedNotes(workspaceId: string) {
    const rows = await this.sql<
      {
        id: string;
        notebook_id: string;
        title: string;
        deleted_at: Date;
        nb_title: string;
        nb_private: boolean;
        bytes: number;
      }[]
    >`
      select n.id, n.notebook_id, n.title, n.deleted_at, b.title as nb_title, b.private as nb_private,
        octet_length(n.content_md) + octet_length(n.title) as bytes
      from core.notes n join core.notebooks b on b.id = n.notebook_id
      where b.workspace_id = ${workspaceId} and b.deleted_at is null and n.deleted_at is not null
      order by n.deleted_at desc, n.id desc`;
    return rows.map(
      (r): DeletedNote => ({
        id: r.id,
        notebook_id: r.notebook_id,
        notebook_title: r.nb_title,
        notebook_private: r.nb_private,
        title: r.title,
        deleted_at: r.deleted_at.toISOString(),
        bytes: Number(r.bytes),
      }),
    );
  }

  async restoreNote(id: string) {
    const rows = await this.sql<NoteRow[]>`
      update core.notes n set deleted_at = null, updated_at = now()
      from core.notebooks b
      where n.id = ${id} and n.deleted_at is not null and b.id = n.notebook_id and b.deleted_at is null
      returning n.*`;
    return rows[0] ? noteFromRow(rows[0]) : undefined;
  }

  async purgeNotes(ids: string[]) {
    if (!ids.length) return 0;
    const rows = await this.sql`
      delete from core.notes n using core.notebooks b
      where n.id = any(${ids}) and n.deleted_at is not null and b.id = n.notebook_id and b.deleted_at is null
      returning n.id`;
    return rows.length;
  }

  async notes(notebookId: string) {
    const rows = await this.sql<NoteRow[]>`
      select * from core.notes where notebook_id = ${notebookId} and deleted_at is null
      order by pinned_at desc nulls last, updated_at desc`;
    return rows.map(noteFromRow);
  }

  async noteCounts(workspaceId: string) {
    const rows = await this.sql<{ notebook_id: string; n: number }[]>`
      select n.notebook_id, count(*)::int as n from core.notes n
      join core.notebooks b on b.id = n.notebook_id
      where b.workspace_id = ${workspaceId} and n.deleted_at is null group by n.notebook_id`;
    return new Map(rows.map((r) => [r.notebook_id, r.n] as const));
  }

  async getNote(id: string) {
    const rows = await this.sql<NoteRow[]>`select * from core.notes where id = ${id} and deleted_at is null`;
    return rows[0] ? noteFromRow(rows[0]) : undefined;
  }

  async createNote(n: Parameters<NotebookRepo['createNote']>[0]) {
    const rows = await this.sql<NoteRow[]>`
      insert into core.notes (id, notebook_id, kind, title, content_md, from_message_id)
      values (${n.id}, ${n.notebook_id}, ${n.kind}, ${n.title}, ${n.content_md}, ${n.from_message_id ?? null})
      returning *`;
    return noteFromRow(rows[0] as NoteRow);
  }

  async patchNote(id: string, p: NotePatch) {
    const words = p.title !== undefined || p.content_md !== undefined;
    if (words && p.base_revision === undefined) throw baseRevisionRequired();
    // One statement does the check and the write: a save from an older revision matches no row.
    // The revision moves only when the words really change.
    const rows = await this.sql<NoteRow[]>`
      update core.notes set
        revision = case when coalesce(${p.title ?? null}::text, title) is distinct from title
          or coalesce(${p.content_md ?? null}::text, content_md) is distinct from content_md
          then revision + 1 else revision end,
        title = coalesce(${p.title ?? null}::text, title),
        content_md = coalesce(${p.content_md ?? null}::text, content_md),
        pinned_at = case when ${p.pinned === undefined} then pinned_at
          when ${p.pinned === true} then coalesce(pinned_at, now()) else null end,
        updated_at = now()
      where id = ${id} and deleted_at is null
        and (${!words} or revision = ${p.base_revision ?? 0})
      returning *`;
    if (rows[0]) return noteFromRow(rows[0]);
    const current = await this.getNote(id);
    if (!current) return undefined;
    // Someone already saved exactly these words: there is nothing to refuse and nothing to merge.
    if (sameWords(current, p)) return current;
    throw staleRevision(current, p.base_revision ?? 0);
  }

  async removeNote(id: string) {
    const rows = await this
      .sql`update core.notes set deleted_at = now() where id = ${id} and deleted_at is null returning id`;
    return rows.length > 0;
  }

  async moveNote(id: string, notebookId: string) {
    const rows = await this.sql<NoteRow[]>`
      update core.notes set notebook_id = ${notebookId}, updated_at = now()
      where id = ${id} and deleted_at is null returning *`;
    return rows[0] ? noteFromRow(rows[0]) : undefined;
  }
}

/* ---- Memory (unit tests) -------------------------------------------------- */

export class MemoryNotebookRepo implements NotebookRepo {
  readonly books = new Map<string, NotebookRecord & { deleted_at?: string | null }>();
  readonly noteMap = new Map<string, NoteRecord>();
  /** What each deleted notebook's delete wrote down (core.notebook_trash). */
  readonly trashes = new Map<string, { mode: 'plain' | 'contents'; record: NotebookTrashRecord }>();
  private tick = 0;
  /** Slugs whose memory file is still there (a purged notebook's), which a new notebook must not take. */
  readonly keptFiles = new Set<string>();
  /** What a deleted notebook has to settle beyond its own record; absent in the tests that need none of it. */
  private partners: {
    threads?: MemoryThreadRepo;
    scopes?: ScopeStore;
    links?: Pick<LinkStore, 'removeForEnd' | 'outgoing' | 'incoming' | 'create'>;
  } = {};
  /** Anything else a test wants to happen when a notebook is deleted. */
  onRemove?: (notebookId: string) => Promise<void>;

  /** Tell this repo about the stores a real delete reaches (the Postgres repo does it in SQL). */
  wire(p: MemoryNotebookRepo['partners']): this {
    this.partners = p;
    return this;
  }

  private stamp() {
    return new Date(Date.UTC(2026, 9, 7, 12, 0, 0, this.tick++)).toISOString();
  }

  async list(workspaceId: string) {
    return [...this.books.values()]
      .filter((b) => b.workspace_id === workspaceId && !b.deleted_at)
      .sort(
        (a, b) =>
          Number(!!b.pinned_at) - Number(!!a.pinned_at) ||
          (b.last_opened_at ?? b.updated_at).localeCompare(a.last_opened_at ?? a.updated_at),
      )
      .map(({ deleted_at: _d, ...b }) => ({ ...b }));
  }

  async get(id: string) {
    const b = this.books.get(id);
    if (!b || b.deleted_at) return undefined;
    const { deleted_at: _d, ...rest } = b;
    return { ...rest };
  }

  async create(n: Parameters<NotebookRepo['create']>[0]) {
    const at = this.stamp();
    const base = slugify(n.title);
    const used = new Set(
      [...this.books.values()].filter((b) => b.workspace_id === n.workspace_id).map((b) => b.slug),
    );
    let slug = base;
    for (let i = 2; used.has(slug) || this.keptFiles.has(slug); i++) slug = `${base}-${i}`;
    const rec: NotebookRecord = {
      id: n.id,
      workspace_id: n.workspace_id,
      title: n.title,
      slug,
      description: n.description ?? null,
      icon: n.icon ?? null,
      color: n.color ?? null,
      pinned_at: null,
      archived_at: null,
      last_opened_at: null,
      created_at: at,
      updated_at: at,
      grounded: false,
      check_on_web: true,
      critical: false,
      share_checks: false,
      sources_mode: null,
      always_include: [],
    };
    this.books.set(n.id, rec);
    return { ...rec };
  }

  async patch(id: string, p: NotebookPatch) {
    const b = this.books.get(id);
    if (!b || b.deleted_at) return undefined;
    if (p.title !== undefined) b.title = p.title;
    if (p.description !== undefined) b.description = p.description;
    if (p.icon !== undefined) b.icon = p.icon;
    if (p.color !== undefined) b.color = p.color;
    if (p.pinned !== undefined) b.pinned_at = p.pinned ? (b.pinned_at ?? this.stamp()) : null;
    if (p.archived !== undefined) b.archived_at = p.archived ? (b.archived_at ?? this.stamp()) : null;
    if (p.grounded !== undefined) b.grounded = p.grounded;
    if (p.check_on_web !== undefined) b.check_on_web = p.check_on_web;
    if (p.critical !== undefined) b.critical = p.critical;
    if (p.share_checks !== undefined) b.share_checks = p.share_checks;
    if (p.sources_mode !== undefined) b.sources_mode = p.sources_mode;
    if (p.opened) b.last_opened_at = this.stamp();
    if (!(p.opened && Object.keys(p).length === 1)) b.updated_at = this.stamp();
    return this.get(id);
  }

  async setAlways(id: string, sourceId: string, on: boolean) {
    const b = this.books.get(id);
    if (!b || b.deleted_at) return undefined;
    b.always_include = nextMarks(b.always_include, sourceId, on, this.stamp());
    return this.get(id);
  }

  async remove(id: string, extra: RemoveExtra = { mode: 'plain' }) {
    const b = this.books.get(id);
    if (!b || b.deleted_at) return false;
    const { threads, scopes, links } = this.partners;
    const at = this.stamp();
    const record: NotebookTrashRecord = {
      ...emptyRecord(),
      flows: extra.flows ?? [],
      folders: extra.folders ?? [],
      sources: extra.sources ?? [],
    };
    const trashedWith = new Set(extra.trashedWith ?? []);
    if (scopes) {
      record.private = await scopes.isPrivate(id);
      const own = (await scopes.getPatch('notebook', id)).patch;
      record.scope = Object.keys(own).length ? own : null;
    }
    if (links) {
      const seen = new Map<string, LinkRecord>();
      for (const l of await links.outgoing([{ kind: 'notebook', id }])) seen.set(l.id, l);
      for (const l of await links.incoming({ kind: 'notebook', id })) seen.set(l.id, l);
      record.links = [...seen.values()];
    }
    if (threads) {
      // Every thread in it, whatever its state: live, archived or in the Trash.
      const members = [...threads.threads.values()].filter((t) => t.notebook_id === id);
      const ids = members.map((t) => t.id);
      const inherited = scopes ? await inheritInStore(scopes, id, ids) : [];
      const limits = new Map(inherited.map((i) => [i.id, i] as const));
      record.threads = members.map((t) => {
        const lim = limits.get(t.id);
        return {
          id: t.id,
          trashed_with: trashedWith.has(t.id),
          was_trashed: !!t.deleted_at && !trashedWith.has(t.id),
          limits: lim ? { before: lim.before, after: lim.after } : null,
        };
      });
      if (scopes) await scopes.forgetNotebook(id);
      for (const tid of ids)
        await threads.setFields(b.workspace_id, tid, {
          notebook_id: null,
          ...(trashedWith.has(tid) && { deleted_from_notebook_id: id }),
        });
    } else if (scopes) await scopes.forgetNotebook(id);
    for (const n of this.noteMap.values()) if (n.notebook_id === id && !n.deleted_at) n.deleted_at = at;
    await links?.removeForEnd({ kind: 'notebook', id });
    b.deleted_at = at;
    this.trashes.set(id, { mode: extra.mode, record });
    await this.onRemove?.(id);
    return true;
  }

  private deletedOf(b: NotebookRecord & { deleted_at?: string | null }): DeletedNotebook {
    const t = this.trashes.get(b.id);
    return {
      id: b.id,
      workspace_id: b.workspace_id,
      title: b.title,
      deleted_at: b.deleted_at as string,
      private: t?.record.private ?? false,
      mode: t?.mode ?? null,
      record: t ? structuredClone(t.record) : null,
      notes: [...this.noteMap.values()].filter((n) => n.notebook_id === b.id && n.deleted_at === b.deleted_at)
        .length,
    };
  }

  async listDeleted(workspaceId: string) {
    return [...this.books.values()]
      .filter((b) => b.workspace_id === workspaceId && b.deleted_at)
      .sort((a, b) => (b.deleted_at ?? '').localeCompare(a.deleted_at ?? '') || b.id.localeCompare(a.id))
      .map((b) => this.deletedOf(b));
  }

  async getDeleted(id: string) {
    const b = this.books.get(id);
    return b?.deleted_at ? this.deletedOf(b) : undefined;
  }

  async restore(id: string, _opts: RestoreOptions) {
    const b = this.books.get(id);
    if (!b?.deleted_at) return undefined;
    const { threads, scopes, links } = this.partners;
    const saved = this.trashes.get(id);
    const rec = saved?.record ?? emptyRecord();
    const out: RestoreOutcome = {
      title: b.title,
      renamed_to: null,
      threads: { back: 0, elsewhere: 0, gone: 0, private: 0 },
      notes: 0,
      links: { back: 0, missing: 0 },
      grants: { back: 0, left: 0 },
      legacy: !saved,
    };
    // Its limits first, then the notebook, then what belonged to it.
    if (scopes && rec.scope && Object.keys(rec.scope).length)
      await scopes.mergePatch('notebook', id, rec.scope);
    const live = [...this.books.values()].filter(
      (o) => o.workspace_id === b.workspace_id && !o.deleted_at && o.id !== id,
    );
    const title = restoredTitle(
      b.title,
      live.map((o) => o.title),
    );
    if (title !== b.title) out.renamed_to = title;
    for (const n of this.noteMap.values())
      if (n.notebook_id === id && n.deleted_at === b.deleted_at) {
        n.deleted_at = null;
        n.updated_at = this.stamp();
        out.notes++;
      }
    b.title = title;
    b.deleted_at = null;
    b.updated_at = this.stamp();
    const priv = scopes ? await scopes.isPrivate(id) : rec.private;
    if (threads) {
      for (const th of rec.threads) {
        const cur = threads.threads.get(th.id);
        if (!cur) {
          out.threads.gone++;
          continue;
        }
        if (cur.notebook_id !== null) {
          out.threads.elsewhere++;
          continue;
        }
        if (priv && cur.settings?.claude_code) {
          out.threads.private++;
          continue;
        }
        if (scopes && th.limits) {
          const own = (await scopes.getPatch('thread', th.id)).patch;
          if (samePatch(own, th.limits.after))
            await scopes.mergePatch('thread', th.id, patchTo(own, th.limits.before));
        }
        await threads.setFields(b.workspace_id, th.id, {
          notebook_id: id,
          deleted_from_notebook_id: null,
          ...(th.trashed_with && { deleted_at: null }),
        });
        out.threads.back++;
      }
    }
    for (const l of rec.links) {
      const otherKind = l.from_kind === 'notebook' && l.from_id === id ? l.to_kind : l.from_kind;
      const otherId = l.from_kind === 'notebook' && l.from_id === id ? l.to_id : l.from_id;
      const there =
        otherKind === 'notebook'
          ? !!this.books.get(otherId) && !this.books.get(otherId)?.deleted_at
          : !!threads?.threads.get(otherId);
      if (!there || !links) {
        out.links.missing++;
        continue;
      }
      const { created_at: _c, ...row } = l;
      if (await links.create(row)) out.links.back++;
    }
    this.trashes.delete(id);
    return out;
  }

  async purge(id: string) {
    const b = this.books.get(id);
    if (!b?.deleted_at) return false;
    for (const [nid, n] of [...this.noteMap]) if (n.notebook_id === id) this.noteMap.delete(nid);
    await this.partners.scopes?.forgetNotebook(id);
    await this.partners.links?.removeForEnd({ kind: 'notebook', id });
    this.trashes.delete(id);
    this.keptFiles.add(b.slug);
    this.books.delete(id);
    return true;
  }

  async deletedNotes(workspaceId: string) {
    const rows = [...this.noteMap.values()]
      .filter((n) => {
        const b = this.books.get(n.notebook_id);
        return n.deleted_at && b && !b.deleted_at && b.workspace_id === workspaceId;
      })
      .sort((a, b) => (b.deleted_at ?? '').localeCompare(a.deleted_at ?? '') || b.id.localeCompare(a.id));
    const out: DeletedNote[] = [];
    for (const n of rows) {
      const b = this.books.get(n.notebook_id) as NotebookRecord;
      out.push({
        id: n.id,
        notebook_id: n.notebook_id,
        notebook_title: b.title,
        notebook_private: (await this.partners.scopes?.isPrivate(b.id)) ?? false,
        title: n.title,
        deleted_at: n.deleted_at as string,
        bytes: Buffer.byteLength(n.content_md) + Buffer.byteLength(n.title),
      });
    }
    return out;
  }

  async restoreNote(id: string) {
    const n = this.noteMap.get(id);
    const b = n && this.books.get(n.notebook_id);
    if (!n?.deleted_at || !b || b.deleted_at) return undefined;
    n.deleted_at = null;
    n.updated_at = this.stamp();
    return this.getNote(id);
  }

  async purgeNotes(ids: string[]) {
    let gone = 0;
    for (const id of ids) {
      const n = this.noteMap.get(id);
      const b = n && this.books.get(n.notebook_id);
      if (n?.deleted_at && b && !b.deleted_at) {
        this.noteMap.delete(id);
        gone++;
      }
    }
    return gone;
  }

  async notes(notebookId: string) {
    return [...this.noteMap.values()]
      .filter((n) => n.notebook_id === notebookId && !n.deleted_at)
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updated_at.localeCompare(a.updated_at))
      .map(({ deleted_at: _d, ...n }) => ({ ...n }));
  }

  async noteCounts(workspaceId: string) {
    const out = new Map<string, number>();
    for (const n of this.noteMap.values()) {
      const b = this.books.get(n.notebook_id);
      if (n.deleted_at || !b || b.workspace_id !== workspaceId) continue;
      out.set(n.notebook_id, (out.get(n.notebook_id) ?? 0) + 1);
    }
    return out;
  }

  async getNote(id: string) {
    const n = this.noteMap.get(id);
    if (!n || n.deleted_at) return undefined;
    const { deleted_at: _d, ...rest } = n;
    return { ...rest };
  }

  async createNote(n: Parameters<NotebookRepo['createNote']>[0]) {
    const at = this.stamp();
    const rec: NoteRecord = {
      ...n,
      from_message_id: n.from_message_id ?? null,
      pinned: false,
      revision: 1,
      created_at: at,
      updated_at: at,
    };
    this.noteMap.set(n.id, rec);
    return { ...rec };
  }

  async patchNote(id: string, p: NotePatch) {
    const n = this.noteMap.get(id);
    if (!n || n.deleted_at) return undefined;
    const words = p.title !== undefined || p.content_md !== undefined;
    if (words && p.base_revision === undefined) throw baseRevisionRequired();
    if (words && p.base_revision !== n.revision) {
      const current = (await this.getNote(id)) as NoteRecord;
      if (sameWords(current, p)) return current;
      throw staleRevision(current, p.base_revision ?? 0);
    }
    const changed =
      (p.title !== undefined && p.title !== n.title) ||
      (p.content_md !== undefined && p.content_md !== n.content_md);
    if (p.title !== undefined) n.title = p.title;
    if (p.content_md !== undefined) n.content_md = p.content_md;
    if (p.pinned !== undefined) n.pinned = p.pinned;
    if (changed) n.revision += 1;
    n.updated_at = this.stamp();
    return this.getNote(id);
  }

  async removeNote(id: string) {
    const n = this.noteMap.get(id);
    if (!n || n.deleted_at) return false;
    n.deleted_at = this.stamp();
    return true;
  }

  async moveNote(id: string, notebookId: string) {
    const n = this.noteMap.get(id);
    if (!n || n.deleted_at) return undefined;
    n.notebook_id = notebookId;
    n.updated_at = this.stamp();
    return this.getNote(id);
  }
}
