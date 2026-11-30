/**
 * NK1a item 4 (links): [[note links]] and kind chips are written to one edge table from one path; a chip holds a
 * kind and an id and its name is read live; backlinks are a query that checks access, so a private notebook's
 * notes never show in another notebook's backlinks; recognising a link never grants access.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NotesReads } from '../../src/notes/reads';
import { type Rig, rig } from './support';

let r: Rig;
afterEach(() => r?.cleanup());

const make = async (title: string, content_md: string, notebook = 'nbk_a') =>
  (
    await r.repo.createNote({
      id: `not_${title.replace(/\W/g, '')}x`,
      notebook_id: notebook,
      kind: 'human',
      title,
      content_md,
    })
  ).id;

describe('links', () => {
  it('writes every link of a note to the edge table, kind and id only', async () => {
    r = await rig();
    const target = await make('Target', '');
    const id = await make(
      'Hub',
      'See [[Target]] and [[Not yet]], then [[thread:thr_1]], [[source:src_2]], [[task:tsk_3]], [[pr:o/r#4]] and [[note:not_other]].',
    );
    const edges = await r.index.outgoing(id);
    expect(edges.map((e) => [e.kind, e.to_id])).toEqual([
      ['note', target],
      ['note', null],
      ['thread', 'thr_1'],
      ['source', 'src_2'],
      ['task', 'tsk_3'],
      ['pr', 'o/r#4'],
      ['note', 'not_other'],
    ]);
    // Editing the words replaces the rows: no stale link is left behind.
    await r.repo.patchNote(id, { content_md: 'Only [[Target]] now.', base_revision: 1 });
    expect((await r.index.outgoing(id)).map((e) => e.to_id)).toEqual([target]);
  });

  it('resolves a [[Title]] written before the note existed, and keeps a link when its target is renamed', async () => {
    r = await rig();
    const from = await make('From', 'Waiting for [[Later]].');
    expect((await r.index.outgoing(from))[0]?.to_id).toBeNull();
    const later = await make('Later', 'here now');
    expect((await r.index.outgoing(from))[0]?.to_id).toBe(later);
    await r.repo.patchNote(later, { title: 'Renamed', base_revision: 1 });
    expect((await r.index.incoming(later)).map((e) => e.from_note_id)).toEqual([from]);
  });

  it('is written from one place only: the notes service', () => {
    const dir = fileURLToPath(new URL('../../src/notes/', import.meta.url));
    const writers = readdirSync(dir)
      .filter((f) => f.endsWith('.ts'))
      .filter((f) => /\.replaceEdges\(/.test(readFileSync(`${dir}${f}`, 'utf8')));
    expect(writers).toEqual(['service.ts']);
  });

  it('writes the edge rows once per change, whoever made it', async () => {
    r = await rig();
    const spy = vi.spyOn(r.index, 'replaceEdges');
    const id = await make('Counted', 'a [[B]]');
    await r.svc.patch(
      id,
      { content_md: 'a [[C]]', base_revision: 1 },
      { kind: 'agent', name: null, run_id: 'run_1', model: null },
    );
    await r.svc.append(id, 'more [[D]]');
    expect(spy).toHaveBeenCalledTimes(3);
  });

  it('shows backlinks only for notes the reader may see: a private notebook never shows in another’s', async () => {
    r = await rig({
      notebooks: [
        { id: 'nbk_a', title: 'Alpha' },
        { id: 'nbk_p', title: 'Private' },
      ],
    });
    r.priv.add('nbk_p');
    const target = await make('Target', 'plain');
    await make('Public pointer', 'to [[note:not_Targetx]]');
    await make('Secret pointer', 'to [[note:not_Targetx]]', 'nbk_p');
    const fromA = await r.reads.backlinks(target, { notebookId: 'nbk_a' });
    expect(fromA.map((b) => b.title)).toEqual(['Public pointer']);
    // A reader in no notebook (an outside app) is no better placed.
    expect((await r.reads.backlinks(target, { notebookId: null })).map((b) => b.title)).toEqual([
      'Public pointer',
    ]);
    // From inside the private notebook, its own pointer shows too.
    expect((await r.reads.backlinks(target, { notebookId: 'nbk_p' })).map((b) => b.title).sort()).toEqual([
      'Public pointer',
      'Secret pointer',
    ]);
    // A note that was deleted is no backlink.
    await r.repo.removeNote(
      (await r.inner.notes('nbk_a')).find((n) => n.title === 'Public pointer')?.id as string,
    );
    expect(await r.reads.backlinks(target, { notebookId: 'nbk_a' })).toEqual([]);
  });

  it('reads a link’s name live, and only for a reader who may see what it points at', async () => {
    r = await rig({
      notebooks: [
        { id: 'nbk_a', title: 'Alpha' },
        { id: 'nbk_p', title: 'Private' },
      ],
    });
    r.priv.add('nbk_p');
    const secret = await make('Secret title', 'x', 'nbk_p');
    const open = await make('Open title', 'y');
    const hub = await make(
      'Hub',
      `[[note:${secret}]] [[note:${open}]] [[thread:thr_mine]] [[thread:thr_theirs]] [[source:src_1]]`,
    );
    const loaded: string[] = [];
    const reads = new NotesReads(r.svc, {
      // The workspace's own lookup: a thread of this reader's notebook has a name; another's is theirs alone.
      names: async (kind, id, viewer) => {
        loaded.push(`${kind}:${id}`);
        return kind === 'thread' && id === 'thr_mine' && viewer.notebookId === 'nbk_a' ? 'My thread' : null;
      },
    });
    const { links } = await reads.links(hub, { notebookId: 'nbk_a' });
    expect(links.map((l) => [l.text, l.name])).toEqual([
      [`note:${secret}`, null],
      [`note:${open}`, 'Open title'],
      ['thread:thr_mine', 'My thread'],
      ['thread:thr_theirs', null],
      ['source:src_1', null],
    ]);
    // The private note's name is never read for a reader outside it; a person inside it sees it.
    expect((await reads.links(hub, { notebookId: 'nbk_a' })).links[0]?.name).toBeNull();
    // A name is asked for only to show it, once per link, never to open the thing.
    expect(loaded).toEqual([
      'thread:thr_mine',
      'thread:thr_theirs',
      'source:src_1',
      'thread:thr_mine',
      'thread:thr_theirs',
      'source:src_1',
    ]);
  });
});
