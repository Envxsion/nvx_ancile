/**
 * ------------------------------------------------------------------
 *  Title    |  The notes index on Postgres
 *  Ref      |  migrations/0084_notes_files.sql · NK1a
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Full-text search over core.notes, the edge table with
 *           |  its backlinks, comments, suggestions and the storage
 *           |  mode, against a real database; and the whole notes
 *           |  module over real rows: rows move to files with their
 *           |  ids, search finds them, the purge plan removes the
 *           |  index.
 *  How      |  Runs only with CORE_TEST_DATABASE_URL (test/support/
 *           |  pg-setup.ts migrates a throwaway database).
 * ------------------------------------------------------------------
 */

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Hono } from 'hono';
import postgres, { type Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { AppEnv } from '../../src/app';
import { PgMergeStore } from '../../src/notebooks/merge-store';
import { PgNotebookRepo } from '../../src/notebooks/repo';
import { FilesNotebookRepo } from '../../src/notes/files-repo';
import { NotesGit } from '../../src/notes/git';
import { NotesMove } from '../../src/notes/move';
import { PgNoteIndex } from '../../src/notes/pg';
import { NotesService } from '../../src/notes/service';
import { PgThreadRepo } from '../../src/threads/repo';
import { ToolRegistry } from '../../src/tools/registry';
import { wireNotes } from '../../src/wiring/nk1a';
import { uid } from '../support/stores';

const url = inject('pgUrl');
const owner = inject('pgOwner');

describe.skipIf(!url || !owner)('notes on Postgres', () => {
  let sql: Sql;
  let dir: string;
  let repo: PgNotebookRepo;
  let index: PgNoteIndex;
  let nb: string;
  let other: string;

  beforeAll(async () => {
    sql = postgres(url as string, { max: 4, onnotice: () => {} });
    dir = await mkdtemp(join(tmpdir(), 'nk1a-pg-'));
    repo = new PgNotebookRepo(sql);
    index = new PgNoteIndex(sql);
    nb = uid('nbk');
    other = uid('nbk');
    const ws = (owner as { workspaceId: string }).workspaceId;
    await repo.create({ id: nb, workspace_id: ws, title: 'Search me' });
    await repo.create({ id: other, workspace_id: ws, title: 'Elsewhere' });
  });
  afterAll(async () => {
    await sql.end({ timeout: 5 });
    await rm(dir, { recursive: true, force: true });
  });

  it('finds notes by their words, weighs a title match more, and stays inside the notebooks asked for', async () => {
    const a = await repo.createNote({
      id: uid('not'),
      notebook_id: nb,
      kind: 'human',
      title: 'Quarterly report',
      content_md: 'Revenue grew while costs fell.',
    });
    const b = await repo.createNote({
      id: uid('not'),
      notebook_id: nb,
      kind: 'human',
      title: 'Lunch',
      content_md: 'The quarterly report is on Friday.',
    });
    await repo.createNote({
      id: uid('not'),
      notebook_id: other,
      kind: 'human',
      title: 'Quarterly plans',
      content_md: 'quarterly',
    });
    const hits = await index.search({ notebookIds: [nb], query: 'quarterly report', limit: 10 });
    expect(hits.map((h) => h.note_id)).toEqual([a.id, b.id]);
    expect(hits[0]?.score).toBeGreaterThan(hits[1]?.score ?? 0);
    expect(hits[1]?.snippet).toContain('quarterly report');
    // A word's start finds it, as people type.
    expect(
      (await index.search({ notebookIds: [nb], query: 'reven', limit: 10 })).map((h) => h.note_id),
    ).toEqual([a.id]);
    // Only the notebooks asked for, and never a deleted note.
    expect((await index.search({ notebookIds: [other], query: 'quarterly', limit: 10 })).length).toBe(1);
    await repo.removeNote(b.id);
    expect((await index.search({ notebookIds: [nb], query: 'lunch', limit: 10 })).length).toBe(0);
  });

  it('keeps every link as one row, answers backlinks, and resolves a title that arrives later', async () => {
    const from = uid('not');
    const target = uid('not');
    await index.replaceEdges(from, nb, [
      { kind: 'note', to_id: null, text: 'Later title', excerpt: 'see [[Later title]]' },
      { kind: 'thread', to_id: 'thr_9', text: 'thread:thr_9', excerpt: '' },
      { kind: 'note', to_id: target, text: `note:${target}`, excerpt: '' },
    ]);
    expect((await index.outgoing(from)).map((e) => e.kind)).toEqual(['note', 'thread', 'note']);
    expect((await index.incoming(target)).map((e) => e.from_note_id)).toEqual([from]);
    await index.resolveTitle(nb, 'LATER TITLE', 'not_late');
    expect((await index.incoming('not_late')).length).toBe(1);
    // The one write path replaces: a second write leaves no stale rows.
    await index.replaceEdges(from, nb, []);
    expect(await index.outgoing(from)).toEqual([]);
  });

  it('keeps comments and suggestions, and decides a suggestion once', async () => {
    const id = uid('not');
    const author = { kind: 'agent', name: 'agent:coder', run_id: 'run_1', model: 'm' } as const;
    await index.addComment(
      {
        id: uid('ncm'),
        note_id: id,
        author,
        body: 'Check this',
        anchor: 'the date',
        state: 'open',
        created_at: new Date().toISOString(),
        resolved_at: null,
        run_id: null,
        sent_at: null,
      },
      nb,
    );
    const [c] = await index.comments(id, 'open');
    expect(c).toMatchObject({ body: 'Check this', anchor: 'the date', author });
    await index.resolveComment(c?.id as string, id);
    expect(await index.comments(id, 'open')).toEqual([]);
    expect((await index.comments(id))[0]?.state).toBe('resolved');

    const sid = uid('nsg');
    await index.addSuggestion(
      {
        id: sid,
        note_id: id,
        author,
        find: 'a',
        replace: 'b',
        reason: 'typo',
        base_revision: 1,
        state: 'pending',
        created_at: new Date().toISOString(),
        decided_at: null,
        base_version: null,
        field: 'body',
      },
      nb,
    );
    expect((await index.suggestions(id, 'pending')).length).toBe(1);
    expect((await index.decideSuggestion(sid, 'accepted'))?.state).toBe('accepted');
    expect(await index.decideSuggestion(sid, 'dismissed')).toBeUndefined();
  });

  it('is wired the way main.ts wires it: the verbs run through the registry on real rows, and name the run’s model', async () => {
    const ws = (owner as { workspaceId: string }).workspaceId;
    const book = uid('nbk');
    const threads = new PgThreadRepo(sql);
    const kit = wireNotes({
      sql,
      dataDir: join(dir, 'wired'),
      owner: { workspaceId: ws },
      scopeStore: { isPrivate: async () => false },
      config: {},
      env: { ANCILE_MEMORY_AUTHOR_NAME: 'Test', ANCILE_MEMORY_AUTHOR_EMAIL: 'test@example.invalid' },
      memory: () => undefined,
    });
    const registry = new ToolRegistry();
    kit.bind({ tools: registry, overrides: undefined, threads, move: false });
    expect(registry.list().map((t) => t.name)).toContain('note_edit');
    await kit.notebooks.create({ id: book, workspace_id: ws, title: 'Wired' });
    const thr = await threads.createThread({ id: uid('thr'), workspace_id: ws, notebook_id: book });
    const runId = uid('run');
    await threads.insertMessage({
      id: uid('msg'),
      thread_id: thr.id,
      parent_id: null,
      role: 'assistant',
      parts: [],
      status: 'streaming',
      model_id: 'claude-wired-1',
      run_id: runId,
      trace_id: 't',
    });
    const ctx = {
      idempotencyKey: 'k',
      signal: new AbortController().signal,
      scope: { notebookId: book },
      runId,
    };
    const made = (await registry
      .get('note_create')
      ?.execute({ title: 'By an agent', content_md: 'hello' }, ctx)) as {
      id: string;
    };
    const [latest] = await kit.service.deps.git.history(made.id, 1);
    expect(latest?.trailers).toMatchObject({
      'Ancile-Actor': ['agent'],
      'Ancile-Run': [runId],
      'Ancile-Model': ['claude-wired-1'],
    });
    // The routes the Cockpit calls see the same note, as a briefing.
    const app = new Hono<AppEnv>();
    app.route('/', kit.routes);
    const res = await app.request(`/notes/${made.id}/briefing`);
    expect(((await res.json()) as { note: { title: string } }).note.title).toBe('By an agent');
    expect((await kit.reads.search('hello', { notebookId: book }))[0]?.note_id).toBe(made.id);
  });

  it('follows a notebook merge and its undo: the index at once, the folder when the note is next read', async () => {
    const ws = (owner as { workspaceId: string }).workspaceId;
    const [a, b] = [uid('nbk'), uid('nbk')];
    await repo.create({ id: a, workspace_id: ws, title: 'Merge into' });
    await repo.create({ id: b, workspace_id: ws, title: 'Merge from' });
    const git = new NotesGit({
      root: join(dir, 'merge-notes'),
      author: { name: 'Test', email: 'test@example.invalid' },
    });
    const svc = new NotesService({ git, index, rows: repo, workspaceId: ws, isPrivate: async () => false });
    const files = new FilesNotebookRepo(repo, svc);
    const note = await files.createNote({
      id: uid('not'),
      notebook_id: b,
      kind: 'human',
      title: 'Travels',
      content_md: 'x [[Elsewhere]]',
    });
    await index.addComment(
      {
        id: uid('ncm'),
        note_id: note.id,
        author: { kind: 'person' },
        body: 'hi',
        anchor: null,
        state: 'open',
        created_at: new Date().toISOString(),
        resolved_at: null,
        run_id: null,
        sent_at: null,
      },
      b,
    );
    const store = new PgMergeStore(sql);
    const [into, from] = await Promise.all([store.side(a), store.side(b)]);
    const merged = await store.apply({
      id: uid('mrg'),
      workspace_id: ws,
      into: into as never,
      from: from as never,
      scope: { patch: {}, private: false },
      instructions: (into as unknown as { instructions: never }).instructions,
      kn: {} as never,
      memory_commit: null,
      tombstones: [],
      undo_until: new Date(Date.now() + 86_400_000),
      scope_narrowed: [],
    });
    expect((await index.file(note.id))?.notebook_id).toBe(a);
    expect((await index.outgoing(note.id))[0]?.from_notebook_id).toBe(a);
    expect((await index.comments(note.id)).length).toBe(1);
    expect((await svc.sync(note.id)).file?.path).toBe(`merge-into/travels--${note.id}.md`);
    await store.undo(merged.id);
    expect((await index.file(note.id))?.notebook_id).toBe(b);
    expect((await svc.sync(note.id)).file?.path).toBe(`merge-from/travels--${note.id}.md`);
    expect((await git.files()).filter((f) => f.includes(note.id))).toEqual([
      `merge-from/travels--${note.id}.md`,
    ]);
  });

  it('moves rows to files with their ids, once, searches them, and the purge plan clears the index', async () => {
    const ws = (owner as { workspaceId: string }).workspaceId;
    const book = uid('nbk');
    await repo.create({ id: book, workspace_id: ws, title: 'Legacy book' });
    const ids = [uid('not'), uid('not')];
    await repo.createNote({
      id: ids[0] as string,
      notebook_id: book,
      kind: 'human',
      title: 'Old one',
      content_md: 'zebra stripes',
    });
    await repo.createNote({
      id: ids[1] as string,
      notebook_id: book,
      kind: 'ai',
      title: 'Old two',
      content_md: 'links to [[Old one]]',
    });

    const git = new NotesGit({
      root: join(dir, 'notes'),
      author: { name: 'Test', email: 'test@example.invalid' },
    });
    const svc = new NotesService({ git, index, rows: repo, workspaceId: ws, isPrivate: async () => false });
    const move = new NotesMove(svc);
    const first = await move.migrate();
    expect(first.moved).toBeGreaterThanOrEqual(2);
    const again = await move.migrate();
    expect(again.moved).toBe(0);
    expect((await index.storage())?.mode).toBe('files');
    const files = (await index.files()).filter((f) => f.notebook_id === book);
    expect(files.map((f) => f.note_id).sort()).toEqual([...ids].sort());
    for (const f of files) expect(f.path.startsWith('legacy-book/')).toBe(true);
    // The link made it into the edge table from the one path.
    expect((await index.incoming(ids[0] as string)).map((e) => e.from_note_id)).toEqual([ids[1]]);
    expect((await index.search({ notebookIds: [book], query: 'zebra', limit: 5 }))[0]?.note_id).toBe(ids[0]);

    // Editing through the files repository keeps the file and the row together.
    const files2 = new FilesNotebookRepo(repo, svc);
    const saved = await files2.patchNote(ids[0] as string, {
      content_md: 'zebra stripes and spots',
      base_revision: 1,
    });
    expect(saved?.revision).toBe(2);
    expect((await git.history(ids[0] as string, 5)).length).toBe(2);

    // Removing the notebook for good clears every index table through the purge plan.
    await repo.remove(book);
    expect(await repo.purge(book)).toBe(true);
    const [left] = await sql<{ n: number }[]>`
      select (select count(*) from core.note_files where notebook_id = ${book})::int +
             (select count(*) from core.note_edges where notebook_id = ${book})::int as n`;
    expect(left?.n).toBe(0);
  });
});
