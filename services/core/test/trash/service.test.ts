/**
 * Recently deleted (trash/service.ts): the one list, Restore for each kind and what it brings back,
 * Delete now, and the daily pass with its 30 days, its legacy clock, Pro's retention and its
 * isolation between kinds. Knowledge is a stand-in that can be switched off.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { setLogTap } from '../../src/obs/logger';
import { SETTING } from '../../src/settings';
import { type Built, build, WS } from './fakes';

let t: Built;
/** The memory repo stamps deletions from this day; the clock moves from it. */
const BASE = Date.UTC(2026, 9, 7, 12, 0, 0);
const at = (days: number) => new Date(BASE + days * 86_400_000);

beforeEach(async () => {
  t = build();
  t.clock.now = at(1);
  await t.settings.set(SETTING.trashSince, new Date(BASE - 60 * 86_400_000).toISOString());
});

const nb = (title: string) => t.notebooks.create({ id: `nbk_${title}`, workspace_id: WS, title });
const th = (id: string, notebook: string | null = null) =>
  t.threads.createThread({ id, workspace_id: WS, notebook_id: notebook, title: id });
const note = (notebook: string, id: string) =>
  t.notebooks.createNote({ id, notebook_id: notebook, kind: 'human', title: id, content_md: 'text' });

describe('the list', () => {
  it('shows notebooks, notes, sources and threads, newest first, with a notebook’s contents counted', async () => {
    const a = await nb('Plan');
    await th('thr_in', a.id);
    await th('thr_with', a.id);
    await th('thr_alone');
    await note(a.id, 'not_hand');
    await note(a.id, 'not_with');
    await t.notebooks.removeNote('not_hand');
    await t.threads.setFields(WS, 'thr_with', { deleted_at: '2026-10-05T00:00:00.000Z' });
    await t.threads.setFields(WS, 'thr_alone', { deleted_at: '2026-10-06T00:00:00.000Z' });
    t.kn.addDeleted({
      id: 'src_one',
      deleted_at: '2026-10-04T00:00:00.000Z',
      links: [{ notebook_id: a.id, context_level: 'full' }],
    });
    await t.notebooks.remove(a.id, {
      mode: 'contents',
      trashedWith: ['thr_with'],
      sources: [{ id: 'src_in_it', context_level: 'full', fate: 'deleted' }],
    });
    t.kn.addDeleted({
      id: 'src_in_it',
      deleted_at: '2026-10-07T12:00:00.000Z',
      links: [{ notebook_id: a.id, context_level: 'full' }],
    });

    const list = await t.svc.list();
    const keyed = list.items.map((i) => `${i.kind}:${i.id}`);
    // The thread that went with the notebook and the source that went with it are inside its row.
    expect(keyed).not.toContain('thread:thr_with');
    expect(keyed).not.toContain('source:src_in_it');
    expect(keyed).toEqual(expect.arrayContaining([`notebook:${a.id}`, 'thread:thr_alone', 'source:src_one']));
    const row = list.items.find((i) => i.id === a.id);
    expect(row).toMatchObject({
      kind: 'notebook',
      title: 'Plan',
      caution: null,
      legacy: false,
      contents: { threads: 2, notes: 1, sources: 1 },
    });
    // Newest deletion first.
    const times = list.items.map((i) => i.deleted_at);
    expect([...times].sort().reverse()).toEqual(times);
    expect(list.unavailable).toEqual([]);
    expect(list.retention_days).toBe(30);
    // A note deleted by hand from a notebook that still exists is its own row; this one's notebook is gone.
    expect(keyed.some((k) => k.startsWith('note:'))).toBe(false);
  });

  it('marks private items, and a source whose notebook is deleted', async () => {
    const p = await nb('Secret');
    await t.scopes.setPrivate(p.id, true);
    await note(p.id, 'not_p');
    await t.notebooks.removeNote('not_p');
    const live = await nb('Live');
    t.kn.addDeleted({ id: 'src_orphan', links: [{ notebook_id: 'nbk_gone', context_level: 'full' }] });
    t.kn.addDeleted({ id: 'src_fine', links: [{ notebook_id: live.id, context_level: 'full' }] });
    const list = await t.svc.list();
    expect(list.items.find((i) => i.id === 'not_p')).toMatchObject({ kind: 'note', private: true, bytes: 9 });
    // A source whose notebook is gone for good (or deleted) comes back without one, and the row says so.
    const orphanText = 'Its notebook is deleted. Restore brings it back without one.';
    expect(list.items.find((i) => i.id === 'src_orphan')?.caution).toBe(orphanText);
    expect(list.items.find((i) => i.id === 'src_fine')?.caution).toBeNull();
    await t.notebooks.remove(live.id);
    const again = await t.svc.list();
    expect(again.items.find((i) => i.id === 'src_fine')?.caution).toBe(orphanText);
  });

  it('leaves out a source a merge folded away, and one whose tombstone says merged', async () => {
    t.kn.addDeleted({ id: 'src_merged', deleted_reason: 'merged' });
    t.kn.addDeleted({ id: 'src_old_merged', deleted_reason: null });
    t.kn.addDeleted({ id: 'src_old_deleted', deleted_reason: null });
    await t.tombstones.record({
      source_id: 'src_old_merged',
      workspace_id: WS,
      title: 'x',
      kind: null,
      reason: 'merged',
      merged_into: 'a',
    });
    await t.tombstones.record({
      source_id: 'src_old_deleted',
      workspace_id: WS,
      title: 'y',
      kind: null,
      reason: 'deleted',
      merged_into: null,
    });
    const ids = (await t.svc.list()).items.map((i) => i.id);
    expect(ids).toContain('src_old_deleted');
    expect(ids).not.toContain('src_merged');
    expect(ids).not.toContain('src_old_merged');
  });

  it('says so when Knowledge cannot be asked, and still lists everything else', async () => {
    await th('thr_x');
    await t.threads.setFields(WS, 'thr_x', { deleted_at: '2026-10-05T00:00:00.000Z' });
    t.kn.down = true;
    const list = await t.svc.list();
    expect(list.unavailable).toEqual(['sources']);
    expect(list.items.map((i) => i.id)).toEqual(['thr_x']);
  });

  it('marks items deleted before this version, and counts their time from the day it first ran', async () => {
    await t.settings.set(SETTING.trashSince, at(3).toISOString());
    t.kn.addDeleted({ id: 'src_old', deleted_at: at(0).toISOString() });
    t.kn.addDeleted({ id: 'src_new', deleted_at: at(4).toISOString() });
    const list = await t.svc.list();
    const old = list.items.find((i) => i.id === 'src_old');
    expect(old?.legacy).toBe(true);
    expect(old?.purge_at).toBe(at(33).toISOString());
    expect(list.items.find((i) => i.id === 'src_new')?.legacy).toBe(false);
    expect(list.items.find((i) => i.id === 'src_new')?.purge_at).toBe(at(34).toISOString());
  });

  it('starts the legacy clock the first time it is asked, and keeps it', async () => {
    const fresh = build();
    fresh.clock.now = at(5);
    expect(await fresh.svc.since()).toBe(at(5).toISOString());
    fresh.clock.now = at(9);
    expect(await fresh.svc.since()).toBe(at(5).toISOString());
  });
});

