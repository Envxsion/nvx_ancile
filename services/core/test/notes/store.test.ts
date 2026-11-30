/**
 * NK1a item 1 (the store), through the notes routes the Cockpit calls and real git in a temp folder: a note is a
 * markdown file with front matter in its notebook's folder, every change is one commit naming who made it, the
 * names are safe on Windows, the database rows can be rebuilt from the files, and a write git refuses leaves
 * nothing behind.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseNoteFile } from '../../src/notes/format';
import { actorOf } from '../../src/notes/git';
import { filesIn, type Rig, readNoteFile, rig, writeNoteFile } from './support';

let r: Rig;
afterEach(() => r?.cleanup());

const create = async (title: string, content_md = 'Hello') => {
  const res = await r.call('POST', '/notebooks/nbk_a/notes', { title, content_md });
  expect(res.status).toBe(201);
  return (await res.json()) as { id: string; revision: number; title: string };
};

describe('the store', () => {
  it('keeps a new note as a markdown file with front matter, in its notebook folder, in one commit by you', async () => {
    r = await rig();
    const note = await create('Meeting notes', 'Agenda');
    const [path] = await filesIn(r);
    expect(path).toBe(`alpha/meeting-notes--${note.id}.md`);
    const file = parseNoteFile(await readNoteFile(r, path as string));
    expect(file.front).toMatchObject({ id: note.id, title: 'Meeting notes', kind: 'human' });
    expect(file.body).toBe('Agenda');
    const history = await r.git.history(note.id, 5);
    expect(history).toHaveLength(1);
    expect(history[0]?.subject).toMatch(/^notes\(create\)/);
    expect(actorOf(history[0]?.trailers ?? {})).toEqual({ kind: 'person' });
  });

  it('writes an edit as one more commit, and a rename moves the file and keeps the history', async () => {
    r = await rig();
    const note = await create('Draft');
    const edit = await r.call('PATCH', `/notes/${note.id}`, { content_md: 'Second', base_revision: 1 });
    expect(edit.status).toBe(200);
    const renamed = await r.call('PATCH', `/notes/${note.id}`, { title: 'Final', base_revision: 2 });
    expect(renamed.status).toBe(200);
    expect(await filesIn(r)).toEqual([`alpha/final--${note.id}.md`]);
    const file = parseNoteFile(await readNoteFile(r, `alpha/final--${note.id}.md`));
    expect(file.front.title).toBe('Final');
    expect(file.body).toBe('Second');
    expect((await r.git.history(note.id, 10)).map((c) => c.trailers['Ancile-Op']?.[0])).toEqual([
      'edit',
      'edit',
      'create',
    ]);
  });

  it('refuses a stale save with the note as it is, and writes nothing', async () => {
    r = await rig();
    const note = await create('Plan', 'v1');
    await r.call('PATCH', `/notes/${note.id}`, { content_md: 'v2', base_revision: 1 });
    const before = await r.git.history(note.id, 10);
    const stale = await r.call('PATCH', `/notes/${note.id}`, { content_md: 'mine', base_revision: 1 });
    expect(stale.status).toBe(409);
    const body = (await stale.json()) as {
      error: { code: string; context: { note: { content_md: string } } };
    };
    expect(body.error.code).toBe('note.stale_revision');
    expect(body.error.context.note.content_md).toBe('v2');
    expect(await r.git.history(note.id, 10)).toHaveLength(before.length);
    expect(parseNoteFile(await readNoteFile(r, `alpha/plan--${note.id}.md`)).body).toBe('v2');
  });

  it('lets Obsidian open [[Title]] (the title is an alias), and keeps the aliases a person added', async () => {
    r = await rig();
    const note = await create('First name');
    const path = `alpha/first-name--${note.id}.md`;
    expect(parseNoteFile(await readNoteFile(r, path)).front.extra.aliases).toEqual(['First name']);
    // The person adds an alias of their own in Obsidian; the next save keeps it and follows a rename.
    await writeNoteFile(
      r,
      path,
      (await readNoteFile(r, path)).replace('aliases:\n  - First name', 'aliases:\n  - First name\n  - mine'),
    );
    await r.call('PATCH', `/notes/${note.id}`, { title: 'Second name', base_revision: 1 });
    const front = parseNoteFile(await readNoteFile(r, `alpha/second-name--${note.id}.md`)).front;
    expect(front.extra.aliases).toEqual(['Second name', 'mine']);
  });

  it('keeps pinning in the file without counting it as new words', async () => {
    r = await rig();
    const note = await create('Pinned thing');
    const res = await r.call('PATCH', `/notes/${note.id}`, { pinned: true });
    const saved = (await res.json()) as { revision: number; pinned: boolean };
    expect(saved).toMatchObject({ revision: 1, pinned: true });
    expect(parseNoteFile(await readNoteFile(r, `alpha/pinned-thing--${note.id}.md`)).front.pinned).toBe(true);
  });

  it('gives titles Windows reserves, or that differ only in letter case, their own safe files', async () => {
    r = await rig();
    const a = await create('Plan');
    const b = await create('plan');
    const c = await create('CON');
    const d = await create('what? why: how*');
    const names = (await filesIn(r)).map((p) => p.split('/')[1] as string);
    expect(new Set(names.map((n) => n.toLowerCase())).size).toBe(4);
    expect(names.some((n) => /^(con|prn|aux|nul)(\.|--)/i.test(n))).toBe(false);
    for (const n of names) expect(n).not.toMatch(/[<>:"|?*]/);
    expect([a.id, b.id, c.id, d.id].every((id) => names.some((n) => n.endsWith(`--${id}.md`)))).toBe(true);
  });

  it('names an agent, its run and its model in the commit', async () => {
    r = await rig();
    const note = await create('Shared');
    await r.svc.patch(
      note.id,
      { content_md: 'agent wrote this', base_revision: 1 },
      { kind: 'agent', name: 'agent:coder', run_id: 'run_42', model: 'claude-test-1' },
    );
    const [latest] = await r.git.history(note.id, 1);
    expect(actorOf(latest?.trailers ?? {})).toEqual({
      kind: 'agent',
      name: 'agent:coder',
      run_id: 'run_42',
      model: 'claude-test-1',
    });
  });

  it('leaves the row and the folder as they were when git refuses the write', async () => {
    r = await rig();
    const note = await create('Safe');
    const spy = vi.spyOn(r.git, 'apply').mockRejectedValueOnce(new Error('index.lock exists'));
    const res = await r.call('PATCH', `/notes/${note.id}`, { content_md: 'lost?', base_revision: 1 });
    expect(res.status).toBe(500);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('note.folder_failed');
    spy.mockRestore();
    expect((await r.inner.getNote(note.id))?.content_md).toBe('Hello');
    expect(parseNoteFile(await readNoteFile(r, `alpha/safe--${note.id}.md`)).body).toBe('Hello');
    // And a refused create leaves no row behind.
    const again = vi.spyOn(r.git, 'apply').mockRejectedValueOnce(new Error('disk full'));
    const made = await r.call('POST', '/notebooks/nbk_a/notes', { title: 'Never', content_md: '' });
    expect(made.status).toBe(500);
    again.mockRestore();
    expect((await r.inner.notes('nbk_a')).map((n) => n.title)).toEqual(['Safe']);
  });

  it('lets one of two saves from the same revision win, and refuses the other with the winner’s text', async () => {
    r = await rig();
    const note = await create('Race', 'start');
    const save = (text: string) =>
      r.call('PATCH', `/notes/${note.id}`, { content_md: text, base_revision: 1 });
    const [a, b] = await Promise.all([save('from A'), save('from B')]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const winner = a.status === 200 ? 'from A' : 'from B';
    expect(parseNoteFile(await readNoteFile(r, `alpha/race--${note.id}.md`)).body).toBe(winner);
    const loser = (await (a.status === 409 ? a : b).json()) as {
      error: { context: { note: { content_md: string } } };
    };
    expect(loser.error.context.note.content_md).toBe(winner);
    expect((await r.git.history(note.id, 10)).map((c) => c.trailers['Ancile-Op']?.[0])).toEqual([
      'edit',
      'create',
    ]);
  });

  it('brings a file up to its row when a crash left the file behind', async () => {
    r = await rig();
    const note = await create('Crashy', 'before');
    // The row was saved, and the file was not (as if Core stopped between the two writes).
    await r.inner.patchNote(note.id, { content_md: 'after', base_revision: 1 });
    const b = await r.reads.briefing(note.id, { notebookId: 'nbk_a' });
    expect(b.changed_outside).toBe(false);
    expect(parseNoteFile(await readNoteFile(r, `alpha/crashy--${note.id}.md`)).body).toBe('after');
    expect((await r.git.history(note.id, 1))[0]?.trailers['Ancile-Op']).toEqual(['repair']);
    expect((await r.gitRun('status', '--porcelain')).trim()).toBe('');
  });

  it('makes the rows and the index again from the files alone', async () => {
    r = await rig();
    const one = await create('One', 'first [[Two]]');
    const two = await create('Two', 'second');
    await r.call('PATCH', `/notes/${two.id}`, { pinned: true });
    r.inner.noteMap.clear();
    await r.index.dropFiles();
    expect(await r.inner.notes('nbk_a')).toEqual([]);
    const out = await r.move.rebuild();
    expect(out).toMatchObject({ indexed: 2, created: 2 });
    const back = await r.inner.notes('nbk_a');
    expect(back.map((n) => [n.id, n.title, n.content_md, n.pinned]).sort()).toEqual(
      [
        [one.id, 'One', 'first [[Two]]', false],
        [two.id, 'Two', 'second', true],
      ].sort(),
    );
    expect((await r.index.outgoing(one.id))[0]).toMatchObject({ kind: 'note', to_id: two.id });
  });

  it('moves a note’s file into its new notebook’s folder when a merge (or its undo) changed the notebook under it', async () => {
    r = await rig({
      notebooks: [
        { id: 'nbk_a', title: 'Alpha' },
        { id: 'nbk_b', title: 'Beta' },
      ],
    });
    const note = await create('Merged in', 'words');
    // A merge changes core.notes directly, in SQL; nothing tells the notes module.
    await r.inner.moveNote(note.id, 'nbk_b');
    expect(await filesIn(r)).toEqual([`alpha/merged-in--${note.id}.md`]);
    const read = await r.reads.briefing(note.id, { notebookId: 'nbk_b' });
    expect(read.path).toBe(`beta/merged-in--${note.id}.md`);
    expect(await filesIn(r)).toEqual([`beta/merged-in--${note.id}.md`]);
    expect((await r.git.history(note.id, 1))[0]?.trailers['Ancile-Op']).toEqual(['move']);
    // And the undo puts it back.
    await r.inner.moveNote(note.id, 'nbk_a');
    expect((await r.reads.briefing(note.id, { notebookId: 'nbk_a' })).path).toBe(
      `alpha/merged-in--${note.id}.md`,
    );
  });

  it('takes a notebook’s files with it when the notebook is purged, and leaves the others’ alone', async () => {
    r = await rig({
      notebooks: [
        { id: 'nbk_a', title: 'Alpha' },
        { id: 'nbk_b', title: 'Beta' },
      ],
    });
    const keep = await create('Keep me');
    const mk = (title: string) =>
      r.repo.createNote({
        id: `not_${title}x`,
        notebook_id: 'nbk_b',
        kind: 'human',
        title,
        content_md: title,
      });
    const [one, two] = [await mk('One'), await mk('Two')];
    await r.repo.removeNote(one.id);
    expect(await r.repo.remove('nbk_b')).toBe(true);
    // Deleting the notebook keeps its notes' files, so Restore finds them as they were.
    expect(await filesIn(r)).toContain(`beta/two--${two.id}.md`);
    expect(await r.repo.purge('nbk_b')).toBe(true);
    expect(await filesIn(r)).toEqual([`alpha/keep-me--${keep.id}.md`]);
    expect((await r.index.files()).map((f) => f.note_id)).toEqual([keep.id]);
    expect((await r.gitRun('status', '--porcelain')).trim()).toBe('');
  });

  it('deletes by removing the file, and Recently deleted brings it back with its words', async () => {
    r = await rig();
    const note = await create('Gone for now', 'keep me');
    expect((await r.call('DELETE', `/notes/${note.id}`)).status).toBe(204);
    expect(await filesIn(r)).toEqual([]);
    const deleted = await r.repo.deletedNotes(WS_ID);
    expect(deleted.map((d) => d.id)).toEqual([note.id]);
    const back = await r.repo.restoreNote(note.id);
    expect(back?.content_md).toBe('keep me');
    expect(await filesIn(r)).toEqual([`alpha/gone-for-now--${note.id}.md`]);
    const ops = (await r.git.history(note.id, 10)).map((c) => c.trailers['Ancile-Op']?.[0]);
    expect(ops).toEqual(['restore', 'delete', 'create']);
  });
});

const WS_ID = 'wsp_test';
