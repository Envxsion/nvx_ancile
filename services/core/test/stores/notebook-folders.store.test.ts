/**
 * core.notebook_folders (migration 0051, WS3): one row per notebook, replaced when the folder
 * changes, removed on clear, with the check time kept until the folder changes. The Postgres half
 * runs when CORE_TEST_DATABASE_URL is set. Also: the table and the recent-folders key stay out of
 * Sync, whatever the store does.
 */
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it } from 'vitest';
import { type FolderStore, MemoryFolderStore, PgFolderStore, RECENT_KEY } from '../../src/notebooks/folder';
import { PgNotebookRepo } from '../../src/notebooks/repo';
import { SYNCED_UI_KEYS } from '../../src/pro/sync-source';
import { eachBackend, uid } from '../support/stores';

eachBackend('notebook folders', (backend) => {
  let store: FolderStore;
  let notebook: () => Promise<string>;

  beforeEach(() => {
    const b = backend();
    if (b.sql) {
      const sql = b.sql;
      store = new PgFolderStore(sql);
      const repo = new PgNotebookRepo(sql);
      notebook = async () => {
        const id = uid('nbk');
        await repo.create({ id, workspace_id: b.owner.workspaceId, title: id });
        return id;
      };
    } else {
      store = new MemoryFolderStore();
      notebook = async () => uid('nbk');
    }
  });

  it('has no folder until one is set, then keeps one per notebook', async () => {
    const a = await notebook();
    expect(await store.get(a)).toBeUndefined();
    const one = await store.put(a, '/work/one');
    expect(one).toMatchObject({ notebook_id: a, path: '/work/one', checked_at: null });
    const two = await store.put(a, '/work/two');
    expect(two.path).toBe('/work/two');
    expect((await store.all()).filter((r) => r.notebook_id === a)).toHaveLength(1);
    expect((await store.get(a))?.path).toBe('/work/two');
  });

  it('keeps each notebook’s folder apart', async () => {
    const a = await notebook();
    const b = await notebook();
    await store.put(a, '/work/a');
    await store.put(b, '/work/b');
    expect((await store.get(a))?.path).toBe('/work/a');
    expect((await store.get(b))?.path).toBe('/work/b');
  });

  it('records when the folder was last found fine, and forgets that when the folder changes', async () => {
    const a = await notebook();
    await store.put(a, '/work/a');
    await store.touch(a);
    expect((await store.get(a))?.checked_at).not.toBeNull();
    await store.put(a, '/work/other');
    expect((await store.get(a))?.checked_at).toBeNull();
  });

  it('touching a notebook without a folder does nothing', async () => {
    await expect(store.touch(await notebook())).resolves.toBeUndefined();
  });

  it('removes the row, once', async () => {
    const a = await notebook();
    await store.put(a, '/work/a');
    expect(await store.remove(a)).toBe(true);
    expect(await store.get(a)).toBeUndefined();
    expect(await store.remove(a)).toBe(false);
  });
});

describe('what Sync carries', () => {
  it('never carries the recent folders, and the folder table is not a synced collection', () => {
    expect(SYNCED_UI_KEYS).not.toContain(RECENT_KEY);
    expect([...SYNCED_UI_KEYS].sort()).toEqual(['help', 'prefs']);
    const source = readFileSync(new URL('../../src/pro/sync-source.ts', import.meta.url), 'utf8');
    expect(source).not.toMatch(/notebook_folders|project_folders/);
  });
});