describe('restoring a notebook', () => {
  it('brings back everything, in one go, and tells Pro, the Cockpit and the parts that live elsewhere', async () => {
    const a = await nb('Plan');
    await th('thr_1', a.id);
    await note(a.id, 'not_1');
    const flows = [{ id: 'flw_1', active: true }];
    const folders = [{ cwd: 'C:\\Code\\plan', cwd_key: 'c:\\code\\plan', created_notebook: true }];
    await t.notebooks.remove(a.id, {
      mode: 'contents',
      flows,
      folders,
      sources: [
        { id: 'src_del', context_level: 'insights', fate: 'deleted' },
        { id: 'src_kept', context_level: 'full', fate: 'unlinked' },
      ],
    });
    t.kn.addDeleted({ id: 'src_del', links: [{ notebook_id: a.id, context_level: 'insights' }] });
    await t.tombstones.record({
      source_id: 'src_del',
      workspace_id: WS,
      title: 'Del',
      kind: null,
      reason: 'deleted',
      merged_into: null,
    });

    const r = await t.svc.restore('notebook', a.id);

    expect(r.restored).toMatchObject({ kind: 'notebook', id: a.id, title: 'Plan' });
    expect(r.brought_back).toEqual({ threads: 1, notes: 1, sources: 2, links: 0, flows: 1 });
    expect(r.left_behind).toEqual([]);
    expect(await t.notebooks.get(a.id)).toBeDefined();
    expect(t.kn.links).toEqual(
      expect.arrayContaining([
        { notebook_id: a.id, source_id: 'src_del', context_level: 'insights' },
        { notebook_id: a.id, source_id: 'src_kept', context_level: 'full' },
      ]),
    );
    // Its tombstone goes: answers that cited the source stop saying "removed".
    expect((await t.tombstones.get(WS, ['src_del'])).size).toBe(0);
    expect(t.flows).toEqual([{ id: a.id, reattached: flows }]);
    expect(t.folders.restored).toEqual([{ id: a.id, folders }]);
    expect(t.resumed).toEqual([`notebook:${a.id}`]);
    expect(t.restored).toEqual([{ kind: 'notebook', id: a.id, notebookId: a.id }]);
    expect(t.removed).toEqual([]);
  });

  it('restores the notebook when Knowledge is down, and says which sources are still waiting', async () => {
    const a = await nb('Waiting');
    await t.notebooks.remove(a.id, {
      mode: 'contents',
      sources: [
        { id: 'src_del', context_level: 'full', fate: 'deleted' },
        { id: 'src_kept', context_level: 'full', fate: 'unlinked' },
      ],
    });
    t.kn.addDeleted({ id: 'src_del', links: [{ notebook_id: a.id, context_level: 'full' }] });
    t.kn.down = true;
    const r = await t.svc.restore('notebook', a.id);
    expect(await t.notebooks.get(a.id)).toBeDefined();
    expect(r.brought_back.sources).toBe(0);
    expect(r.left_behind.map((l) => l.code).sort()).toEqual(['sources_gone', 'sources_waiting']);
    expect(r.left_behind.find((l) => l.code === 'sources_waiting')?.text).toContain(
      'stays in Recently deleted',
    );
    // The deleted source is still in Recently deleted once Knowledge is back, pointing at the live notebook.
    t.kn.down = false;
    const list = await t.svc.list();
    expect(list.items.find((i) => i.id === 'src_del')).toMatchObject({
      kind: 'source',
      notebook: { id: a.id, deleted: false },
      caution: null,
    });
  });

  it('renames a notebook whose name is taken, and says so', async () => {
    const a = await nb('Plan');
    await t.notebooks.remove(a.id);
    await t.notebooks.create({ id: 'nbk_other', workspace_id: WS, title: 'Plan' });
    const r = await t.svc.restore('notebook', a.id);
    expect(r.renamed_to).toBe('Plan (restored)');
    expect(r.restored.title).toBe('Plan (restored)');
  });

  it('counts what could not come back: moved and removed threads, and a missing link', async () => {
    const a = await nb('Counts');
    const other = await nb('Other');
    await th('thr_moved', a.id);
    await th('thr_gone', a.id);
    await th('thr_linked');
    await t.links.create({
      id: 'lnk_1',
      workspace_id: WS,
      from_kind: 'thread',
      from_id: 'thr_linked',
      to_kind: 'notebook',
      to_id: a.id,
      kind: 'sources',
    });
    await t.notebooks.remove(a.id);
    await t.threads.setFields(WS, 'thr_moved', { notebook_id: other.id });
    await t.threads.setFields(WS, 'thr_gone', { deleted_at: '2026-10-01T00:00:00.000Z' });
    await t.threads.setFields(WS, 'thr_linked', { deleted_at: '2026-10-01T00:00:00.000Z' });
    await t.threads.purge(['thr_gone', 'thr_linked']);
    const r = await t.svc.restore('notebook', a.id);
    expect(r.left_behind.map((l) => l.code).sort()).toEqual([
      'links_missing',
      'threads_elsewhere',
      'threads_gone',
    ]);
  });

  it('says a Claude Code folder another notebook took stays with that one', async () => {
    const a = await nb('Folder');
    await t.notebooks.remove(a.id, {
      mode: 'plain',
      folders: [{ cwd: '/x', cwd_key: '/x', created_notebook: true }],
    });
    t.folders.taken = 1;
    const r = await t.svc.restore('notebook', a.id);
    expect(r.left_behind.map((l) => l.code)).toEqual(['folder_taken']);
  });

  it('says what a notebook deleted before this version lacks', async () => {
    const a = await nb('Older');
    await note(a.id, 'not_o');
    await t.notebooks.remove(a.id);
    t.notebooks.trashes.delete(a.id);
    const r = await t.svc.restore('notebook', a.id);
    expect(r.brought_back.notes).toBe(1);
    expect(r.left_behind.map((l) => l.code)).toEqual(['legacy']);
  });

  it('answers 404 for something that is not in Recently deleted', async () => {
    const a = await nb('Live');
    await expect(t.svc.restore('notebook', a.id)).rejects.toMatchObject({
      code: 'trash.not_found',
      status: 404,
    });
    await expect(t.svc.restore('note', 'not_none')).rejects.toMatchObject({ code: 'trash.not_found' });
    await expect(t.svc.restore('thread', 'thr_none')).rejects.toMatchObject({ code: 'trash.not_found' });
    await expect(t.svc.restore('source', 'src_none')).rejects.toMatchObject({ code: 'trash.not_found' });
  });
});

