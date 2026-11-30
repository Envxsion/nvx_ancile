/**
 * ------------------------------------------------------------------
 *  Title    |  Thread tags and answer bookmarks
 *  Ref      |  ROADMAP W2
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  Tags are set whole, cleaned and capped, never reorder
 *           |  the rail, filter the list, count across threads, and
 *           |  bulk tagging adds and removes on many threads with an
 *           |  exact Undo. Bookmarks go only on answers, once each,
 *           |  search by note, title and text, and hide with a deleted
 *           |  answer or a thread in the Trash.
 * ------------------------------------------------------------------
 */

import {
  type AnswerBookmark,
  cleanTags,
  editTags,
  mergeTags,
  sameTags,
  THREAD_TAGS_MAX,
  type ThreadBulkResult,
  type ThreadSummary,
} from '@nvx/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import { harness } from '../support/harness';

type H = Awaited<ReturnType<typeof harness>>;
let h: H | undefined;
afterEach(async () => {
  await h?.close();
  h = undefined;
});

const list = async (hh: H, q = '') =>
  (await hh.call<{ items: ThreadSummary[] }>('GET', `/threads${q}`)).body.items;

async function answer(hh: H, threadId: string, text: string) {
  const q = await hh.repo.insertMessage({
    id: `msg_q_${threadId}_${text.length}`,
    thread_id: threadId,
    parent_id: null,
    role: 'user',
    parts: [{ type: 'text', text: 'A question' }],
    status: 'complete',
    trace_id: 't',
  });
  const a = await hh.repo.insertMessage({
    id: `msg_a_${threadId}_${text.length}`,
    thread_id: threadId,
    parent_id: q.id,
    role: 'assistant',
    parts: [{ type: 'text', text }],
    status: 'complete',
    model_id: 'fake/echo',
    trace_id: 't',
  });
  return { q: q.id, a: a.id };
}

describe('tag rules (contracts)', () => {
  it('cleans what was typed: commas, #, case repeats, blanks, control characters, length', () => {
    expect(cleanTags(' energy, #Sea ,ENERGY,, tides\nsea')).toEqual(['energy', 'Sea', 'tides']);
    expect(cleanTags(['a\u0007b', 'ok'])).toEqual(['ok']);
    expect(cleanTags(['x'.repeat(90)])[0]).toHaveLength(40);
    expect(cleanTags(['two   words'])).toEqual(['two words']);
  });
  it('edits without case and keeps the first spelling', () => {
    expect(editTags(['Energy', 'sea'], ['energy', 'wind'], ['SEA'])).toEqual(['Energy', 'wind']);
    expect(sameTags(['A', 'b'], ['B', 'a'])).toBe(true);
    expect(sameTags(['A'], ['A', 'b'])).toBe(false);
  });
  it('merges two computers’ tags for sync without duplicates, mine first, capped', () => {
    expect(mergeTags(['Energy'], ['energy', 'Wind'])).toEqual(['Energy', 'Wind']);
    const many = Array.from({ length: 30 }, (_, i) => `t${i}`);
    expect(mergeTags(many, [])).toHaveLength(THREAD_TAGS_MAX);
  });
});

