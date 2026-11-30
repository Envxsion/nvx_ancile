/**
 * ------------------------------------------------------------------
 *  Title    |  Notebook, note, source and search routes
 *  Ref      |  DESIGN.md §4.1, §4.2 · ROADMAP.md Phase 3
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The Cockpit's knowledge API on one origin. Notebooks
 *           |  and notes are Core's; sources, their content, notebook
 *           |  links and search are the knowledge service's, reached
 *           |  through the knowledge client with this workspace's id.
 *  How      |  A past thread added as a source is turned into text
 *           |  here (its active branch, as markdown), because Core is
 *           |  the one that owns threads. A file upload is re-sent as
 *           |  multipart with the workspace and notebook attached.
 *  Note     |  Counts on the notebook list come from three places; a
 *           |  knowledge service that is down shows 0 sources rather
 *           |  than failing the whole list. Deleting a notebook is
 *           |  notebooks/delete.ts.
 * ------------------------------------------------------------------
 */

import {
  AddSourceRequest,
  type AlwaysIncludeState,
  CreateNotebookRequest,
  CreateNoteRequest,
  DismissDuplicateRequest,
  EditSourceRequest,
  EmbeddingConfigRequest,
  type EmbeddingStatus,
  MergeNotebookRequest,
  MergeSourcesRequest,
  MessageToNoteRequest,
  type Notebook,
  type NotebookLanguages,
  OcrSettings,
  type OcrView,
  PatchNotebookRequest,
  PatchNotebookSourceRequest,
  PatchNoteRequest,
  PatchSourceRequest,
  SearchRequest,
  SetAlwaysIncludeRequest,
  type Source,
  type StorageUsage,
} from '@nvx/contracts';
import { Hono } from 'hono';
import { ulid } from 'ulid';
import type { AppEnv } from '../app';
import type { EventBus } from '../events/bus';
import type { FlowStore } from '../flows/store';
import { body } from '../http/body';
import type { KnowledgeClient } from '../knowledge/client';
import type { EmbeddingService } from '../knowledge/embedding';
import type { TombstoneStore } from '../knowledge/integrity';
import { badRequest, notFound } from '../obs/errors';
import { log } from '../obs/logger';
import type { ProRemoval, ProTrashEvent } from '../pro/types';
import type { RunStore } from '../runs/engine';
import { ancestorPath } from '../threads/path';
import { asTree, type ThreadRepo, textOf } from '../threads/repo';
import { sourcesOf as listSources, NotebookDeleter } from './delete';
import type { NotebookMergeService } from './merge';
import { editNote } from './note-edit';
import type { NotebookRecord, NotebookRepo } from './repo';

export interface NotebookRouteDeps {
  workspaceId: string;
  notebooks: NotebookRepo;
  threads: ThreadRepo;
  kn: KnowledgeClient;
  /** Deleting a notebook keeps its flows as inactive workspace drafts. */
  flowStore?: Pick<FlowStore, 'orphan'>;
  /** Its checked claims go with the notebook, the ones it shared included (SI1). */
  verdictCache?: Pick<import('../factcheck/cache').VerdictCache, 'clear'>;
  /** A deleted or merged source leaves its name behind, for answers that cited it (track G). */
  tombstones?: TombstoneStore;
  /** Merging one notebook into another (docs/notebooks.md); absent: the routes answer 404. */
  merge?: NotebookMergeService;
  /** Deleting a notebook with its contents refuses while a thread of it is answering. */
  runs?: Pick<RunStore, 'activeForThread'>;
  /** A folder bound to a deleted notebook is marked dismissed, so Claude Code sync leaves it gone. */
  claudeCode?: { dismissNotebook(notebookId: string): Promise<unknown> };
  /** Told when a source is merged away, for whoever keeps copies (Pro). A deletion is `trashed`, not this. */
  gone?: (e: ProRemoval) => Promise<unknown> | unknown;
  /** Which model searches by meaning, and what changing it takes (SR4). */
  embedding?: EmbeddingService;
  /** What the sources use on disk, with the part earlier versions hold for citations (SR2). */
  storage?: () => Promise<StorageUsage>;
  /** Told when a notebook, note or source is deleted and now waits in Recently deleted (Pro). */
  trashed?: (e: ProTrashEvent) => Promise<unknown> | unknown;
  /** The Cockpit hears `notebook.deleted`. */
  bus?: Pick<EventBus, 'publish'>;
  /** S2: what "Always include" does for a notebook now (what fitted, what is left out, the warning). */
  alwaysState?: (notebookId: string) => Promise<AlwaysIncludeState>;
}