describe('restoring the other kinds', () => {
  it('brings back a note, a thread and a source', async () => {
    const a = await nb('Home');
    await note(a.id, 'not_1');
    await t.notebooks.removeNote('not_1');
    await th('thr_1', a.id);
    await t.threads.setFields(WS, 'thr_1', { deleted_at: '2026-10-05T00:00:00.000Z' });
    t.kn.addDeleted({
      id: 'src_1',
      links: [
        { notebook_id: a.id, context_level: 'full' },
        { notebook_id: 'nbk_gone', context_level: 'off' },
      ],
    });
    await t.tombstones.record({
      source_id: 'src_1',
      workspace_id: WS,
      title: 'S',
      kind: null,
      reason: 'deleted',
      merged_into: null,
    });

    expect((await t.svc.restore('note', 'not_1')).restored.title).toBe('not_1');
    expect((await t.notebooks.notes(a.id)).map((n) => n.id)).toEqual(['not_1']);
    expect((await t.svc.restore('thread', 'thr_1')).restored.id).toBe('thr_1');
    expect(await t.threads.getThread('thr_1')).toBeDefined();
    const s = await t.svc.restore('source', 'src_1');
    expect(s.brought_back.sources).toBe(1);
    // Linked only to the notebook that is still there.
    expect(t.kn.links).toEqual([{ notebook_id: a.id, source_id: 'src_1', context_level: 'full' }]);
    expect((await t.tombstones.get(WS, ['src_1'])).size).toBe(0);
    expect(t.restored.map((e) => e.kind)).toEqual(['note', 'thread', 'source']);
  });

  it('returns a source with no notebook left unlinked, and says so', async () => {
    t.kn.addDeleted({ id: 'src_2', links: [{ notebook_id: 'nbk_gone', context_level: 'full' }] });
    const s = await t.svc.restore('source', 'src_2');
    expect(s.left_behind.map((l) => l.code)).toEqual(['links_missing']);
    expect(t.kn.links).toEqual([]);
  });

  it('needs Knowledge to restore a source, and changes nothing without it', async () => {
    t.kn.addDeleted({ id: 'src_3' });
    t.kn.down = true;
    await expect(t.svc.restore('source', 'src_3')).rejects.toMatchObject({
      code: 'trash.needs_knowledge',
      status: 503,
    });
    expect(t.kn.deleted.has('src_3')).toBe(true);
  });
});

