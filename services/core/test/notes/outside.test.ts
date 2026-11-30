/**
 * NK1a item 6 (changed outside Ancile): a note file edited, renamed or deleted by another program (Obsidian, an
 * editor, a git client) is noticed on the next read by its hash, the index and the row are brought up to date, and
 * the history says "Changed outside NVX Ancile". A save made before it was noticed never overwrites it.
 */
import { rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { parseNoteFile } from '../../src/notes/format';
import { actorOf } from '../../src/notes/git';
import { type Rig, readNoteFile, rig, writeNoteFile } from './support';

let r: Rig;
afterEach(() => r?.cleanup());

const make = async (title: string, content_md: string) =>
  (
    await r.repo.createNote({
      id: `not_${title.replace(/\W/g, '')}x`,
      notebook_id: 'nbk_a',
      kind: 'human',
      title,
      content_md,
    })
  ).id;

describe('a note changed outside NVX Ancile', () => {
  it('is noticed on the next read, brought up to date, and recorded in the history', async () => {
    r = await rig();
    const id = await make('Journal', 'Monday.');
    const path = `alpha/journal--${id}.md`;
    const theirs = (await readNoteFile(r, path)).replace(
      'Monday.',
      'Monday.\n\nTuesday, written in Obsidian.',
    );
    await writeNoteFile(r, path, theirs);

    const b = await r.reads.briefing(id, { notebookId: 'nbk_a' });
    expect(b.changed_outside).toBe(true);
    expect(b.note.content_md).toBe('Monday.\n\nTuesday, written in Obsidian.');
    expect(b.note.revision).toBe(2);
    expect(b.history[0]).toMatchObject({ op: 'outside', summary: 'Changed outside NVX Ancile' });
    expect(b.history[0]?.actor).toEqual({ kind: 'system', why: 'outside' });
    // Their bytes are what is committed: nothing was reformatted.
    expect(await readNoteFile(r, path)).toBe(theirs);
    expect(await r.gitRun('show', 'HEAD:' + path)).toBe(theirs);
    expect(b.provenance).toBe('mixed');
    // The index and the list follow.
    expect((await r.reads.search('obsidian', { notebookId: 'nbk_a' })).map((h) => h.note_id)).toEqual([id]);

    // Read again: nothing changed since, so nothing more is committed.
    const head = (await r.gitRun('rev-parse', 'HEAD')).trim();
    const again = await r.reads.briefing(id, { notebookId: 'nbk_a' });
    expect(again.changed_outside).toBe(false);
    expect((await r.gitRun('rev-parse', 'HEAD')).trim()).toBe(head);
  });

  it('is noticed when the other program committed it too, by its own history', async () => {
    r = await rig();
    const id = await make('Ledger', 'one');
    const path = `alpha/ledger--${id}.md`;
    await writeNoteFile(r, path, (await readNoteFile(r, path)).replace('one', 'one two'));
    await r.gitRun('add', path);
    await r.gitRun(
      '-c',
      'user.name=Else',
      '-c',
      'user.email=else@example.invalid',
      'commit',
      '-q',
      '-m',
      'their commit',
    );
    const b = await r.reads.briefing(id, { notebookId: 'nbk_a' });
    expect(b.changed_outside).toBe(true);
    expect(b.note.content_md).toBe('one two');
    const [latest] = await r.git.history(id, 1);
    expect(actorOf(latest?.trailers ?? {})).toEqual({ kind: 'system', why: 'outside' });
  });

  it('reads a file saved with a byte order mark and Windows line endings, without doubling its front matter', async () => {
    r = await rig();
    const id = await make('Notepad', 'one');
    const path = `alpha/notepad--${id}.md`;
    const text = (await readNoteFile(r, path)).replace('one', 'one\ntwo').replace(/\n/g, '\r\n');
    await writeNoteFile(r, path, `﻿${text}`);
    const b = await r.reads.briefing(id, { notebookId: 'nbk_a' });
    expect(b.note.content_md).toBe('one\r\ntwo');
    expect(b.note.title).toBe('Notepad');
    await r.repo.patchNote(id, { content_md: 'one\r\ntwo\r\nthree', base_revision: b.note.revision });
    const file = await readNoteFile(r, path);
    expect(file.match(/^---/gm)).toHaveLength(2);
    expect(parseNoteFile(file).body).toBe('one\r\ntwo\r\nthree');
  });

  it('reads a title or a pin changed in the front matter', async () => {
    r = await rig();
    const id = await make('Old name', 'body');
    const path = `alpha/old-name--${id}.md`;
    await writeNoteFile(
      r,
      path,
      (await readNoteFile(r, path)).replace('title: Old name', 'title: New name\npinned: true'),
    );
    const b = await r.reads.briefing(id, { notebookId: 'nbk_a' });
    expect(b.note).toMatchObject({ title: 'New name', pinned: true });
    expect(b.note.content_md).toBe('body');
  });

  it('follows a file another program renamed or moved, by the id in its name', async () => {
    r = await rig();
    const id = await make('Roamer', 'where am I');
    await rename(
      join(r.git.root, `alpha/roamer--${id}.md`),
      join(r.git.root, `alpha/Roamer (renamed)--${id}.md`),
    );
    const b = await r.reads.briefing(id, { notebookId: 'nbk_a' });
    expect(b.note.content_md).toBe('where am I');
    expect(b.path).toBe(`alpha/Roamer (renamed)--${id}.md`);
    expect(b.changed_outside).toBe(true);
    // A later save by Ancile writes back to the title's own file name.
    await r.repo.patchNote(id, { content_md: 'found you', base_revision: b.note.revision });
    expect(await r.git.files()).toEqual([`alpha/roamer--${id}.md`]);
  });

  it('treats a file another program deleted as a deleted note, kept in Recently deleted', async () => {
    r = await rig();
    const id = await make('Vanish', 'bye');
    await rm(join(r.git.root, `alpha/vanish--${id}.md`));
    await expect(r.reads.briefing(id, { notebookId: 'nbk_a' })).rejects.toMatchObject({
      code: 'note.not_found',
    });
    expect((await r.repo.deletedNotes('wsp_test')).map((d) => d.id)).toEqual([id]);
    // And it can come back with what it held.
    expect((await r.repo.restoreNote(id))?.content_md).toBe('bye');
    expect(parseNoteFile(await readNoteFile(r, `alpha/vanish--${id}.md`)).body).toBe('bye');
  });

  it('never lets a save overwrite it: the save is refused with the outside text, and the file keeps it', async () => {
    r = await rig();
    const id = await make('Contested', 'base');
    const path = `alpha/contested--${id}.md`;
    await writeNoteFile(r, path, (await readNoteFile(r, path)).replace('base', 'changed by another tool'));
    const res = await r.call('PATCH', `/notes/${id}`, { content_md: 'my version', base_revision: 1 });
    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: { code: string; context: { note: { content_md: string } } } };
    expect(body.error.code).toBe('note.stale_revision');
    expect(body.error.context.note.content_md).toBe('changed by another tool');
    expect(parseNoteFile(await readNoteFile(r, path)).body).toBe('changed by another tool');
    // The outside change is in history, so nothing was lost either way.
    expect((await r.git.history(id, 10)).map((c) => c.trailers['Ancile-Op']?.[0])).toEqual([
      'outside',
      'create',
    ]);
  });

  it('tells an agent that reads the note', async () => {
    r = await rig();
    const id = await make('Heads up', 'zzz');
    const path = `alpha/heads-up--${id}.md`;
    await writeNoteFile(r, path, (await readNoteFile(r, path)).replace('zzz', 'zzz, changed elsewhere'));
    const out = (await r.tools.get('note_read')?.execute(
      { id },
      {
        idempotencyKey: 'k',
        signal: new AbortController().signal,
        scope: { notebookId: 'nbk_a' },
      },
    )) as { note?: string; revision: number };
    expect(out.note).toMatch(/changed by another program/);
    expect(out.revision).toBe(2);
  });
});
