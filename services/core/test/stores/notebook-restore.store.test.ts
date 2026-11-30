/**
 * Restoring a deleted notebook (NB2), from the memory repo and from the Postgres one (the Postgres
 * half runs when CORE_TEST_DATABASE_URL is set): it comes back as it was, limits first, with the
 * threads that are still outside any notebook, the notes its own delete took, its links, and
 * nothing it did not take. Purging removes it for good.
 */
import type { Part, ScopePatch } from '@nvx/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import { type LinkStore, MemoryLinkStore, PgLinkStore } from '../../src/links/store';
import { MemoryNotebookRepo, type NotebookRepo, PgNotebookRepo } from '../../src/notebooks/repo';
import { getEffectiveScope, PgScopeStore, type ScopeStore } from '../../src/scopes';
import { MemoryThreadRepo, PgThreadRepo, type ThreadRepo } from '../../src/threads/repo';
import { PgStorageProbe } from '../../src/trash/storage';
import { ThreadBackedScopes } from '../notebooks/delete-fakes';
import { eachBackend, uid } from '../support/stores';

const WINDOW = 10 * 60_000;

eachBackend('Restoring a notebook', (backend) => {
  let threads: ThreadRepo;
  let notebooks: NotebookRepo;
  let scopes: ScopeStore;
  let links: LinkStore;
  let ws: string;

  beforeEach(() => {
    const b = backend();
    ws = b.owner.workspaceId;
    if (b.sql) {
      threads = new PgThreadRepo(b.sql);
      notebooks = new PgNotebookRepo(b.sql);
      scopes = new PgScopeStore(b.sql);
      links = new PgLinkStore(b.sql);
    } else {
      const t = new MemoryThreadRepo();
      const n = new MemoryNotebookRepo();
      const s = new ThreadBackedScopes(t, n);
      const l = new MemoryLinkStore();
      n.wire({ threads: t, scopes: s, links: l });
      threads = t;
      notebooks = n;
      scopes = s;
      links = l;
    }
  });

  const book = (title: string) =>
    notebooks.create({ id: uid('nbk'), workspace_id: ws, title: `${title} ${uid('t')}` });
  const thread = (notebook: string | null, settings?: object) =>
    threads.createThread({
      id: uid('thr'),
      workspace_id: ws,
      notebook_id: notebook,
      title: 'T',
      ...(settings && { settings: settings as never }),
    });
  const note = (nb: string, title: string) =>
    notebooks.createNote({ id: uid('not'), notebook_id: nb, kind: 'human', title, content_md: 'x' });
  const restore = (id: string) => notebooks.restore(id, { grantWindowMs: WINDOW });

  it('comes back private, with its limits, threads, notes and links, as it was', async () => {
    const nb = await book('Private plan');
    const other = await book('Other');
    await scopes.setPrivate(nb.id, true);
    await scopes.mergePatch('notebook', nb.id, { network: false });
    const live = await thread(nb.id);
    await scopes.mergePatch('thread', live.id, { memory_write: false });
    const earlier = await thread(nb.id);
    await threads.setFields(ws, earlier.id, { deleted_at: '2026-10-01T00:00:00.000Z' });
    const withIt = await thread(nb.id);
    await threads.setFields(ws, withIt.id, { deleted_at: '2026-10-02T00:00:00.000Z' });
    const kept = await note(nb.id, 'Kept');
    const byHand = await note(nb.id, 'Deleted by hand');
    await notebooks.removeNote(byHand.id);
    const link = await links.create({
      id: uid('lnk'),
      workspace_id: ws,
      from_kind: 'notebook',
      from_id: other.id,
      to_kind: 'notebook',
      to_id: nb.id,
      kind: 'sources',
    });

    expect(await notebooks.remove(nb.id, { mode: 'contents', trashedWith: [withIt.id] })).toBe(true);
    expect(await notebooks.get(nb.id)).toBeUndefined();
    expect((await notebooks.listDeleted(ws)).map((d) => d.id)).toContain(nb.id);
    // While it waits, a thread keeps the notebook's limits, copied onto it.
    const away = await getEffectiveScope(scopes, { threadId: live.id });
    expect(away.scope.data_leaves_machine).toBe(false);

    const out = await restore(nb.id);
    expect(out).toMatchObject({
      legacy: false,
      renamed_to: null,
      notes: 1,
      links: { back: 1, missing: 0 },
      threads: { back: 3, elsewhere: 0, gone: 0, private: 0 },
    });

    // Privacy: the switch and the notebook's own limits are back.
    expect((await notebooks.get(nb.id))?.title).toContain('Private plan');
    expect(await scopes.isPrivate(nb.id)).toBe(true);
    expect((await scopes.getPatch('notebook', nb.id)).patch).toEqual({ network: false });
    // Each thread is in it again; the copy of the notebook's limits is gone, its own are kept.
    expect((await threads.getThread(live.id))?.notebook_id).toBe(nb.id);
    expect((await scopes.getPatch('thread', live.id)).patch).toEqual({ memory_write: false });
    expect((await scopes.getPatch('thread', earlier.id)).patch).toEqual({});
    // The one trashed with it is live; the one trashed before stays in the Trash, in the notebook.
    expect(await threads.getThread(withIt.id)).toBeDefined();
    expect(await threads.getThread(earlier.id)).toBeUndefined();
    const states = await threads.statesOf(ws, [earlier.id, withIt.id]);
    expect(states.find((s) => s.id === earlier.id)).toMatchObject({ notebook_id: nb.id });
    expect(states.find((s) => s.id === earlier.id)?.deleted_at).not.toBeNull();
    expect((await threads.groupedTrash(ws)).has(withIt.id)).toBe(false);
    // Notes: the one its delete took returns, the one deleted by hand does not.
    expect((await notebooks.notes(nb.id)).map((n) => n.id)).toEqual([kept.id]);
    expect(await notebooks.getNote(byHand.id)).toBeUndefined();
    expect(link && (await links.get(link.id))).toBeTruthy();
    // It is no longer in Recently deleted.
    expect((await notebooks.listDeleted(ws)).some((d) => d.id === nb.id)).toBe(false);
  });

  it('still limits a thread by the private floor after it rejoins', async () => {
    const nb = await book('Floor');
    await scopes.setPrivate(nb.id, true);
    const t = await thread(nb.id);
    await notebooks.remove(nb.id);
    await restore(nb.id);
    const eff = await getEffectiveScope(scopes, { threadId: t.id });
    expect(eff.private).toBe(true);
    expect(eff.scope.data_leaves_machine).toBe(false);
  });

  it('leaves a thread that was moved to another notebook where it is, and counts one removed for good', async () => {
    const nb = await book('Moved');
    const target = await book('Target');
    const moved = await thread(nb.id);
    const purged = await thread(nb.id);
    const stays = await thread(nb.id);
    await notebooks.remove(nb.id);
    await threads.setFields(ws, moved.id, { notebook_id: target.id });
    await threads.setFields(ws, purged.id, { deleted_at: '2026-10-01T00:00:00.000Z' });
    await threads.purge([purged.id]);

    const out = await restore(nb.id);
    expect(out?.threads).toEqual({ back: 1, elsewhere: 1, gone: 1, private: 0 });
    expect((await threads.getThread(moved.id))?.notebook_id).toBe(target.id);
    expect((await threads.getThread(stays.id))?.notebook_id).toBe(nb.id);
  });

  it('takes back a thread that was restored on its own meanwhile', async () => {
    const nb = await book('Separate');
    const t = await thread(nb.id);
    await threads.setFields(ws, t.id, { deleted_at: '2026-10-01T00:00:00.000Z' });
    await notebooks.remove(nb.id);
    await threads.setFields(ws, t.id, { deleted_at: null });
    const out = await restore(nb.id);
    expect(out?.threads.back).toBe(1);
    expect((await threads.getThread(t.id))?.notebook_id).toBe(nb.id);
  });

  it('keeps limits you changed on a thread since: only an unchanged copy is reverted', async () => {
    const nb = await book('Changed');
    await scopes.mergePatch('notebook', nb.id, { network: false });
    const changed = await thread(nb.id);
    const same = await thread(nb.id);
    await notebooks.remove(nb.id);
    await scopes.mergePatch('thread', changed.id, { memory_write: false });
    await restore(nb.id);
    const patch = (await scopes.getPatch('thread', changed.id)).patch as ScopePatch;
    expect(patch.network).toBe(false);
    expect(patch.memory_write).toBe(false);
    expect((await scopes.getPatch('thread', same.id)).patch).toEqual({});
  });

  it('renames a notebook whose name is taken now, and never touches its slug', async () => {
    const nb = await book('Same name');
    const slug = nb.slug;
    await notebooks.remove(nb.id);
    const taker = await notebooks.create({ id: uid('nbk'), workspace_id: ws, title: nb.title });
    expect(taker.slug).not.toBe(slug);
    const out = await restore(nb.id);
    expect(out?.renamed_to).toBe(`${nb.title} (restored)`);
    const back = await notebooks.get(nb.id);
    expect(back?.title).toBe(`${nb.title} (restored)`);
    expect(back?.slug).toBe(slug);
  });

  it('is not restorable twice, nor when it was never deleted', async () => {
    const nb = await book('Once');
    expect(await restore(nb.id)).toBeUndefined();
    await notebooks.remove(nb.id);
    expect(await restore(nb.id)).toBeDefined();
    expect(await restore(nb.id)).toBeUndefined();
  });

  it('a notebook deleted before this version restores with its notes only, and says so', async () => {
    const b = backend();
    const nb = await book('Older');
    const n = await note(nb.id, 'Older note');
    const t = await thread(nb.id);
    await notebooks.remove(nb.id);
    if (b.sql) await b.sql`delete from core.notebook_trash where notebook_id = ${nb.id}`;
    else (notebooks as MemoryNotebookRepo).trashes.delete(nb.id);
    const out = await restore(nb.id);
    expect(out).toMatchObject({ legacy: true, notes: 1, threads: { back: 0 } });
    expect((await notebooks.notes(nb.id)).map((x) => x.id)).toEqual([n.id]);
    expect((await threads.getThread(t.id))?.notebook_id).toBeNull();
  });

  it('purging removes the notebook, its notes and what it wrote down, and only a deleted one', async () => {
    const nb = await book('Gone for good');
    const n = await note(nb.id, 'Note');
    expect(await notebooks.purge(nb.id)).toBe(false); // live: refused
    await notebooks.remove(nb.id);
    expect(await notebooks.purge(nb.id)).toBe(true);
    expect(await notebooks.getDeleted(nb.id)).toBeUndefined();
    expect(await notebooks.getNote(n.id)).toBeUndefined();
    expect(await restore(nb.id)).toBeUndefined();
    expect(await notebooks.purge(nb.id)).toBe(false);
  });

  it('does not let a new notebook take over the slug (and memory file) of a purged one', async () => {
    const b = backend();
    const first = await book('Reuse');
    const slug = first.slug;
    await notebooks.remove(first.id);
    await notebooks.purge(first.id);
    // The memory file PROJECTS/<slug>.md is still there; Memory is asked, and the slug is not offered again.
    const repo = b.sql ? new PgNotebookRepo(b.sql, { slugTaken: async (s) => s === slug }) : notebooks;
    const second = await repo.create({ id: uid('nbk'), workspace_id: ws, title: first.title });
    expect(second.slug).not.toBe(slug);
    expect(second.slug.startsWith(slug)).toBe(true);
  });

  it('keeps the daily thread pass off threads that went with a notebook, until they are restored on their own', async () => {
    const nb = await book('Grouped');
    const t = await thread(nb.id);
    await threads.setFields(ws, t.id, { deleted_at: '2026-10-01T00:00:00.000Z' });
    await notebooks.remove(nb.id, { mode: 'contents', trashedWith: [t.id] });
    const future = new Date('2030-01-01T00:00:00.000Z');
    expect(await threads.trashedBefore(ws, future)).not.toContain(t.id);
    expect((await threads.groupedTrash(ws)).get(t.id)).toBe(nb.id);
    await threads.setFields(ws, t.id, { deleted_at: null });
    expect((await threads.groupedTrash(ws)).has(t.id)).toBe(false);
  });

  it('lists a note deleted by hand until it is restored or purged, but not a deleted notebook’s notes', async () => {
    const nb = await book('Notes');
    const a = await note(nb.id, 'Mine');
    const b2 = await note(nb.id, 'Other');
    // The Postgres workspace is shared by every store test, so only this notebook's notes are compared.
    const listed = async () =>
      (await notebooks.deletedNotes(ws)).filter((x) => x.notebook_id === nb.id).map((x) => x.id);
    await notebooks.removeNote(a.id);
    expect(await listed()).toEqual([a.id]);
    expect((await notebooks.restoreNote(a.id))?.id).toBe(a.id);
    expect(await listed()).toEqual([]);
    await notebooks.removeNote(a.id);
    expect(await notebooks.purgeNotes([a.id])).toBe(1);
    expect(await notebooks.restoreNote(a.id)).toBeUndefined();
    // With the notebook gone, its notes are the notebook's to restore, not listed alone.
    await notebooks.removeNote(b2.id);
    await notebooks.remove(nb.id);
    expect((await notebooks.deletedNotes(ws)).map((x) => x.id)).not.toContain(b2.id);
    expect(await notebooks.restoreNote(b2.id)).toBeUndefined();
  });
});

