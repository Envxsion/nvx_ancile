/**
 * NK2a on Postgres (migration 0091): the Inbox flag, the notebook setting, what one run suggested and commented,
 * comments marked as sent; and the whole review flow wired the way main.ts wires it, over real rows and a real notes
 * repository: an agent's edit becomes a suggestion, accepting it writes the note as you, an agent-made note is in
 * the Inbox, and the purge plan clears the setting. Runs only with CORE_TEST_DATABASE_URL.
 */

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { NoteSuggestionView } from '@nvx/contracts';
import { Hono } from 'hono';
import postgres, { type Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { AppEnv } from '../../src/app';
import { PgNotebookRepo } from '../../src/notebooks/repo';
import { PgNoteIndex } from '../../src/notes/pg';
import { errorHandler } from '../../src/obs/errors';
import { PgThreadRepo } from '../../src/threads/repo';
import { ToolRegistry } from '../../src/tools/registry';
import { wireNotes } from '../../src/wiring/nk1a';
import { uid } from '../support/stores';

const url = inject('pgUrl');
const owner = inject('pgOwner');

describe.skipIf(!url || !owner)('reviewing notes on Postgres', () => {
  let sql: Sql;
  let dir: string;
  let repo: PgNotebookRepo;
  let index: PgNoteIndex;
  const ws = () => (owner as { workspaceId: string }).workspaceId;
  const agent = (run: string) => ({ kind: 'agent', name: 'agent:coder', run_id: run, model: 'm' }) as const;

  beforeAll(async () => {
    sql = postgres(url as string, { max: 4, onnotice: () => {} });
    dir = await mkdtemp(join(tmpdir(), 'nk2a-pg-'));
    repo = new PgNotebookRepo(sql);
    index = new PgNoteIndex(sql);
  });
  afterAll(async () => {
    await sql.end({ timeout: 5 });
    await rm(dir, { recursive: true, force: true });
  });

  it('keeps the Inbox flag with the file row, and the notebook setting, which the purge plan clears', async () => {
    const book = uid('nbk');
    await repo.create({ id: book, workspace_id: ws(), title: 'Settings' });
    const [a, b] = [uid('not'), uid('not')];
    for (const [id, inbox] of [
      [a, true],
      [b, false],
    ] as const)
      await index.putFile({
        note_id: id,
        notebook_id: book,
        path: `x/${id}.md`,
        hash: 'h',
        commit: 'c',
        tags: [],
        inbox,
      });
    expect(await index.inbox(book)).toEqual([a]);
    await index.putFile({
      note_id: a,
      notebook_id: book,
      path: `x/${a}.md`,
      hash: 'h',
      commit: 'c',
      tags: [],
      inbox: false,
    });
    expect(await index.inbox(book)).toEqual([]);

    expect(await index.agentEdits(book)).toBe('suggest');
    await index.setAgentEdits(book, 'direct');
    expect(await index.agentEdits(book)).toBe('direct');
    await repo.remove(book);
    expect(await repo.purge(book)).toBe(true);
    expect(await index.agentEdits(book)).toBe('suggest');
  });

  it('finds what one run suggested and commented, and marks comments sent once', async () => {
    const book = uid('nbk');
    await repo.create({ id: book, workspace_id: ws(), title: 'Runs' });
    const id = uid('not');
    const at = new Date().toISOString();
    await index.addSuggestion(
      {
        id: uid('nsg'),
        note_id: id,
        author: agent('run_pg_1'),
        find: 'a',
        replace: 'b',
        reason: '',
        base_revision: 1,
        state: 'pending',
        created_at: at,
        decided_at: null,
        base_version: 'abc1234',
        field: 'body',
      },
      book,
    );
    expect((await index.suggestionsByRun('run_pg_1')).map((s) => s.base_version)).toEqual(['abc1234']);
    expect(await index.suggestionsByRun('run_other')).toEqual([]);
    const [c1, c2] = [uid('ncm'), uid('ncm')];
    for (const cid of [c1, c2])
      await index.addComment(
        {
          id: cid,
          note_id: id,
          author: { kind: 'person' },
          body: cid,
          anchor: 'a',
          state: 'open',
          created_at: at,
          resolved_at: null,
          run_id: null,
          sent_at: null,
        },
        book,
      );
    const sent = await index.markCommentsSent(id, [c1], 'run_pg_2');
    expect(sent.map((c) => [c.id, c.run_id])).toEqual([[c1, 'run_pg_2']]);
    expect(sent[0]?.sent_at).toBeTruthy();
    // Once: a second send finds nothing to mark.
    expect(await index.markCommentsSent(id, [c1], 'run_pg_3')).toEqual([]);
    expect((await index.commentsByRun('run_pg_2')).map((c) => c.id)).toEqual([c1]);
    expect((await index.comments(id, 'open')).find((c) => c.id === c2)?.sent_at).toBeNull();
  });

  it('is wired the way main.ts wires it: an agent’s edit waits as a suggestion, accepting it writes the note as you, and its new note is in the Inbox', async () => {
    const book = uid('nbk');
    const threads = new PgThreadRepo(sql);
    const kit = wireNotes({
      sql,
      dataDir: join(dir, 'wired'),
      owner: { workspaceId: ws() },
      scopeStore: { isPrivate: async () => false },
      config: {},
      env: { ANCILE_MEMORY_AUTHOR_NAME: 'Test', ANCILE_MEMORY_AUTHOR_EMAIL: 'test@example.invalid' },
      memory: () => undefined,
    });
    const registry = new ToolRegistry();
    kit.bind({ tools: registry, threads, move: false });
    await kit.notebooks.create({ id: book, workspace_id: ws(), title: 'Review wired' });
    const mine = await kit.notebooks.createNote({
      id: uid('not'),
      notebook_id: book,
      kind: 'human',
      title: 'My note',
      content_md: 'one two three',
    });
    const ctx = {
      idempotencyKey: 'k',
      signal: new AbortController().signal,
      scope: { notebookId: book },
      runId: uid('run'),
    };
    const edit = (await registry
      .get('note_edit')
      ?.execute({ id: mine.id, find: 'two', replace: '2' }, ctx)) as {
      suggested: boolean;
    };
    expect(edit.suggested).toBe(true);
    expect((await kit.notebooks.getNote(mine.id))?.content_md).toBe('one two three');

    const app = new Hono<AppEnv>();
    app.onError(errorHandler);
    app.route('/', kit.routes);
    const list = (await (await app.request(`/notes/${mine.id}/suggestions`)).json()) as {
      items: NoteSuggestionView[];
    };
    expect(list.items[0]).toMatchObject({ fit: 'clean', at: 4 });
    const sid = list.items[0]?.suggestion.id as string;
    const done = await app.request(`/notes/suggestions/${sid}/decide`, {
      method: 'POST',
      body: JSON.stringify({ accept: true }),
      headers: { 'content-type': 'application/json' },
    });
    expect(done.status).toBe(200);
    expect((await kit.notebooks.getNote(mine.id))?.content_md).toBe('one 2 three');
    const [latest] = await kit.service.deps.git.history(mine.id, 1);
    expect(latest?.trailers['Ancile-Actor']).toEqual(['person']);

    const made = (await registry
      .get('note_create')
      ?.execute({ title: 'Agent made', content_md: 'x' }, ctx)) as {
      id: string;
    };
    expect(await new PgNoteIndex(sql).inbox(book)).toEqual([made.id]);
    const inbox = (await (await app.request(`/notes/inbox?notebook_id=${book}`)).json()) as {
      note_ids: string[];
    };
    expect(inbox.note_ids).toEqual([made.id]);
  });
});
