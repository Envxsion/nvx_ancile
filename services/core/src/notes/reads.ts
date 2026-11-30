/**
 * ------------------------------------------------------------------
 *  Title    |  Reading notes: the briefing, search, lists and links
 *  Ref      |  NK1a (every read returns a briefing)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A read of a note returns more than its words: where it
 *           |  links, what links to it, the last few changes with who
 *           |  made them, open comments and pending suggestions. A
 *           |  reader can follow the notes the way a person would,
 *           |  without a second call for each.
 *  How      |  Every read starts by bringing the note's file and row
 *           |  into step (a file changed by another program is noticed
 *           |  here). Who may see what: a note is visible from its own
 *           |  notebook, and from another only when its notebook is
 *           |  not private. A note a reader may not see is answered as
 *           |  not found, never as forbidden, so nothing says it
 *           |  exists. Backlinks go through the same check, one note
 *           |  at a time.
 *  Note     |  A link's name is read live and only for a reader who
 *           |  may see its target; the link row holds a kind and an
 *           |  id and nothing else. Search is Postgres full text.
 * ------------------------------------------------------------------
 */

import type {
  NoteBacklink,
  NoteBriefing,
  NoteHistoryEntry,
  NoteLink,
  NoteLinkKind,
  NoteSearchHit,
} from '@nvx/contracts';
import type { NoteRecord } from '../notebooks/repo';
import { noteNotFound } from './errors';
import { actorOf, type RawCommit } from './git';
import type { NotesService } from './service';
import type { EdgeRow } from './store';

/** Where the reader is working: a notebook, or none (an outside app). */
export interface Viewer {
  notebookId: string | null;
}

export interface ReadsDeps {
  /** A live name for a thread, source, task or pull request the reader may see; null when it is not theirs. */
  names?: (kind: Exclude<NoteLinkKind, 'note'>, id: string, viewer: Viewer) => Promise<string | null>;
}

export interface NoteListItem {
  id: string;
  notebook_id: string;
  title: string;
  tags: string[];
  pinned: boolean;
  updated_at: string;
}

const clamp = (n: number | undefined, def: number, max: number) =>
  Math.max(1, Math.min(max, Math.floor(n ?? def)));

const VERB: Record<string, string> = {
  create: 'created this',
  edit: 'edited this',
  append: 'added text',
  move: 'moved this',
  delete: 'deleted this',
  restore: 'brought this back',
  accept: 'accepted a suggestion on this',
  repair: 'brought this file up to date with its note',
  migrate: 'moved this to a file',
  keep: 'kept this in the notebook',
  rollback: 'went back to an earlier version',
  undo: 'took back a change',
};

export function who(actor: NoteHistoryEntry['actor']): string {
  if (actor.kind === 'person') return 'You';
  if (actor.kind === 'agent') return actor.name ?? 'An agent';
  return 'NVX Ancile';
}

export class NotesReads {
  constructor(
    private readonly svc: NotesService,
    private readonly deps: ReadsDeps = {},
  ) {}

  private get d() {
    return this.svc.deps;
  }

  /** May a reader working in `viewer` see notes of this notebook? */
  async canSee(notebookId: string, viewer: Viewer): Promise<boolean> {
    return viewer.notebookId === notebookId || !(await this.d.isPrivate(notebookId));
  }

  /** May a reader working in `viewer` change notes of this notebook? Only their own (or, with none, a notebook that is not private). */
  async canWrite(notebookId: string, viewer: Viewer): Promise<boolean> {
    if (viewer.notebookId !== null) return viewer.notebookId === notebookId;
    return !(await this.d.isPrivate(notebookId));
  }

  /** The note, brought up to date with its file, if this reader may see it. */
  async note(id: string, viewer: Viewer): Promise<{ row: NoteRecord; changed: boolean }> {
    const r = await this.svc.sync(id);
    if (!r.row || !(await this.canSee(r.row.notebook_id, viewer))) throw noteNotFound(id);
    return { row: r.row, changed: r.changed };
  }

  /** One recorded change, in words. */
  entry(c: RawCommit): NoteHistoryEntry {
    const actor = actorOf(c.trailers);
    const op = c.trailers['Ancile-Op']?.[0] ?? 'edit';
    const summary =
      op === 'outside' ? 'Changed outside NVX Ancile' : `${who(actor)} ${VERB[op] ?? 'changed this'}`;
    return { version: c.sha, at: c.at, op, actor, summary };
  }