type Stats = { sources: number; ready: number; chunks: number };

const enc = encodeURIComponent;

export function notebookRoutes(deps: NotebookRouteDeps) {
  const r = new Hono<AppEnv>();
  const { notebooks, kn, workspaceId } = deps;

  const notebook = async (id: string) => {
    const n = await notebooks.get(id);
    if (!n || n.workspace_id !== workspaceId) throw notFound('That notebook');
    return n;
  };

  /** The knowledge service lists as a bare array; the API always answers { items }. */
  const sourcesOf = (id: string): Promise<Source[]> => listSources(kn, id);

  const stats = (id: string): Promise<Stats> =>
    kn.get<Stats>(`/notebooks/${enc(id)}/stats`).catch(() => ({ sources: 0, ready: 0, chunks: 0 }));

  /** Sources in each notebook of this workspace, from Knowledge in one call; a Knowledge that is down counts none. */
  const sourceCountsOf = (): Promise<Record<string, number>> =>
    kn
      .get<Record<string, number>>(`/notebooks/source-counts?workspace_id=${enc(workspaceId)}`)
      .catch(() => ({}));

  const out = async (
    n: NotebookRecord,
    counts?: { threads?: number; notes?: number; sources?: number },
  ): Promise<Notebook> => ({
    id: n.id,
    title: n.title,
    description: n.description,
    icon: n.icon,
    color: n.color,
    pinned: n.pinned_at !== null,
    grounded: n.grounded,
    check_on_web: n.check_on_web,
    critical: n.critical,
    share_checks: n.share_checks,
    sources_mode: n.sources_mode,
    always_include: n.always_include.map((m) => m.source_id),
    archived_at: n.archived_at,
    last_opened_at: n.last_opened_at,
    created_at: n.created_at,
    updated_at: n.updated_at,
    counts: {
      sources: counts?.sources ?? (await stats(n.id)).sources,
      threads: counts?.threads ?? 0,
      notes: counts?.notes ?? 0,
    },
  });

  /* ---- Notebooks -------------------------------------------------------- */

  r.get('/notebooks', async (c) => {
    const list = await notebooks.list(workspaceId);
    // Three questions, however many notebooks there are: the sources of every notebook come in one answer.
    const [threadCounts, noteCounts, sourceCounts] = await Promise.all([
      deps.threads.countByNotebook(workspaceId),
      notebooks.noteCounts(workspaceId),
      sourceCountsOf(),
    ]);
    const items = await Promise.all(
      list.map((n) =>
        out(n, {
          threads: threadCounts.get(n.id) ?? 0,
          notes: noteCounts.get(n.id) ?? 0,
          sources: sourceCounts[n.id] ?? 0,
        }),
      ),
    );
    return c.json({ items, next_cursor: null });
  });

  r.post('/notebooks', async (c) => {
    const req = await body(c, CreateNotebookRequest);
    const n = await notebooks.create({ id: `nbk_${ulid()}`, workspace_id: workspaceId, ...req });
    return c.json(await out(n, { sources: 0 }), 201);
  });

  r.get('/notebooks/:id', async (c) => {
    const n = await notebook(c.req.param('id'));
    const opened = (await notebooks.patch(n.id, { opened: true })) ?? n;
    const [threadCounts, noteCounts] = await Promise.all([
      deps.threads.countByNotebook(workspaceId),
      notebooks.noteCounts(workspaceId),
    ]);
    return c.json(
      await out(opened, { threads: threadCounts.get(n.id) ?? 0, notes: noteCounts.get(n.id) ?? 0 }),
    );
  });

  r.patch('/notebooks/:id', async (c) => {
    const n = await notebook(c.req.param('id'));
    const req = await body(c, PatchNotebookRequest);
    const next = await notebooks.patch(n.id, req);
    return c.json(await out(next ?? n));
  });

  const deleterFor = () =>
    new NotebookDeleter({
      workspaceId,
      notebooks,
      threads: deps.threads,
      kn,
      ...(deps.runs && { runs: deps.runs }),
    });

  // What would stop a delete: the runs going in this notebook's threads. The Cockpit asks first (CX1b).
  r.get('/notebooks/:id/live-runs', async (c) => {
    const n = await notebook(c.req.param('id'));
    return c.json({ items: await deleterFor().liveRuns(n) });
  });

  r.delete('/notebooks/:id', async (c) => {
    const n = await notebook(c.req.param('id'));
    const deleter = new NotebookDeleter({
      workspaceId,
      notebooks,
      threads: deps.threads,
      kn,
      ...(deps.runs && { runs: deps.runs }),
      ...(deps.flowStore && { flowStore: deps.flowStore }),
      ...(deps.verdictCache && { verdictCache: deps.verdictCache }),
      ...(deps.tombstones && { tombstones: deps.tombstones }),
      ...(deps.claudeCode && { claudeCode: deps.claudeCode }),
      ...(deps.trashed && { trashed: deps.trashed }),
      ...(deps.bus && { bus: deps.bus }),
    });
    // ?contents=delete: "delete it with everything in it". ?sources=delete is the older name for it.
    if (c.req.query('contents') === 'delete' || c.req.query('sources') === 'delete')
      return c.json(await deleter.withContents(n));
    await deleter.plain(n);
    return c.body(null, 204);
  });

  /* ---- Merging a notebook into this one ---------------------------------- */

  const merger = () => {
    if (!deps.merge) throw notFound('Merging notebooks');
    return deps.merge;
  };

  r.get('/notebooks/:id/merge-preview', async (c) => {
    const from = c.req.query('from');
    if (!from) throw badRequest('from: which notebook to merge into this one');
    return c.json(await merger().preview(c.req.param('id'), from));
  });

  r.post('/notebooks/:id/merge', async (c) => {
    const req = await body(c, MergeNotebookRequest);
    return c.json(await merger().apply(c.req.param('id'), req), 201);
  });

  r.get('/notebooks/:id/merges', async (c) => c.json({ items: await merger().list(c.req.param('id')) }));

  r.post('/notebook-merges/:id/undo', async (c) => c.json(await merger().undo(c.req.param('id'))));

  /* ---- A notebook's sources ---------------------------------------------- */

  r.get('/notebooks/:id/sources', async (c) => {
    const n = await notebook(c.req.param('id'));
    return c.json({ items: await sourcesOf(n.id), next_cursor: null });
  });

  /** The languages its sources are in, and whether the embedder reads them all well (track G). */
  r.get('/notebooks/:id/languages', async (c) => {
    const n = await notebook(c.req.param('id'));
    return c.json(
      await kn.get<NotebookLanguages>(`/notebooks/${enc(n.id)}/languages?workspace_id=${enc(workspaceId)}`),
    );
  });

  const link = async (notebookId: string, sourceId: string, level?: string) => {
    const n = await notebook(notebookId);
    return kn.put<Source>(
      `/notebooks/${enc(n.id)}/sources/${enc(sourceId)}`,
      level ? { context_level: level } : {},
    );
  };

  r.put('/notebooks/:id/sources/:sid', async (c) => {
    const req = (await c.req.json().catch(() => ({}))) as { context_level?: string };
    return c.json(await link(c.req.param('id'), c.req.param('sid'), req.context_level));
  });

  r.patch('/notebooks/:id/sources/:sid', async (c) => {
    const req = await body(c, PatchNotebookSourceRequest);
    return c.json(await link(c.req.param('id'), c.req.param('sid'), req.context_level));
  });

  r.post('/notebooks/:id/sources', async (c) => {
    const req = (await c.req.json()) as { source_id?: string; context_level?: string };
    if (!req.source_id) throw badRequest('source_id: which source to add');
    return c.json(await link(c.req.param('id'), req.source_id, req.context_level), 201);
  });

  r.delete('/notebooks/:id/sources/:sid', async (c) => {
    const n = await notebook(c.req.param('id'));
    await kn.del(`/notebooks/${enc(n.id)}/sources/${enc(c.req.param('sid'))}`);
    // A source taken out of the notebook is no longer "always included" in it.
    await notebooks.setAlways(n.id, c.req.param('sid'), false);
    return c.body(null, 204);
  });

  /* ---- Always include (S2) ----------------------------------------------- */

  const alwaysState = async (notebookId: string): Promise<AlwaysIncludeState> => {
    if (!deps.alwaysState) throw notFound('Always include');
    return deps.alwaysState(notebookId);
  };

  r.get('/notebooks/:id/always-include', async (c) => {
    const n = await notebook(c.req.param('id'));
    return c.json(await alwaysState(n.id));
  });

  r.put('/notebooks/:id/sources/:sid/always-include', async (c) => {
    const n = await notebook(c.req.param('id'));
    const req = await body(c, SetAlwaysIncludeRequest);
    const sid = c.req.param('sid');
    // Only a source of this notebook can be marked (turning it off is always allowed).
    if (req.on && !(await sourcesOf(n.id)).some((s) => s.id === sid))
      throw notFound('That source in this notebook');
    await notebooks.setAlways(n.id, sid, req.on);
    return c.json(await alwaysState(n.id));
  });

  /* ---- Notes ---------------------------------------------------------- */

  r.get('/notebooks/:id/notes', async (c) => {
    const n = await notebook(c.req.param('id'));
    return c.json({ items: await notebooks.notes(n.id), next_cursor: null });
  });

  r.post('/notebooks/:id/notes', async (c) => {
    const n = await notebook(c.req.param('id'));
    const req = await body(c, CreateNoteRequest);
    const note = await notebooks.createNote({
      id: `not_${ulid()}`,
      notebook_id: n.id,
      kind: 'human',
      title: req.title,
      content_md: req.content_md,
    });
    return c.json(note, 201);
  });

  const ownNote = async (id: string) => {
    const note = await notebooks.getNote(id);
    if (!note) throw notFound('That note');
    await notebook(note.notebook_id);
    return note;
  };

  r.patch('/notes/:id', async (c) => {
    const note = await ownNote(c.req.param('id'));
    const req = await body(c, PatchNoteRequest);
    // NB3: words are saved from the revision read, or refused with the note as it is (409).
    return c.json((await editNote(notebooks, note.id, req, 'person')) ?? note);
  });

  r.delete('/notes/:id', async (c) => {
    const note = await ownNote(c.req.param('id'));
    await notebooks.removeNote(note.id);
    try {
      await deps.trashed?.({ kind: 'note', id: note.id, notebookId: note.notebook_id });
    } catch (err) {
      log.warn({ err: err instanceof Error ? err.message : String(err) }, 'trash notice failed');
    }
    return c.body(null, 204);
  });

  r.post('/messages/:id/to-note', async (c) => {
    const req = await body(c, MessageToNoteRequest);
    const m = await deps.threads.getMessage(c.req.param('id'));
    if (!m || m.deleted_at) throw notFound('That message');
    const t = await deps.threads.getThread(m.thread_id);
    if (!t || t.workspace_id !== workspaceId) throw notFound('That message');
    const n = await notebook(req.notebook_id);
    const text = textOf(m.parts).trim();
    if (!text) throw badRequest('That message has no text to keep');
    const firstLine =
      text
        .split('\n')
        .find((l) => l.trim())
        ?.replace(/^#+\s*/, '') ?? 'Kept answer';
    const note = await notebooks.createNote({
      id: `not_${ulid()}`,
      notebook_id: n.id,
      kind: m.role === 'assistant' ? 'ai' : 'human',
      title: req.title ?? (firstLine.length > 80 ? `${firstLine.slice(0, 79)}…` : firstLine),
      content_md: text,
      from_message_id: m.id,
    });
    return c.json(note, 201);
  });

  /* ---- Sources -------------------------------------------------------- */

  /** A thread's active branch as markdown, to add as a source. */
  const transcript = async (threadId: string): Promise<{ title: string; text: string }> => {
    const t = await deps.threads.getThread(threadId);
    if (!t || t.workspace_id !== workspaceId) throw notFound('That thread');
    const all = asTree(await deps.threads.messages(t.id));
    const byId = new Map(all.map((m) => [m.id, m] as const));
    const head = t.active_head_id && byId.has(t.active_head_id) ? t.active_head_id : all.at(-1)?.id;
    const path = head ? ancestorPath(byId, head) : [];
    const text = path
      .filter((m) => m.role === 'user' || m.role === 'assistant')
      .map((m) => `## ${m.role === 'user' ? 'Question' : 'Answer'}\n\n${textOf(m.parts).trim()}`)
      .join('\n\n');
    if (!text.trim()) throw badRequest('That thread has nothing in it yet');
    return { title: t.title, text: `# ${t.title}\n\n${text}` };
  };

  r.post('/sources', async (c) => {
    const type = c.req.header('content-type') ?? '';
    if (type.startsWith('multipart/form-data')) {
      const form = await c.req.formData();
      const file = form.get('file');
      if (!(file instanceof File)) throw badRequest('file: choose a file to add');
      const notebookId = form.get('notebook_id');
      if (typeof notebookId === 'string' && notebookId) await notebook(notebookId);
      const fwd = new FormData();
      fwd.set('file', file, file.name);
      fwd.set('workspace_id', workspaceId);
      if (typeof notebookId === 'string' && notebookId) fwd.set('notebook_ids', notebookId);
      const title = form.get('title');
      if (typeof title === 'string' && title.trim()) fwd.set('title', title.trim());
      const res = await kn.stream('POST', '/sources/upload', { body: fwd });
      return c.json(await res.json(), 201);
    }
    const req = await body(c, AddSourceRequest);
    if (req.notebook_id) await notebook(req.notebook_id);
    const thread = req.kind === 'thread' && req.thread_id ? await transcript(req.thread_id) : null;
    const created = await kn.post<Source>('/sources', {
      workspace_id: workspaceId,
      kind: req.kind,
      ...(req.url && { url: req.url }),
      ...(thread ? { text: thread.text, thread_id: req.thread_id, title: req.title ?? thread.title } : {}),
      ...(req.kind === 'text' && { text: req.text }),
      ...(req.title && !thread && { title: req.title }),
      notebook_ids: req.notebook_id ? [req.notebook_id] : [],
    });
    return c.json(created, 201);
  });

  r.get('/sources/duplicates', async (c) =>
    c.json(await kn.get(`/duplicates?workspace_id=${enc(workspaceId)}`)),
  );

  /** A source about to go: its name, so answers that cited it can still say what it was. */
  const beforeRemoval = async (sourceId: string): Promise<Source | null> =>
    deps.tombstones ? kn.get<Source>(`/sources/${enc(sourceId)}`).catch(() => null) : null;
  const bury = async (s: Source | null, reason: 'deleted' | 'merged', mergedInto: string | null = null) => {
    if (!s || !deps.tombstones) return;
    await deps.tombstones.record({
      source_id: s.id,
      workspace_id: workspaceId,
      title: s.title,
      kind: s.kind,
      reason,
      merged_into: mergedInto,
    });
  };

  r.post('/sources/merge', async (c) => {
    const req = await body(c, MergeSourcesRequest);
    const dropped = await beforeRemoval(req.drop_id);
    const merged = await kn.post('/sources/merge', req);
    await bury(dropped, 'merged', req.keep_id);
    // The source that was folded away is gone as far as anything pointing at it is concerned.
    try {
      await deps.gone?.({ kind: 'source', id: req.drop_id });
    } catch (err) {
      log.warn({ err: err instanceof Error ? err.message : String(err) }, 'removal notice failed');
    }
    return c.json(merged);
  });

  r.post('/sources/duplicates/dismiss', async (c) => {
    const req = await body(c, DismissDuplicateRequest);
    return c.json(await kn.post('/duplicates/dismiss', req));
  });

  r.get('/sources/:id', async (c) => c.json(await kn.get<Source>(`/sources/${enc(c.req.param('id'))}`)));

  r.patch('/sources/:id', async (c) => {
    const req = await body(c, PatchSourceRequest);
    return c.json(await kn.patch<Source>(`/sources/${enc(c.req.param('id'))}`, req));
  });

  r.delete('/sources/:id', async (c) => {
    const gone = await beforeRemoval(c.req.param('id'));
    await kn.del(`/sources/${enc(c.req.param('id'))}`);
    await bury(gone, 'deleted');
    try {
      await deps.trashed?.({ kind: 'source', id: c.req.param('id'), notebookId: null });
    } catch (err) {
      log.warn({ err: err instanceof Error ? err.message : String(err) }, 'trash notice failed');
    }
    return c.body(null, 204);
  });

  /** ?version= on a source's text or original: a whole number from 1, or nothing (the current version). */
  const versionQuery = (c: { req: { query(name: string): string | undefined } }): string => {
    const v = c.req.query('version');
    if (v === undefined || v === '') return '';
    if (!/^[1-9]\d{0,6}$/.test(v)) throw badRequest('version: a whole number from 1');
    return `version=${v}`;
  };

  r.get('/sources/:id/content', async (c) => {
    const v = versionQuery(c);
    return c.json(await kn.get(`/sources/${enc(c.req.param('id'))}/content${v ? `?${v}` : ''}`));
  });

  r.get('/sources/:id/file', async (c) => {
    const v = versionQuery(c);
    const res = await kn.stream('GET', `/sources/${enc(c.req.param('id'))}/file${v ? `?${v}` : ''}`, {
      signal: c.req.raw.signal,
    });
    const headers = new Headers();
    for (const h of ['content-type', 'content-length', 'content-disposition', 'last-modified', 'etag'])
      if (res.headers.get(h)) headers.set(h, res.headers.get(h) as string);
    // An original file is shown, never run: no sniffing, no scripts.
    headers.set('x-content-type-options', 'nosniff');
    headers.set(
      'content-security-policy',
      "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox",
    );
    return new Response(res.body, { status: 200, headers });
  });

  r.post('/sources/:id/retry', async (c) =>
    c.json(await kn.post(`/sources/${enc(c.req.param('id'))}/retry`)),
  );

  /* ---- Versions of a source: replace a file, compare, use one again (SR2) --- */

  // A new file for a source that is a file. The old version answers until the new one is read.
  r.post('/sources/:id/replace', async (c) => {
    const form = await c.req.formData().catch(() => null);
    const file = form?.get('file');
    if (!(file instanceof File)) throw badRequest('file: choose the new file');
    const fwd = new FormData();
    fwd.set('file', file, file.name);
    fwd.set('workspace_id', workspaceId);
    const res = await kn.stream('POST', `/sources/${enc(c.req.param('id'))}/replace`, { body: fwd });
    return c.json(await res.json());
  });
  // S5: new text for a pasted-text source, as a new version. A citation keeps the version it quoted.
  r.post('/sources/:id/edit', async (c) => {
    const req = await body(c, EditSourceRequest);
    return c.json(
      await kn.post(`/sources/${enc(c.req.param('id'))}/edit`, { text: req.text, workspace_id: workspaceId }),
    );
  });
  // Undo while the new file is still being read, and "Dismiss" after a replace failed.
  r.post('/sources/:id/replace/cancel', async (c) =>
    c.json(await kn.post<Source>(`/sources/${enc(c.req.param('id'))}/replace/cancel`)),
  );
  // Make an earlier version current again, as a replace from its stored original.
  r.post('/sources/:id/versions/:v/use', async (c) => {
    if (!/^[1-9]\d{0,6}$/.test(c.req.param('v'))) throw badRequest('v: a whole number from 1');
    return c.json(
      await kn.post(`/sources/${enc(c.req.param('id'))}/versions/${c.req.param('v')}/use`, {
        workspace_id: workspaceId,
      }),
    );
  });
  r.get('/sources/:id/versions', async (c) =>
    c.json(await kn.get(`/sources/${enc(c.req.param('id'))}/versions`)),
  );
  r.get('/sources/:id/diff', async (c) => {
    const [from, to] = [c.req.query('from'), c.req.query('to')];
    if (!from || !to || !/^[1-9]\d{0,6}$/.test(from) || !/^[1-9]\d{0,6}$/.test(to))
      throw badRequest('from and to: two version numbers to compare');
    return c.json(await kn.get(`/sources/${enc(c.req.param('id'))}/diff?from=${from}&to=${to}`));
  });
  // What the sources use on disk, and how much of the earlier versions answers cite.
  if (deps.storage) {
    const storage = deps.storage;
    r.get('/knowledge/storage', async (c) => c.json(await storage()));
  }
  // SR1: read a scanned PDF with OCR, whatever the setting says; and the setting itself (Settings → Sources).
  r.post('/sources/:id/ocr', async (c) => c.json(await kn.post(`/sources/${enc(c.req.param('id'))}/ocr`)));
  r.get('/knowledge/ocr', async (c) => c.json(await kn.get<OcrView>('/maintenance/ocr')));
  r.put('/knowledge/ocr', async (c) =>
    c.json(await kn.put<OcrView>('/maintenance/ocr', await body(c, OcrSettings))),
  );
  r.post('/sources/:id/refetch', async (c) =>
    c.json(await kn.post(`/sources/${enc(c.req.param('id'))}/refetch`)),
  );

  /* ---- Embeddings: the active model and a background re-embed ----------- */

  r.get('/knowledge/embeddings', async (c) => c.json(await kn.get<EmbeddingStatus>('/embeddings')));
  // Look for a changed embedding model now rather than within the minute.
  r.post('/knowledge/embeddings/check', async (c) =>
    c.json(await kn.post<EmbeddingStatus>('/embeddings/check')),
  );
  // SR4: choose the model, see what changing it takes, stop and carry on. Changing it is the paired
  // browser's alone (http/localAuth.ts): a provider or a node moves passages off this computer.
  if (deps.embedding) {
    const embedding = deps.embedding;
    r.get('/knowledge/embeddings/config', async (c) => c.json(await embedding.view()));
    r.put('/knowledge/embeddings/config', async (c) =>
      c.json(await embedding.set(await body(c, EmbeddingConfigRequest))),
    );
    r.get('/knowledge/embeddings/estimate', async (c) => {
      const model = c.req.query('model');
      if (!model) throw badRequest('model: which embedding model to estimate');
      return c.json(await embedding.estimate(model));
    });
    r.post('/knowledge/embeddings/cancel', async (c) => c.json(await embedding.cancel()));
    r.post('/knowledge/embeddings/resume', async (c) => c.json(await embedding.resume()));
  }

  /* ---- Search ----------------------------------------------------------- */

  r.post('/search', async (c) => {
    const req = await body(c, SearchRequest);
    if (req.notebook_id) await notebook(req.notebook_id);
    return c.json(await kn.post('/search', { ...req, workspace_id: workspaceId }));
  });

  return r;
}
