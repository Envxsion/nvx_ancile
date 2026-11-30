/**
 * ------------------------------------------------------------------
 *  Title    |  The three entry routes, through the real app
 *  Ref      |  ROADMAP 0.2.0 M6 · docs/api.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  PATCH /memory/entries, POST /memory/entries/move and
 *           |  POST /memory/entries/delete are reachable, strict about
 *           |  their body, answer with the commit Undo needs, and say
 *           |  why in the one error shape.
 *  How      |  The test harness app with a real memory repository; the
 *           |  rules themselves are tested in entries.test.ts.
 * ------------------------------------------------------------------
 */

import type { ApiError, EntryChangeResponse, MemoryFileContent, MemoryHistory } from '@nvx/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Harness, harness } from '../support/harness';

let h: Harness;
beforeAll(async () => {
  h = await harness({
    memory: true,
    memoryNotebooks: [{ id: 'nb_secret', slug: 'secret', title: 'Secret plans', private: true }],
  });
}, 60_000);
afterAll(async () => {
  await h.close();
});

const file = async (path: string) => (await h.call<MemoryFileContent>('GET', `/memory/files/${path}`)).body;

async function put(path: string, content: string) {
  const cur = await h.call<MemoryFileContent>('GET', `/memory/files/${path}`);
  const r = await h.call('PUT', `/memory/files/${path}`, {
    content,
    base_sha: cur.status === 200 ? cur.body.version : null,
  });
  expect(r.status, JSON.stringify(r.body)).toBe(200);
}

