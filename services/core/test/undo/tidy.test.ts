/**
 * ------------------------------------------------------------------
 *  Title    |  Undo: disk, tidy-up and the size of a store
 *  Ref      |  spec LB5 (item 7)
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  Checkpoints older than the cutoff are forgotten (history
 *           |  is cut at the oldest one kept and what nothing reaches
 *           |  is pruned) while the newest and any kept one stay; what
 *           |  is kept still undoes; packing keeps every checkpoint;
 *           |  the store's size is read for the storage list.
 * ------------------------------------------------------------------
 */
import { afterEach, describe, expect, it } from 'vitest';
import { setLogTap } from '../../src/obs/logger';
import { type Harness, harness } from './harness';

let h: Harness;
afterEach(() => h?.cleanup());
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function threeSteps() {
  h = harness();
  h.put('a.txt', '0');
  h.runFor('run_1', 'msg_1');
  await h.step('run_1', 'c1', () => h.put('a.txt', '1'));
  await pause(1_100);
  await h.step('run_1', 'c2', () => h.put('a.txt', '2'));
  await pause(1_100);
  await h.step('run_1', 'c3', () => h.put('a.txt', '3'));
  return h.svc.openStore(h.folder);
}

describe('tidy-up', () => {
  it('forgets what is older than the cutoff, keeps the newest, and what is kept still undoes', async () => {
    const store = await threeSteps();
    const all = await store.commits();
    expect(all.length).toBe(4); // the baseline and three steps
    const cutoff = (all[2]?.at ?? 0) + 500;
    expect(await store.tidy(cutoff)).toBe(2);
    expect((await store.commits()).length).toBe(2);
    // The store is whole: git finds nothing broken.
    expect((await store.git.run(['fsck', '--no-dangling'])).code).toBe(0);
    // A step that is still there undoes; the history before it is gone, so an older step says nothing to undo.
    expect((await h.svc.undoStep('run_1', 'c3')).state).toBe('done');
    expect(h.read('a.txt').toString()).toBe('2');
    expect((await h.svc.undoStep('run_1', 'c1')).state).toBe('nothing');
  });

  it('never forgets a checkpoint kept on purpose, and the newest is never forgotten', async () => {
    const store = await threeSteps();
    const all = await store.commits();
    const oldest = all.at(-1)?.commit as string;
    expect(await store.tidy((all[2]?.at ?? 0) + 500, new Set([oldest]))).toBe(0);
    expect((await store.commits()).length).toBe(4);
    // A cutoff in the future would take everything: the newest stays.
    expect(await store.tidy(Date.now() + 86_400_000)).toBe(0);
    expect((await store.commits()).length).toBe(4);
  });

  it('forgets nothing when the kept-forever list cannot be read, and logs it', async () => {
    const store = await threeSteps();
    const all = await store.commits();
    expect(all.length).toBe(4);
    // A cutoff that falls after the two oldest checkpoints (keepDays 0 with the clock frozen on it).
    h.setNow((all[2]?.at ?? 0) + 500);
    h.svc.setKeeps(async () => {
      throw new Error('keeps store unreadable');
    });
    const logged: Record<string, unknown>[] = [];
    setLogTap((l) => logged.push(l));
    try {
      expect(await h.svc.maintain(0, true)).toMatchObject({ forgotten: 0 });
    } finally {
      setLogTap(null);
    }
    // An unreadable list is not an empty one: a checkpoint kept on purpose may be among the old ones.
    expect((await store.commits()).length).toBe(4);
    expect(logged.some((l) => l.level === 'warn' && String(l.msg).includes('kept-forever'))).toBe(true);
    // Control: once the list can be read (and names nothing old), the same cutoff does forget them.
    h.svc.setKeeps(async () => new Set<string>());
    expect(await h.svc.maintain(0, true)).toMatchObject({ forgotten: 2 });
    expect((await store.commits()).length).toBe(2);
  });

  it('packs without losing a checkpoint, and says how much disk the store uses', async () => {
    const store = await threeSteps();
    const before = await store.size();
    expect(before.checkpoints).toBe(4);
    expect(before.loose_bytes).toBeGreaterThan(0);
    await store.gc();
    const after = await store.size();
    expect(after.checkpoints).toBe(4);
    expect(after.pack_bytes).toBeGreaterThan(0);
    expect((await h.svc.usage()).total_bytes).toBe(after.total_bytes);
    expect((await h.svc.undoRun('run_1')).state).toBe('done');
    expect(h.read('a.txt').toString()).toBe('0');
  });
});