describe('Restoring a notebook, in Postgres', () => {
  eachBackend('permissions, image hosts and Sync', (backend) => {
    it('brings back grants inside the undo window only, and its image hosts', async () => {
      const b = backend();
      const sql = b.sql;
      if (!sql) return;
      const ws = b.owner.workspaceId;
      const notebooks = new PgNotebookRepo(sql);
      const nb = await notebooks.create({ id: uid('nbk'), workspace_id: ws, title: `Grants ${uid('t')}` });
      const fresh = uid('gnt');
      const stale = uid('gnt');
      for (const id of [fresh, stale])
        await sql`
          insert into core.grants (id, user_id, principal, action_pattern, resource_pattern, effect, scope, scope_ref)
          values (${id}, ${b.owner.userId}, 'user', 'fs.read', 'fs:/x/**', 'allow', 'notebook', ${nb.id})`;
      await sql`insert into core.image_remote_hosts (scope_key, host) values (${nb.id}, 'example.test')`;
      await notebooks.remove(nb.id);
      expect((await sql`select 1 from core.image_remote_hosts where scope_key = ${nb.id}`).length).toBe(0);

      // Eleven minutes later the window has gone: nothing comes back for the permissions.
      const later = new Date(Date.now() + 11 * 60_000);
      const out = await notebooks.restore(nb.id, { grantWindowMs: WINDOW, now: () => later });
      expect(out?.grants).toEqual({ back: 0, left: 2 });
      const revoked = await sql<
        { revoked_at: Date | null }[]
      >`select revoked_at from core.grants where scope_ref = ${nb.id}`;
      expect(revoked.every((g) => g.revoked_at !== null)).toBe(true);
      expect((await sql`select 1 from core.image_remote_hosts where scope_key = ${nb.id}`).length).toBe(1);
    });

    it('brings back the grants it revoked when it is restored at once', async () => {
      const b = backend();
      const sql = b.sql;
      if (!sql) return;
      const notebooks = new PgNotebookRepo(sql);
      const nb = await notebooks.create({
        id: uid('nbk'),
        workspace_id: b.owner.workspaceId,
        title: `Quick ${uid('t')}`,
      });
      const earlier = uid('gnt');
      const mine = uid('gnt');
      for (const id of [earlier, mine])
        await sql`
          insert into core.grants (id, user_id, principal, action_pattern, resource_pattern, effect, scope, scope_ref)
          values (${id}, ${b.owner.userId}, 'user', 'fs.read', 'fs:/x/**', 'allow', 'notebook', ${nb.id})`;
      // One was revoked by hand long before the delete: it is not this delete's to bring back.
      await sql`update core.grants set revoked_at = now() - interval '2 days' where id = ${earlier}`;
      await notebooks.remove(nb.id);
      const out = await notebooks.restore(nb.id, { grantWindowMs: WINDOW });
      expect(out?.grants).toEqual({ back: 1, left: 0 });
      const rows = await sql<
        { id: string; revoked_at: Date | null }[]
      >`select id, revoked_at from core.grants where scope_ref = ${nb.id}`;
      expect(rows.find((g) => g.id === mine)?.revoked_at).toBeNull();
      expect(rows.find((g) => g.id === earlier)?.revoked_at).not.toBeNull();
    });

    it('stamps what Sync reads: the notebook, its notes and its threads', async () => {
      const b = backend();
      const sql = b.sql;
      if (!sql) return;
      const ws = b.owner.workspaceId;
      const notebooks = new PgNotebookRepo(sql);
      const threads = new PgThreadRepo(sql);
      const nb = await notebooks.create({ id: uid('nbk'), workspace_id: ws, title: `Sync ${uid('t')}` });
      const n = await notebooks.createNote({
        id: uid('not'),
        notebook_id: nb.id,
        kind: 'human',
        title: 'N',
        content_md: 'x',
      });
      const t = await threads.createThread({ id: uid('thr'), workspace_id: ws, notebook_id: nb.id });
      await notebooks.remove(nb.id);
      const before = await sql<{ n_up: Date; t_placed: Date | null }[]>`
        select (select updated_at from core.notes where id = ${n.id}) as n_up,
               (select placed_at from core.threads where id = ${t.id}) as t_placed`;
      await new Promise((r) => setTimeout(r, 15));
      await notebooks.restore(nb.id, { grantWindowMs: WINDOW });
      const [nbRow] = await sql<
        { updated_at: Date; deleted_at: Date | null }[]
      >`select updated_at, deleted_at from core.notebooks where id = ${nb.id}`;
      const [noteRow] = await sql<
        { updated_at: Date; deleted_at: Date | null }[]
      >`select updated_at, deleted_at from core.notes where id = ${n.id}`;
      const [thRow] = await sql<
        { placed_at: Date | null; notebook_id: string | null }[]
      >`select placed_at, notebook_id from core.threads where id = ${t.id}`;
      expect(nbRow?.deleted_at).toBeNull();
      expect(noteRow?.deleted_at).toBeNull();
      expect(noteRow?.updated_at.getTime()).toBeGreaterThan(before[0]?.n_up.getTime() ?? 0);
      expect(thRow?.notebook_id).toBe(nb.id);
      expect(thRow?.placed_at?.getTime()).toBeGreaterThan(before[0]?.t_placed?.getTime() ?? 0);
    });

    it('stamps placed_at when a thread comes back from the Trash, so Sync hears of it', async () => {
      const b = backend();
      const sql = b.sql;
      if (!sql) return;
      const threads = new PgThreadRepo(sql);
      const t = await threads.createThread({ id: uid('thr'), workspace_id: b.owner.workspaceId });
      await threads.setFields(b.owner.workspaceId, t.id, { deleted_at: '2026-10-01T00:00:00.000Z' });
      await sql`update core.threads set placed_at = null where id = ${t.id}`;
      await threads.setFields(b.owner.workspaceId, t.id, { deleted_at: null });
      const [row] = await sql<
        { placed_at: Date | null }[]
      >`select placed_at from core.threads where id = ${t.id}`;
      expect(row?.placed_at).not.toBeNull();
    });

    it('purging a deleted notebook clears every row that pointed at it, and frees its slug', async () => {
      const b = backend();
      const sql = b.sql;
      if (!sql) return;
      const ws = b.owner.workspaceId;
      const notebooks = new PgNotebookRepo(sql);
      const nb = await notebooks.create({ id: uid('nbk'), workspace_id: ws, title: `Purge ${uid('t')}` });
      await sql`insert into core.image_remote_hosts (scope_key, host) values (${nb.id}, 'example.test')`;
      await sql`
        insert into core.grants (id, user_id, principal, action_pattern, resource_pattern, effect, scope, scope_ref)
        values (${uid('gnt')}, ${b.owner.userId}, 'user', 'fs.read', 'fs:/x/**', 'allow', 'notebook', ${nb.id})`;
      await notebooks.remove(nb.id);
      expect(await notebooks.purge(nb.id)).toBe(true);
      for (const [table, col] of [
        ['notebooks', 'id'],
        ['notebook_trash', 'notebook_id'],
        ['notes', 'notebook_id'],
        ['image_remote_hosts', 'scope_key'],
        ['grants', 'scope_ref'],
      ] as const) {
        const rows = await sql.unsafe(`select 1 from core.${table} where ${col} = $1`, [nb.id]);
        expect(rows.length, table).toBe(0);
      }
    });

    it('measures what the storage view counts, in SQL that runs: live and trashed threads, trashed notes, cited chunks, logs', async () => {
      const b = backend();
      const sql = b.sql;
      if (!sql) return;
      const ws = b.owner.workspaceId;
      const notebooks = new PgNotebookRepo(sql);
      const threads = new PgThreadRepo(sql);
      const probe = new PgStorageProbe(sql);
      const chunk = uid('chk');
      const say = async (threadId: string, parts: Part[]) =>
        threads.insertMessage({
          id: uid('msg'),
          thread_id: threadId,
          parent_id: null,
          role: 'assistant',
          parts,
          status: 'complete',
          trace_id: uid('trc'),
        });
      const cited: Part = {
        type: 'citation_ref',
        marker: 1,
        chunk_id: chunk,
        source_id: uid('src'),
        char_start: 0,
        char_end: 4,
        quote: 'Spec',
      };
      const live = await threads.createThread({ id: uid('thr'), workspace_id: ws });
      await say(live.id, [{ type: 'text', text: 'x'.repeat(500) }, cited]);
      const gone = await threads.createThread({ id: uid('thr'), workspace_id: ws });
      await say(gone.id, [{ type: 'text', text: 'y'.repeat(500) }]);
      await threads.setFields(ws, gone.id, { deleted_at: '2026-10-01T00:00:00.000Z' });
      const nb = await notebooks.create({ id: uid('nbk'), workspace_id: ws, title: `Probe ${uid('t')}` });
      await notebooks.createNote({
        id: uid('not'),
        notebook_id: nb.id,
        kind: 'human',
        title: 'T',
        content_md: 'z'.repeat(100),
      });
      await notebooks.remove(nb.id);

      expect(await probe.threadsBytes(ws)).toBeGreaterThanOrEqual(500);
      const trashed = await probe.trashedThreads(ws);
      expect(trashed.get(gone.id)).toBeGreaterThanOrEqual(500);
      expect(trashed.has(live.id)).toBe(false);
      expect((await probe.trashedNotes(ws)).get(nb.id) ?? 0).toBe(101);
      expect(await probe.citedChunks(ws)).toContain(chunk);
      expect(await probe.logsBytes()).toBeGreaterThanOrEqual(0);
      expect(await probe.backupsBytes()).toBe(0);
    });
  });
});
