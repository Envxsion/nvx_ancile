/**
 * NK1a: the notes routes the Cockpit uses beyond the list and the editor: a note as a briefing, comments,
 * suggestions you accept or dismiss, search, and where the notes are kept. Accepting a suggestion and moving the
 * notes are the paired browser's alone.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { accessFor } from '../../src/http/localAuth';
import { type Rig, rig } from './support';

let r: Rig;
afterEach(() => r?.cleanup());

const make = async (title: string, content_md: string) =>
  (await (await r.call('POST', '/notebooks/nbk_a/notes', { title, content_md })).json()) as { id: string };

describe('the notes routes', () => {
  it('answers a note as a briefing, with its history, links and comments', async () => {
    r = await rig();
    const a = await make('Target', 'first');
    await make('Pointer', 'see [[Target]]');
    expect(
      (await r.call('POST', `/notes/${a.id}/comments`, { body: 'Check the date', anchor: 'first' })).status,
    ).toBe(201);
    const b = (await (await r.call('GET', `/notes/${a.id}/briefing`)).json()) as {
      note: { title: string };
      backlinks: { title: string }[];
      comments: { id: string; body: string; author: { kind: string } }[];
      history: { summary: string }[];
      path: string;
    };
    expect(b.note.title).toBe('Target');
    expect(b.backlinks.map((x) => x.title)).toEqual(['Pointer']);
    expect(b.comments[0]).toMatchObject({ body: 'Check the date', author: { kind: 'person' } });
    expect(b.history[0]?.summary).toBe('You created this');
    expect(b.path).toBe(`alpha/target--${a.id}.md`);
    // Resolving it takes it off the open list.
    expect((await r.call('POST', `/notes/${a.id}/comments/${b.comments[0]?.id}/resolve`)).status).toBe(200);
    const after = (await (await r.call('GET', `/notes/${a.id}/briefing`)).json()) as { comments: unknown[] };
    expect(after.comments).toEqual([]);
    expect((await r.call('GET', '/notes/not_missing/briefing')).status).toBe(404);
    const hist = (await (await r.call('GET', `/notes/${a.id}/history`)).json()) as { items: unknown[] };
    expect(hist.items).toHaveLength(1);
  });

  it('lets you accept or dismiss a suggestion, once', async () => {
    r = await rig();
    const a = await make('Draft', 'Teh cat sat.');
    const agent = { kind: 'agent', name: 'agent:coder', run_id: 'run_1', model: 'm' } as const;
    const s1 = await r.conv.propose(a.id, { notebookId: 'nbk_a' }, { find: 'Teh', replace: 'The' }, agent);
    const s2 = await r.conv.propose(a.id, { notebookId: 'nbk_a' }, { find: 'sat', replace: 'slept' }, agent);
    const ok = await r.call('POST', `/notes/suggestions/${s1.id}/decide`, { accept: true });
    expect(ok.status).toBe(200);
    expect(((await ok.json()) as { note: { content_md: string } }).note.content_md).toBe('The cat sat.');
    expect((await r.call('POST', `/notes/suggestions/${s2.id}/decide`, { accept: false })).status).toBe(200);
    expect((await r.inner.getNote(a.id))?.content_md).toBe('The cat sat.');
    // Decided already.
    const again = await r.call('POST', `/notes/suggestions/${s1.id}/decide`, { accept: true });
    expect(again.status).toBe(404);
    expect(((await again.json()) as { error: { code: string } }).error.code).toBe('note.suggestion_gone');
  });

  it('refuses a suggestion that no longer fits, and changes nothing', async () => {
    r = await rig();
    const a = await make('Draft', 'one two');
    const s = await r.conv.propose(
      a.id,
      { notebookId: 'nbk_a' },
      { find: 'two', replace: '2' },
      { kind: 'agent', name: null, run_id: null, model: null },
    );
    await r.call('PATCH', `/notes/${a.id}`, { content_md: 'one three', base_revision: 1 });
    const res = await r.call('POST', `/notes/suggestions/${s.id}/decide`, { accept: true });
    expect(res.status).toBe(409);
    // Both changed the same words, so it is a conflict to put together side by side (NK2a), not a plain refusal.
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('note.suggestion_conflict');
    expect((await r.inner.getNote(a.id))?.content_md).toBe('one three');
  });

  it('searches, and says where the notes are kept', async () => {
    r = await rig();
    const a = await make('Gardening', 'tomatoes and basil');
    const hits = (await (await r.call('GET', '/notes/search?q=tomatoes')).json()) as {
      items: { note_id: string }[];
    };
    expect(hits.items.map((h) => h.note_id)).toEqual([a.id]);
    expect((await r.call('GET', '/notes/search')).status).toBe(400);
    const s = (await (await r.call('GET', '/notes/storage')).json()) as {
      mode: string;
      notes: number;
      files: number;
      folder: string;
    };
    expect(s).toMatchObject({ mode: 'files', notes: 1, files: 1 });
    expect(s.folder).toContain('notes');
  });

  it('moves the notes back to rows and forward again from the storage route', async () => {
    r = await rig();
    await make('One', '1');
    const back = (await (await r.call('POST', '/notes/storage', { mode: 'rows' })).json()) as {
      mode: string;
      files: number;
    };
    expect(back).toMatchObject({ mode: 'rows', files: 0 });
    const fwd = (await (await r.call('POST', '/notes/storage', { mode: 'files' })).json()) as {
      mode: string;
      files: number;
    };
    expect(fwd).toMatchObject({ mode: 'files', files: 1 });
    expect((await r.call('POST', '/notes/storage/rebuild')).status).toBe(200);
  });

  it('keeps accepting and moving to the paired browser; comments are open to the key like notes', () => {
    expect(accessFor('POST', '/notes/suggestions/nsg_1/decide')).toBe('session');
    expect(accessFor('POST', '/notes/storage')).toBe('session');
    expect(accessFor('POST', '/notes/storage/rebuild')).toBe('session');
    expect(accessFor('POST', '/notes/not_1/comments')).not.toBe('session');
    expect(accessFor('GET', '/notes/not_1/briefing')).not.toBe('session');
  });
});