describe('PUT /threads/:id/tags', () => {
  it('sets tags whole, cleaned, without reordering the rail, and the list filters by tag', async () => {
    h = await harness();
    const a = await h.newThread({ title: 'A' });
    const b = await h.newThread({ title: 'B' });
    const before = (await list(h)).map((t) => t.id);
    const r = await h.call<{ tags: string[] }>('PUT', `/threads/${a}/tags`, {
      tags: ['Energy', 'energy', '#sea'],
    });
    expect(r.status).toBe(200);
    expect(r.body.tags).toEqual(['Energy', 'sea']);
    expect((await list(h)).map((t) => t.id)).toEqual(before);
    expect((await list(h)).find((t) => t.id === a)?.tags).toEqual(['Energy', 'sea']);
    expect((await list(h, '?tag=ENERGY')).map((t) => t.id)).toEqual([a]);
    expect((await list(h, '?tag=nothing')).map((t) => t.id)).toEqual([]);
    expect((await h.call<{ tags: string[] }>('GET', `/threads/${b}`)).body.tags).toEqual([]);
    await h.call('PUT', `/threads/${b}/tags`, { tags: ['ENERGY'] });
    const counts = await h.call<{ items: { tag: string; count: number }[] }>('GET', '/tags');
    expect(counts.body.items[0]).toEqual({ tag: 'Energy', count: 2 });
    // An empty list clears them.
    await h.call('PUT', `/threads/${a}/tags`, { tags: [] });
    expect((await list(h, '?tag=sea')).length).toBe(0);
  });

  it('refuses more than the cap with an error that says what to do', async () => {
    h = await harness();
    const a = await h.newThread();
    const tags = Array.from({ length: THREAD_TAGS_MAX + 1 }, (_, i) => `t${i}`);
    const r = await h.call<{ error: { code: string; hint: string } }>('PUT', `/threads/${a}/tags`, { tags });
    expect(r.status).toBe(400);
    expect(r.body.error.code).toBe('tags.too_many');
    expect(r.body.error.hint).toMatch(/Take some tags off/);
  });

  it('is a 404 for a thread that is not there, and counts leave the Trash out', async () => {
    h = await harness();
    expect((await h.call('PUT', '/threads/thr_none/tags', { tags: ['x'] })).status).toBe(404);
    const a = await h.newThread();
    await h.call('PUT', `/threads/${a}/tags`, { tags: ['gone'] });
    await h.call('POST', '/threads/bulk', { action: 'delete', ids: [a] });
    expect((await h.call<{ items: unknown[] }>('GET', '/tags')).body.items).toEqual([]);
  });
});

describe('bulk tagging', () => {
  it('adds and removes on many threads, skips what has nothing to change, and Undo is exact', async () => {
    h = await harness();
    const a = await h.newThread({ title: 'A' });
    const b = await h.newThread({ title: 'B' });
    const c = await h.newThread({ title: 'C' });
    await h.call('PUT', `/threads/${a}/tags`, { tags: ['Old', 'keep'] });
    await h.call('PUT', `/threads/${c}/tags`, { tags: ['new'] });
    const before = await list(h);
    const r = await h.call<ThreadBulkResult>('POST', '/threads/bulk', {
      action: 'tag',
      ids: [a, b, c],
      add: ['New'],
      remove: ['old'],
    });
    expect(r.status).toBe(200);
    // c already had "new" and no "old": nothing changed, so it is not in done (Undo leaves it).
    expect(r.body.done.map((s) => s.id).sort()).toEqual([a, b].sort());
    const after = await list(h);
    expect(after.find((t) => t.id === a)?.tags).toEqual(['keep', 'New']);
    expect(after.find((t) => t.id === b)?.tags).toEqual(['New']);
    expect(after.map((t) => t.id)).toEqual(before.map((t) => t.id));
    await h.call('POST', '/threads/bulk', { action: 'revert', states: r.body.done });
    expect(await list(h)).toEqual(before);
  });

  it('tags a thread that is answering, refuses one past the cap, and leaves the Trash alone', async () => {
    h = await harness();
    const a = await h.newThread({ title: 'Busy' });
    const full = await h.newThread({ title: 'Full' });
    const gone = await h.newThread({ title: 'Gone' });
    h.worker.stop();
    await h.runs.create({
      id: 'run_busy',
      kind: 'chat_turn',
      threadId: a,
      messageId: null,
      traceId: 't',
      checkpoint: {},
    } as never);
    await h.call('PUT', `/threads/${full}/tags`, {
      tags: Array.from({ length: THREAD_TAGS_MAX }, (_, i) => `t${i}`),
    });
    await h.call('POST', '/threads/bulk', { action: 'delete', ids: [gone] });
    const r = await h.call<ThreadBulkResult>('POST', '/threads/bulk', {
      action: 'tag',
      ids: [a, full, gone, 'thr_missing'],
      add: ['extra'],
    });
    expect(r.body.done.map((s) => s.id)).toEqual([a]);
    const why = Object.fromEntries(r.body.skipped.map((s) => [s.id, s.reason]));
    expect(why).toEqual({ [full]: 'refused', [gone]: 'missing', thr_missing: 'missing' });
    expect(r.body.skipped.find((s) => s.id === full)?.hint).toMatch(/more than 20 tags/);
  });

  it('a revert from before tags (no tags in the state) leaves tags as they are', async () => {
    h = await harness();
    const a = await h.newThread();
    await h.call('PUT', `/threads/${a}/tags`, { tags: ['stay'] });
    const r = await h.call<ThreadBulkResult>('POST', '/threads/bulk', { action: 'archive', ids: [a] });
    const { tags: _t, ...old } = r.body.done[0] as ThreadBulkResult['done'][number];
    await h.call('POST', '/threads/bulk', { action: 'revert', states: [old] });
    expect((await list(h)).find((t) => t.id === a)?.tags).toEqual(['stay']);
  });
});