  async history(id: string, limit = 5): Promise<NoteHistoryEntry[]> {
    return (await this.d.git.history(id, limit)).map((c) => this.entry(c));
  }

  private async linkName(kind: NoteLinkKind, id: string, viewer: Viewer): Promise<string | null> {
    if (kind === 'note') {
      const n = await this.d.rows.getNote(id);
      return n && (await this.canSee(n.notebook_id, viewer)) ? n.title : null;
    }
    // TODO(phase-3): live names for source, task and pull request chips (only thread chips have a lookup today).
    return (await this.deps.names?.(kind, id, viewer).catch(() => null)) ?? null;
  }

  private async linksOf(edges: EdgeRow[], viewer: Viewer): Promise<NoteLink[]> {
    const out: NoteLink[] = [];
    for (const e of edges)
      out.push({
        kind: e.kind,
        id: e.to_id,
        text: e.text,
        name: e.to_id ? await this.linkName(e.kind, e.to_id, viewer) : null,
      });
    return out;
  }

  /** Notes that link here, from notebooks this reader may see: a private notebook's notes never show in another's. */
  async backlinks(id: string, viewer: Viewer): Promise<NoteBacklink[]> {
    const out: NoteBacklink[] = [];
    for (const e of await this.d.index.incoming(id)) {
      const from = await this.d.rows.getNote(e.from_note_id);
      if (!from || !(await this.canSee(from.notebook_id, viewer))) continue;
      out.push({ note_id: from.id, notebook_id: from.notebook_id, title: from.title, excerpt: e.excerpt });
    }
    return out;
  }

  async briefing(id: string, viewer: Viewer): Promise<NoteBriefing> {
    const { row, changed } = await this.note(id, viewer);
    const file = await this.d.index.file(id);
    const history = await this.d.git.history(id, 50);
    const { deleted_at: _d, ...note } = row;
    return {
      note,
      tags: file?.tags ?? [],
      version: file?.commit ?? '',
      path: file?.path ?? '',
      links: await this.linksOf(await this.d.index.outgoing(id), viewer),
      backlinks: await this.backlinks(id, viewer),
      history: history.slice(0, 5).map((c) => this.entry(c)),
      comments: await this.d.index.comments(id, 'open'),
      suggestions: await this.d.index.suggestions(id, 'pending'),
      changed_outside: changed,
      inbox: file?.inbox ?? false,
      agent_edits: await this.d.index.agentEdits(row.notebook_id),
      provenance: history.some((c) => actorOf(c.trailers).kind !== 'person') ? 'mixed' : 'you',
    };
  }

  /** The links of a note, and what links to it. */
  async links(id: string, viewer: Viewer): Promise<{ links: NoteLink[]; backlinks: NoteBacklink[] }> {
    await this.note(id, viewer);
    return {
      links: await this.linksOf(await this.d.index.outgoing(id), viewer),
      backlinks: await this.backlinks(id, viewer),
    };
  }

  /** The notes of one notebook (the reader's own, or a visible one), without their text. */
  async list(notebookId: string, viewer: Viewer, limit = 50): Promise<NoteListItem[]> {
    if (!(await this.canSee(notebookId, viewer))) return [];
    const rows = (await this.d.rows.notes(notebookId)).slice(0, clamp(limit, 50, 200));
    const items: NoteListItem[] = [];
    for (const n of rows)
      items.push({
        id: n.id,
        notebook_id: n.notebook_id,
        title: n.title,
        tags: (await this.d.index.file(n.id))?.tags ?? [],
        pinned: n.pinned,
        updated_at: n.updated_at,
      });
    return items;
  }

  /** Notebooks a reader may search: their own, and any that is not private. */
  async searchable(viewer: Viewer, only?: string): Promise<string[]> {
    const books = await this.d.rows.list(this.d.workspaceId);
    const ids: string[] = [];
    for (const b of books) if ((!only || b.id === only) && (await this.canSee(b.id, viewer))) ids.push(b.id);
    return ids;
  }

  async search(
    query: string,
    viewer: Viewer,
    opts: { notebook_id?: string; limit?: number } = {},
  ): Promise<NoteSearchHit[]> {
    const notebookIds = await this.searchable(viewer, opts.notebook_id);
    return this.d.index.search({ notebookIds, query, limit: clamp(opts.limit, 10, 30) });
  }
}
