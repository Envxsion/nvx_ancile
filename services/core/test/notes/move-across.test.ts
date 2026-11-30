/**
 * NK1a item 2 (move across): notes that were rows get files with their ids, once, and the old rows stay; today's
 * UI keeps working on the files (create, edit, rename, delete, restore, and the stale-save check, now against the
 * file's last commit); and moving back is tested.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { parseNoteFile } from '../../src/notes/format';
import { actorOf } from '../../src/notes/git';
import { filesIn, type Rig, readNoteFile, rig, writeNoteFile } from './support';

let r: Rig;
afterEach(() => r?.cleanup());

/** Notes as they were before NK1a: rows only, no files, and the storage mode never set. */
async function legacy() {
  r = await rig({
    files: false,
    notebooks: [
      { id: 'nbk_a', title: 'Alpha' },
      { id: 'nbk_b', title: 'Beta' },
    ],
  });
  const a = await r.inner.createNote({
    id: 'not_legacyA',
    notebook_id: 'nbk_a',
    kind: 'human',
    title: 'Old idea',
    content_md: 'one',
  });
  const b = await r.inner.createNote({
    id: 'not_legacyB',
    notebook_id: 'nbk_a',
    kind: 'ai',
    title: 'Kept answer',
    content_md: 'two',
    from_message_id: 'msg_1',
  });
  const c = await r.inner.createNote({
    id: 'not_legacyC',
    notebook_id: 'nbk_b',
    kind: 'human',
    title: 'Elsewhere',
    content_md: 'three',
  });
  await r.inner.patchNote(c.id, { pinned: true });
  return { a, b, c };
}