describe('memory entry routes', () => {
  it('edit, move and remove each answer with the commit to undo, and Undo puts the file back', async () => {
    await put('USER.md', '# About me\n\n## Preferences\n\n- Likes tea.\n- Likes toast.\n');
    await put('FAILURES/tea.md', '# Tea\n\n## Lessons\n\n- Water first.\n');
    const seen: string[] = [];
    const off = h.bus.subscribe(0, (e) => {
      if (e.type === 'memory.entry.edited') seen.push(`${e.op}:${e.path}${e.to_path ? `>${e.to_path}` : ''}`);
    });

    const f = await file('USER.md');
    const tea = f.entries.find((e) => e.text === 'Likes tea.');
    if (!tea) throw new Error('no tea');
    const ref = {
      path: 'USER.md',
      key: tea.key,
      occurrence: tea.occurrence,
      base_sha: f.version,
      text_was: tea.text,
    };

    const edited = await h.call<EntryChangeResponse>('PATCH', '/memory/entries', {
      ...ref,
      text: 'Likes green tea.',
    });
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);
    expect(edited.body).toMatchObject({ path: 'USER.md', key: tea.key, changed: true, from_path: null });
    expect((await file('USER.md')).content).toContain('Likes green tea.');

    const moved = await h.call<EntryChangeResponse>('POST', '/memory/entries/move', {
      ...ref,
      text_was: 'Likes green tea.',
      to_path: 'FAILURES/tea.md',
    });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expect(moved.body).toMatchObject({ path: 'FAILURES/tea.md', from_path: 'USER.md' });
    const hist = (await h.call<MemoryHistory>('GET', '/memory/history/FAILURES/tea.md')).body.items[0];
    expect(hist).toMatchObject({ op: 'move', moved: { from: 'USER.md', to: 'FAILURES/tea.md' } });

    const toast = (await file('USER.md')).entries.find((e) => e.text === 'Likes toast.');
    if (!toast) throw new Error('no toast');
    const removed = await h.call<EntryChangeResponse>('POST', '/memory/entries/delete', {
      path: 'USER.md',
      key: toast.key,
      occurrence: 0,
      base_sha: moved.body.version,
      text_was: 'Likes toast.',
    });
    expect(removed.status, JSON.stringify(removed.body)).toBe(200);
    expect((await file('USER.md')).content).not.toContain('toast');

    // Undo of the remove, then of the move, with the shas the routes returned.
    expect((await h.call('POST', '/memory/revert', { sha: removed.body.version })).status).toBe(200);
    expect((await file('USER.md')).content).toContain('Likes toast.');
    expect((await h.call('POST', '/memory/revert', { sha: moved.body.version })).status).toBe(200);
    expect((await file('USER.md')).content).toContain('Likes green tea.');
    expect((await file('FAILURES/tea.md')).content).not.toContain('green tea');
    off();
    expect(seen).toEqual(['edit:USER.md', 'move:USER.md>FAILURES/tea.md', 'delete:USER.md']);
  }, 90_000);

  it('refuses a body the contract does not name, and says why in the one error shape', async () => {
    await put('USER.md', '# About me\n\n## Preferences\n\n- Likes tea.\n');
    const f = await file('USER.md');
    const e = f.entries[0];
    if (!e) throw new Error('empty');
    const ref = { path: 'USER.md', key: e.key, base_sha: f.version, text_was: e.text };

    const extra = await h.call<ApiError>('PATCH', '/memory/entries', { ...ref, text: 'x', confidence: 1 });
    expect(extra.status).toBe(400);
    const missing = await h.call<ApiError>('PATCH', '/memory/entries', { path: 'USER.md', key: e.key });
    expect(missing.status).toBe(400);
    const empty = await h.call<ApiError>('PATCH', '/memory/entries', { ...ref, text: '   ' });
    expect(empty.status).toBe(422);
    expect(empty.body.error).toMatchObject({ code: 'memory.invalid_entry' });
    const guide = await h.call<ApiError>('POST', '/memory/entries/delete', {
      ...ref,
      path: 'PROJECTS/README.md',
    });
    expect(guide.status).toBe(409);
    expect(guide.body.error.code).toBe('memory.protected');
    expect(guide.body.error.hint).toBeTruthy();
    expect((await file('USER.md')).content).toContain('Likes tea.');
  }, 60_000);

  it('asks before an entry leaves a private notebook, and goes once the request says yes', async () => {
    await put('PROJECTS/secret.md', '# Secret plans\n\n## Decisions\n\n- Launch is in March.\n');
    const f = await file('PROJECTS/secret.md');
    const e = f.entries[0];
    if (!e) throw new Error('empty');
    const body = {
      path: 'PROJECTS/secret.md',
      key: e.key,
      base_sha: f.version,
      text_was: e.text,
      to_path: 'USER.md',
    };
    const asked = await h.call<ApiError>('POST', '/memory/entries/move', body);
    expect(asked.status).toBe(409);
    expect(asked.body.error.code).toBe('memory.move_widens');
    expect(asked.body.error.context).toMatchObject({ from: 'PROJECTS/secret.md', to: 'USER.md' });
    expect((await file('PROJECTS/secret.md')).content).toContain('Launch is in March.');
    const done = await h.call<EntryChangeResponse>('POST', '/memory/entries/move', {
      ...body,
      confirm_wider: true,
    });
    expect(done.status, JSON.stringify(done.body)).toBe(200);
    expect((await file('USER.md')).content).toContain('Launch is in March.');
    const listed = (
      await h.call<{ items: { path: string; notebook?: { private: boolean } | null }[] }>(
        'GET',
        '/memory/files',
      )
    ).body;
    expect(listed.items.find((x) => x.path === 'PROJECTS/secret.md')?.notebook).toMatchObject({
      private: true,
      gone: false,
    });
  }, 60_000);

  it('answers a clash with both wordings in the error context', async () => {
    await put('USER.md', '# About me\n\n## Preferences\n\n- Likes tea. <!-- m:tea00001 at:2026-10-01 -->\n');
    const f = await file('USER.md');
    const ref = { path: 'USER.md', key: 'tea00001', base_sha: f.version, text_was: 'Likes tea.' };
    // The file moves on (a hand edit saved through the whole-file route).
    await put(
      'USER.md',
      '# About me\n\n## Preferences\n\n- Likes oolong. <!-- m:tea00001 at:2026-10-01 -->\n',
    );
    const r = await h.call<ApiError>('PATCH', '/memory/entries', { ...ref, text: 'Likes green tea.' });
    expect(r.status).toBe(409);
    expect(r.body.error.code).toBe('memory.conflict');
    expect(r.body.error.context).toMatchObject({
      path: 'USER.md',
      entry: { op: 'edit', was: 'Likes tea.', now: 'Likes oolong.', yours: 'Likes green tea.' },
    });
  }, 60_000);
});