describe('bookmarks', () => {
  it('bookmarks an answer once, lists it with title and excerpt, searches, edits the note and removes', async () => {
    h = await harness();
    const t = await h.newThread({ title: 'Tides' });
    const { q, a } = await answer(h, t, 'Spring tides happen near the full and new moon.');
    const first = await h.call<AnswerBookmark>('POST', `/threads/${t}/bookmarks`, {
      message_id: a,
      note: ' good ',
    });
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({ title: 'Tides', note: 'good', model_id: 'fake/echo' });
    expect(first.body.excerpt).toMatch(/^Spring tides/);
    const again = await h.call<AnswerBookmark>('POST', `/threads/${t}/bookmarks`, { message_id: a });
    expect(again.status).toBe(200);
    expect(again.body.id).toBe(first.body.id);

    const search = async (s: string) =>
      (await h?.call<{ items: AnswerBookmark[] }>('GET', `/bookmarks?q=${encodeURIComponent(s)}`))?.body
        .items ?? [];
    expect(await search('full and new')).toHaveLength(1);
    expect(await search('TIDES')).toHaveLength(1);
    expect(await search('good')).toHaveLength(1);
    expect(await search('nothing like it')).toHaveLength(0);

    const edited = await h.call<AnswerBookmark>('PATCH', `/bookmarks/${first.body.id}`, { note: '' });
    expect(edited.body.note).toBeNull();

    // Only an answer takes a bookmark.
    const no = await h.call<{ error: { code: string } }>('POST', `/threads/${t}/bookmarks`, {
      message_id: q,
    });
    expect(no.status).toBe(400);
    expect(no.body.error.code).toBe('bookmark.not_an_answer');

    expect((await h.call('DELETE', `/bookmarks/${first.body.id}`)).status).toBe(204);
    expect((await h.call('DELETE', `/bookmarks/${first.body.id}`)).status).toBe(404);
  });

  it('refuses an answer from another thread, and hides bookmarks in the Trash until restored', async () => {
    h = await harness();
    const t = await h.newThread({ title: 'One' });
    const other = await h.newThread({ title: 'Two' });
    const { a } = await answer(h, t, 'An answer in one');
    expect((await h.call('POST', `/threads/${other}/bookmarks`, { message_id: a })).status).toBe(404);
    await h.call('POST', `/threads/${t}/bookmarks`, { message_id: a });
    const all = async () =>
      (await h?.call<{ items: AnswerBookmark[] }>('GET', '/bookmarks'))?.body.items ?? [];
    expect(await all()).toHaveLength(1);
    await h.call('POST', '/threads/bulk', { action: 'delete', ids: [t] });
    expect(await all()).toHaveLength(0);
    await h.call('POST', '/threads/bulk', { action: 'restore', ids: [t] });
    expect(await all()).toHaveLength(1);
    // A deleted answer takes its bookmark out of the list.
    const m = h.repo.msgs.get(a);
    if (m) m.deleted_at = new Date().toISOString();
    expect(await all()).toHaveLength(0);
  });
});