describe('moving notes to files', () => {
  it('gives each note a file with its own id, one commit per notebook, and leaves the rows', async () => {
    const { a, b, c } = await legacy();
    // Before the move the list is the rows, and a new note makes no file.
    expect(await filesIn(r)).toEqual([]);
    const out = await r.move.migrate();
    expect(out.moved).toBe(3);
    expect(await filesIn(r)).toEqual([
      `alpha/kept-answer--${b.id}.md`,
      `alpha/old-idea--${a.id}.md`,
      `beta/elsewhere--${c.id}.md`,
    ]);
    const kept = parseNoteFile(await readNoteFile(r, `alpha/kept-answer--${b.id}.md`));
    expect(kept.front).toMatchObject({ id: b.id, kind: 'ai', from_message: 'msg_1', title: 'Kept answer' });
    expect(kept.body).toBe('two');
    expect(parseNoteFile(await readNoteFile(r, `beta/elsewhere--${c.id}.md`)).front.pinned).toBe(true);
    // One commit per notebook (plus the one that starts the folder), each naming the move as its author.
    const log = (await r.gitRun('log', '--format=%s')).trim().split('\n');
    expect(log.filter((s) => s.startsWith('notes(migrate)'))).toHaveLength(2);
    const [first] = await r.git.history(a.id, 1);
    expect(actorOf(first?.trailers ?? {})).toEqual({ kind: 'system', why: 'migration' });
    // The old rows are still there, unchanged, with their ids.
    expect((await r.inner.notes('nbk_a')).map((n) => n.id).sort()).toEqual([a.id, b.id].sort());
    expect(await r.inner.getNote(c.id)).toMatchObject({ title: 'Elsewhere', revision: 1, pinned: true });
  });

  it('moves a big notebook in one commit, however many paths that is (the command line is not the limit)', async () => {
    r = await rig({ files: false });
    for (let i = 0; i < 700; i++)
      await r.inner.createNote({
        id: `not_bulk${String(i).padStart(4, '0')}`,
        notebook_id: 'nbk_a',
        kind: 'human',
        title: `A fairly long note title to make the paths long ${i}`,
        content_md: `body ${i}`,
      });
    const out = await r.move.migrate();
    expect(out.moved).toBe(700);
    expect(await filesIn(r)).toHaveLength(700);
    expect(
      (await r.gitRun('log', '--format=%s'))
        .trim()
        .split('\n')
        .filter((s) => s.startsWith('notes(migrate)')),
    ).toHaveLength(1);
    expect((await r.gitRun('status', '--porcelain')).trim()).toBe('');
  }, 60_000);

  it('runs once: a second run, or a restart, writes nothing more', async () => {
    await legacy();
    await r.move.ensure();
    const before = (await r.gitRun('rev-parse', 'HEAD')).trim();
    await r.move.ensure();
    expect(await r.move.migrate()).toMatchObject({ moved: 0 });
    expect((await r.gitRun('rev-parse', 'HEAD')).trim()).toBe(before);
    expect((await r.index.storage())?.mode).toBe('files');
  });

  it('carries on from where a move stopped, skipping the notes that already have files', async () => {
    const { a } = await legacy();
    // A move that died after the first note: its file and index row exist, the other two have none.
    await r.svc.lock(() => r.svc.adoptMany([{ ...a }], 'partial'));
    expect(await filesIn(r)).toHaveLength(1);
    expect((await r.move.migrate()).moved).toBe(2);
    expect(await filesIn(r)).toHaveLength(3);
  });

  it('keeps today’s UI working on the files: create, edit, rename, delete and restore', async () => {
    await legacy();
    await r.move.ensure();
    const made = (await (
      await r.call('POST', '/notebooks/nbk_a/notes', { title: 'Fresh', content_md: 'new' })
    ).json()) as { id: string };
    expect(
      (await r.call('PATCH', `/notes/${made.id}`, { content_md: 'edited', base_revision: 1 })).status,
    ).toBe(200);
    expect((await r.call('PATCH', `/notes/${made.id}`, { title: 'Fresher', base_revision: 2 })).status).toBe(
      200,
    );
    const list = (await (await r.call('GET', '/notebooks/nbk_a/notes')).json()) as {
      items: { id: string; title: string }[];
    };
    expect(list.items.map((n) => n.title).sort()).toEqual(['Fresher', 'Kept answer', 'Old idea']);
    expect((await r.call('DELETE', '/notes/not_legacyA')).status).toBe(204);
    expect((await filesIn(r)).some((p) => p.includes('not_legacyA'))).toBe(false);
    await r.repo.restoreNote('not_legacyA');
    expect((await filesIn(r)).some((p) => p.includes('not_legacyA'))).toBe(true);
    expect((await r.inner.getNote('not_legacyA'))?.content_md).toBe('one');
  });

  it('checks a save against the file’s last commit: a change committed by another program makes it stale', async () => {
    const { a } = await legacy();
    await r.move.ensure();
    const path = `alpha/old-idea--${a.id}.md`;
    // Another program (the person's own git client, say) edits the file and commits it.
    const text = (await readNoteFile(r, path)).replace('one', 'one, changed elsewhere');
    await writeNoteFile(r, path, text);
    await r.gitRun('add', path);
    await r.gitRun(
      '-c',
      'user.name=Else',
      '-c',
      'user.email=else@example.invalid',
      'commit',
      '-q',
      '-m',
      'edit in another tool',
    );
    const stale = await r.call('PATCH', `/notes/${a.id}`, { content_md: 'mine', base_revision: 1 });
    expect(stale.status).toBe(409);
    const body = (await stale.json()) as {
      error: { code: string; context: { note: { content_md: string } } };
    };
    expect(body.error.code).toBe('note.stale_revision');
    expect(body.error.context.note.content_md).toBe('one, changed elsewhere');
    // And by the version itself: a writer that read the first commit is refused for the same reason.
    const first = (await r.git.history(a.id, 10)).at(-1)?.sha as string;
    await expect(
      r.svc.patch(
        a.id,
        { content_md: 'again', base_revision: 2 },
        { kind: 'person' },
        { base_version: first },
      ),
    ).rejects.toMatchObject({
      code: 'note.stale_revision',
    });
  });

  it('moves back: files leave the folder, rows keep the latest words (a hand edit too), and nothing moves forward on restart', async () => {
    const { a, b } = await legacy();
    await r.move.ensure();
    await r.call('PATCH', `/notes/${b.id}`, { content_md: 'two, edited here', base_revision: 1 });
    const path = `alpha/old-idea--${a.id}.md`;
    await writeNoteFile(r, path, (await readNoteFile(r, path)).replace('one', 'one, edited by hand'));
    const out = await r.move.moveBack();
    expect(out.moved).toBe(3);
    expect(await filesIn(r)).toEqual([]);
    expect((await r.inner.getNote(a.id))?.content_md).toBe('one, edited by hand');
    expect((await r.inner.getNote(b.id))?.content_md).toBe('two, edited here');
    expect((await r.index.storage())?.mode).toBe('rows');
    // In rows mode the UI works on the rows alone and a restart leaves it that way.
    const made = (await (
      await r.call('POST', '/notebooks/nbk_a/notes', { title: 'Plain row', content_md: '' })
    ).json()) as { id: string };
    expect(await filesIn(r)).toEqual([]);
    await r.move.ensure();
    expect(await filesIn(r)).toEqual([]);
    // Moving forward again brings every note back, the new one too, under its own id.
    expect((await r.move.migrate()).moved).toBe(4);
    expect((await filesIn(r)).some((p) => p.includes(made.id))).toBe(true);
    // The history of the move is in git: nothing was lost.
    expect((await r.git.history(a.id, 10)).map((c) => c.trailers['Ancile-Op']?.[0])).toEqual([
      'migrate',
      'migrate',
      'outside',
      'migrate',
    ]);
  });
});
