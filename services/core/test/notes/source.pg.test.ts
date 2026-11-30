/**
 * ------------------------------------------------------------------
 *  Title    |  NK2b on Postgres, wired as main.ts wires it
 *  Ref      |  migrations/0093_notes_context.sql · NK2b
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The migration applies and keeps both note settings
 *           |  apart; and the same wiring main.ts uses (wireNotes,
 *           |  bind) over real rows reads a notebook's notes as
 *           |  passages, checks their citations, proposes memory
 *           |  from a paragraph. (The note-changed event is proved
 *           |  in test/flows/note-nodes.test.ts.)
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
import type { Retriever } from '../../src/conductor/retrieval';
import { PgNoteIndex } from '../../src/notes/pg';
import { errorHandler } from '../../src/obs/errors';
import { PgThreadRepo } from '../../src/threads/repo';
import { ToolRegistry } from '../../src/tools/registry';
import { wireNotes } from '../../src/wiring/nk1a';
import { uid } from '../support/stores';

const url = inject('pgUrl');
const owner = inject('pgOwner');

const empty: Retriever = { search: async () => ({ hits: [], mode: 'hybrid', embedder: null, ms: 1 }) };

describe.skipIf(!url || !owner)('NK2b on Postgres', () => {
  let sql: Sql;
  let dir: string;

  beforeAll(async () => {
    sql = postgres(url as string, { max: 4, onnotice: () => {} });
    dir = await mkdtemp(join(tmpdir(), 'nk2b-pg-'));
  });
  afterAll(async () => {
    await sql.end({ timeout: 5 });
    await rm(dir, { recursive: true, force: true });
  });

  it('keeps the two settings of a notebook apart, and a notebook with none says own and suggest', async () => {
    const index = new PgNoteIndex(sql);
    const nb = uid('nbk');
    expect(await index.noteContext(nb)).toBe('own');
    await index.setNoteContext(nb, 'linked');
    expect(await index.noteContext(nb)).toBe('linked');
    expect(await index.agentEdits(nb)).toBe('suggest');
    await index.setAgentEdits(nb, 'direct');
    expect(await index.noteContext(nb)).toBe('linked');
    expect(await index.agentEdits(nb)).toBe('direct');
    await index.setNoteContext(nb, 'off');
    expect(await index.agentEdits(nb)).toBe('direct');
    // The column refuses anything but its three words.
    await expect(
      sql`update core.note_settings set context = 'everyone' where notebook_id = ${nb}`,
    ).rejects.toThrow();
    // A purged notebook takes its settings with it (the NK2a purge plan clears the row).
    await index.dropNotebook(nb);
    expect(await index.noteContext(nb)).toBe('own');
  });

  it('wired like main.ts: notes are passages, cited, and proposed for memory, over real rows', async () => {
    const ws = (owner as { workspaceId: string }).workspaceId;
    const threads = new PgThreadRepo(sql);
    const proposed: { text: string; targetPath: string; provenance: string; proposeOnly?: boolean }[] = [];
    const kit = wireNotes({
      sql,
      dataDir: join(dir, 'wired'),
      owner: { workspaceId: ws },
      scopeStore: { isPrivate: async () => false },
      config: {},
      env: { ANCILE_MEMORY_AUTHOR_NAME: 'Test', ANCILE_MEMORY_AUTHOR_EMAIL: 'test@example.invalid' },
      memory: () => undefined,
    });
    kit.bind({
      tools: new ToolRegistry(),
      threads,
      move: false,
      memory: {
        consider: async (c) => {
          proposed.push(c);
          return { id: 'mpr_pg', status: 'proposed' } as never;
        },
      },
    });
    const book = uid('nbk');
    await kit.notebooks.create({ id: book, workspace_id: ws, title: 'Wired' });
    const note = await kit.notebooks.createNote({
      id: uid('not'),
      notebook_id: book,
      kind: 'human',
      title: 'Pump notes',
      content_md: 'Prime the pump first.\n\nThe pump seal is replaced every 600 running hours.',
    });

    // Item 1: the search a turn makes also reads the notebook's notes.
    const res = await kit
      .retriever(empty)
      .search({ workspaceId: ws, notebookId: book, query: 'How often is the pump seal replaced?', k: 8 });
    expect(res.hits.map((h) => h.chunk_id)).toEqual([`note:${note.id}:2`]);
    // ...and the citation check knows them.
    const [check] = await kit
      .integrity(undefined)
      .check([{ ref: `note:${note.id}:2`, source_id: note.id, text_sha256: null }]);
    expect(check).toMatchObject({ state: 'current', source_title: 'Pump notes' });

    // Its setting is read from the row: off means nothing is read.
    const app = new Hono();
    app.onError(errorHandler);
    app.route('/', kit.routes as never);
    const put = await app.request(`/notebooks/${book}/note-settings`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ context: 'off' }),
    });
    expect(put.status).toBe(200);
    expect(((await put.json()) as { context: string }).context).toBe('off');
    expect(
      (
        await kit
          .retriever(empty)
          .search({ workspaceId: ws, notebookId: book, query: 'How often is the pump seal replaced?', k: 8 })
      ).hits,
    ).toEqual([]);

    // Item 2: propose as memory through the bound memory module: only a proposal.
    const mem = await app.request(`/notes/${note.id}/memory`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ paragraph: 2 }),
    });
    expect(mem.status).toBe(201);
    expect(await mem.json()).toMatchObject({ result: 'proposed', proposal_id: 'mpr_pg' });
    expect(proposed[0]).toMatchObject({
      provenance: 'source_content',
      proposeOnly: true,
      text: 'The pump seal is replaced every 600 running hours.',
    });

    // The person's own add, and the briefing still reads.
    const add = await app.request(`/notes/${note.id}/append`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ text: 'Check the gauge.' }),
    });
    expect(add.status).toBe(200);
    expect((await kit.notebooks.getNote(note.id))?.content_md).toContain('Check the gauge.');
  });
});