describe('removing for good', () => {
  it('removes a note, a source (its tombstone stays) and a thread, and tells Pro', async () => {
    const a = await nb('Home');
    await note(a.id, 'not_1');
    await t.notebooks.removeNote('not_1');
    await th('thr_1');
    await t.threads.setFields(WS, 'thr_1', { deleted_at: '2026-10-05T00:00:00.000Z' });
    t.kn.addDeleted({ id: 'src_1' });
    await t.tombstones.record({
      source_id: 'src_1',
      workspace_id: WS,
      title: 'S',
      kind: null,
      reason: 'deleted',
      merged_into: null,
    });

    const seen: { type: string; kind?: string }[] = [];
    t.bus.subscribe(0, (e) => seen.push(e as never));
    expect(await t.svc.deleteNow('note', 'not_1')).toEqual({ purged: 1, kept: 0 });
    expect(await t.svc.deleteNow('thread', 'thr_1')).toEqual({ purged: 1, kept: 0 });
    expect(await t.svc.deleteNow('source', 'src_1')).toEqual({ purged: 1, kept: 0 });
    expect(t.kn.deleted.size).toBe(0);
    expect((await t.tombstones.get(WS, ['src_1'])).size).toBe(1);
    expect(t.afterPurge).toEqual(['thr_1']);
    expect(t.removed).toEqual([
      { kind: 'note', id: 'not_1' },
      { kind: 'thread', id: 'thr_1' },
      { kind: 'source', id: 'src_1' },
    ]);
    expect(seen.map((e) => `${e.type}:${'kind' in e ? e.kind : ''}`)).toEqual([
      'trash.purged:note',
      'trash.purged:thread',
      'trash.purged:source',
    ]);
    await expect(t.svc.deleteNow('note', 'not_1')).rejects.toMatchObject({ code: 'trash.not_found' });
  });

  it('keeps a thread that is answering, and names nothing as removed', async () => {
    await th('thr_busy');
    await t.threads.setFields(WS, 'thr_busy', { deleted_at: '2026-10-05T00:00:00.000Z' });
    t.busy.add('thr_busy');
    expect(await t.svc.deleteNow('thread', 'thr_busy')).toEqual({ purged: 0, kept: 1 });
    expect(await t.threads.statesOf(WS, ['thr_busy'])).toHaveLength(1);
  });

  it('removes a notebook with its trashed threads, its notes and its sources, and tells Pro each', async () => {
    const a = await nb('Gone');
    await th('thr_with', a.id);
    await note(a.id, 'not_1');
    await t.threads.setFields(WS, 'thr_with', { deleted_at: '2026-10-05T00:00:00.000Z' });
    await t.notebooks.remove(a.id, {
      mode: 'contents',
      trashedWith: ['thr_with'],
      sources: [{ id: 'src_d', context_level: 'full', fate: 'deleted' }],
    });
    t.kn.addDeleted({ id: 'src_d', links: [{ notebook_id: a.id, context_level: 'full' }] });

    expect(await t.svc.deleteNow('notebook', a.id)).toEqual({ purged: 1, kept: 0 });
    expect(await t.notebooks.getDeleted(a.id)).toBeUndefined();
    expect(await t.threads.statesOf(WS, ['thr_with'])).toEqual([]);
    expect(t.kn.deleted.size).toBe(0);
    expect(t.removed.map((e) => `${e.kind}:${e.id}`).sort()).toEqual([
      `notebook:${a.id}`,
      'source:src_d',
      'thread:thr_with',
    ]);
  });

  it('removes a notebook with no sources even when Knowledge is down', async () => {
    const a = await nb('Plain');
    await t.notebooks.remove(a.id);
    t.kn.down = true;
    expect(await t.svc.deleteNow('notebook', a.id)).toEqual({ purged: 1, kept: 0 });
  });

  it('changes nothing when a notebook’s sources cannot be removed because Knowledge is down', async () => {
    const a = await nb('Needs it');
    await th('thr_w', a.id);
    await t.threads.setFields(WS, 'thr_w', { deleted_at: '2026-10-05T00:00:00.000Z' });
    await t.notebooks.remove(a.id, {
      mode: 'contents',
      trashedWith: ['thr_w'],
      sources: [{ id: 'src_d', context_level: 'full', fate: 'deleted' }],
    });
    t.kn.addDeleted({ id: 'src_d' });
    t.kn.down = true;
    await expect(t.svc.deleteNow('notebook', a.id)).rejects.toMatchObject({
      code: 'trash.needs_knowledge',
      status: 503,
    });
    expect(await t.notebooks.getDeleted(a.id)).toBeDefined();
    expect(await t.threads.statesOf(WS, ['thr_w'])).toHaveLength(1);
    expect(t.removed).toEqual([]);
  });

  it('waits when one of the notebook’s trashed threads is still answering', async () => {
    const a = await nb('Busy');
    await th('thr_w', a.id);
    await t.threads.setFields(WS, 'thr_w', { deleted_at: '2026-10-05T00:00:00.000Z' });
    await t.notebooks.remove(a.id, { mode: 'contents', trashedWith: ['thr_w'] });
    t.busy.add('thr_w');
    expect(await t.svc.deleteNow('notebook', a.id)).toEqual({ purged: 0, kept: 1 });
    expect(await t.notebooks.getDeleted(a.id)).toBeDefined();
  });

  it('empties the kinds asked for, and refuses without Knowledge when sources are in them', async () => {
    const a = await nb('Mixed');
    await note(a.id, 'not_1');
    await t.notebooks.removeNote('not_1');
    await th('thr_1');
    await t.threads.setFields(WS, 'thr_1', { deleted_at: '2026-10-05T00:00:00.000Z' });
    t.kn.addDeleted({ id: 'src_1' });
    t.kn.down = true;
    await expect(t.svc.emptyKinds()).rejects.toMatchObject({ code: 'trash.needs_knowledge' });
    expect((await t.threads.statesOf(WS, ['thr_1'])).length).toBe(1);
    // Threads and notes need no Knowledge.
    expect(await t.svc.emptyKinds(['thread', 'note'])).toEqual({ purged: 2, kept: 0 });
    t.kn.down = false;
    expect(await t.svc.emptyKinds()).toEqual({ purged: 1, kept: 0 });
    expect((await t.svc.list()).items).toEqual([]);
  });
});

