/**
 * NB3: a note's words are never written over newer ones. A write names the revision it was made
 * from; one made from an older revision is refused and changes nothing, whoever wrote it (a person
 * through the route, an agent through editNote). Same behaviour from the in-memory repository and
 * from Postgres, where the check and the write are one statement.
 */
import { AncileError, type Note } from '@nvx/contracts';
import { beforeEach, expect, it } from 'vitest';
import { editNote } from '../../src/notebooks/note-edit';
import { MemoryNotebookRepo, type NotebookRepo, PgNotebookRepo } from '../../src/notebooks/repo';
import { eachBackend, uid } from '../support/stores';

/** The error a write is refused with, or null when it went through. */
async function refusal(run: () => Promise<unknown>): Promise<AncileError | null> {
  try {
    await run();
    return null;
  } catch (err) {
    if (err instanceof AncileError) return err;
    throw err;
  }
}

eachBackend('note revisions', (backend) => {
  let notebooks: NotebookRepo;
  let nbk: string;

  beforeEach(async () => {
    const b = backend();
    notebooks = b.sql ? new PgNotebookRepo(b.sql) : new MemoryNotebookRepo();
    nbk = uid('nbk');
    await notebooks.create({ id: nbk, workspace_id: b.owner.workspaceId, title: `Notes ${nbk}` });
  });

  const note = (content_md = 'Prime first'): Promise<Note> =>
    notebooks.createNote({ id: uid('not'), notebook_id: nbk, kind: 'human', title: 'Idea', content_md });

  it('starts at revision 1 and moves it by one for each save that changes the words', async () => {
    const n = await note();
    expect(n.revision).toBe(1);
    const second = await notebooks.patchNote(n.id, {
      content_md: 'Prime first, then steam',
      base_revision: 1,
    });
    expect(second).toMatchObject({ revision: 2, content_md: 'Prime first, then steam' });
    const third = await notebooks.patchNote(n.id, { title: 'Idea two', base_revision: 2 });
    expect(third).toMatchObject({ revision: 3, title: 'Idea two' });
    // The same words again are not a change.
    const same = await notebooks.patchNote(n.id, { title: 'Idea two', base_revision: 3 });
    expect(same?.revision).toBe(3);
    expect((await notebooks.getNote(n.id))?.revision).toBe(3);
  });

  it('refuses a save from an older revision, returns the note as it is, and writes nothing', async () => {
    const n = await note();
    await notebooks.patchNote(n.id, { content_md: 'Their newer text', base_revision: 1 });
    const err = await refusal(() =>
      notebooks.patchNote(n.id, { content_md: 'My older draft', base_revision: 1 }),
    );
    expect(err).toMatchObject({ code: 'note.stale_revision', status: 409 });
    const carried = err?.context.note as Note;
    expect(carried).toMatchObject({ id: n.id, revision: 2, content_md: 'Their newer text' });
    expect(err?.context).toMatchObject({ base_revision: 1, current_revision: 2 });
    expect(await notebooks.getNote(n.id)).toMatchObject({ revision: 2, content_md: 'Their newer text' });
  });

  it('a stale save of words the note already has is not a conflict', async () => {
    const n = await note();
    await notebooks.patchNote(n.id, { content_md: 'Agreed text', base_revision: 1 });
    const again = await notebooks.patchNote(n.id, { content_md: 'Agreed text', base_revision: 1 });
    expect(again).toMatchObject({ revision: 2, content_md: 'Agreed text' });
  });

  it('refuses words that come with no revision, and pinning needs none', async () => {
    const n = await note();
    expect(await refusal(() => notebooks.patchNote(n.id, { content_md: 'No revision' }))).toMatchObject({
      code: 'note.base_revision_required',
      status: 428,
    });
    expect((await notebooks.getNote(n.id))?.content_md).toBe('Prime first');
    const pinned = await notebooks.patchNote(n.id, { pinned: true });
    expect(pinned).toMatchObject({ pinned: true, revision: 1 });
  });

  it('pinning with words is still checked, and a stale one pins nothing', async () => {
    const n = await note();
    await notebooks.patchNote(n.id, { content_md: 'Newer', base_revision: 1 });
    const err = await refusal(() =>
      notebooks.patchNote(n.id, { pinned: true, content_md: 'Older', base_revision: 1 }),
    );
    expect(err?.code).toBe('note.stale_revision');
    expect((await notebooks.getNote(n.id))?.pinned).toBe(false);
  });

  it('of two saves from the same revision, one is written and the other refused', async () => {
    const n = await note();
    const results = await Promise.all([
      refusal(() => notebooks.patchNote(n.id, { content_md: 'From the first window', base_revision: 1 })),
      refusal(() => notebooks.patchNote(n.id, { content_md: 'From the second window', base_revision: 1 })),
    ]);
    expect(results.filter((r) => r === null)).toHaveLength(1);
    expect(results.filter((r) => r?.code === 'note.stale_revision')).toHaveLength(1);
    expect((await notebooks.getNote(n.id))?.revision).toBe(2);
  });

  it('an agent goes through the same check: its stale write is refused, and the person’s text stays', async () => {
    const n = await note('Draft by the agent');
    // The person saves while the agent is still working from revision 1.
    await editNote(notebooks, n.id, { content_md: 'Rewritten by the person', base_revision: 1 }, 'person');
    const err = await refusal(() =>
      editNote(notebooks, n.id, { content_md: 'Agent’s longer version', base_revision: 1 }, 'agent'),
    );
    expect(err).toMatchObject({ code: 'note.stale_revision', status: 409 });
    expect((err?.context.note as Note | undefined)?.content_md).toBe('Rewritten by the person');
    expect((await notebooks.getNote(n.id))?.content_md).toBe('Rewritten by the person');
    // From the revision it was just shown, the agent's write goes in.
    const retry = await editNote(
      notebooks,
      n.id,
      { content_md: 'Rewritten by the person, then extended', base_revision: 2 },
      'agent',
    );
    expect(retry).toMatchObject({ revision: 3, content_md: 'Rewritten by the person, then extended' });
  });

  it('an agent cannot leave the revision out either', async () => {
    const n = await note();
    expect(
      await refusal(() => editNote(notebooks, n.id, { content_md: 'Blind write' }, 'agent')),
    ).toMatchObject({ code: 'note.base_revision_required' });
  });

  it('answers a note that is gone as gone, not as a conflict', async () => {
    const n = await note();
    await notebooks.removeNote(n.id);
    expect(await notebooks.patchNote(n.id, { content_md: 'x', base_revision: 1 })).toBeUndefined();
  });
});