describe('the daily pass', () => {
  it('waits while a run is active', async () => {
    t.anyRun.active = true;
    expect(await t.svc.sweep()).toBeNull();
  });

  it('removes what is past 30 days and nothing before', async () => {
    const a = await nb('Old');
    await t.notebooks.remove(a.id);
    const b = await nb('Fresh');
    await note(b.id, 'not_old');
    await t.notebooks.removeNote('not_old');
    await th('thr_old');
    await t.threads.setFields(WS, 'thr_old', { deleted_at: at(0).toISOString() });
    t.kn.addDeleted({ id: 'src_old', deleted_at: at(0).toISOString() });
    // Day 29: nothing is due.
    t.clock.now = at(29);
    expect((await t.svc.sweep())?.purged).toEqual({ notebook: 0, note: 0, source: 0, thread: 0 });
    // Day 31: the notebook (deleted on day 0), the note, the source and the thread are.
    t.clock.now = at(31);
    const r = await t.svc.sweep();
    expect(r?.purged).toEqual({ notebook: 1, note: 1, source: 1, thread: 1 });
    expect(r?.failed).toEqual([]);
    expect(await t.notebooks.getDeleted(a.id)).toBeUndefined();
    expect(t.removed.map((e) => e.kind).sort()).toEqual(['note', 'notebook', 'source', 'thread']);
  });

  it('leaves what the person chose to keep forever (HI1), whatever its age', async () => {
    await th('thr_kept');
    await th('thr_plain');
    await t.threads.setFields(WS, 'thr_kept', { deleted_at: at(0).toISOString() });
    await t.threads.setFields(WS, 'thr_plain', { deleted_at: at(0).toISOString() });
    (t.svc as unknown as { deps: { isKept: (k: string, id: string) => Promise<boolean> } }).deps.isKept =
      async (_k, id) => id === 'thr_kept';
    t.clock.now = at(400);
    expect((await t.svc.sweep())?.purged.thread).toBe(1);
    expect(await t.threads.statesOf(WS, ['thr_kept'])).not.toEqual([]);
    expect(await t.threads.statesOf(WS, ['thr_plain'])).toEqual([]);
  });

  it('keeps an item when the keep list cannot be read, and says which one (fail closed)', async () => {
    await th('thr_unknown');
    await t.threads.setFields(WS, 'thr_unknown', { deleted_at: at(0).toISOString() });
    (t.svc as unknown as { deps: { isKept: (k: string, id: string) => Promise<boolean> } }).deps.isKept =
      async () => {
        throw new Error('keeps store unreadable');
      };
    t.clock.now = at(400);
    const logged: Record<string, unknown>[] = [];
    setLogTap((l) => logged.push(l));
    try {
      expect((await t.svc.sweep())?.purged.thread).toBe(0);
    } finally {
      setLogTap(null);
    }
    // Unknown is not "not kept": the item stays, and the log names it so the person can look.
    expect(await t.threads.statesOf(WS, ['thr_unknown'])).not.toEqual([]);
    expect(logged.some((l) => l.level === 'warn' && l.id === 'thr_unknown' && l.kind === 'thread')).toBe(
      true,
    );
  });

  it('counts a notebook’s trashed threads with the notebook, never before it', async () => {
    const a = await nb('Together');
    await th('thr_w', a.id);
    await t.threads.setFields(WS, 'thr_w', { deleted_at: at(0).toISOString() });
    await t.notebooks.remove(a.id, { mode: 'contents', trashedWith: ['thr_w'] });
    t.clock.now = at(31);
    const r = await t.svc.sweep();
    // The thread went with its notebook, through the notebook's purge: counted there, not twice.
    expect(r?.purged).toMatchObject({ notebook: 1, thread: 0 });
    expect(await t.threads.statesOf(WS, ['thr_w'])).toEqual([]);
  });

  it('gives items deleted before this version their 30 days from the first run', async () => {
    await t.settings.set(SETTING.trashSince, at(20).toISOString());
    t.kn.addDeleted({ id: 'src_legacy', deleted_at: at(0).toISOString() });
    t.clock.now = at(40);
    expect((await t.svc.sweep())?.purged.source).toBe(0);
    t.clock.now = at(51);
    expect((await t.svc.sweep())?.purged.source).toBe(1);
  });

  it('uses Pro’s retention for an item, clamped to 1 to 365 days, and 30 when Pro fails', async () => {
    await th('thr_short');
    await t.threads.setFields(WS, 'thr_short', { deleted_at: at(0).toISOString() });
    t.clock.now = at(3);
    t.retention.days = 2;
    expect((await t.svc.sweep())?.purged.thread).toBe(1);

    await th('thr_zero');
    await t.threads.setFields(WS, 'thr_zero', { deleted_at: at(3).toISOString() });
    t.retention.days = 0; // clamps up to one day
    t.clock.now = at(3.5);
    expect((await t.svc.sweep())?.purged.thread).toBe(0);
    t.clock.now = at(4.5);
    expect((await t.svc.sweep())?.purged.thread).toBe(1);

    await th('thr_long');
    await t.threads.setFields(WS, 'thr_long', { deleted_at: at(4.5).toISOString() });
    t.retention.days = 9999; // clamps down to a year
    t.clock.now = at(4.5 + 364);
    expect((await t.svc.sweep())?.purged.thread).toBe(0);
    t.clock.now = at(4.5 + 366);
    expect((await t.svc.sweep())?.purged.thread).toBe(1);

    await th('thr_broken');
    await t.threads.setFields(WS, 'thr_broken', { deleted_at: at(500).toISOString() });
    t.retention.days = 'throw';
    t.clock.now = at(529);
    expect((await t.svc.sweep())?.purged.thread).toBe(0);
    t.clock.now = at(531);
    expect((await t.svc.sweep())?.purged.thread).toBe(1);
  });

  it('keeps going when one kind fails: Knowledge down leaves sources and their notebook, not the rest', async () => {
    const a = await nb('Needs sources');
    await t.notebooks.remove(a.id, {
      mode: 'contents',
      sources: [{ id: 'src_d', context_level: 'full', fate: 'deleted' }],
    });
    t.kn.addDeleted({ id: 'src_d', deleted_at: at(0).toISOString() });
    const b = await nb('Fine');
    await note(b.id, 'not_n');
    await t.notebooks.removeNote('not_n');
    await th('thr_n');
    await t.threads.setFields(WS, 'thr_n', { deleted_at: at(0).toISOString() });
    t.clock.now = at(31);
    t.kn.down = true;
    const r = await t.svc.sweep();
    expect(r?.failed).toEqual(['source']);
    expect(r?.purged).toEqual({ notebook: 0, note: 1, source: 0, thread: 1 });
    expect(await t.notebooks.getDeleted(a.id)).toBeDefined(); // waits for the next pass
    // Knowledge is back: the next pass finishes.
    t.kn.down = false;
    const again = await t.svc.sweep();
    expect(again?.purged.notebook).toBe(1);
    expect(again?.failed).toEqual([]);
  });

  it('never purges a source in a notebook’s row on its own clock', async () => {
    const a = await nb('Owner');
    await t.notebooks.remove(a.id, {
      mode: 'contents',
      sources: [{ id: 'src_in', context_level: 'full', fate: 'deleted' }],
    });
    t.kn.addDeleted({ id: 'src_in', deleted_at: at(0).toISOString() });
    t.clock.now = at(31);
    // The notebook is past its time too, so both go together, the source through the notebook.
    const r = await t.svc.sweep();
    expect(r?.purged).toMatchObject({ notebook: 1, source: 0 });
    expect(t.kn.deleted.size).toBe(0);
  });
});
